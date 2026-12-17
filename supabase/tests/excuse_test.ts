import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import type { AppContext } from "../functions/_shared/context.ts";
import { defaultSettings } from "../functions/_shared/db.ts";
import { handleExcuseCallback, handleExcuseCommand } from "../functions/_shared/handlers/excuse.ts";
import type { SubmissionRow, TaskRow, UserRow } from "../functions/_shared/types.ts";

const GROUP = -1001;
const TEACHER_TG = 111;
const STUDENT_TG = 222;
const ADMIN_TG = 333;

class FakeDb {
  users: UserRow[] = [
    {
      id: 1,
      tg_id: TEACHER_TG,
      role: "teacher",
      status: "active",
      full_name: "Ustoz A",
      username: "ustoz",
      group_name: "G",
      dm_open: true,
    } as UserRow,
    {
      id: 2,
      tg_id: STUDENT_TG,
      role: "student",
      status: "active",
      full_name: "Ali Valiyev",
      username: "ali",
      group_name: "G",
      dm_open: true,
    } as UserRow,
    {
      id: 3,
      tg_id: ADMIN_TG,
      role: "admin",
      status: "active",
      full_name: "Admin",
      username: "admin",
      group_name: null,
      dm_open: true,
    } as UserRow,
  ];
  tasks: TaskRow[] = [
    {
      id: 10,
      kind: "class",
      prompt: "Essay yozing",
      title: "Essay",
      chat_id: GROUP,
      thread_id: null,
      message_id: 500,
      status: "active",
      due_at: "2030-01-01T00:00:00Z",
    } as TaskRow,
  ];
  subs: SubmissionRow[] = [];
  pointEvents: { id: number; user_id: number; task_id: number; submission_id: number | null; points: number }[] = [];
  audits: { action: string; detail: Record<string, unknown> }[] = [];
  sessions = new Map<string, { state: string; data: Record<string, unknown> }>();
  members: UserRow[] = [];
  seq = 100;

  constructor() {
    this.members = [this.users[0], this.users[1]];
  }
  userById(id: number) {
    return Promise.resolve(this.users.find((u) => u.id === id) ?? null);
  }
  userByTg(tgId: number) {
    return Promise.resolve(this.users.find((u) => u.tg_id === tgId) ?? null);
  }
  userByUsername(username: string) {
    return Promise.resolve(this.users.find((u) => u.username === username) ?? null);
  }
  updateUser(id: number, patch: Partial<UserRow>) {
    const user = this.users.find((u) => u.id === id)!;
    Object.assign(user, patch);
    return Promise.resolve(user);
  }
  membersOfChat() {
    return Promise.resolve(this.members);
  }
  isGroupTeacher(_chatId: number, userId: number) {
    return Promise.resolve(this.members.some((u) => u.id === userId && u.role === "teacher"));
  }
  taskById(id: number) {
    return Promise.resolve(this.tasks.find((t) => t.id === id) ?? null);
  }
  taskByMessage(_chatId: number, messageId: number) {
    return Promise.resolve(this.tasks.find((t) => t.message_id === messageId) ?? null);
  }
  submissionById(id: number) {
    return Promise.resolve(this.subs.find((s) => s.id === id) ?? null);
  }
  submissionByMessage(_chatId: number, messageId: number) {
    return Promise.resolve(this.subs.find((s) => s.message_id === messageId) ?? null);
  }
  submissionsForTaskUser(taskId: number, userId: number) {
    return Promise.resolve(
      this.subs.filter((s) => s.task_id === taskId && s.user_id === userId)
        .sort((a, b) => b.id - a.id),
    );
  }
  pointEventForTaskUser(userId: number, taskId: number) {
    return Promise.resolve(
      this.pointEvents.find((p) => p.user_id === userId && p.task_id === taskId) ?? null,
    );
  }
  createSubmission(input: Record<string, unknown>) {
    const row = { id: this.seq++, status: "pending", state: null, ...input } as unknown as SubmissionRow;
    this.subs.push(row);
    return Promise.resolve(row);
  }
  updateSubmission(id: number, patch: Record<string, unknown>) {
    const row = this.subs.find((s) => s.id === id)!;
    Object.assign(row, patch);
    return Promise.resolve();
  }
  writeAudit(input: { action: string; detail?: Record<string, unknown> }) {
    this.audits.push({ action: input.action, detail: input.detail ?? {} });
    return Promise.resolve();
  }
  setSession(chatId: number, userId: number, state: string, data: Record<string, unknown>) {
    this.sessions.set(`${chatId}:${userId}`, { state, data });
    return Promise.resolve();
  }
  getSession(chatId: number, userId: number) {
    const row = this.sessions.get(`${chatId}:${userId}`);
    return Promise.resolve(row ? { __state: row.state, ...row.data } : {});
  }
  clearSession(chatId: number, userId: number) {
    this.sessions.delete(`${chatId}:${userId}`);
    return Promise.resolve();
  }
  staff() {
    return Promise.resolve([]);
  }
}

