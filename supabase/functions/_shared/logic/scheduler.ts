/**
 * Rejalashtiruvchi (worker) mantiqi: eslatmalar, muddat o'tishi, reyting e'lonlari,
 * eski excerpt tozalash va worker lease (qulf).
 *
 * Barcha vaqt hisoblari Asia/Tashkent (settings.tz) bo'yicha: Toshkentda DST yo'q,
 * lekin yarim tun chegarasi testda tekshiriladi.
 *
 * Xabarlar to'g'ridan-to'g'ri yuborilmaydi — outbox navbatiga qo'yiladi (dedupe_key
 * bilan). Quiet hours faqat reminder / overdue / missed_task ga ta'sir qiladi;
 * reyting e'loni, yangi vazifa va ustoz buyruqlari quiet hours'ga bog'lanmagan.
 */
import { esc, fmtDateTime, truncate } from "./format.ts";
import { localDayKey, zonedParts } from "./period.ts";
import {
  type TemplateKey,
  type TemplateRowLike,
  loadTemplateRows,
  resolveTemplate,
  templateText,
} from "./templates.ts";
import { outboxDedupeKey, type OutboxInput } from "./outbox.ts";
import type { LeaderboardRow, SettingsRow, SubmissionRow, TaskRow, UserRow } from "../types.ts";

// ------------------------------------------------------------------ quiet hours
export interface QuietHours {
  enabled: boolean;
  start: string;
  end: string;
  tz: string;
}

export const DEFAULT_QUIET_HOURS: QuietHours = {
  enabled: true,
  start: "22:00",
  end: "07:00",
  tz: "Asia/Tashkent",
};

function parseHhMm(value: unknown, fallback: string): string {
  const raw = String(value ?? "").trim();
  const match = raw.match(/^([01]\d|2[0-3]):([0-5]\d)/);
  return match ? `${match[1]}:${match[2]}` : fallback;
}

export function parseQuietHours(value: unknown): QuietHours {
  const row = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return {
    enabled: row.enabled !== false,
    start: parseHhMm(row.start, DEFAULT_QUIET_HOURS.start),
    end: parseHhMm(row.end, DEFAULT_QUIET_HOURS.end),
    tz: typeof row.tz === "string" && row.tz.trim() ? row.tz : DEFAULT_QUIET_HOURS.tz,
  };
}

