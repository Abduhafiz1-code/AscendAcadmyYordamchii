/**
 * Outbox navbati: guruhga va shaxsiy xabarlar navbat orqali yuboriladi.
 *
 * - dedupe_key: bir xil xabar ikki marta navbatga qo'yilmaydi.
 * - Atomik claim SQL `outbox_claim` orqali (FOR UPDATE SKIP LOCKED, qotib qolgan
 *   "sending" qayta olinadi, per-chat va global tezlik chegarasi).
 * - 429: retry_after hurmat qilinadi. Forbidden/chat topilmadi: qayta urinilmaydi,
 *   darhol failed va error_logs ga bir marta yoziladi.
 * - 5 urinishdan keyin failed.
 *
 * Cheklov (D15): xabar Telegramga yuborildi, lekin `sent` belgilashda xato bo'lsa
 * (masalan, tarmoq uzildi) xabar qayta yuborilishi mumkin. Bu idempotent
 * bo'lmagan tashqi chaqiruvning tabiiy chegarasi.
 */
import { esc } from "./format.ts";
import { isForbidden, isParseError, TelegramError } from "../telegram.ts";

export type OutboxStatus = "pending" | "sending" | "sent" | "failed";

export interface OutboxInput {
  chat_id: number;
  thread_id?: number | null;
  kind: string;
  text: string;
  dedupe_key?: string | null;
  scheduled_at?: string;
  parse_mode?: string | null;
  reply_to_message_id?: number | null;
  reply_markup?: Record<string, unknown> | null;
  disable_notification?: boolean;
}

export interface OutboxClaimRow {
  id: number;
  chat_id: number;
  thread_id: number | null;
  kind: string;
  payload: Record<string, unknown>;
  attempts: number;
  dedupe_key?: string | null;
  parse_mode?: string | null;
  reply_to_message_id?: number | null;
  reply_markup?: Record<string, unknown> | null;
  disable_notification?: boolean | null;
}

/** D15 dedupe kaliti: "<tur>:<chat_id>:<vazifa/e'lon id>:<o'quvchi id yoki all>:<slot>". */
export function outboxDedupeKey(
  kind: string,
  chatId: number,
  refId: number | string,
  studentId: number | "all",
  slot: number | string,
): string {
  return `${kind}:${Number(chatId)}:${refId}:${studentId}:${slot}`;
}

export interface OutboxSender {
  sendMessage(
    chatId: number,
    text: string,
    options: {
      threadId?: number | null;
      replyTo?: number | null;
      parseMode?: "HTML" | "MarkdownV2" | null;
      markup?: Record<string, unknown>;
      disableNotification?: boolean;
    },
  ): Promise<number>;
}

export interface OutboxDeps {
  /** Bot_settings.outbox yoki standart. */
  batchPerTick?: number;
  perChatPerMin?: number;
  globalPerSec?: number;
  maxAttempts?: number;
  /** Claim qilingan qatorlarni yuborish */
  claim(limit: number, perChat: number, globalPerSec: number): Promise<OutboxClaimRow[]>;
  markSent(id: number, messageId?: number): Promise<void>;
  markFailed(id: number, error: string): Promise<void>;
  reschedule(id: number, nextAttemptAt: string, error: string): Promise<void>;
  logError?(input: { message: string; detail: Record<string, unknown> }): Promise<void>;
  send: OutboxSender["sendMessage"];
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  workerId?: string;
}

export interface DrainResult {
  claimed: number;
  sent: number;
  failed: number;
  retried: number;
}