class FakeTg {
  sent: { chatId: number; text: string; options?: Record<string, unknown> }[] = [];
  sendMessage(chatId: number, text: string, options: Record<string, unknown> = {}) {
    this.sent.push({ chatId, text, options });
    return Promise.resolve(1);
  }
  editMessage() {
    return Promise.resolve();
  }
  reactSafe() {
    return Promise.resolve();
  }
  copyMessage() {
    return Promise.resolve(1);
  }
  getMe() {
    return Promise.resolve({ id: 1, is_bot: true, first_name: "Bot", username: "test_bot" });
  }
}

function makeCtx(
  db: FakeDb,
  tg: FakeTg,
  user: UserRow,
  options: { text?: string; replyTo?: number; isAdmin?: boolean } = {},
): AppContext {
  const sender = { id: Number(user.tg_id), is_bot: false, first_name: "X", username: user.username ?? "" };
  const message = {
    message_id: 700,
    chat: { id: GROUP, type: "supergroup" as const, title: "G" },
    from: sender,
    text: options.text ?? "",
    reply_to_message: options.replyTo
      ? { message_id: options.replyTo, chat: { id: GROUP, type: "supergroup" as const }, from: sender }
      : undefined,
  };
  return {
    tg: tg as never,
    db: db as never,
    settings: { ...defaultSettings(), group_chat_id: GROUP, group_title: "G" },
    update: { update_id: 1, message } as never,
    sender,
    chatId: GROUP,
    threadId: null,
    message: message as never,
    user,
    isGroup: true,
    isChannel: false,
    isTeacher: true,
    isAdmin: Boolean(options.isAdmin),
    state: null,
    data: {},
  };
}

function seedPending(db: FakeDb) {
  const student = db.users[1];
  db.subs.push({
    id: 50,
    task_id: 10,
    user_id: student.id,
    chat_id: GROUP,
    thread_id: null,
    message_id: 600,
    content_type: "text",
    text_content: "My essay",
    status: "pending",
    state: "topshirildi",
    final_score: null,
    ai_score: null,
    created_at: "2026-12-16T10:00:00Z",
  } as SubmissionRow);
  db.pointEvents.push({ id: 5, user_id: student.id, task_id: 10, submission_id: 50, points: 8 });
  return db.subs[0];
}

Deno.test("/uzrli: o'qituvchi pending javobni uzrli qiladi, point_events o'chmaydi, audit yoziladi", async () => {
  const db = new FakeDb();
  const tg = new FakeTg();
  const sub = seedPending(db);
  const teacher = db.users[0];
  await handleExcuseCommand(makeCtx(db, tg, teacher, { text: "/uzrli kasal bo'lib qoldi", replyTo: 600 }), "kasal bo'lib qoldi");

  const updated = db.subs.find((s) => s.id === sub.id)!;
  assertEquals(updated.status, "graded");
  assertEquals(updated.state, "uzrli");
  assertEquals(updated.final_score, null);
  assertEquals(db.pointEvents.length, 1, "point_events o'chirilmaydi");
  assertEquals(db.pointEvents[0].points, 8, "eski ball saqlanadi");
  assertEquals(db.audits.length, 1);
  assertEquals(db.audits[0].action, "submission.excused");
  assertEquals(db.audits[0].detail.old_state, "topshirildi");
  assertEquals(db.audits[0].detail.old_status, "pending");
  assertEquals(db.audits[0].detail.old_points, 8);
  assertEquals(db.audits[0].detail.reason, "kasal bo'lib qoldi");
  assert(
    tg.sent.some((m) => m.chatId === STUDENT_TG && m.text.includes("uzrli")),
    "o'quvchiga xabar ketadi",
  );
  assertStringIncludes(tg.sent.at(-1)?.text ?? "", "uzrli qilindi");
});

