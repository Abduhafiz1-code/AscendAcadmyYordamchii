// 3c: rejalashtiruvchi (worker) testlari — lease, eslatma, quiet hours,
// muddat o'tishi, uzrli/ustoz/admin-o'quvchi qoidasi, reyting e'lonlari.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { defaultSettings } from "../functions/_shared/db.ts";
import {
  filterMissingStudents,
  isQuietAt,
  parseQuietHours,
  quietEndsAt,
  runWorkerTick,
  type ScheduledAnnouncement,
  type WorkerDb,
} from "../functions/_shared/logic/scheduler.ts";
import { outboxDedupeKey, type OutboxInput } from "../functions/_shared/logic/outbox.ts";
import type { LeaderboardRow, SettingsRow, SubmissionRow, TaskRow, UserRow } from "../functions/_shared/types.ts";

function user(id: number, role: UserRow["role"], name: string, extra: Partial<UserRow> = {}): UserRow {
  return {
    id,
    tg_id: id + 1000,
    role,
    status: "active",
    full_name: name,
    username: null,
    group_name: "IELTS-1",
    phone: null,
    teacher_id: null,
    topic_thread_id: null,
    dm_open: true,
    dm_nudged_at: null,
    onboarded: true,
    bot_tasks_date: null,
    bot_tasks_count: 0,
    ai_date: null,
    ai_count: 0,
    approved_at: null,
    approved_by: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...extra,
  };
}

function task(id: number, extra: Partial<TaskRow> = {}): TaskRow {
  return {
    id,
    kind: "class",
    prompt: `Task ${id}`,
    title: `Task ${id}`,
    answer_key: null,
    criteria: null,
    chat_id: -1001,
    thread_id: 5,
    message_id: 100 + id,
    assigned_user_id: null,
    points_mode: "graded",
    fixed_points: null,
    attachment_file_id: null,
    attachment_type: null,
    due_at: "2026-12-17T13:00:00Z",
    allow_late: false,
    allow_resubmit: true,
    max_score: 10,
    status: "active",
    reminded_at: null,
    reported_at: null,
    created_by: 700,
    created_at: "2026-12-16T10:00:00Z",
    ...extra,
  };
}

class FakeWorkerDb implements WorkerDb {
  clock = () => 0;
  settings: SettingsRow = defaultSettings();
  botSettings: Record<string, Record<string, unknown> | null> = {
    quiet_hours: { enabled: true, start: "22:00", end: "07:00", tz: "Asia/Tashkent" },
    moderation: { excerpt_retention_days: 30 },
  };
  leases = new Map<string, { until: number; by: string }>();
  templates: { key: string; chat_id: number | null; body?: string; enabled?: boolean; send_time?: string | null; repeat_count?: number; repeat_interval_minutes?: number }[] = [];
  outbox: (OutboxInput & { scheduled_at: string })[] = [];
  dedupe = new Set<string>();
  tasks: TaskRow[] = [];
  students = new Map<number, UserRow[]>();
  adminsIncluded = new Map<number, Set<number>>();
  submitted = new Map<number, Set<number>>();
  excused = new Set<string>();
  missedSet = new Set<string>();
  users = new Map<number, UserRow>();
  subs: SubmissionRow[] = [];
  returned: SubmissionRow[] = [];
  tasksUpdated: { id: number; patch: Record<string, unknown> }[] = [];
  submissionsUpdated: { id: number; patch: Record<string, unknown> }[] = [];
  createdSubs = 0;
  chatTitles = new Map<number, string>([[-1001, "IELTS-1"]]);
  announcements: ScheduledAnnouncement[] = [];
  snapshots: Record<string, unknown>[] = [];
  groups = new Map<number, { id: number; title: string; chat_id: number | null }>();
  linked: { chat_id: number; title: string | null }[] = [];
  board: LeaderboardRow[] = [];
  purgedBefore: Date | null = null;
  overdueIncludesNoDue = false;

