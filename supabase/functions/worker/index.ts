// Cron worker: muddat eslatmalari, o'tgan vazifalar, kunlik jarima va hisobotlar.
// Supabase Cron (pg_net) yoki tashqi cron tomonidan x-worker-secret bilan chaqiriladi.
import { db, type Db } from "../_shared/db.ts";
import { isStaffTopic } from "../_shared/logic/routing.ts";
import { mentionList, splitSubmitters } from "../_shared/logic/deadlineReport.ts";
import {
  effectiveState,
  returnedShouldBecomeMissed,
} from "../_shared/logic/workflow.ts";
import { env, workerSecret } from "../_shared/env.ts";
import { localDayKey, localMidnight, startOfWeek } from "../_shared/logic/period.ts";
import { aiConfig } from "../_shared/env.ts";
import { bonusTaskKeyboard } from "../_shared/ui.ts";
import { sendLeaderboardCard } from "../_shared/logic/leaderboardCard.ts";
import { esc, fmtDate, fmtPoints, truncate } from "../_shared/logic/format.ts";
import { jsonResponse } from "../_shared/runtime.ts";
import { botApi } from "../_shared/telegram.ts";
import { processAiQueue } from "../_shared/logic/aiQueue.ts";
import { drainOutbox } from "../_shared/logic/outbox.ts";
import { runWorkerTick, type WorkerDb } from "../_shared/logic/scheduler.ts";
import { setAiTelemetrySink } from "../_shared/logic/aiTelemetry.ts";
import { fill, T } from "../_shared/texts.ts";
import type { SettingsRow, TaskRow, UserRow } from "../_shared/types.ts";

type Action = "tick" | "daily" | "weekly" | "ai" | "all";

async function sendStaff(
  settings: SettingsRow,
  text: string,
  dedupeBase?: string,
): Promise<void> {
  const database = db();
  const nowIso = new Date().toISOString();
  if (settings.group_chat_id && settings.staff_thread_id) {
    const queued = await database.enqueueOutbox({
      chat_id: Number(settings.group_chat_id),
      thread_id: Number(settings.staff_thread_id),
      kind: "staff_report",
      text,
      dedupe_key: dedupeBase ? `${dedupeBase}:${Number(settings.group_chat_id)}:all:staff` : null,
      scheduled_at: nowIso,
    }).catch(() => false);
    if (queued) return;
  }
  for (const staff of await database.staff()) {
    await database.enqueueOutbox({
      chat_id: Number(staff.tg_id),
      kind: "staff_report",
      text,
      dedupe_key: dedupeBase ? `${dedupeBase}:${Number(staff.tg_id)}:${staff.id}:dm` : null,
      scheduled_at: nowIso,
    }).catch(() => undefined);
  }
}

async function notifyStudent(
  settings: SettingsRow,
  student: UserRow,
  text: string,
): Promise<void> {
  const tg = botApi();
  try {
    await tg.sendMessage(Number(student.tg_id), text);
    return;
  } catch (error) {
    console.error("student DM yuborilmadi", student.id, error);
  }
  if (settings.group_chat_id && student.topic_thread_id) {
    try {
      await tg.sendMessage(Number(settings.group_chat_id), text, {
        threadId: Number(student.topic_thread_id),
      });
    } catch (error) {
      console.error("student topic xabari yuborilmadi", error);
    }
  }
}

// ------------------------------------------------------------------------- tick
/** Guruhdagi faol o'quvchilar (muddat eslatmasi va hisoboti uchun). */
async function activeStudentsOf(database: Db, chatId: number | null): Promise<UserRow[]> {
  if (!chatId) return [];
  const members = await database.membersOfChat(chatId);
  const adminIds = typeof database.adminStudentIds === "function"
    ? await database.adminStudentIds(chatId)
    : new Set<number>();
  return members.filter((row) =>
    row.status === "active" && (row.role === "student" || adminIds.has(Number(row.id)))
  );
}

/**
 * Muddat tugagach topshirmaganlar ro'yxatini faqat vazifani bergan ustozga yuboradi.
 * Ustozga shaxsiy xabar ketmasa (bot bilan chat boshlanmagan) — o'sha guruhning
 * «Ustozlar» bo'limiga (yoki vazifa bo'limiga) yuboriladi. Boshqa guruhga hech narsa ketmaydi.
 */
