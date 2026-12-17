// 3c: janjal aniqlash (moderatsiya) testlari — kalitsiz, tarmoqsiz (AI mock).
import { assert, assertEquals } from "jsr:@std/assert@1";
import { defaultSettings } from "../functions/_shared/db.ts";
import { TelegramError } from "../functions/_shared/telegram.ts";
import {
  analyzeModeration,
  buildExcerpt,
  canMuteTarget,
  cheapFilter,
  isCapsSpam,
  isEligibleActor,
  isEventStale,
  isLessonContext,
  parseModerationSettings,
  sanitizeExcerpt,
  shouldModerateSender,
} from "../functions/_shared/logic/moderation.ts";
import {
  handleModeration,
  handleModerationCallback,
  resetModerationMemory,
} from "../functions/_shared/handlers/moderation.ts";
import type { ModerationEventRow } from "../functions/_shared/types.ts";

const STUDENT = {
  id: 1,
  tg_id: 1001,
  role: "student" as const,
  status: "active" as const,
  full_name: "Ali",
  username: "ali",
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
};

function settings(allOn = true) {
  return parseModerationSettings({
    enabled: true,
    warning_enabled: true,
    ai_check: true,
    ai_daily_per_group: 50,
    cooldown_minutes: 30,
    excerpt_enabled: true,
    excerpt_retention_days: 30,
    flood_count: 5,
    flood_window_seconds: 10,
  }, { enabled: allOn, ai_check: true, warning_enabled: true });
}

Deno.test("moderatsiya filtri: yolg'on ijobiy xavfsiz (lol, emoji, qisqa xabar, dars mavzusi)", () => {
  const s = settings();
  for (const text of [
    "salom",
    "lol",
    "😂😂😂",
    "ok",
    "rahmat",
    "Bugungi darsda 'ahmoq' so'zining tarjimasini o'rgandik",
    "Grammar mavzusi: misol uchun bu so'z gapda ishlatiladi",
    "Assalomu alaykum, vazifa qachon?",
  ]) {
    const result = cheapFilter({ text, settings: s, recent: [], nowMs: 1_000_000 });
    assertEquals(result.suspicious, false, `xavfsiz xabar bayroq bo'lmasin: ${text}`);
  }
  // Dars konteksti aniqlanadi.
  assert(isLessonContext("Bugungi darsda 'ahmoq' so'zining tarjimasini o'rgandik"));
  assert(!isLessonContext("sen ahmoqsan"));
});

Deno.test("moderatsiya filtri: haqorat, katta harf, takror va flood aniqlanadi", () => {
  const s = settings();
  const insult = cheapFilter({ text: "sen ahmoqsan", settings: s, recent: [], nowMs: 1_000_000 });
  assert(insult.suspicious);
  assertEquals(insult.kind, "conflict");
  assertEquals(insult.signals.words.length, 1);

  assert(isCapsSpam("BU NIMA BU NIMA ALLOH UCHUN"));
  assert(!isCapsSpam("Salom, bugun darsga keldim"));
  const caps = cheapFilter({ text: "BU NIMA BU NIMA ALLOH UCHUN", settings: s, recent: [], nowMs: 1_000_000 });
  assert(caps.suspicious);
  assertEquals(caps.kind, "spam");

  // Takror: bir xil matn 2 marta oldin yozilgan.
  const repeat = cheapFilter({
    text: "kelmading",
    settings: s,
    recent: [
      { text: "kelmading", at: 999_000 },
      { text: "Kelmading", at: 999_500 },
    ],
    nowMs: 1_000_000,
  });
  assert(repeat.suspicious);
  assert(repeat.signals.repeat);

  // Flood: 10 soniyada 4 ta oldingi + hozirgi = 5.
  const flood = cheapFilter({
    text: "salom",
    settings: s,
    recent: [
      { text: "a", at: 995_000 },
      { text: "b", at: 996_000 },
      { text: "c", at: 997_000 },
      { text: "d", at: 998_000 },
    ],
    nowMs: 1_000_000,
  });
  assert(flood.suspicious);
  assertEquals(flood.kind, "flood");
});