  getSettings() {
    return Promise.resolve(this.settings);
  }
  getBotSettings(keys: string[]) {
    const out: Record<string, Record<string, unknown> | null> = {};
    for (const key of keys) out[key] = this.botSettings[key] ?? null;
    return Promise.resolve(out);
  }
  acquireLease(name: string, owner: string, ttlSeconds: number) {
    const now = this.clock();
    const current = this.leases.get(name);
    if (current && current.until > now) return Promise.resolve(false);
    this.leases.set(name, { until: now + ttlSeconds * 1000, by: owner });
    return Promise.resolve(true);
  }
  releaseLease(name: string, owner: string) {
    const current = this.leases.get(name);
    if (current && current.by === owner) current.until = 0;
    return Promise.resolve();
  }
  templateRows(chatId: number | null) {
    return Promise.resolve(
      this.templates
        .filter((row) => row.chat_id == null || row.chat_id === chatId)
        .map((row) => ({ ...row, body: row.body ?? "" })),
    );
  }
  enqueueOutbox(input: OutboxInput) {
    if (input.dedupe_key && this.dedupe.has(input.dedupe_key)) return Promise.resolve(false);
    if (input.dedupe_key) this.dedupe.add(input.dedupe_key);
    this.outbox.push({ ...input, scheduled_at: input.scheduled_at ?? new Date(this.clock()).toISOString() });
    return Promise.resolve(true);
  }
  tasksDueBetween(from: Date, to: Date) {
    return Promise.resolve(this.tasks.filter((row) =>
      row.due_at != null && new Date(row.due_at).getTime() >= from.getTime() &&
      new Date(row.due_at).getTime() <= to.getTime()
    ));
  }
  tasksDueBefore(now: Date) {
    return Promise.resolve(this.tasks.filter((row) =>
      row.due_at == null ? this.overdueIncludesNoDue : new Date(row.due_at).getTime() < now.getTime()
    ));
  }
  eligibleStudents(chatId: number) {
    return Promise.resolve(this.students.get(chatId) ?? []);
  }
  adminIncludedIds(chatId: number) {
    return Promise.resolve(this.adminsIncluded.get(chatId) ?? new Set<number>());
  }
  submittedUserIds(taskId: number) {
    return Promise.resolve(this.submitted.get(taskId) ?? new Set<number>());
  }
  isExcused(taskId: number, userId: number) {
    return Promise.resolve(this.excused.has(`${taskId}:${userId}`));
  }
  hasMissedSubmission(taskId: number, userId: number) {
    return Promise.resolve(this.missedSet.has(`${taskId}:${userId}`));
  }
  createSubmission(input: { task_id: number; user_id: number; status: string; state: string }) {
    this.createdSubs += 1;
    if (input.status === "missed") this.missedSet.add(`${input.task_id}:${input.user_id}`);
    return Promise.resolve({ id: this.createdSubs, ...input });
  }
  updateTask(id: number, patch: Record<string, unknown>) {
    this.tasksUpdated.push({ id, patch });
    const found = this.tasks.find((row) => row.id === id);
    if (found) Object.assign(found, patch);
    return Promise.resolve();
  }
  returnedSubmissions() {
    return Promise.resolve(this.returned);
  }
  taskById(id: number) {
    return Promise.resolve(this.tasks.find((row) => row.id === id) ?? null);
  }
  submissionsForTaskUser(taskId: number, userId: number) {
    return Promise.resolve(this.subs.filter((row) => row.task_id === taskId && row.user_id === userId));
  }
  updateSubmission(id: number, patch: Record<string, unknown>) {
    this.submissionsUpdated.push({ id, patch });
    return Promise.resolve();
  }
  cleanup() {
    return Promise.resolve();
  }
  chatTitle(chatId: number) {
    return Promise.resolve(this.chatTitles.get(chatId) ?? null);
  }
  userById(id: number) {
    return Promise.resolve(this.users.get(id) ?? null);
  }
  topicsOfChat() {
    return Promise.resolve([]);
  }
  scheduledAnnouncements(now: Date) {
    const iso = now.toISOString();
    return Promise.resolve(this.announcements.filter((row) =>
      (row.status === "scheduled" && (row.publish_at == null || row.publish_at <= iso)) ||
      (row.status === "published" && row.announced_at == null)
    ));
  }
  claimAnnouncement(id: number, nowIso: string) {
    const found = this.announcements.find((row) => row.id === id);
    if (!found || found.status !== "scheduled") return Promise.resolve(false);
    found.status = "published";
    found.published_at = nowIso;
    return Promise.resolve(true);
  }
  groupById(id: number) {
    return Promise.resolve(this.groups.get(id) ?? null);
  }
  linkedChats() {
    return Promise.resolve(this.linked);
  }
  leaderboard() {
    return Promise.resolve(this.board);
  }
  snapshotCount(announcementId: number) {
    return Promise.resolve(this.snapshots.filter((row) => row.announcement_id === announcementId).length);
  }
  insertRatingSnapshots(rows: Record<string, unknown>[]) {
    this.snapshots.push(...rows);
    return Promise.resolve();
  }
  updateAnnouncement(id: number, patch: Record<string, unknown>) {
    const found = this.announcements.find((row) => row.id === id);
    if (found) Object.assign(found, patch);
    return Promise.resolve();
  }
  purgeModerationExcerpts(before: Date) {
    this.purgedBefore = before;
    return Promise.resolve(3);
  }
}