async function reportDeadline(database: Db, task: TaskRow, chatId: number | null): Promise<void> {
  const students = await activeStudentsOf(database, chatId);
  const submitted = await database.submittedUserIds(task.id);
  const { done, missing } = splitSubmitters(students, submitted);
  const group = (chatId ? await database.chatTitle(chatId) : null) ?? "guruh";
  const title = esc(truncate(task.title ?? task.prompt, 70));
  const text = missing.length === 0
    ? fill(T.deadlineReportAll, {
      title,
      group: esc(group),
      submitted: done.length,
      total: students.length,
    })
    : fill(T.deadlineReport, {
      title,
      group: esc(group),
      submitted: done.length,
      total: students.length,
      missing: missing.length,
      names: mentionList(missing),
    });

  const creator = task.created_by ? await database.userById(task.created_by) : null;
  if (creator) {
    try {
      await botApi().sendMessage(Number(creator.tg_id), text);
      return;
    } catch (error) {
      console.error("muddat hisoboti ustozga ketmadi", creator.id, error);
    }
  }
  if (!chatId) return;
  try {
    const topics = await database.topicsOfChat(chatId);
    const staff = topics.find((topic) => isStaffTopic(topic.name));
    await botApi().sendMessage(chatId, text, {
      threadId: staff ? staff.thread_id : task.thread_id ?? undefined,
    });
  } catch (error) {
    console.error("muddat hisoboti guruhga ketmadi", task.id, error);
  }
}

async function tick(settings: SettingsRow): Promise<Record<string, number>> {
  const database = db();
  const now = new Date();
  // Eslatma muddat tugashiga `reminder_hours_before` soat qolganda (standart 1 soat).
  const hoursBefore = Math.max(1, Number(settings.reminder_hours_before ?? 1));
  const soon = new Date(now.getTime() + hoursBefore * 3_600_000);

  const upcoming = await database.tasksDueBetween(now, soon);
  let reminded = 0;
  for (const task of upcoming) {
    const chatId = task.chat_id ? Number(task.chat_id) : null;
    const students = await activeStudentsOf(database, chatId);
    const submitted = await database.submittedUserIds(task.id);
    const { missing } = splitSubmitters(students, submitted);
    const hours = Math.max(
      1,
      Math.round((new Date(task.due_at ?? now).getTime() - now.getTime()) / 3_600_000),
    );

    if (task.kind === "personal" && task.assigned_user_id) {
      const student = await database.userById(task.assigned_user_id);
      if (student && !submitted.has(Number(student.id))) {
        await notifyStudent(settings, student, fill(T.dueReminder, {
          title: esc(truncate(task.title ?? task.prompt, 50)),
          hours,
        }));
        reminded += 1;
      }
    } else if (chatId && missing.length > 0) {
      // Faqat hali topshirmaganlar belgilanadi; vazifa nomi va muddati aniq yoziladi.
      try {
        await botApi().sendMessage(chatId, fill(T.dueReminderGroup, {
          title: esc(truncate(task.title ?? task.prompt, 50)),
          hours,
          count: missing.length,
          names: mentionList(missing),
        }), { threadId: task.thread_id ?? undefined });
        reminded += 1;
      } catch (error) {
        console.error("guruh eslatmasi yuborilmadi", task.id, error);
      }
    }
    await database.updateTask(task.id, { reminded_at: now.toISOString() });
  }

  const overdue = await database.tasksDueBefore(now);
  let missed = 0;
  let reported = 0;
  for (const task of overdue) {
    if (task.kind === "personal" && task.assigned_user_id) {
      const excused = typeof database.isExcused === "function"
        ? await database.isExcused(task.id, task.assigned_user_id)
        : false;
      if (!excused && !(await database.hasMissedSubmission(task.id, task.assigned_user_id))) {
        await database.createSubmission({
          task_id: task.id,
          user_id: task.assigned_user_id,
          chat_id: task.chat_id,
          thread_id: task.thread_id,
          content_type: "text",
          text_content: "Muddat o'tdi — javob yuborilmadi",
          status: "missed",
          state: "bajarilmadi",
          submitted_at: now.toISOString(),
          is_late: true,
        });
        missed += 1;
      }
    }
    // Hisobot bir marta: `reported_at` belgisi takror yuborishning oldini oladi.
    if (!task.reported_at) {
      await reportDeadline(database, task, task.chat_id ? Number(task.chat_id) : null);
      await database.updateTask(task.id, {
        reported_at: now.toISOString(),
        status: "closed",
      });
      reported += 1;
    } else {
      await database.updateTask(task.id, { status: "closed" });
    }
  }

  // Qaytarilgan (qayta topshirishga ochiq) javob muddati o'tgach "bajarilmadi" bo'ladi.
  let returnedMissed = 0;
  const returned = typeof database.returnedSubmissions === "function"
    ? await database.returnedSubmissions()
    : [];
  for (const sub of returned) {
    const task = await database.taskById(sub.task_id);
    if (!task || task.status === "deleted") continue;
    const rows = typeof database.submissionsForTaskUser === "function"
      ? await database.submissionsForTaskUser(task.id, sub.user_id)
      : [];
    const laterAccepted = rows.some((row) => {
      if (row.id === sub.id) return false;
      const state = effectiveState(row);
      return state === "topshirildi" || state === "tekshirildi" || state === "kechikdi" ||
        state === "uzrli";
    });
    if (
      !returnedShouldBecomeMissed({
        submission: sub,
        taskDueAt: task.due_at,
        now,
        laterAcceptedExists: laterAccepted,
      })
    ) continue;
    await database.updateSubmission(sub.id, { status: "missed", state: "bajarilmadi" });
    returnedMissed += 1;
  }

  await database.cleanup(new Date(now.getTime() - 7 * 86_400_000));
  return { reminded, missed, reported, returnedMissed };
}