/** Maxfiy ma'lumotsiz qisqa xato matni. */
export function safeOutboxError(error: unknown): string {
  if (error instanceof TelegramError) {
    const code = error.code ? `HTTP ${error.code}` : "xato";
    const description = (error.description ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    return `${code}: ${description}`;
  }
  if (error instanceof Error) return error.name.slice(0, 40);
  return "xato";
}

export function classifyOutboxError(error: unknown): {
  kind: "forbidden" | "rate_limit" | "parse" | "other";
  retryAfterSec?: number;
  text: string;
} {
  const text = safeOutboxError(error);
  if (isForbidden(error)) return { kind: "forbidden", text };
  const code = error instanceof TelegramError ? error.code : undefined;
  const retryAfter = error instanceof TelegramError ? error.retryAfter : undefined;
  const rate = code === 429 || /too many requests|retry after/i.test(text);
  if (rate) {
    const fromText = text.match(/retry after (\d+)/i);
    const seconds = Math.max(1, Number(retryAfter ?? fromText?.[1] ?? 5) || 5);
    return { kind: "rate_limit", retryAfterSec: seconds, text: `HTTP 429: retry_after=${seconds}` };
  }
  if (isParseError(error)) return { kind: "parse", text };
  return { kind: "other", text };
}

function rowText(row: OutboxClaimRow): string {
  const fromPayload = row.payload && typeof row.payload.text === "string"
    ? row.payload.text
    : "";
  return fromPayload;
}

/**
 * Navbatdagi tayyor xabarlarni yuboradi. Bitta tickda `batchPerTick` tadan
 * oshmaydi; global tezlik uchun yuborishlar orasida pauza bor (~25/s).
 */
export async function drainOutbox(deps: OutboxDeps): Promise<DrainResult> {
  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const batch = Math.min(100, Math.max(1, deps.batchPerTick ?? 10));
  const perChat = Math.max(1, deps.perChatPerMin ?? 20);
  const globalPerSec = Math.max(1, deps.globalPerSec ?? 25);
  const maxAttempts = Math.max(1, deps.maxAttempts ?? 5);
  const spacingMs = Math.ceil(1000 / globalPerSec);

  const rows = await deps.claim(batch, perChat, globalPerSec);
  const result: DrainResult = { claimed: rows.length, sent: 0, failed: 0, retried: 0 };

  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    if (index > 0) await sleep(spacingMs);
    const text = rowText(row);
    if (!text.trim()) {
      await deps.markFailed(row.id, "bo'sh matn");
      result.failed += 1;
      continue;
    }
    const markup = row.reply_markup && typeof row.reply_markup === "object"
      ? row.reply_markup
      : undefined;
    const parseMode = row.parse_mode === "MarkdownV2"
      ? "MarkdownV2"
      : row.parse_mode === "HTML" || row.parse_mode == null
      ? "HTML"
      : null;
    try {
      const messageId = await deps.send(row.chat_id, text, {
        threadId: row.thread_id ?? null,
        replyTo: row.reply_to_message_id ?? null,
        parseMode,
        markup,
        disableNotification: Boolean(row.disable_notification),
      });
      await deps.markSent(row.id, messageId);
      result.sent += 1;
    } catch (error) {
      const classified = classifyOutboxError(error);
      const attempts = Number(row.attempts ?? 1);
      if (classified.kind === "forbidden") {
        // Bot chiqarilgan / o'quvchi /start bosmagan / chat topilmadi —
        // qayta urinilmaydi. Xato bir marta ko'rinadigan joyga yoziladi.
        await deps.markFailed(row.id, classified.text);
        if (deps.logError) {
          await deps.logError({
            message: "outbox: xabar yetkazilmadi (qayta urinilmaydi)",
            detail: {
              outbox_id: row.id,
              chat_id: row.chat_id,
              kind: row.kind,
              error: classified.text,
            },
          }).catch(() => undefined);
        }
        result.failed += 1;
        continue;
      }
      if (classified.kind === "rate_limit" && classified.retryAfterSec) {
        const at = new Date(now().getTime() + classified.retryAfterSec * 1000);
        if (attempts >= maxAttempts) {
          await deps.markFailed(row.id, classified.text);
          result.failed += 1;
        } else {
          await deps.reschedule(row.id, at.toISOString(), classified.text);
          result.retried += 1;
        }
        continue;
      }
      if (attempts >= maxAttempts) {
        await deps.markFailed(row.id, classified.text);
        if (deps.logError) {
          await deps.logError({
            message: "outbox: urinishlar tugadi",
            detail: { outbox_id: row.id, chat_id: row.chat_id, kind: row.kind, error: classified.text },
          }).catch(() => undefined);
        }
        result.failed += 1;
      } else {
        const backoffSec = Math.min(3600, 30 * attempts);
        const at = new Date(now().getTime() + backoffSec * 1000);
        await deps.reschedule(row.id, at.toISOString(), classified.text);
        result.retried += 1;
      }
    }
  }
  return result;
}

/** Shablon matnini HTML-escape qilmasdan tayyorlash uchun kichik yordamchi. */
export function safeText(value: unknown, max = 120): string {
  return esc(String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max));
}
