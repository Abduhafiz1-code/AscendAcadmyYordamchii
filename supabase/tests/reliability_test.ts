/**
 * Ishonchlilik testlari: 0.2 sxema qo'riqchisi, 1.3 update urinishlari,
 * 2.x xabar bo'laklash, 4.x AI zaxirasi/ishonch chegaralari, 5.1 muddat.
 *
 * `deno test --allow-env --allow-read supabase/tests`
 */
import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import {
  AiError,
  gradeSubmission,
  providerBlocked,
  readHandwriting,
  resetAiBreakers,
  transcribeAudio,
} from "../functions/_shared/ai.ts";
import { Db } from "../functions/_shared/db.ts";
import { htmlToPlain, splitMessage } from "../functions/_shared/logic/format.ts";
import { extractDue, parseDue } from "../functions/_shared/logic/taskParse.ts";
import {
  parseDeclaredSchema,
  REQUIRED_SCHEMA,
  schemaGaps,
} from "../functions/_shared/schemaCheck.ts";
import type { TaskRow } from "../functions/_shared/types.ts";

// ------------------------------------------------------------------ yordamchilar
const realFetch = globalThis.fetch;

function restore(): void {
  globalThis.fetch = realFetch;
  resetAiBreakers();
  for (const name of ["AI_API_KEY", "GROQ_API_KEY", "AI_PROVIDER"]) Deno.env.delete(name);
}

function stubGemini(text: string): void {
  globalThis.fetch = (() =>
    Promise.resolve(
      new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }],
      })),
    )) as typeof fetch;
}

const GRADE_TASK = {
  kind: "class",
  prompt: "Write 8 sentences about your day",
  title: "Writing",
  answer_key: null,
  criteria: null,
} as unknown as Pick<TaskRow, "kind" | "prompt" | "title" | "answer_key" | "criteria">;

// ------------------------------------------------------------------ 2) format
Deno.test("uzun xabar 3900 belgidan oshmaydigan bo'laklarga bo'linadi", () => {
  const text = Array.from({ length: 400 }, (_, index) => `Qator ${index}: ${"so'z ".repeat(6)}`)
    .join("\n");
  const chunks = splitMessage(text, 3900);
  assert(chunks.length > 1, "matn bo'laklarga bo'linishi kerak");
  for (const chunk of chunks) assert(chunk.length <= 3900);
  assertEquals(
    chunks.join("\n").replace(/\s+/g, ""),
    text.replace(/\s+/g, ""),
    "hech qanday matn yo'qolmaydi",
  );
});

Deno.test("qisqa xabar bo'linmaydi va HTML oddiy matnga aylanadi", () => {
  assertEquals(splitMessage("Salom").length, 1);
  assertEquals(htmlToPlain("<b>Salom</b> &amp; xayr"), "Salom & xayr");
  assertEquals(htmlToPlain("Birinchi<br/>ikkinchi"), "Birinchi\nikkinchi");
});

// ------------------------------------------------------- 0.2) sxema qo'riqchisi
Deno.test("migrationlar kod ishlatadigan barcha ustunlarni e'lon qiladi", async () => {
  const dir = new URL("../migrations/", import.meta.url);
  let sql = "";
  for await (const entry of Deno.readDir(dir)) {
    if (entry.isFile && entry.name.endsWith(".sql")) {
      sql += `\n${await Deno.readTextFile(new URL(entry.name, dir))}`;
    }
  }
  const gaps = schemaGaps(parseDeclaredSchema(sql));
  assertEquals(gaps, [], `migrationda yetishmayapti: ${gaps.join(", ")}`);
  // `REQUIRED_SCHEMA` bo'sh bo'lib qolmasin.
  assert(Object.keys(REQUIRED_SCHEMA).length >= 10);
  assert(REQUIRED_SCHEMA.processed_updates.includes("status"));
});

// -------------------------------------------------- 5.1) muddatni tushunish
const NOW = new Date("2026-12-05T00:00:00Z"); // 05-dekabr, 05:00 Toshkent
const at = (iso: string) => new Date(iso).toISOString();

Deno.test("muddat: soat 20:00 gacha / 20:00 ga qadar / kechgacha", () => {
  assertEquals(extractDue("Iltimos, soat 20:00 gacha yuboring", NOW).due?.toISOString(), at("2026-12-05T15:00:00Z"));
  assertEquals(extractDue("20:00 ga qadar topshiring", NOW).due?.toISOString(), at("2026-12-05T15:00:00Z"));
  assertEquals(extractDue("Bugun kechgacha yuboring", NOW).due?.toISOString(), at("2026-12-05T18:59:00Z"));
});

