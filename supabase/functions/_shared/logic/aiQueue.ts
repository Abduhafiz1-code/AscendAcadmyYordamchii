/**
 * `pending_ai` javoblar navbati: ikkala AI provayder ham ishlamagan javoblar
 * worker orqali qayta baholanadi (2/5/10 daqiqadan keyin, ko'pi bilan 3 marta).
 *
 * `regradeStored` `ctx.message` ga bog'lanmagan — shuning uchun worker uchun
 * minimal `AppContext` quriladi.
 */
import type { AppContext } from "../context.ts";
import { type Db, db } from "../db.ts";
import { regradeStored } from "../handlers/submissions.ts";
import { botApi } from "../telegram.ts";
import type { SettingsRow } from "../types.ts";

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
export async function processAiQueue(): Promise<{ due: number; done: number; failed: number }> {
  const database = db();
  const settings = await database.getSettings();
  const ctx = backgroundContext(database, settings);
  const due = await database.pendingAiSubmissions(new Date());

  let done = 0;
  let failed = 0;
  for (const submission of due) {
    try {
      await regradeStored(ctx, submission);
      done += 1;
    } catch (error) {
      failed += 1;
      console.error(
        "AI navbatidagi javob qayta baholanmadi",
        submission.id,
        error instanceof Error ? error.message : error,
      );
    }
  }
  return { due: due.length, done, failed };
}
