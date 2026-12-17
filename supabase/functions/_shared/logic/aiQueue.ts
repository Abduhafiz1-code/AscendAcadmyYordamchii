/**
 * `pending_ai` javoblar navbati: ikkala AI provayder ham ishlamagan javoblar
 * worker orqali qayta baholanadi (2/5/10 daqiqadan keyin, ko'pi bilan 3 marta).
 *
 * - Kill switch o'chiq bo'lsa navbat to'xtaydi (urinish sanalmaydi).
 * - Bir tickda cheklangan sondagi javob (`ai.queue_batch_per_tick`) ishlanadi.
 * - Har bir javob atomik "ushlanadi" (claim) — ikki worker ikki marta baholamaydi.
 *
 * `regradeStored` `ctx.message` ga bog'lanmagan — shuning uchun worker uchun
 * minimal `AppContext` quriladi.
 */
import type { AppContext } from "../context.ts";
import { type Db, db } from "../db.ts";
import { regradeStored } from "../handlers/submissions.ts";
import { botApi } from "../telegram.ts";
import type { SettingsRow, SubmissionRow } from "../types.ts";
import { notifyAiProblem } from "./aiAlerts.ts";
import { getAiRuntime } from "./aiSettings.ts";

export function backgroundContext(database: Db, settings: SettingsRow): AppContext {
  return {
    tg: botApi(),
    db: database,
    settings,
    update: { update_id: 0 },
    sender: { id: 0, is_bot: true, first_name: "worker" },
    chatId: Number(settings.group_chat_id ?? 0),
    threadId: null,
    user: null,
    isGroup: false,
    isChannel: false,
    isTeacher: true,
    isAdmin: true,
    state: null,
    data: {},
  };
}

/** Navbatdagi, vaqti kelgan javoblarni qayta baholaydi. */
export async function processAiQueue(): Promise<{
  due: number;
  done: number;
  failed: number;
  paused?: boolean;
}> {
  const database = db();
  const settings = await database.getSettings();
  const runtime = await getAiRuntime(database, settings);
  if (!runtime.enabled) {
    // Kill switch: navbatga tegmaymiz, urinish sanalmaydi, pending_ai kutadi.
    await notifyAiProblem({
      db: database,
      settings,
      info: { errorType: "kill_switch" },
    }).catch(() => undefined);
    return { due: 0, done: 0, failed: 0, paused: true };
  }

  const ctx = backgroundContext(database, settings);
  const limit = Math.max(1, runtime.queueBatchPerTick);
  const due = await database.pendingAiSubmissions(new Date(), limit);

  let done = 0;
  let failed = 0;
  for (const item of due) {
    // Atomik claim: faqat bitta worker olishi mumkin.
    let claimed: SubmissionRow | null = item;
    if (typeof database.claimPendingAiSubmission === "function") {
      claimed = await database.claimPendingAiSubmission(item.id, new Date());
    }
    if (!claimed) continue;
    const fresh = typeof database.submissionById === "function"
      ? await database.submissionById(item.id)
      : claimed;
    if (!fresh || fresh.status !== "pending_ai") continue;
    try {
      await regradeStored(ctx, fresh);
      done += 1;
    } catch (error) {
      failed += 1;
      console.error(
        "AI navbatidagi javob qayta baholanmadi",
        item.id,
        error instanceof Error ? error.name : "xato",
      );
    }
  }
  return { due: due.length, done, failed };
}