const TZ_TEACHER = user(700, "teacher", "Ustoz A");
const STUDENT_A = user(1, "student", "Ali");
const STUDENT_B = user(2, "student", "Bek");
const STUDENT_F = user(6, "student", "Farida");

function setupChat(db: FakeWorkerDb) {
  db.users.set(700, TZ_TEACHER);
  for (const s of [STUDENT_A, STUDENT_B, STUDENT_F]) db.users.set(s.id, s);
}

Deno.test("worker lease: ikki worker bir vaqtda tick qilsa bittasi ishlaydi, ikkinchisi o'tkazadi", async () => {
  const db = new FakeWorkerDb();
  const now = new Date("2026-12-17T12:00:00Z");
  db.clock = () => now.getTime();
  setupChat(db);
  const [a, b] = await Promise.all([
    runWorkerTick(db, { now, owner: "worker-a" }),
    runWorkerTick(db, { now, owner: "worker-b" }),
  ]);
  const skipped = [a, b].filter((result) => result.skipped);
  assertEquals(skipped.length, 1, "bittasi ishlaydi, ikkinchisi o'tkazib yuboradi");
  // Ish tugagach qulf bo'shatilgan — keyingi tick yana ishlaydi.
  const next = await runWorkerTick(db, { now, owner: "worker-c" });
  assertEquals(Boolean(next.skipped), false);
});

Deno.test("worker lease: qulf muddati tugagach qayta olinadi", async () => {
  const db = new FakeWorkerDb();
  let nowMs = 1_000_000;
  db.clock = () => nowMs;
  assertEquals(await db.acquireLease("worker:tick", "a", 240), true);
  assertEquals(await db.acquireLease("worker:tick", "b", 240), false);
  // 239 soniyada hali qulf.
  nowMs += 239_000;
  assertEquals(await db.acquireLease("worker:tick", "b", 240), false);
  // 241 soniyada muddat tugagan — b oladi.
  nowMs += 2_000;
  assertEquals(await db.acquireLease("worker:tick", "b", 240), true);
});

Deno.test("worker: eslatma repeat chegarasi va bir xil slot dedupe", async () => {
  const db = new FakeWorkerDb();
  setupChat(db);
  db.students.set(-1001, [STUDENT_A]);
  const due = "2026-12-17T13:00:00Z";
  db.tasks = [task(10, { due_at: due })];
  db.templates = [{ key: "reminder", chat_id: -1001, repeat_count: 2, repeat_interval_minutes: 10, enabled: true }];
  db.clock = () => new Date("2026-12-17T12:05:00Z").getTime();
  // windowStart = 12:00Z (1 soat oldin). 12:05 -> slot 1.
  await runWorkerTick(db, { now: new Date("2026-12-17T12:05:00Z"), owner: "a" });
  assertEquals(db.outbox.length, 1);
  assertEquals(db.outbox[0].dedupe_key, outboxDedupeKey("reminder", -1001, 10, "all", 1));
  // Xuddi shu vaqtda qayta ishlasa yangi xabar qo'shilmaydi.
  await runWorkerTick(db, { now: new Date("2026-12-17T12:05:00Z"), owner: "a" });
  assertEquals(db.outbox.length, 1);
  // 12:15 -> slot 2 (o'z kaliti bilan).
  db.clock = () => new Date("2026-12-17T12:15:00Z").getTime();
  await runWorkerTick(db, { now: new Date("2026-12-17T12:15:00Z"), owner: "a" });
  assertEquals(db.outbox.length, 2);
  assertEquals(db.outbox[1].dedupe_key, outboxDedupeKey("reminder", -1001, 10, "all", 2));
  // 12:35 -> slot 4, lekin repeat_count=2 — boshqa eslatma yo'q.
  db.clock = () => new Date("2026-12-17T12:35:00Z").getTime();
  await runWorkerTick(db, { now: new Date("2026-12-17T12:35:00Z"), owner: "a" });
  assertEquals(db.outbox.length, 2);
});