Deno.test("moderatsiya AI: faqat shubhali xabarda, per-guruh chegarasi va kill switch", async () => {
  const s = settings();
  const calls: { classify: number; quota: { groupId: number; limit: number }[] } = {
    classify: 0,
    quota: [],
  };
  const makeDeps = (options: {
    enabled?: boolean;
    quotaDay?: string | null;
    conflict?: boolean;
  } = {}) => ({
    aiEnabled: () => options.enabled !== false,
    consumeGroupQuota: (groupId: number, limit: number) => {
      calls.quota.push({ groupId, limit });
      return Promise.resolve(options.quotaDay === undefined ? "2026-12-17" : options.quotaDay);
    },
    classify: () => {
      calls.classify += 1;
      return Promise.resolve({
        conflict: options.conflict !== false,
        kind: "conflict" as const,
        confidence: 0.87,
      });
    },
  });

  // Xavfsiz xabar: AI ham, kvota ham chaqirilmaydi.
  const safe = await analyzeModeration({ text: "lol", groupId: 5 }, s, makeDeps());
  assertEquals(safe.flagged, false);
  assertEquals(calls.classify, 0);
  assertEquals(calls.quota.length, 0);

  // Shubhali + AI tasdiqladi; chegaralar sozlamadan (50), guruh id bilan.
  const confirmed = await analyzeModeration({ text: "sen ahmoqsan", groupId: 5 }, s, makeDeps());
  assert(confirmed.flagged);
  assert(confirmed.usedAi);
  assertEquals(confirmed.kind, "conflict");
  assertEquals(confirmed.confidence, 0.87);
  assertEquals(calls.classify, 1);
  assertEquals(calls.quota[0], { groupId: 5, limit: 50 });
  assertEquals(s.aiDailyPerGroup, 50);

  // AI "janjal emas" dedi — ogohlantirish yo'q.
  const cleared = await analyzeModeration(
    { text: "sen ahmoqsan", groupId: 5 },
    s,
    makeDeps({ conflict: false }),
  );
  assertEquals(cleared.flagged, false);
  assert(cleared.usedAi);

  // Kill switch: AI chaqirilmaydi, filtr natijasi qoladi.
  calls.classify = 0;
  calls.quota.length = 0;
  const off = await analyzeModeration({ text: "sen ahmoqsan", groupId: 5 }, s, makeDeps({ enabled: false }));
  assert(off.flagged);
  assertEquals(off.usedAi, false);
  assertEquals(calls.classify, 0);
  assertEquals(calls.quota.length, 0);

  // Guruh kunlik AI chegarasi tugagan: faqat filtr, classify chaqirilmaydi.
  const exhausted = await analyzeModeration(
    { text: "sen ahmoqsan", groupId: 5 },
    s,
    makeDeps({ quotaDay: null }),
  );
  assert(exhausted.flagged);
  assertEquals(exhausted.usedAi, false);
  assertEquals(exhausted.quotaExhausted, true);
  assertEquals(calls.classify, 0);

  // AI xato bersa ham filtr natijasi saqlanadi.
  const failing = await analyzeModeration({ text: "sen ahmoqsan", groupId: 5 }, s, {
    aiEnabled: () => true,
    consumeGroupQuota: () => Promise.resolve("2026-12-17"),
    classify: () => Promise.reject(new Error("AI down")),
  });
  assert(failing.flagged);
  assertEquals(failing.usedAi, false);
  assertEquals(failing.aiError, true);
});

Deno.test("moderatsiya excerpt: maks 80 belgi, havola/telefon/username olib tashlanadi, o'chirish mumkin", () => {
  const raw = "Sen ahmoqsan! Yozing https://t.me/spam @ali_uz +998 90 123 45 67 " + "x".repeat(200);
  const clean = sanitizeExcerpt(raw);
  assert(clean.length <= 80, `excerpt 80 belgidan oshmasin: ${clean.length}`);
  assert(!clean.includes("https://"));
  assert(!clean.includes("@ali_uz"));
  assert(!clean.includes("998"));
  assert(clean.endsWith("…"));
  assertEquals(sanitizeExcerpt("salom dunyo"), "salom dunyo");

  const s = settings();
  const excerpt = buildExcerpt(raw, s);
  assert(excerpt && excerpt.length <= 80);
  assert(excerpt !== raw);
  // Sozlama o'chirilgan bo'lsa excerpt NULL bo'lishi mumkin.
  const noExcerpt = buildExcerpt(raw, parseModerationSettings({ excerpt_enabled: false }, null));
  assertEquals(noExcerpt, null);
});