Deno.test("muddat: ertaga soat 9 gacha va 2 kunda", () => {
  assertEquals(extractDue("Ertaga soat 9 gacha yuboring", NOW).due?.toISOString(), at("2026-12-06T04:00:00Z"));
  assertEquals(extractDue("2 kunda topshiring", NOW).due?.toISOString(), at("2026-12-07T00:00:00Z"));
  assertEquals(parseDue("3 kun", NOW)?.toISOString(), at("2026-12-08T00:00:00Z"));
  assertEquals(parseDue("6 soat", NOW)?.toISOString(), at("2026-12-05T06:00:00Z"));
});

Deno.test("muddat: 5-dekabrgacha va 5.12.2026", () => {
  assertEquals(extractDue("5-dekabrgacha yuboring", NOW).due?.toISOString(), at("2026-12-05T18:59:00Z"));
  assertEquals(extractDue("Muddat: 5.12.2026", NOW).due?.toISOString(), at("2026-12-05T18:59:00Z"));
});

Deno.test("muddat: hafta kuni + vaqt (juma kuni soat 18:00)", () => {
  const due = extractDue("Juma kuni soat 18:00 gacha yuboring", NOW).due;
  assert(due, "juma kuni tanilishi kerak");
  const local = new Date(due!.getTime() + 5 * 3_600_000);
  assertEquals(local.getUTCDay(), 5, "juma bo'lishi kerak");
  assertEquals(local.getUTCHours(), 18);
  assertEquals(local.getUTCMinutes(), 0);
});

Deno.test("muddat: «kuniga 5 ta gap» muddat emas", () => {
  assertEquals(extractDue("Har kuniga 5 ta gap yozing", NOW).due, null);
  assertEquals(extractDue("Kuniga 2 soat mashq qiling", NOW).due, null);
});

// ------------------------------------------------ 4.1) AI zaxirasi va breaker
Deno.test("ikkala AI ham ishlamasa allFailed, 3 xatodan keyin provayder to'xtatiladi", async () => {
  Deno.env.set("AI_API_KEY", "test-key");
  Deno.env.set("AI_PROVIDER", "gemini");
  Deno.env.delete("GROQ_API_KEY");
  resetAiBreakers();
  stubGemini("bu JSON emas");
  try {
    const input = { task: GRADE_TASK, studentName: "Ali", answerText: "Javobim", media: [] };
    let last: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await gradeSubmission(input);
      } catch (error) {
        last = error;
      }
    }
    assert(last instanceof AiError, "xato AiError bo'lishi kerak");
    assertEquals((last as AiError).allFailed, true, "javob navbatga qo'yilishi kerak");
    assertEquals(providerBlocked("gemini"), true, "ketma-ket xatolardan keyin to'xtatiladi");
  } finally {
    restore();
  }
});

Deno.test("zaxiraga o'tish sharti: buzuq JSON da Groq sinaladi va ai_provider=groq qaytadi", async () => {
  Deno.env.set("AI_API_KEY", "test-key");
  Deno.env.set("AI_PROVIDER", "gemini");
  Deno.env.set("GROQ_API_KEY", "groq-test");
  resetAiBreakers();
  const urls: string[] = [];
  globalThis.fetch = ((url: string) => {
    urls.push(String(url));
    if (String(url).includes("groq.com")) {
      return Promise.resolve(new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({ score: 8, feedback: "Zaxira bahosi", confidence: 0.8, done: true }),
          },
        }],
      })));
    }
    return Promise.resolve(new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: "buzuq" }] }, finishReason: "STOP" }],
    })));
  }) as typeof fetch;
  try {
    const result = await gradeSubmission({
      task: GRADE_TASK,
      studentName: "Ali",
      answerText: "Javobim",
      media: [],
    });
    assertEquals(result.provider, "groq");
    assertEquals(result.score, 8);
    assert(urls.some((url) => url.includes("groq.com")), "Groq chaqirilishi kerak");
  } finally {
    restore();
  }
});