Deno.test("worker: quiet hours 22:00-07:00 Toshkent; eslatma ertaga 07:00 dan keyin sekin yuboriladi", async () => {
  const quiet = parseQuietHours({ enabled: true, start: "22:00", end: "07:00", tz: "Asia/Tashkent" });
  // 23:59 Toshkent (18:59 UTC) — quiet.
  assert(isQuietAt(new Date("2026-12-17T18:59:00Z"), quiet));
  // 22:00 Toshkent (17:00 UTC) — quiet boshlanishi.
  assert(isQuietAt(new Date("2026-12-17T17:00:00Z"), quiet));
  // 21:59 Toshkent — quiet emas.
  assert(!isQuietAt(new Date("2026-12-17T16:59:00Z"), quiet));
  // Yarim tun: 2026-12-17T19:00Z = 18-dekabr 00:00 Toshkent; 07:00 = 02:00 UTC.
  const ends = quietEndsAt(new Date("2026-12-17T19:00:00Z"), quiet);
  assertEquals(ends?.toISOString(), "2026-12-18T02:00:00.000Z");
  // 06:59 Toshkent (01:59 UTC) — hali quiet, tugash bugun 07:00 (02:00 UTC).
  assertEquals(
    quietEndsAt(new Date("2026-12-18T01:59:00Z"), quiet)?.toISOString(),
    "2026-12-18T02:00:00.000Z",
  );
  // 07:00 Toshkent — quiet tugagan.
  assert(!isQuietAt(new Date("2026-12-18T02:00:00Z"), quiet));

  const db = new FakeWorkerDb();
  setupChat(db);
  db.students.set(-1001, [STUDENT_A]);
  db.tasks = [
    task(20, { due_at: "2026-12-17T19:20:00Z" }), // 00:20 Toshkent (ertaga)
    task(21, { due_at: "2026-12-17T19:30:00Z" }),
  ];
  const now = new Date("2026-12-17T18:30:00Z"); // 23:30 Toshkent
  db.clock = () => now.getTime();
  await runWorkerTick(db, { now, owner: "a" });
  assertEquals(db.outbox.length, 2);
  for (const message of db.outbox) {
    assert(message.scheduled_at >= "2026-12-18T02:00:00.000Z", `quiet hours ichida yuborilmaydi: ${message.scheduled_at}`);
  }
  assert(
    db.outbox[0].scheduled_at !== db.outbox[1].scheduled_at,
    "quiet hours'dan keyin hammasi bir vaqtda emas, sekin yuboriladi",
  );
});