Deno.test("/uzrli: tekshirilgan javob uchun Ha/Yo'q tasdiqi so'raladi", async () => {
  const db = new FakeDb();
  const tg = new FakeTg();
  const sub = seedPending(db);
  sub.status = "graded";
  sub.state = "tekshirildi";
  sub.final_score = 9;
  const teacher = db.users[0];
  const ctx = makeCtx(db, tg, teacher, { text: "/uzrli xato", replyTo: 600 });
  await handleExcuseCommand(ctx, "xato");

  assertEquals(sub.state, "tekshirildi", "tasdiqdan oldin o'zgarmaydi");
  assertEquals(db.audits.length, 0);
  const session = db.sessions.get(`${GROUP}:${teacher.id}`);
  assertEquals(session?.state, "uzrli_confirm");
  assertEquals(session?.data.submission_id, sub.id);
  const confirm = tg.sent.find((m) => m.chatId === GROUP && m.options?.markup);
  assert(confirm, "inline tasdiq tugmasi yuboriladi");
  const markup = confirm!.options!.markup as { inline_keyboard: { callback_data: string }[][] };
  assertEquals(markup.inline_keyboard[0][0].callback_data, `uz:ok:${sub.id}`);
  assertEquals(markup.inline_keyboard[0][1].callback_data, `uz:no:${sub.id}`);

  // "Yo'q": holat o'zgarmaydi, sessiya tozalanadi.
  const no = await handleExcuseCallback(ctx, sub.id, false);
  assertStringIncludes(no.message, "bekor qilindi");
  assertEquals(sub.state, "tekshirildi");
  assertEquals(db.sessions.has(`${GROUP}:${teacher.id}`), false);

  // Qayta so'rab, "Ha": uzrli qo'llanadi.
  await handleExcuseCommand(ctx, "xato");
  const ok = await handleExcuseCallback(ctx, sub.id, true);
  assertStringIncludes(ok.message, "uzrli qilindi");
  assertEquals(sub.state, "uzrli");
  assertEquals(sub.status, "graded");
  assertEquals(sub.final_score, null);
  assertEquals(db.audits.length, 1);
  assertEquals(db.audits[0].detail.old_final_score, 9);
  assertEquals(db.pointEvents.length, 1);
});

Deno.test("/uzrli: javob bo'lmasa ham yozuv yaratiladi va @username ishlaydi", async () => {
  const db = new FakeDb();
  const tg = new FakeTg();
  const teacher = db.users[0];
  await handleExcuseCommand(
    makeCtx(db, tg, teacher, { text: "/uzrli @ali salomatligi sababli", replyTo: 500 }),
    "@ali salomatligi sababli",
  );
  assertEquals(db.subs.length, 1);
  const created = db.subs[0];
  assertEquals(created.user_id, 2);
  assertEquals(created.status, "graded");
  assertEquals(created.state, "uzrli");
  assertEquals(created.final_score, null);
  assertEquals(db.audits.length, 1);
  assertEquals(db.audits[0].detail.created_submission, true);
  assertEquals(db.audits[0].detail.reason, "salomatligi sababli");
});

Deno.test("/uzrli: faqat guruh ustozi yoki admin ishlata oladi", async () => {
  const db = new FakeDb();
  const tg = new FakeTg();
  const sub = seedPending(db);
  const student = db.users[1];
  await handleExcuseCommand(
    makeCtx(db, tg, student, { text: "/uzrli xato", replyTo: 600 }),
    "xato",
  );
  assertEquals(sub.state, "topshirildi", "o'quvchi o'zgartira olmaydi");
  assertEquals(db.audits.length, 0);
  assertStringIncludes(tg.sent.at(-1)?.text ?? "", "faqat shu guruh ustozi yoki admin");

  // Admin (guruh a'zosi bo'lmasa ham) ishlata oladi.
  const admin = db.users[2];
  const ctx = makeCtx(db, tg, admin, { text: "/uzrli sabab", replyTo: 600, isAdmin: true });
  await handleExcuseCommand(ctx, "sabab");
  assertEquals(sub.state, "uzrli");
  assertEquals(db.audits.length, 1);

  // Boshqa guruh ustozi (bu guruh a'zosi emas) ishlata olmaydi.
  const db2 = new FakeDb();
  const tg2 = new FakeTg();
  const sub2 = seedPending(db2);
  db2.members = [db2.users[1]]; // ustozi yo'q
  await handleExcuseCommand(
    makeCtx(db2, tg2, db2.users[0], { text: "/uzrli xato", replyTo: 600 }),
    "xato",
  );
  assertEquals(sub2.state, "topshirildi");
  assertEquals(db2.audits.length, 0);
});

Deno.test("/uzrli: allaqachon uzrli bo'lsa qayta yozilmaydi", async () => {
  const db = new FakeDb();
  const tg = new FakeTg();
  const sub = seedPending(db);
  sub.status = "graded";
  sub.state = "uzrli";
  const teacher = db.users[0];
  await handleExcuseCommand(
    makeCtx(db, tg, teacher, { text: "/uzrli yana", replyTo: 600 }),
    "yana",
  );
  assertEquals(db.audits.length, 0, "takroriy uzrli audit yozmaydi");
  assertStringIncludes(tg.sent.at(-1)?.text ?? "", "allaqachon uzrli");
});