Deno.test("Gemini kvotasi tugasa ovoz zaxira AI'ga yuborilmaydi, transkript bo'yicha baholanadi", async () => {
  Deno.env.set("AI_API_KEY", "test-key");
  Deno.env.set("AI_PROVIDER", "gemini");
  Deno.env.set("GROQ_API_KEY", "groq-test");
  resetAiBreakers();
  const groqBodies: string[] = [];
  let geminiAudioPart = false;
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    const href = String(url);
    const body = typeof init?.body === "string" ? init.body : "";
    if (href.includes("groq.com")) {
      groqBodies.push(body);
      return Promise.resolve(new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({ score: 7, feedback: "Zaxira bahosi", confidence: 0.7, done: true }),
          },
        }],
      })));
    }
    if (body.includes("audio/ogg")) geminiAudioPart = true;
    return Promise.resolve(new Response(
      JSON.stringify({ error: { code: 429, message: "You exceeded your current quota" } }),
      { status: 429 },
    ));
  }) as typeof fetch;
  try {
    const result = await gradeSubmission({
      task: GRADE_TASK,
      studentName: "Ali",
      answerText: "Bugun maktabga bordim va dars qildim",
      media: [],
      audio: { mimeType: "audio/ogg", base64: "AA==" },
    });
    assertEquals(result.provider, "groq");
    assertEquals(result.score, 7);
    assert(geminiAudioPart, "Gemini ovozni eshitishi kerak (talaffuz bahosi)");
    assert(groqBodies.length > 0, "Groq chaqirilishi kerak");
    for (const body of groqBodies) {
      assertEquals(body.includes("audio/ogg"), false, "Groq'ga ovoz yuborilmaydi");
      assertStringIncludes(body, "Bugun maktabga bordim");
    }
  } finally {
    restore();
  }
});

// -------------------------------------------- 4.3) qo'lyozma ishonchi
Deno.test("qo'lyozma legibility qiymati saqlanadi (past ishonch baholanmaydi)", async () => {
  Deno.env.set("AI_API_KEY", "test-key");
  Deno.env.set("AI_PROVIDER", "gemini");
  Deno.env.delete("GROQ_API_KEY");
  resetAiBreakers();
  stubGemini(JSON.stringify({
    transcript: "Bugun maktabga bordim [unclear]",
    legibility: 0.2,
    unreadable_parts: ["oxirgi so'z"],
  }));
  try {
    const result = await readHandwriting({
      media: [{ mimeType: "image/jpeg", base64: "AA==" }],
      allowFallback: false,
    });
    assertEquals(result.legibility, 0.2);
    assertStringIncludes(result.transcript, "[unclear]");
  } finally {
    restore();
  }
});

Deno.test("zaxira AI (Groq) qo'lyozmani baholamaydi: legibility 0", async () => {
  Deno.env.delete("AI_API_KEY");
  Deno.env.set("GROQ_API_KEY", "groq-test");
  resetAiBreakers();
  globalThis.fetch = (() =>
    Promise.resolve(new Response(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            transcript: "O'qilgan matn",
            legibility: 0.95,
            unreadable_parts: [],
          }),
        },
      }],
    })))) as typeof fetch;
  try {
    const result = await readHandwriting({
      media: [{ mimeType: "image/jpeg", base64: "AA==" }],
    });
    assertEquals(result.provider, "groq");
    assertEquals(result.legibility, 0, "zaxira rejimda ishonch 0 — ustoz tekshiradi");
  } finally {
    restore();
  }
});

// ----------------------------------------------- 4.4) ovoz ishonchi (Whisper)
Deno.test("Whisper no_speech_prob/avg_logprob dan audioQuality hisoblanadi", async () => {
  Deno.env.delete("AI_API_KEY");
  Deno.env.set("GROQ_API_KEY", "groq-test");
  resetAiBreakers();
  const stub = (payload: Record<string, unknown>) =>
    (() => Promise.resolve(new Response(JSON.stringify(payload)))) as typeof fetch;

  try {
    globalThis.fetch = stub({
      text: "salom",
      segments: [{ no_speech_prob: 0.95, avg_logprob: -1.1 }],
    });
    const quiet = await transcribeAudio({ mimeType: "audio/ogg", base64: "AA==" });
    assert(quiet.audioQuality < 0.1, `jim audio past ishonch: ${quiet.audioQuality}`);

    globalThis.fetch = stub({
      text: "Bugun havo juda yaxshi",
      segments: [{ no_speech_prob: 0.02, avg_logprob: -0.2 }],
    });
    const clear = await transcribeAudio({ mimeType: "audio/ogg", base64: "AA==" });
    assert(clear.audioQuality > 0.7, `aniq audio yuqori ishonch: ${clear.audioQuality}`);
    assertEquals(clear.provider, "groq");
  } finally {
    restore();
  }
});