Deno.test("worker: muddat o'tganda bajarilmadi, uzrli/ustoz/rating_included=false admin kirmaydi", async () => {
  const db = new FakeWorkerDb();
  setupChat(db);
  const adminExcluded = user(8, "admin", "Admin Reytingda Emas");
  const adminIncluded = user(9, "admin", "Admin-o'quvchi");
  const teacher = user(10, "teacher", "Guruh Ustozi");
  for (const u of [adminExcluded, adminIncluded, teacher]) db.users.set(u.id, u);
  db.students.set(-1001, [STUDENT_A, STUDENT_B, STUDENT_F, adminExcluded, adminIncluded, teacher]);
  db.adminsIncluded.set(-1001, new Set([adminIncluded.id]));
  db.submitted.set(30, new Set([STUDENT_A.id]));
  db.excused.add(`30:${STUDENT_F.id}`);
  db.tasks = [task(30, { due_at: "2026-12-17T11:00:00Z", allow_late: false, created_by: 700 })];
  const now = new Date("2026-12-17T12:00:00Z");
  db.clock = () => now.getTime();
  const result = await runWorkerTick(db, { now, owner: "a" });
  // Faqat Bek (javob bermagan oddiy o'quvchi) va Admin-o'quvchi bajarilmadi bo'ladi.
  assertEquals(db.createdSubs, 2);
  assertEquals(result.missed, 2);
  assert(db.missedSet.has(`30:${STUDENT_B.id}`));
  assert(db.missedSet.has(`30:${adminIncluded.id}`));
  assert(!db.missedSet.has(`30:${STUDENT_A.id}`)); // javob bergan
  assert(!db.missedSet.has(`30:${STUDENT_F.id}`)); // uzrli
  assert(!db.missedSet.has(`30:${teacher.id}`)); // ustoz hech qachon
  assert(!db.missedSet.has(`30:${adminExcluded.id}`)); // rating_included=false

  // Shaxsiy missed_task xabari faqat haqiqiy topshirmaganlarga.
  const missedDms = db.outbox.filter((m) => m.kind === "missed_task");
  assertEquals(missedDms.map((m) => m.chat_id).sort((a, b) => a - b), [
    Number(STUDENT_B.tg_id),
    Number(adminIncluded.tg_id),
  ].sort((a, b) => a - b));
  // Ustozga hisobot bir marta (overdue), ro'yxatda ustoz/uzrli/reytingdan tashqari admin yo'q.
  const reports = db.outbox.filter((m) => m.kind === "overdue");
  assertEquals(reports.length, 1);
  assertEquals(reports[0].chat_id, Number(TZ_TEACHER.tg_id));
  assert(reports[0].text.includes("Bek"));
  assert(reports[0].text.includes("Admin-o'quvchi"));
  assert(!reports[0].text.includes("Guruh Ustozi"));
  assert(!reports[0].text.includes("Farida"));
  assert(!reports[0].text.includes("Admin Reytingda Emas"));
  // Ikkinchi tick: hisobot va missed_task takrorlanmaydi.
  await runWorkerTick(db, { now, owner: "a" });
  assertEquals(db.createdSubs, 2);
  assertEquals(db.outbox.filter((m) => m.kind === "overdue").length, 1);
  assertEquals(db.outbox.filter((m) => m.kind === "missed_task").length, 2);
});

Deno.test("worker: allow_late=true bo'lsa bajarilmadi qo'yilmaydi; muddatsiz vazifaga tegmaslik", async () => {
  const db = new FakeWorkerDb();
  setupChat(db);
  db.students.set(-1001, [STUDENT_A]);
  db.tasks = [
    task(40, { due_at: "2026-12-17T11:00:00Z", allow_late: true }),
    task(41, { due_at: null, allow_late: false }),
  ];
  db.overdueIncludesNoDue = true;
  const now = new Date("2026-12-17T12:00:00Z");
  db.clock = () => now.getTime();
  await runWorkerTick(db, { now, owner: "a" });
  assertEquals(db.createdSubs, 0, "allow_late=true va muddatsiz vazifaga bajarilmadi yozilmaydi");
  // Muddatsiz vazifa yopilmaydi ham (due_at yo'q).
  assert(!db.tasksUpdated.some((item) => item.id === 41));
  // Muddatsiz vazifa uchun eslatma ham yo'q.
  assertEquals(db.outbox.filter((m) => m.kind === "reminder").length, 0);
});

Deno.test("worker: qaytarildi javob muddati o'tgach bajarilmadi", async () => {
  const db = new FakeWorkerDb();
  setupChat(db);
  db.tasks = [task(50, { due_at: "2026-12-17T11:00:00Z" })];
  db.returned = [{
    id: 900,
    task_id: 50,
    user_id: STUDENT_A.id,
    state: "qaytarildi",
    status: "rejected",
  } as SubmissionRow];
  db.subs = [{ ...db.returned[0] }];
  const now = new Date("2026-12-17T12:00:00Z");
  db.clock = () => now.getTime();
  const result = await runWorkerTick(db, { now, owner: "a" });
  assertEquals(result.returnedMissed, 1);
  assertEquals(db.submissionsUpdated[0].patch, { status: "missed", state: "bajarilmadi" });
});

