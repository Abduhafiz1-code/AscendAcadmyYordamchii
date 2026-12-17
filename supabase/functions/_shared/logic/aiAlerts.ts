// AI uzoq vaqt ishlamasa: adminга (ustozga emas) va ustozlarga oddiy xabar.
// Spam bo'lmasligi uchun har tur uchun kamida 30 daqiqa oralig'i; tekshiruv
// bazada atomik (ai_alert_claim: compare-and-set).

import type { Db } from "../db.ts";
import { adminTgIds } from "../env.ts";
import { botApi } from "../telegram.ts";
import type { SettingsRow } from "../types.ts";
import { T } from "../texts.ts";
import { sanitizeLogText } from "./aiTelemetry.ts";

export interface AiProblemInfo {
  errorType?: string | null;
  provider?: string | null;
  httpStatus?: number | null;
  submissionId?: number | null;
}

export interface AlertSender {
  sendMessage(
    chatId: number,
    text: string,
    options?: { threadId?: number | null },
  ): Promise<unknown>;
}

export const ALERT_INTERVAL_MINUTES = 30;

let sender: AlertSender | null = null;
const localClaims = new Map<string, number>();

/** Test uchun: xabar yuboruvchini almashtirish. */
export function setAiAlertSender(next: AlertSender | null): void {
  sender = next;
}

/** Test uchun: mahalliy taym-autni tozalash. */
export function resetAiAlertClaims(): void {
  localClaims.clear();
}

async function claimAlert(database: Db, key: string): Promise<boolean> {
  const claim = (database as {
    claimAiAlert?: (key: string, minutes: number) => Promise<boolean>;
  }).claimAiAlert;
  if (typeof claim === "function") {
    try {
      return await database.claimAiAlert(key, ALERT_INTERVAL_MINUTES);
    } catch (error) {
      console.error(
        "AI signali atomik tekshirilmadi",
        sanitizeLogText(error instanceof Error ? error.message : String(error), [], 120),
      );
    }
  }
  const last = localClaims.get(key) ?? 0;
  if (Date.now() - last < ALERT_INTERVAL_MINUTES * 60_000) return false;
  localClaims.set(key, Date.now());
  return true;
}

export async function notifyAiProblem(input: {
  db: Db;
  settings: SettingsRow;
  info?: AiProblemInfo;
}): Promise<void> {
  const tg = sender ?? botApi();
  const info = input.info ?? {};

  // 1) Admin: qisqa texnik belgi bilan (maxfiy ma'lumotsiz), ustozga EMAS.
  if (await claimAlert(input.db, "admin")) {
    const detail = sanitizeLogText(
      [
        info.errorType ?? "",
        info.provider ?? "",
        info.httpStatus ? `HTTP ${info.httpStatus}` : "",
        info.submissionId ? `#${info.submissionId}` : "",
      ].filter(Boolean).join(" · "),
      [],
      120,
    );
    const text = T.aiDownAdmin + (detail ? `\n\n<code>${detail}</code>` : "");
    for (const id of adminTgIds()) {
      try {
        await tg.sendMessage(id, text);
      } catch (error) {
        console.error(
          "AI admin signali yuborilmadi",
          id,
          error instanceof Error ? error.name : "xato",
        );
      }
    }
  }

  // 2) Ustozga faqat oddiy xabar (texnik tafsilot yo'q).
  if (await claimAlert(input.db, "staff")) {
    const chatId = input.settings.group_chat_id ? Number(input.settings.group_chat_id) : null;
    const threadId = input.settings.staff_thread_id ? Number(input.settings.staff_thread_id) : null;
    if (chatId) {
      try {
        await tg.sendMessage(chatId, T.aiDownStaff, { threadId });
      } catch (error) {
        console.error(
          "AI ustoz signali yuborilmadi",
          error instanceof Error ? error.name : "xato",
        );
      }
      return;
    }
    const staff = typeof (input.db as { staff?: () => Promise<{ tg_id: number; role?: string }[]> }).staff === "function"
      ? await input.db.staff()
      : [];
    for (const row of staff) {
      if (row.role === "admin") continue;
      try {
        await tg.sendMessage(Number(row.tg_id), T.aiDownStaff);
      } catch {
        // Ustoz botni bloklagan bo'lishi mumkin — jim o'tamiz.
      }
    }
  }
}