// ------------------------------------------------------- PostgREST soxta klienti
type Row = Record<string, unknown>;
interface DbResult {
  data: unknown;
  error: { code?: string; message: string } | null;
}

class FakeQuery implements PromiseLike<DbResult> {
  private filters: [string, unknown][] = [];
  private op: "select" | "insert" | "update" | "delete" | "upsert" = "select";
  private payload: Row | null = null;
  private expectSingle = false;

  constructor(private client: FakeClient, private table: string) {}

  select(_columns = "*"): this {
    return this;
  }
  insert(row: Row): this {
    this.op = "insert";
    this.payload = row;
    return this;
  }
  update(patch: Row): this {
    this.op = "update";
    this.payload = patch;
    return this;
  }
  delete(): this {
    this.op = "delete";
    return this;
  }
  upsert(row: Row): this {
    this.op = "upsert";
    this.payload = row;
    return this;
  }
  eq(column: string, value: unknown): this {
    this.filters.push([column, value]);
    return this;
  }
  is(column: string, value: unknown): this {
    this.filters.push([column, value]);
    return this;
  }
  in(column: string, values: unknown[]): this {
    this.filters.push([`in:${column}`, values]);
    return this;
  }
  or(filter: string): this {
    this.filters.push(["__or", filter]);
    return this;
  }
  order(): this {
    return this;
  }
  limit(): this {
    return this;
  }
  maybeSingle(): Promise<DbResult> {
    this.expectSingle = true;
    return this.run();
  }
  single(): Promise<DbResult> {
    this.expectSingle = true;
    return this.run();
  }
  then<T1 = DbResult, T2 = never>(
    onfulfilled?: ((value: DbResult) => T1 | PromiseLike<T1>) | null,
    onrejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null,
  ): PromiseLike<T1 | T2> {
    return this.run().then(onfulfilled, onrejected);
  }

  private matches(row: Row): boolean {
    return this.filters.every(([column, value]) => {
      if (column === "__or") return matchOr(row, String(value));
      if (column.startsWith("in:")) {
        return (value as unknown[]).map(String).includes(String(row[column.slice(3)]));
      }
      return row[column] === value;
    });
  }

  private run(): Promise<DbResult> {
    const rows = this.client.table(this.table);
    this.client.calls.push({ table: this.table, op: this.op });

    if (this.op === "insert") {
      const row = this.payload!;
      if (this.table === "processed_updates" && rows.some((r) => r.update_id === row.update_id)) {
        return Promise.resolve({
          data: null,
          error: { code: "23505", message: "duplicate key value violates unique constraint" },
        });
      }
      rows.push({ ...row });
      return Promise.resolve({ data: this.expectSingle ? { ...row } : [{ ...row }], error: null });
    }

    if (this.op === "upsert") {
      const row = this.payload!;
      const key = this.table === "bot_chats" ? "chat_id" : Object.keys(row)[0];
      const index = rows.findIndex((existing) => existing[key] === row[key]);
      if (index >= 0) rows[index] = { ...rows[index], ...row };
      else rows.push({ ...row });
      return Promise.resolve({ data: [{ ...row }], error: null });
    }

    if (this.op === "update") {
      const matched = rows.filter((row) => this.matches(row));
      for (const row of matched) Object.assign(row, this.payload);
      return Promise.resolve({ data: matched.map((row) => ({ ...row })), error: null });
    }

    if (this.op === "delete") {
      for (let index = rows.length - 1; index >= 0; index--) {
        if (this.matches(rows[index])) rows.splice(index, 1);
      }
      return Promise.resolve({ data: null, error: null });
    }

    const matched = rows.filter((row) => this.matches(row));
    if (this.expectSingle) {
      return Promise.resolve({ data: matched[0] ? { ...matched[0] } : null, error: null });
    }
    return Promise.resolve({ data: matched.map((row) => ({ ...row })), error: null });
  }
}

/** PostgREST `or=col.is.null,col.eq.N` filtrini taqlid qiladi. */
function matchOr(row: Row, filter: string): boolean {
  return filter.split(",").some((part) => {
    const [column, op, ...rest] = part.trim().split(".");
    const value = rest.join(".");
    if (op === "is" && value === "null") return row[column] == null;
    if (op === "eq") return String(row[column]) === value;
    return false;
  });
}

class FakeClient {
  private tables = new Map<string, Row[]>();
  calls: { table: string; op: string }[] = [];