Deno.test("worker: reyting e'loni bir marta e'lon qilinadi, snapshot va outbox rating_announce", async () => {
  const db = new FakeWorkerDb();
  const now = new Date("2026-12-17T18:30:00Z"); // 23:30 Toshkent (quiet hours)
  db.clock = () => now.getTime();
  db.groups.set(5, { id: 5, title: "IELTS-1", chat_id: -1001 });
  db.announcements = [{
    id: 11,
    public_token: "token-abcdefghijklmnopqrstuv",
    title: "Haftalik reyting",
    period_kind: "week",
    group_id: 5,
    status: "scheduled",
    publish_at: "2026-12-17T18:00:00Z",
    published_at: null,
    announced_at: null,
  }];
  db.board = [
    { user_id: 1, tg_id: 1001, full_name: "Ali", group_name: "IELTS-1", points: 20, tasks_done: 3, self_study_done: 0, bot_tasks_done: 0, penalties: 0, place: 1 },
    { user_id: 2, tg_id: 1002, full_name: "Bek", group_name: "IELTS-1", points: 10, tasks_done: 1, self_study_done: 0, bot_tasks_done: 0, penalties: 0, place: 2 },
  ];
  const first = await runWorkerTick(db, { now, owner: "a", publicBase: "https://panel.example.uz" });
  assertEquals(first.ratingsPublished, 1);
  assertEquals(db.announcements[0].status, "published");
  assertEquals(db.announcements[0].published_at, now.toISOString());
  assertEquals(db.snapshots.length, 2);
  assertEquals(db.snapshots[0].place, 1);
  assertEquals(db.snapshots[0].display_name, "Ali");
  const sent = db.outbox.filter((m) => m.kind === "rating_announce");
  assertEquals(sent.length, 1);
  assertEquals(sent[0].chat_id, -1001);
  assertEquals(sent[0].dedupe_key, outboxDedupeKey("rating_announce", -1001, 11, "all", "token-abcdefghijklmnopqrstuv"));
  assert(sent[0].text.includes("https://panel.example.uz/#/r/token-abcdefghijklmnopqrstuv"));
  // Reyting e'loni quiet hours'ga bog'liq emas — darhol yuborishga tayyor.
  assertEquals(sent[0].scheduled_at, now.toISOString());

  // Ikkinchi tick: ikki marta yuborilmaydi, snapshot qayta yozilmaydi.
  await runWorkerTick(db, { now, owner: "a", publicBase: "https://panel.example.uz" });
  assertEquals(db.outbox.filter((m) => m.kind === "rating_announce").length, 1);
  assertEquals(db.snapshots.length, 2);
});

Deno.test("worker: eski moderation excerpt retention bo'yicha tozalanadi", async () => {
  const db = new FakeWorkerDb();
  const now = new Date("2026-12-17T12:00:00Z");
  db.clock = () => now.getTime();
  const result = await runWorkerTick(db, { now, owner: "a" });
  assertEquals(result.excerptsPurged, 3);
  assertEquals(db.purgedBefore?.toISOString(), "2026-11-17T12:00:00.000Z");
});

Deno.test("worker: filterMissingStudents qoidasi (admin-o'quvchi rating_included bilan)", () => {
  const adminIncluded = user(9, "admin", "Admin-o'quvchi");
  const adminExcluded = user(8, "admin", "Admin emas");
  const teacher = user(10, "teacher", "Ustoz");
  const inactive = user(11, "student", "Nofaol", { status: "blocked" });
  const list = [STUDENT_A, STUDENT_B, STUDENT_F, adminIncluded, adminExcluded, teacher, inactive];
  const missing = filterMissingStudents(
    list,
    new Set([STUDENT_A.id]),
    new Set([STUDENT_F.id]),
    new Set([adminIncluded.id]),
  );
  assertEquals(missing.map((row) => row.id).sort((a, b) => a - b), [STUDENT_B.id, adminIncluded.id].sort((a, b) => a - b));
});
