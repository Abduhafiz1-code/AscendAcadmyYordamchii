import { adminTgIds } from "../env.ts";
import { esc } from "./format.ts";
import { botApi } from "../telegram.ts";

/** Bir xil xato takrorlansa, faqat shu oraliqda bir marta xabar yuboriladi. */
const WINDOW_MS = 10 * 60_000;
const recent = new Map<string, number>();

export interface ErrorContext {
  updateId?: number;
  chatId?: number;
  userId?: number;
  /** Qo'shimcha qisqa belgi: vazifa, topshiriq raqami va h.k. */
  extra?: string;
}

/** Xabar ichidan bot tokeni va API kalitlarini olib tashlaydi. */
export function scrubSecrets(text: string): string {
  return text
    .replace(/\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g, "***")
    .replace(/\b(?:AIza|sk-|sb_secret_|gsk_)[A-Za-z0-9_-]{10,}\b/g, "***")
    .replace(/(?:service_role|anon)[^\s]*/gi, "***");
}

function fingerprint(label: string, message: string): string {
  const head = message.split("\n")[0].slice(0, 120);
  return `${label}::${head}`;
}

/** Loglarga qo'shiladigan kontekst: update_id, chat_id, user_id. */
export function contextLine(context?: ErrorContext): string {
  if (!context) return "";
  const parts: string[] = [];
  if (context.updateId !== undefined) parts.push(`update_id=${context.updateId}`);
  if (context.chatId !== undefined) parts.push(`chat_id=${context.chatId}`);
  if (context.userId !== undefined) parts.push(`user_id=${context.userId}`);
  if (context.extra) parts.push(context.extra);
  return parts.join(" ");
}

/** Xatoni logga kontekst bilan yozadi (loglardan topish oson bo'lsin). */
export function logError(label: string, error: unknown, context?: ErrorContext): void {
  const detail = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(`[${label}] ${contextLine(context) || "-"}`, detail);
}

/**
 * Muhim xato haqida administratorlarga qisqa xabar yuboradi.
 * Jim yiqilish o'rniga admin nima bo'lganini va nima qilishni biladi.
 * Xabarda hech qanday kalit, token yoki maxfiy ma'lumot bo'lmaydi.
 */
export async function reportCriticalError(
  error: unknown,
  label: string,
  context?: ErrorContext,
): Promise<void> {
  const raw = error instanceof Error ? error.message : String(error ?? "noma'lum xato");
  const message = scrubSecrets(raw).trim().slice(0, 700);
  if (!message) return;

  logError(label, error, context);

  const key = fingerprint(label, message);
  const last = recent.get(key) ?? 0;
  if (Date.now() - last < WINDOW_MS) return;
  recent.set(key, Date.now());
  if (recent.size > 200) {
    for (const [oldKey, at] of recent) {
      if (Date.now() - at > WINDOW_MS) recent.delete(oldKey);
    }
  }

  const ids = adminTgIds();
  if (ids.length === 0) return;

  const where = contextLine(context);
  const text = `⚠️ <b>Botda xato</b> · <code>${esc(label)}</code>\n\n` +
    `<code>${esc(message)}</code>\n\n` +
    (where ? `<code>${esc(where)}</code>\n\n` : "") +
    "Supabase Edge Function loglarini va sozlamalarni tekshiring. " +
    "Bir xil xato 10 daqiqada bir martadan ko'p xabar qilmaydi.";

  const tg = botApi();
  for (const id of ids) {
    try {
      await tg.sendMessage(id, text);
    } catch (sendError) {
      console.error("xato haqida adminga xabar yuborilmadi", id, sendError);
    }
  }
}

/** Baza sxemasi kodga mos emas — adminga aniq buyruq bilan xabar. */
export async function reportSchemaError(
  detail: string,
  context?: ErrorContext,
): Promise<void> {
  await reportCriticalError(
    new Error(
      `${detail}\n\nBazada yetishmayotgan ustun/jadval bor. \`supabase db push\` ni ` +
        "ishga tushiring yoki /health ni tekshiring.",
    ),
    "sxema",
    context,
  );
}

/** Xato bazadagi ustun/jadval yo'qligidan kelib chiqqanmi. */
export function isSchemaError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /Could not find the .* column|column .* does not exist|relation .* does not exist|schema cache|does not exist/i
    .test(message);
}