  table(name: string): Row[] {
    let rows = this.tables.get(name);
    if (!rows) {
      rows = [];
      this.tables.set(name, rows);
    }
    return rows;
  }
  from(name: string): FakeQuery {
    return new FakeQuery(this, name);
  }
}

function fakeDb(client: FakeClient): Db {
  return new Db(client as unknown as never);
}

// ------------------------------------------------- 1.3) update urinishlari
Deno.test("update: dublikat qayta ishlanmaydi, eskirgan urinish qayta olinadi, 3 urinishdan keyin failed", async () => {
  const client = new FakeClient();
  const database = fakeDb(client);

  assertEquals(await database.claimUpdate(7001), "fresh");
  assertEquals(await database.claimUpdate(7001), "duplicate", "processing holati takrorlanmaydi");

  await database.releaseUpdate(7001);
  assertEquals(await database.claimUpdate(7001), "fresh", "2-urinish");
  await database.releaseUpdate(7001);
  assertEquals(await database.claimUpdate(7001), "fresh", "3-urinish");
  await database.releaseUpdate(7001);
  assertEquals(await database.claimUpdate(7001), "failed", "3 urinishdan keyin to'xtaydi");
  assertEquals(await database.claimUpdate(7001), "duplicate", "failed update qayta olinmaydi");

  const stored = client.table("processed_updates")[0];
  assertEquals(stored.status, "failed");
  assert(String(stored.last_error ?? "").length > 0);
});

Deno.test("update: muvaffaqiyatli finish'dan keyin dublikat (finishUpdate xatosi asosiy ishni buzmaydi)", async () => {
  const client = new FakeClient();
  const database = fakeDb(client);
  assertEquals(await database.claimUpdate(7002), "fresh");
  await database.finishUpdate(7002);
  assertEquals(client.table("processed_updates")[0].status, "done");
  assertEquals(await database.claimUpdate(7002), "duplicate");
});

// ------------------------------------------------- T1) guruh izolyatsiyasi
Deno.test("A guruhdagi vazifa B guruhda ko'rinmaydi", async () => {
  const client = new FakeClient();
  const database = fakeDb(client);
  client.table("tasks").push(
    {
      id: 1,
      kind: "class",
      chat_id: -1001,
      thread_id: 5,
      status: "active",
      created_at: "2026-12-01T00:00:00Z",
      message_id: 11,
    },
    {
      id: 2,
      kind: "class",
      chat_id: -2002,
      thread_id: 5,
      status: "active",
      created_at: "2026-12-02T00:00:00Z",
      message_id: 21,
    },
  );

  const rows = await database.answerableTasksInChat(9, -1001);
  assertEquals(rows.map((row) => row.id), [1], "faqat shu guruh vazifasi");

  const latest = await database.latestTaskInThread(-2002, 5);
  assertEquals(latest?.id, 2);
  assertEquals(await database.latestTaskInThread(-1001, 99), null, "boshqa bo'lim vazifasi qaytmaydi");
});

// ------------------------------------------------- 2.x) chat migratsiyasi
Deno.test("guruh superguruhga aylansa chat_id hamma jadvalda yangilanadi", async () => {
  const client = new FakeClient();
  client.table("tasks").push({ id: 1, chat_id: -1001 });
  client.table("submissions").push({ id: 2, chat_id: -1001 });
  client.table("topics").push({ id: 3, chat_id: -1001 });
  client.table("outbox").push({ id: 4, chat_id: -1001, status: "pending" });
  client.table("outbox").push({ id: 5, chat_id: -1001, status: "sent" });
  client.table("moderation_events").push({ id: 6, chat_id: -1001 });
  client.table("bot_chats").push({ chat_id: -1001, title: "Eski guruh", active: true });
  client.table("app_settings").push({ id: true, group_chat_id: -1001 });

  await fakeDb(client).migrateChat(-1001, -2002, "Yangi guruh");

  for (const table of ["tasks", "submissions", "topics", "moderation_events"]) {
    assertEquals(client.table(table)[0].chat_id, -2002, `${table} yangilanishi kerak`);
  }
  for (const row of client.table("outbox")) {
    assertEquals(row.chat_id, -2002, "outbox kutilayotgan/yuborilgan qatorlari chat_id yangilanadi");
  }
  const chats = client.table("bot_chats");
  assertEquals(chats.some((chat) => chat.chat_id === -1001), false, "eski guruh o'chiriladi");
  assertEquals(chats[0].chat_id, -2002);
  assertEquals(client.table("app_settings")[0].group_chat_id, -2002);
});