Deno.test("moderatsiya: bot/ustoz/admin xabarlariga javob bermaydi; callback huquqlari", () => {
  const base = {
    isBot: false,
    isTeacher: false,
    isAdmin: false,
    role: "student" as string | null,
    status: "active" as string | null,
    text: "sen ahmoqsan",
    isCommand: false,
  };
  assert(shouldModerateSender(base));
  assert(!shouldModerateSender({ ...base, isBot: true }));
  assert(!shouldModerateSender({ ...base, isTeacher: true }));
  assert(!shouldModerateSender({ ...base, isAdmin: true }));
  assert(!shouldModerateSender({ ...base, role: "teacher" }));
  assert(!shouldModerateSender({ ...base, role: "admin" }));
  assert(!shouldModerateSender({ ...base, status: "blocked" }));
  assert(!shouldModerateSender({ ...base, isCommand: true }));
  assert(!shouldModerateSender({ ...base, text: "   " }));

  assert(isEligibleActor("admin", false));
  assert(isEligibleActor("teacher", true));
  assert(!isEligibleActor("teacher", false)); // boshqa guruh ustozi
  assert(!isEligibleActor("student", true)); // o'quvchi bosa olmaydi
  assert(!isEligibleActor(null, false));

  const now = new Date("2026-12-17T12:00:00Z");
  assert(isEventStale("2026-12-15T12:00:00Z", now, 24 * 3_600_000));
  assert(!isEventStale("2026-12-17T11:00:00Z", now, 24 * 3_600_000));

  assert(canMuteTarget({ role: "student" }));
  assert(!canMuteTarget({ role: "teacher" }));
  assert(!canMuteTarget({ role: "admin" }));
  assert(!canMuteTarget(null));
});

// ------------------------------------------------------- handler darajasidagi testlar
class ModFakeDb {
  events: ModerationEventRow[] = [];
  outbox: Record<string, unknown>[] = [];
  audits: Record<string, unknown>[] = [];
  warnings: string[] = [];
  teachers: number[] = [5001];
  aiEnabled = false;
  quotaDay: string | null = "2026-12-17";
  quotaCalls: { groupId: number; limit: number }[] = [];
  users = new Map<number, Record<string, unknown>>([
    [1001, STUDENT],
    [5001, { ...STUDENT, id: 700, tg_id: 5001, role: "teacher", full_name: "Ustoz" }],
    [5002, { ...STUDENT, id: 701, tg_id: 5002, role: "teacher", full_name: "Boshqa ustoz" }],
    [5003, { ...STUDENT, id: 702, tg_id: 5003, role: "admin", full_name: "Admin" }],
  ]);
  teacherOf = new Set<number>([700]);
  seq = 1;