// ------------------------------------------------------------------------ daily
function summarizeTop(
  events: { user_id: number; kind: string; points: number }[],
  students: UserRow[],
): string {
  const names = new Map(students.map((student) => [student.id, student.full_name ?? "O'quvchi"]));
  const totals = new Map<number, number>();
  for (const event of events) {
    if (event.kind === "penalty") continue;
    totals.set(event.user_id, (totals.get(event.user_id) ?? 0) + Number(event.points));
  }
  const rows = [...totals.entries()]
    .filter(([, points]) => points > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  if (rows.length === 0) return "—";
  return rows.map(([userId, points], index) =>
    `${index + 1}. ${esc(names.get(userId) ?? "O'quvchi")} — <b>${fmtPoints(points)}</b> ball`
  ).join("\n");
}

async function daily(settings: SettingsRow): Promise<Record<string, number | string>> {
  const database = db();
  const now = new Date();
  const dayStart = new Date(localMidnight(now, settings.tz).getTime() - 86_400_000);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const day = localDayKey(dayStart, settings.tz);

  const penalties = await database.applyDailyPenalties(day);
  const students = await database.activeStudents();
  const [submissions, events] = await Promise.all([
    database.daySubmissions(dayStart, dayEnd),
    database.pointEventsForDay(day),
  ]);
  const active = new Set(submissions.map((row) => row.user_id)).size;
  const penaltyCount = events.filter((event) => event.kind === "penalty").length;

  const report = fill(T.dailyReport, {
    date: day,
    submissions: submissions.length,
    active,
    total: students.length,
    penalties: penaltyCount,
    top: summarizeTop(events, students),
  });
  await sendStaff(settings, report, `daily_report:${day}`);

  // Bugun topshirganlarga: "erta tugatdingiz — qo'shimcha vazifa oling".
  let nudged = 0;
  if (settings.ai_enabled && aiConfig(settings.ai_model)) {
    const submitted = new Set(submissions.map((row) => row.user_id));
    for (const student of students) {
      if (!submitted.has(student.id) || !student.dm_open) continue;
      const queued = await database.enqueueOutbox({
        chat_id: Number(student.tg_id),
        kind: "bonus_nudge",
        text: T.bonusNudge,
        reply_markup: bonusTaskKeyboard() as unknown as Record<string, unknown>,
        dedupe_key: `bonus_nudge:${Number(student.tg_id)}:${day}:${student.id}:dm`,
      }).catch(() => false);
      if (queued) nudged += 1;
    }
  }

  return { day, penalties, submissions: submissions.length, active, nudged };
}

// ----------------------------------------------------------------------- weekly
async function weekly(settings: SettingsRow): Promise<Record<string, number>> {
  const database = db();
  const tg = botApi();
  const since = startOfWeek(new Date(), settings.tz);
  const rows = (await database.leaderboard(since)).filter((row) => Number(row.points) > 0);
  if (rows.length === 0) return { rows: 0, sent: 0 };

  const range = `${fmtDate(since.toISOString(), settings.tz)} – ${fmtDate(new Date().toISOString(), settings.tz)}`;
  const caption = fill(T.weeklyCaption, { range });
  const options = { period: "week" as const, caption, subtitle: range };

  // Reyting bo'limlari (/bolim → 🏆 Reyting); yo'q bo'lsa guruhning umumiy (General) oqimi.
  const targets: { chatId: number; threadId: number | null }[] = [];
  if (settings.group_chat_id) {
    const chatId = Number(settings.group_chat_id);
    const topics = await database.announceTopics(chatId);
    if (topics.length > 0) {
      for (const topic of topics) targets.push({ chatId, threadId: topic.thread_id || null });
    } else {
      targets.push({ chatId, threadId: null });
    }
  }

  let sent = 0;
  for (const target of targets) {
    try {
      await sendLeaderboardCard(tg, target.chatId, rows, { ...options, threadId: target.threadId });
      sent += 1;
    } catch (error) {
      console.error("haftalik reyting yuborilmadi", target, error);
    }
  }
  if (sent === 0) {
    await sendStaff(settings, fill(T.weeklyReport, { top: rows.slice(0, 10).map((row) =>
      `${row.place}. ${esc(row.full_name)} — <b>${fmtPoints(row.points)}</b>`).join("\n") }));
  }
  return { rows: rows.length, sent };
}

// --------------------------------------------------------------------------- run
export async function runAction(action: Action): Promise<Record<string, unknown>> {
  const database = db();
  setAiTelemetrySink({
    insertAiCheck: (record) => database.insertAiCheck(record as unknown as Record<string, unknown>),
    insertAiUsage: (record) => database.insertAiUsage(record as unknown as Record<string, unknown>),
    insertErrorLog: (record) => database.insertErrorLog(record as unknown as Record<string, unknown>),
  });
  const settings = await database.getSettings();
  const result: Record<string, unknown> = { action };
  if (action === "tick" || action === "all") {
    // Rejalashtiruvchi + worker lease (ikki cron ustma-ust ishlasa bittasi o'tkazib yuboradi).
    result.tick = await runWorkerTick(database as unknown as WorkerDb, {
      owner: crypto.randomUUID(),
      publicBase: env("WEB_PUBLIC_URL") ?? "",
    });
    // Outbox navbati: cheklangan sondagi xabarlar, per-chat/global tezlik bilan.
    try {
      const botSettings = await database.getBotSettings(["outbox"]).catch(
        () => ({} as Record<string, Record<string, unknown> | null>),
      );
      const ob = (botSettings.outbox ?? {}) as Record<string, unknown>;
      const workerId = `worker-${crypto.randomUUID().slice(0, 8)}`;
      result.outbox = await drainOutbox({
        batchPerTick: Number(ob.batch_per_tick ?? 10),
        perChatPerMin: Number(ob.per_chat_per_min ?? 20),
        globalPerSec: Number(ob.global_per_sec ?? 25),
        maxAttempts: Number(ob.max_attempts ?? 5),
        workerId,
        claim: (limit, perChat, globalPerSec) =>
          database.claimOutbox(limit, perChat, globalPerSec, workerId),
        markSent: (id, messageId) => database.markOutboxSent(id, messageId),
        markFailed: (id, reason) => database.markOutboxFailed(id, reason),
        reschedule: (id, at, reason) => database.rescheduleOutbox(id, at, reason),
        logError: (input) =>
          database.insertErrorLog({
            source: "outbox",
            level: "error",
            message: input.message,
            detail: input.detail,
          }),
        send: (chatId, text, opts) => botApi().sendMessage(chatId, text, opts),
      });
    } catch (error) {
      console.error("outbox navbati xatosi", error);
    }
  }
  // 4.5) Ikkala AI ham ishlamagan javoblar navbati — qayta baholash.
  if (action === "tick" || action === "ai" || action === "all") {
    try {
      result.ai = await processAiQueue();
    } catch (error) {
      console.error("AI navbati xatosi", error);
      result.ai = { error: error instanceof Error ? error.message : "unknown" };
    }
  }
  if (action === "daily" || action === "all") result.daily = await daily(settings);
  if (action === "weekly" || action === "all") result.weekly = await weekly(settings);
  return result;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "GET") return jsonResponse({ ok: true, service: "ascend-academy-worker" });
  if (req.method !== "POST") return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);

  const secret = workerSecret();
  if (secret) {
    if (req.headers.get("x-worker-secret") !== secret) {
      return jsonResponse({ ok: false, error: "unauthorized" }, 401);
    }
  } else {
    const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
    if (!serviceKey || req.headers.get("authorization") !== `Bearer ${serviceKey}`) {
      return jsonResponse({ ok: false, error: "worker_secret_required" }, 401);
    }
  }

  let body: { action?: string } = {};
  try {
    body = await req.json() as { action?: string };
  } catch {
    body = {};
  }
  const action = body.action === "daily" || body.action === "weekly" ||
      body.action === "ai" || body.action === "all"
    ? body.action
    : "tick";

  try {
    const result = await runAction(action);
    return jsonResponse({ ok: true, result });
  } catch (error) {
    console.error("worker xatosi", error);
    return jsonResponse({
      ok: false,
      error: error instanceof Error ? error.message : "unknown",
    }, 500);
  }
});