function hhMmMinutes(value: string): number {
  const [h, m] = value.split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function tzOffsetMs(date: Date, tz: string): number {
  const p = zonedParts(date, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

function localWallToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  tz: string,
): Date {
  const guess = new Date(Date.UTC(year, month - 1, day, hour, minute));
  const offset = tzOffsetMs(guess, tz);
  return new Date(guess.getTime() - offset);
}

/** `now` quiet hours ichidami (tun soatlari). */
export function isQuietAt(now: Date, quiet: QuietHours): boolean {
  if (!quiet.enabled) return false;
  const start = hhMmMinutes(quiet.start);
  const end = hhMmMinutes(quiet.end);
  if (start === end) return false;
  const p = zonedParts(now, quiet.tz);
  const current = p.hour * 60 + p.minute;
  return start < end
    ? current >= start && current < end
    : current >= start || current < end;
}

/**
 * Quiet hours tugash vaqti (mahalliy vaqt bo'yicha `end`). Quiet emas bo'lsa null.
 * Yarim tunni to'g'ri kesib o'tadi (22:00–07:00: 23:30 → ertasi 07:00, 06:30 → bugun 07:00).
 */
export function quietEndsAt(now: Date, quiet: QuietHours): Date | null {
  if (!isQuietAt(now, quiet)) return null;
  const p = zonedParts(now, quiet.tz);
  const curMin = p.hour * 60 + p.minute;
  const startMin = hhMmMinutes(quiet.start);
  const endMin = hhMmMinutes(quiet.end);
  let dayShift = 0;
  if (startMin > endMin) {
    // Kechki boshlanish: hozir yarim tundan keyin bo'lsa (cur < end), tugash bugun.
    dayShift = curMin >= startMin ? 1 : 0;
  }
  const endHour = Math.floor(endMin / 60);
  const endMinute = endMin % 60;
  return localWallToUtc(p.year, p.month, p.day + dayShift, endHour, endMinute, quiet.tz);
}

/** Quiet hours ichida bo'lsa keyingi ruxsat etilgan vaqt + stagger (hammasi bir daqiqada emas). */
export function deferForQuiet(
  now: Date,
  quiet: QuietHours,
  staggerIndex = 0,
): Date {
  const ends = quietEndsAt(now, quiet);
  if (!ends) return now;
  return new Date(ends.getTime() + Math.max(0, staggerIndex) * 5000);
}

// ------------------------------------------------------------- missing ro'yxati
/**
 * "Vazifa qilmaganlar" uchun haqiqiy nomzodlar:
 * - faol o'quvchi (student) — kiradi;
 * - admin — faqat `admin_student` + `rating_included=true` bo'lsa kiradi;
 * - ustoz (teacher) — hech qachon kirmaydi;
 * - javob bergan yoki uzrli — kirmaydi.
 */
export function filterMissingStudents(
  students: UserRow[],
  submittedIds: Set<number>,
  excusedIds: Set<number>,
  adminIncludedIds: Set<number>,
): UserRow[] {
  return students.filter((student) => {
    if (student.status !== "active") return false;
    const id = Number(student.id);
    if (submittedIds.has(id) || excusedIds.has(id)) return false;
    if (student.role === "teacher") return false;
    if (student.role === "student") return true;
    if (student.role === "admin") return adminIncludedIds.has(id);
    return false;
  });
}

/** Mention spam bo'lmasin: uzun ro'yxat qisqartiriladi, ko'pi bilan `limit` ism. */
export function plainNameList(students: UserRow[], limit = 10): string {
  const names = students.slice(0, limit).map((student) =>
    truncate(student.full_name ?? "O'quvchi", 28)
  );
  if (students.length > limit) names.push(`+${students.length - limit}`);
  return names.join(", ");
}

// --------------------------------------------------------------- worker deps
export interface ScheduledAnnouncement {
  id: number;
  public_token: string;
  title: string;
  period_kind: string;
  group_id: number | null;
  status: string;
  publish_at: string | null;
  published_at: string | null;
  announced_at: string | null;
}

export interface CreateSubmissionLike {
  task_id: number;
  user_id: number;
  chat_id?: number | null;
  thread_id?: number | null;
  content_type: string;
  text_content?: string;
  status: string;
  state: string;
  submitted_at?: string;
  is_late?: boolean;
}

export interface WorkerDb {
  getSettings(): Promise<SettingsRow>;
  getBotSettings(keys: string[]): Promise<Record<string, Record<string, unknown> | null>>;
  acquireLease(name: string, owner: string, ttlSeconds: number): Promise<boolean>;
  releaseLease(name: string, owner: string): Promise<void>;
  templateRows?(chatId: number | null): Promise<TemplateRowLike[]>;
  enqueueOutbox(input: OutboxInput): Promise<boolean>;
  tasksDueBetween(from: Date, to: Date): Promise<TaskRow[]>;
  tasksDueBefore(now: Date): Promise<TaskRow[]>;
  eligibleStudents(chatId: number): Promise<UserRow[]>;
  adminIncludedIds(chatId: number): Promise<Set<number>>;
  submittedUserIds(taskId: number): Promise<Set<number>>;
  isExcused(taskId: number, userId: number): Promise<boolean>;
  hasMissedSubmission(taskId: number, userId: number): Promise<boolean>;
  createSubmission(input: CreateSubmissionLike): Promise<unknown>;
  updateTask(id: number, patch: Record<string, unknown>): Promise<void>;
  returnedSubmissions(): Promise<SubmissionRow[]>;
  taskById(id: number): Promise<TaskRow | null>;
  submissionsForTaskUser(taskId: number, userId: number): Promise<SubmissionRow[]>;
  updateSubmission(id: number, patch: Record<string, unknown>): Promise<void>;
  cleanup(before: Date): Promise<void>;
  chatTitle(chatId: number): Promise<string | null>;
  userById(id: number): Promise<UserRow | null>;
  topicsOfChat?(chatId: number): Promise<{ name: string | null; thread_id: number }[]>;
  scheduledAnnouncements(now: Date): Promise<ScheduledAnnouncement[]>;
  claimAnnouncement(id: number, nowIso: string): Promise<boolean>;
  groupById(id: number): Promise<{ id: number; title: string; chat_id: number | null } | null>;
  linkedChats(): Promise<{ chat_id: number; title: string | null }[]>;
  leaderboard(since: Date | null, groupName: string | null): Promise<LeaderboardRow[]>;
  snapshotCount(announcementId: number): Promise<number>;
  insertRatingSnapshots(rows: Record<string, unknown>[]): Promise<void>;
  updateAnnouncement(id: number, patch: Record<string, unknown>): Promise<void>;
  purgeModerationExcerpts(before: Date): Promise<number>;
}

export interface WorkerOptions {
  now?: Date;
  owner?: string;
  leaseName?: string;
  leaseTtlSeconds?: number;
  publicBase?: string;
}

export interface WorkerResult {
  skipped?: boolean;
  reminders: number;
  missed: number;
  reported: number;
  returnedMissed: number;
  ratingsPublished: number;
  excerptsPurged: number;
}

const LEASE_NAME = "worker:tick";

/** Bir tick: lease oladi, ishni bajaradi, qulfni bo'shatadi. Ikkinchi worker o'tkazib yuboradi. */
export async function runWorkerTick(
  db: WorkerDb,
  options: WorkerOptions = {},
): Promise<WorkerResult> {
  const now = options.now ?? new Date();
  const owner = options.owner ?? "worker";
  const leaseName = options.leaseName ?? LEASE_NAME;
  const acquired = await db.acquireLease(leaseName, owner, options.leaseTtlSeconds ?? 240);
  if (!acquired) {
    return {
      skipped: true,
      reminders: 0,
      missed: 0,
      reported: 0,
      returnedMissed: 0,
      ratingsPublished: 0,
      excerptsPurged: 0,
    };
  }
  try {
    return await runTickWork(db, now, options);
  } finally {
    await db.releaseLease(leaseName, owner).catch(() => undefined);
  }
}

async function addOutbox(
  db: WorkerDb,
  input: OutboxInput,
): Promise<boolean> {
  try {
    return await db.enqueueOutbox(input);
  } catch (error) {
    console.error("outbox navbatiga qo'yilmadi", input.kind, error);
    return false;
  }
}

async function runTickWork(
  db: WorkerDb,
  now: Date,
  options: WorkerOptions,
): Promise<WorkerResult> {
  const settings = await db.getSettings();
  const tz = settings.tz || "Asia/Tashkent";
  const botSettings = await db.getBotSettings(["quiet_hours", "moderation"]).catch(
    () => ({} as Record<string, Record<string, unknown> | null>),
  );
  const quiet = parseQuietHours(botSettings.quiet_hours);
  const moderation = (botSettings.moderation ?? {}) as Record<string, unknown>;
  const retentionDays = Math.max(1, Number(moderation.excerpt_retention_days ?? 30) || 30);
  const dayKey = localDayKey(now, tz);

  const result: WorkerResult = {
    reminders: 0,
    missed: 0,
    reported: 0,
    returnedMissed: 0,
    ratingsPublished: 0,
    excerptsPurged: 0,
  };

  let stagger = 0;
  const schedule = (urgent: boolean): string => {
    if (urgent) return now.toISOString();
    const at = deferForQuiet(now, quiet, stagger);
    if (at.getTime() > now.getTime()) stagger += 1;
    return at.toISOString();
  };

  // ------------------------------------------------------------ 1) eslatmalar
  const hoursBefore = Math.max(1, Number(settings.reminder_hours_before ?? 1));
  const soon = new Date(now.getTime() + hoursBefore * 3_600_000);
  const upcoming = await db.tasksDueBetween(now, soon);
  for (const task of upcoming) {
    if (!task.due_at) continue;
    const chatId = task.chat_id ? Number(task.chat_id) : null;
    const dueMs = new Date(task.due_at).getTime();
    if (!Number.isFinite(dueMs)) continue;
    const rows = await loadTemplateRows(db, chatId);
    const template = resolveTemplate(rows, "reminder", chatId);
    if (!template.enabled) continue;
    if (template.send_time) {
      const p = zonedParts(now, tz);
      if (p.hour * 60 + p.minute < hhMmMinutes(template.send_time)) continue;
    }
    const windowStart = dueMs - hoursBefore * 3_600_000;
    const intervalMs = template.repeat_interval_minutes * 60_000;
    let slot = 1;
    if (intervalMs > 0 && template.repeat_count > 1) {
      const elapsed = now.getTime() - windowStart;
      if (elapsed < 0) continue;
      slot = Math.floor(elapsed / intervalMs) + 1;
      if (slot > template.repeat_count) continue;
    }
    const slotTime = windowStart + (slot - 1) * intervalMs;
    if (now.getTime() < slotTime) continue;

    const hours = Math.max(1, Math.round((dueMs - now.getTime()) / 3_600_000));
    const title = truncate(task.title ?? task.prompt, 60);
    const groupTitle = chatId ? ((await db.chatTitle(chatId)) ?? settings.group_title ?? "guruh") : "guruh";
    const values = {
      vazifa: title,
      muddat: `${hours} soat`,
      guruh: groupTitle,
      hours,
    };

    if (task.kind === "personal" && task.assigned_user_id) {
      const student = await db.userById(task.assigned_user_id);
      if (!student) continue;
      const submitted = await db.submittedUserIds(task.id);
      if (submitted.has(Number(student.id))) continue;
      if (await db.isExcused(task.id, student.id)) continue;
      const rendered = templateText(rows, "reminder", chatId, {
        ...values,
        ism: student.full_name ?? "O'quvchi",
        name: student.full_name ?? "O'quvchi",
      });
      if (!rendered.enabled) continue;
      const key = outboxDedupeKey("reminder", chatId ?? Number(student.tg_id), task.id, student.id, slot);
      const queued = await addOutbox(db, {
        chat_id: Number(student.tg_id),
        kind: "reminder",
        text: rendered.text,
        dedupe_key: key,
        scheduled_at: schedule(false),
      });
      if (queued) {
        result.reminders += 1;
        await db.updateTask(task.id, { reminded_at: now.toISOString() });
      }
      continue;
    }

    if (!chatId) continue;
    const students = await db.eligibleStudents(chatId);
    const submitted = await db.submittedUserIds(task.id);
    const adminIncluded = await db.adminIncludedIds(chatId);
    const excused = new Set<number>();
    for (const student of students) {
      if (submitted.has(Number(student.id))) continue;
      if (await db.isExcused(task.id, student.id)) excused.add(Number(student.id));
    }
    const missing = filterMissingStudents(students, submitted, excused, adminIncluded);
    if (missing.length === 0) continue;
    const names = plainNameList(missing);
    const rendered = templateText(rows, "reminder", chatId, {
      ...values,
      names,
      ism: names,
      count: missing.length,
    });
    if (!rendered.enabled) continue;
    const key = outboxDedupeKey("reminder", chatId, task.id, "all", slot);
    const queued = await addOutbox(db, {
      chat_id: chatId,
      thread_id: task.thread_id ?? null,
      kind: "reminder",
      text: rendered.text,
      dedupe_key: key,
      scheduled_at: schedule(false),
    });
    if (queued) {
      result.reminders += 1;
      await db.updateTask(task.id, { reminded_at: now.toISOString() });
    }
  }

  // ------------------------------------------------------ 2) muddat o'tishi
  const overdue = await db.tasksDueBefore(now);
  for (const task of overdue) {
    if (!task.due_at) continue; // muddatsiz vazifaga TEGMA
    const chatId = task.chat_id ? Number(task.chat_id) : null;
    const groupTitle = chatId ? ((await db.chatTitle(chatId)) ?? settings.group_title ?? "guruh") : "guruh";
    const title = truncate(task.title ?? task.prompt, 70);
    const dueText = fmtDateTime(task.due_at, tz);

    if (task.kind === "personal" && task.assigned_user_id) {
      const excused = await db.isExcused(task.id, task.assigned_user_id);
      if (!excused && !(await db.hasMissedSubmission(task.id, task.assigned_user_id))) {
        await db.createSubmission({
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
        result.missed += 1;
      }
    } else if (chatId && task.kind !== "optional" && task.kind !== "bot") {
      // allow_late=true bo'lsa kechikishga ruxsat saqlanadi (3a qarori): bajarilmadi qo'yilmaydi.
      if (task.allow_late !== true) {
        const students = await db.eligibleStudents(chatId);
        const submitted = await db.submittedUserIds(task.id);
        const adminIncluded = await db.adminIncludedIds(chatId);
        const excused = new Set<number>();
        for (const student of students) {
          if (submitted.has(Number(student.id))) continue;
          if (await db.isExcused(task.id, student.id)) excused.add(Number(student.id));
        }
        const missing = filterMissingStudents(students, submitted, excused, adminIncluded);
        for (const student of missing) {
          if (await db.hasMissedSubmission(task.id, student.id)) continue;
          await db.createSubmission({
            task_id: task.id,
            user_id: student.id,
            chat_id: task.chat_id,
            thread_id: task.thread_id,
            content_type: "text",
            text_content: "Muddat o'tdi — javob yuborilmadi",
            status: "missed",
            state: "bajarilmadi",
            submitted_at: now.toISOString(),
            is_late: true,
          });
          result.missed += 1;
          if (student.dm_open) {
            const rows = await loadTemplateRows(db, chatId);
            const rendered = templateText(rows, "missed_task", chatId, {
              ism: student.full_name ?? "O'quvchi",
              name: student.full_name ?? "O'quvchi",
              vazifa: title,
              title,
              guruh: groupTitle,
              group: groupTitle,
              muddat: dueText,
              due: dueText,
            });
            if (rendered.enabled) {
              await addOutbox(db, {
                chat_id: Number(student.tg_id),
                kind: "missed_task",
                text: rendered.text,
                dedupe_key: outboxDedupeKey("missed_task", chatId, task.id, student.id, dayKey),
                scheduled_at: schedule(false),
              });
            }
          }
        }
      }
    }

    // Ustozga muddat hisoboti — bir marta (`reported_at`), outbox orqali.
    if (!task.reported_at) {
      let text = "";
      if (chatId) {
        const students = await db.eligibleStudents(chatId);
        const submitted = await db.submittedUserIds(task.id);
        const adminIncluded = await db.adminIncludedIds(chatId);
        const excused = new Set<number>();
        for (const student of students) {
          if (submitted.has(Number(student.id))) continue;
          if (await db.isExcused(task.id, student.id)) excused.add(Number(student.id));
        }
        const missing = filterMissingStudents(students, submitted, excused, adminIncluded);
        const rows = await loadTemplateRows(db, chatId);
        const rendered = templateText(rows, "overdue", chatId, {
          vazifa: title,
          title,
          guruh: groupTitle,
          group: groupTitle,
          muddat: dueText,
          due: dueText,
          names: missing.length ? plainNameList(missing) : "—",
          ism: missing.length ? plainNameList(missing) : "—",
          count: missing.length,
          submitted: students.length - missing.length,
          total: students.length,
        });
        text = rendered.enabled ? rendered.text : "";
      } else {
        text = `⌛ <b>Muddat tugadi</b>\n\n📝 ${esc(title)}\n\nO'quvchi javob yubormadi.`;
      }

      const creator = task.created_by ? await db.userById(task.created_by) : null;
      if (text) {
        const key = outboxDedupeKey("overdue", chatId ?? creator?.id ?? task.id, task.id, "all", dayKey);
        if (creator) {
          await addOutbox(db, {
            chat_id: Number(creator.tg_id),
            kind: "overdue",
            text,
            dedupe_key: key,
            scheduled_at: schedule(false),
          });
        } else if (chatId) {
          const staffTopic = typeof db.topicsOfChat === "function"
            ? (await db.topicsOfChat(chatId)).find((topic) =>
              /ustoz|staff/i.test(topic.name ?? "")
            )
            : undefined;
          await addOutbox(db, {
            chat_id: chatId,
            thread_id: staffTopic?.thread_id ?? task.thread_id ?? null,
            kind: "overdue",
            text,
            dedupe_key: key,
            scheduled_at: schedule(false),
          });
        }
      }
      await db.updateTask(task.id, { reported_at: now.toISOString(), status: "closed" });
      result.reported += 1;
    } else {
      await db.updateTask(task.id, { status: "closed" });
    }
  }

  // Qaytarilgan javob muddati o'tgach "bajarilmadi".
  const returned = await db.returnedSubmissions();
  for (const sub of returned) {
    const task = await db.taskById(sub.task_id);
    if (!task || task.status === "deleted" || !task.due_at) continue;
    const rows = await db.submissionsForTaskUser(task.id, sub.user_id);
    const laterAccepted = rows.some((row) => {
      if (row.id === sub.id) return false;
      const state = row.state ?? null;
      return state === "topshirildi" || state === "tekshirildi" || state === "kechikdi" ||
        state === "uzrli";
    });
    if ((sub.state ?? null) !== "qaytarildi") continue;
    const dueMs = new Date(task.due_at).getTime();
    if (!Number.isFinite(dueMs) || dueMs >= now.getTime()) continue;
    if (laterAccepted) continue;
    await db.updateSubmission(sub.id, { status: "missed", state: "bajarilmadi" });
    result.returnedMissed += 1;
  }

  await db.cleanup(new Date(now.getTime() - 7 * 86_400_000));

  // ------------------------------------------------- 3) reyting e'lonlari
  const scheduled = await db.scheduledAnnouncements(now);
  const publicBase = options.publicBase ?? "";
  for (const announcement of scheduled) {
    if (announcement.status === "scheduled") {
      const claimed = await db.claimAnnouncement(announcement.id, now.toISOString());
      if (!claimed) continue;
    } else if (announcement.announced_at) {
      continue;
    }

    let groupName: string | null = null;
    let targets: { chat_id: number; title: string | null }[] = [];
    if (announcement.group_id != null) {
      const group = await db.groupById(announcement.group_id);
      groupName = group?.title ?? null;
      if (group?.chat_id != null) {
        targets = [{ chat_id: Number(group.chat_id), title: group.title }];
      }
    } else {
      targets = await db.linkedChats();
    }

    if (await db.snapshotCount(announcement.id) === 0) {
      const since = announcement.period_kind === "month"
        ? startOfMonthUtc(now, tz)
        : announcement.period_kind === "week"
        ? startOfWeekUtc(now, tz)
        : null;
      const board = await db.leaderboard(since, groupName);
      if (board.length > 0) {
        await db.insertRatingSnapshots(board.slice(0, 50).map((row, index) => ({
          announcement_id: announcement.id,
          place: Number(row.place ?? index + 1),
          user_id: row.user_id,
          display_name: row.full_name,
          group_name: row.group_name,
          points: row.points,
          tasks_done: row.tasks_done,
        })));
      }
    }

    const link = publicBase
      ? `${publicBase.replace(/\/$/, "")}/#/r/${announcement.public_token}`
      : announcement.public_token;
    const periodLabel = announcement.period_kind === "month"
      ? "oylik"
      : announcement.period_kind === "week"
      ? "haftalik"
      : "umumiy";
    let queuedAny = false;
    for (const target of targets) {
      const rows = await loadTemplateRows(db, target.chat_id);
      const rendered = templateText(rows, "rating_announce", target.chat_id, {
        vazifa: announcement.title,
        title: announcement.title,
        muddat: periodLabel,
        period: periodLabel,
        guruh: target.title ?? groupName ?? "",
        group: target.title ?? groupName ?? "",
        link,
      });
      if (!rendered.enabled) continue;
      const key = outboxDedupeKey(
        "rating_announce",
        target.chat_id,
        announcement.id,
        "all",
        announcement.public_token,
      );
      // Reyting e'loni quiet hours'ga bog'liq emas: darhol navbatga qo'yiladi.
      const queued = await addOutbox(db, {
        chat_id: Number(target.chat_id),
        kind: "rating_announce",
        text: rendered.text,
        dedupe_key: key,
        scheduled_at: now.toISOString(),
      });
      if (queued) queuedAny = true;
    }
    await db.updateAnnouncement(announcement.id, {
      status: "published",
      published_at: announcement.published_at ?? now.toISOString(),
      announced_at: announcement.announced_at ?? (queuedAny ? now.toISOString() : now.toISOString()),
    });
    result.ratingsPublished += 1;
  }

  // ------------------------------------- 4) eski moderation excerpt tozalash
  const before = new Date(now.getTime() - retentionDays * 86_400_000);
  result.excerptsPurged = await db.purgeModerationExcerpts(before).catch(() => 0);

  return result;
}

function startOfWeekUtc(now: Date, tz: string): Date {
  const p = zonedParts(now, tz);
  const midnight = localWallToUtc(p.year, p.month, p.day, 0, 0, tz);
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  return new Date(midnight.getTime() - ((weekday + 6) % 7) * 86_400_000);
}

function startOfMonthUtc(now: Date, tz: string): Date {
  const p = zonedParts(now, tz);
  return localWallToUtc(p.year, p.month, 1, 0, 0, tz);
}

export type { TemplateKey };