  getBotSettings(keys: string[]) {
    const all: Record<string, Record<string, unknown> | null> = {
      moderation: {
        enabled: true,
        warning_enabled: true,
        ai_check: true,
        ai_daily_per_group: 50,
        cooldown_minutes: 30,
        excerpt_enabled: true,
        excerpt_retention_days: 30,
      },
      group_guard: { enabled: true },
      ai: { enabled: this.aiEnabled },
      ai_pricing: {},
    };
    const out: Record<string, Record<string, unknown> | null> = {};
    for (const key of keys) out[key] = all[key] ?? null;
    return Promise.resolve(out);
  }
  groupByChat() {
    return Promise.resolve({ id: 5, title: "IELTS-1", chat_id: -1001 });
  }
  consumeModerationAi(groupId: number, limit: number) {
    this.quotaCalls.push({ groupId, limit });
    return Promise.resolve(this.quotaDay);
  }
  chatTitle() {
    return Promise.resolve("IELTS-1");
  }
  templateRows() {
    return Promise.resolve([]);
  }
  createModerationEvent(input: Record<string, unknown>) {
    const row = {
      id: this.seq++,
      status: "new",
      created_at: new Date().toISOString(),
      ...input,
    } as unknown as ModerationEventRow;
    this.events.push(row);
    return Promise.resolve(row);
  }
  updateModerationEvent(id: number, patch: Record<string, unknown>) {
    const row = this.events.find((item) => item.id === id);
    if (row) Object.assign(row, patch);
    return Promise.resolve();
  }
  hasRecentModerationWarning(chatId: number, userId: number, sinceIso: string) {
    return Promise.resolve(this.events.some((row) =>
      (row as unknown as Record<string, unknown>).chat_id === chatId &&
      row.user_id === userId && row.warning_sent_at && row.warning_sent_at >= sinceIso
    ));
  }
  enqueueOutbox(input: Record<string, unknown>) {
    this.outbox.push(input);
    return Promise.resolve(true);
  }
  groupTeacherTgIds() {
    return Promise.resolve(this.teachers);
  }
  moderationEventById(id: number) {
    return Promise.resolve(this.events.find((row) => row.id === id) ?? null);
  }
  userByTg(tgId: number) {
    return Promise.resolve((this.users.get(tgId) ?? null) as never);
  }
  userById(id: number) {
    const found = [...this.users.values()].find((u) => u.id === id) ?? null;
    return Promise.resolve(found as never);
  }
  isGroupTeacher(chatId: number, userId: number) {
    return Promise.resolve(chatId === -1001 && this.teacherOf.has(userId));
  }
  claimModerationDecision(id: number, chatId: number, status: string, actedBy: number, nowIso: string) {
    const row = this.events.find((item) =>
      item.id === id && item.chat_id === chatId && (item.status === "new" || item.status === "warned")
    );
    if (!row) return Promise.resolve(false);
    Object.assign(row, { status, acted_by: actedBy, acted_at: nowIso });
    return Promise.resolve(true);
  }
  writeAudit(input: Record<string, unknown>) {
    this.audits.push(input);
    return Promise.resolve();
  }
}

function fakeTg(options: { restrictError?: Error } = {}) {
  const restricted: Record<string, unknown>[] = [];
  return {
    restricted,
    restrictChatMember(chatId: number, userId: number, until: number, permissions: Record<string, boolean>) {
      if (options.restrictError) return Promise.reject(options.restrictError);
      restricted.push({ chatId, userId, until, permissions });
      return Promise.resolve();
    },
    editMessage() {
      return Promise.resolve();
    },
  };
}

function fakeCtx(db: ModFakeDb, tg: ReturnType<typeof fakeTg>, options: {
  text?: string;
  senderTg?: number;
} = {}) {
  const message = {
    message_id: 55,
    chat: { id: -1001, type: "supergroup" as const },
    from: { id: options.senderTg ?? 1001, is_bot: false, first_name: "Ali" },
    text: options.text ?? "sen ahmoqsan",
    date: 1,
  };
  return {
    tg,
    db,
    settings: defaultSettings(),
    update: { update_id: 1, message },
    sender: message.from,
    chatId: -1001,
    threadId: 5,
    message,
    user: options.senderTg && options.senderTg !== 1001 ? null : STUDENT,
    isGroup: true,
    isChannel: false,
    isTeacher: false,
    isAdmin: false,
    state: null,
    data: {},
  } as never;
}

Deno.test("moderatsiya handler: shubhali xabar hodisa yozadi, excerpt qisqa, ogohlantirish bir marta, ustoz xabari mazmunsiz", async () => {
  resetModerationMemory();
  const db = new ModFakeDb();
  db.aiEnabled = false;
  const tg = fakeTg();
  const raw = "sen ahmoqsan va yana juda ko'p uzun matn boshqa so'zlar bilan davom etadi shu yerda;";
  const ctx = fakeCtx(db, tg, { text: raw });
  const first = await handleModeration(ctx);
  assert(first.flagged);
  assertEquals(db.events.length, 1);
  const event = db.events[0];
  assertEquals(event.kind, "conflict");
  assert(event.excerpt && event.excerpt.length <= 80);
  assert(event.excerpt !== raw, "to'liq matn saqlanmaydi");
  assertEquals(db.quotaCalls.length, 0, "AI o'chiq bo'lsa kvota olinmaydi");

  // Yumshoq ogohlantirish + ustozga mazmunsiz xabar.
  const warning = db.outbox.filter((m) => m.kind === "conflict");
  assertEquals(warning.length, 1);
  assertEquals(warning[0].reply_to_message_id, 55);
  const teacher = db.outbox.filter((m) => m.kind === "conflict_teacher");
  assertEquals(teacher.length, 1);
  assertEquals(teacher[0].chat_id, 5001);
  assert(!String(teacher[0].text).includes("ahmoq"), "ustozga matn mazmuni yuborilmaydi");
  assert(String(teacher[0].text).includes("https://t.me/c/1/55"));
  assert(teacher[0].reply_markup);
  assertEquals(teacher[0].reply_markup && JSON.stringify(teacher[0].reply_markup).includes("mod:mute:"), true);

  // Cooldown: 30 daqiqa ichida ikkinchi xabar — yangi ogohlantirish yo'q.
  const second = await handleModeration(fakeCtx(db, tg, { text: "sen yana ahmoqsan" }));
  assert(second.flagged);
  assertEquals(db.events.length, 2);
  assertEquals(db.outbox.filter((m) => m.kind === "conflict").length, 1);
});

Deno.test("moderatsiya handler: xavfsiz xabarlar (lol/emoji) hodisa yaratmaydi va AI chaqirilmaydi", async () => {
  resetModerationMemory();
  const db = new ModFakeDb();
  db.aiEnabled = true;
  const tg = fakeTg();
  for (const text of ["lol", "😂😂😂", "salom"]) {
    const outcome = await handleModeration(fakeCtx(db, tg, { text }));
    assertEquals(outcome.flagged, false);
  }
  assertEquals(db.events.length, 0);
  assertEquals(db.outbox.length, 0);
  assertEquals(db.quotaCalls.length, 0);
});

Deno.test("moderatsiya callback: faqat shu guruh ustozi/admin, ikki marta mute yo'q, audit faqat tasdiqda", async () => {
  const db = new ModFakeDb();
  const tg = fakeTg();
  const row = await db.createModerationEvent({
    chat_id: -1001,
    message_id: 55,
    user_id: STUDENT.id,
    group_id: 5,
    kind: "conflict",
    status: "warned",
    created_at: new Date().toISOString(),
  });
  const callbackCtx = (senderTg: number, eventId = row.id, chat = { id: -1001, type: "supergroup" }) => ({
    tg,
    db,
    settings: defaultSettings(),
    sender: { id: senderTg, is_bot: false, first_name: "X" },
    chatId: chat.id,
    callback: {
      id: "cb1",
      from: { id: senderTg, is_bot: false, first_name: "X" },
      message: { message_id: 500, chat, date: 1 },
      data: `mod:mute:${eventId}`,
      chat_instance: "x",
    },
    isGroup: chat.id < 0,
    isChannel: false,
    isTeacher: false,
    isAdmin: false,
    user: null,
    state: null,
    data: {},
  }) as never;

  // Boshqa guruh ustozi (role=teacher, lekin shu guruh ustozi emas) — rad.
  const foreign = await handleModerationCallback(callbackCtx(5002), ["mod", "mute", String(row.id)]);
  assert(foreign.toast.toLowerCase().includes("faqat shu guruh ustozi"));
  assertEquals(tg.restricted.length, 0);
  assertEquals(db.audits.length, 0);

  // O'quvchi o'zi bosa olmaydi.
  const student = await handleModerationCallback(callbackCtx(1001), ["mod", "mute", String(row.id)]);
  assert(student.toast.toLowerCase().includes("faqat shu guruh ustozi"));
  assertEquals(tg.restricted.length, 0);

  // Callback boshqa guruhdan kelsa — rad (event boshqa chatga tegishli).
  const wrongChat = await handleModerationCallback(
    callbackCtx(5001, row.id, { id: -2002, type: "supergroup" }),
    ["mod", "mute", String(row.id)],
  );
  assert(wrongChat.toast.includes("boshqa guruh"));
  assertEquals(tg.restricted.length, 0);

  // Guruh ustozi — mute 10 daq, audit bir marta.
  const ok = await handleModerationCallback(callbackCtx(5001), ["mod", "mute", String(row.id)]);
  assertEquals(ok.toast, "Mute 10 daq");
  assertEquals(tg.restricted.length, 1);
  assertEquals(tg.restricted[0].chatId, -1001);
  assertEquals(tg.restricted[0].userId, 1001);
  assertEquals(tg.restricted[0].permissions, { can_send_messages: false });
  assertEquals(db.audits.length, 1);
  assertEquals(db.audits[0].action, "moderation.mute");
  const detail = db.audits[0].detail as Record<string, unknown>;
  assertEquals(detail.target_user_id, 1);
  assertEquals(detail.decision, "mute");
  assertEquals(detail.actor_user_id, 700);

  // Ikkinchi marta bosilsa — yana mute qilinmaydi.
  const twice = await handleModerationCallback(callbackCtx(5001), ["mod", "mute", String(row.id)]);
  assert(twice.toast.includes("allaqachon"));
  assertEquals(tg.restricted.length, 1);
  assertEquals(db.audits.length, 1);
});

Deno.test("moderatsiya callback: ustoz/admin'ga mute yo'q, eskirgan hodisa va huquq xatosi", async () => {
  const db = new ModFakeDb();
  const tg = fakeTg();
  const actorTg = 5003; // admin
  const make = (userId: number, createdIso = new Date().toISOString()) =>
    db.createModerationEvent({
      chat_id: -1001,
      message_id: 56,
      user_id: userId,
      group_id: 5,
      kind: "conflict",
      status: "warned",
      created_at: createdIso,
    });
  const ctxFor = (eventId: number) => ({
    tg,
    db,
    settings: defaultSettings(),
    sender: { id: actorTg, is_bot: false, first_name: "Admin" },
    chatId: actorTg, // shaxsiy chat
    callback: {
      id: "cb2",
      from: { id: actorTg, is_bot: false, first_name: "Admin" },
      message: { message_id: 501, chat: { id: actorTg, type: "private" }, date: 1 },
      data: `mod:mute:${eventId}`,
      chat_instance: "x",
    },
    isGroup: false,
    isChannel: false,
    isTeacher: false,
    isAdmin: false,
    user: null,
    state: null,
    data: {},
  }) as never;

  // Ustoz nishoni — mute qo'llanmaydi.
  const teacherEvent = await make(700);
  const teacherResult = await handleModerationCallback(ctxFor(teacherEvent.id), ["mod", "mute", String(teacherEvent.id)]);
  assert(teacherResult.toast.includes("faqat o'quvchiga"));
  assertEquals(tg.restricted.length, 0);
  assertEquals(db.audits.length, 0);

  // Eskirgan hodisa.
  const stale = await make(STUDENT.id, "2026-12-14T00:00:00Z");
  const staleResult = await handleModerationCallback(ctxFor(stale.id), ["mod", "mute", String(stale.id)]);
  assert(staleResult.toast.includes("eskirgan"));
  assertEquals(tg.restricted.length, 0);

  // Bot huquqi yetmasa — tushunarli xabar, audit yo'q, holat qaytadi.
  const limited = await make(STUDENT.id);
  const failingTg = fakeTg({
    restrictError: new TelegramError(
      "restrictChatMember",
      "Bad Request: not enough rights to restrict/unrestrict chat member",
      400,
    ),
  });
  const failingCtx = ctxFor(limited.id);
  (failingCtx as unknown as { tg: unknown }).tg = failingTg;
  const failed = await handleModerationCallback(failingCtx, ["mod", "mute", String(limited.id)]);
  assert(failed.toast.includes("huquqi yetarli emas"));
  assertEquals(db.audits.length, 0);
  assertEquals(db.events.find((e) => e.id === limited.id)?.status, "new");

  // Kechirish — holat dismissed, audit yoziladi.
  const dismissable = await make(STUDENT.id);
  const dismissed = await handleModerationCallback(ctxFor(dismissable.id), ["mod", "ok", String(dismissable.id)]);
  assertEquals(dismissed.toast, "Kechirildi");
  assertEquals(db.events.find((e) => e.id === dismissable.id)?.status, "dismissed");
  assertEquals(db.audits.length, 1);
  assertEquals(db.audits[0].action, "moderation.dismiss");
});
