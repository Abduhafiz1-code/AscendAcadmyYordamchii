// 3c: outbox navbati testlari — dedupe, atomik claim, 429, Forbidden, qotib qolgan sending, tezlik.
import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  classifyOutboxError,
  drainOutbox,
  outboxDedupeKey,
  type OutboxClaimRow,
} from "../functions/_shared/logic/outbox.ts";
import { TelegramError } from "../functions/_shared/telegram.ts";

interface Row extends OutboxClaimRow {
  status: "pending" | "sending" | "sent" | "failed";
  attempts: number;
  scheduled_at: number;
  next_attempt_at: number | null;
  sent_at: number | null;
  locked_at: number | null;
  dedupe_key: string | null;
  last_error: string | null;
}

class FakeQueue {
  rows: Row[] = [];
  now: number;
  logErrors: { message: string; detail: Record<string, unknown> }[] = [];
  seq = 1;

  constructor(now: number) {
    this.now = now;
  }

  enqueue(input: {
    chat_id: number;
    text: string;
    dedupe_key?: string | null;
    kind?: string;
    thread_id?: number | null;
    scheduled_at?: number;
    reply_markup?: Record<string, unknown> | null;
    parse_mode?: string | null;
  }): boolean {
    if (input.dedupe_key && this.rows.some((row) => row.dedupe_key === input.dedupe_key)) {
      return false;
    }
    this.rows.push({
      id: this.seq++,
      chat_id: input.chat_id,
      thread_id: input.thread_id ?? null,
      kind: input.kind ?? "test",
      payload: { text: input.text },
      attempts: 0,
      dedupe_key: input.dedupe_key ?? null,
      status: "pending",
      scheduled_at: input.scheduled_at ?? this.now,
      next_attempt_at: null,
      sent_at: null,
      locked_at: null,
      last_error: null,
      reply_markup: input.reply_markup ?? null,
      parse_mode: input.parse_mode ?? "HTML",
      reply_to_message_id: null,
      disable_notification: false,
    });
    return true;
  }

  /** SQL outbox_claim mantiqining soddalashtirilgan taqlidi. */
  claim(limit: number, perChat: number, globalPerSec: number): OutboxClaimRow[] {
    const now = this.now;
    for (const row of this.rows) {
      if (row.status === "sending" && row.locked_at != null && row.locked_at < now - 5 * 60_000) {
        row.status = "pending";
        row.locked_at = null;
      }
    }
    const globalSent = this.rows.filter((row) =>
      row.status === "sent" && row.sent_at != null && row.sent_at > now - 1000
    ).length;
    if (globalSent >= globalPerSec) return [];
    const picked: OutboxClaimRow[] = [];
    for (const row of this.rows) {
      if (picked.length >= Math.min(limit, globalPerSec - globalSent)) break;
      if (row.status !== "pending" || row.scheduled_at > now) continue;
      if (row.next_attempt_at != null && row.next_attempt_at > now) continue;
      const recent = this.rows.filter((other) =>
        other.chat_id === row.chat_id &&
        ((other.status === "sent" && other.sent_at != null && other.sent_at > now - 60_000) ||
          (other.status === "sending" && other.locked_at != null && other.locked_at > now - 5 * 60_000))
      ).length;
      if (recent >= perChat) continue;
      row.status = "sending";
      row.locked_at = now;
      row.attempts += 1;
      picked.push({ ...row });
    }
    return picked;
  }

  deps(send: (row: OutboxClaimRow, options: Record<string, unknown>) => Promise<number>, options: {
    sleep?: (ms: number) => Promise<void>;
    maxAttempts?: number;
    perChat?: number;
    batch?: number;
  } = {}) {
    const sleeps: number[] = [];
    return {
      sleeps,
      deps: {
        batchPerTick: options.batch ?? 10,
        perChatPerMin: options.perChat ?? 20,
        globalPerSec: 25,
        maxAttempts: options.maxAttempts ?? 5,
        now: () => new Date(this.now),
        sleep: (ms: number) => {
          sleeps.push(ms);
          return (options.sleep ?? (() => Promise.resolve()))(ms);
        },
        claim: (limit: number, perChat: number, global: number) =>
          Promise.resolve(this.claim(limit, perChat, global)),
        markSent: (id: number, messageId?: number) => {
          const row = this.rows.find((item) => item.id === id)!;
          row.status = "sent";
          row.sent_at = this.now;
          row.locked_at = null;
          row.last_error = null;
          row.payload = { ...row.payload, sent_message_id: messageId };
          return Promise.resolve();
        },
        markFailed: (id: number, error: string) => {
          const row = this.rows.find((item) => item.id === id)!;
          row.status = "failed";
          row.locked_at = null;
          row.last_error = error;
          return Promise.resolve();
        },
        reschedule: (id: number, next: string, error: string) => {
          const row = this.rows.find((item) => item.id === id)!;
          row.status = "pending";
          row.locked_at = null;
          row.next_attempt_at = new Date(next).getTime();
          row.last_error = error;
          return Promise.resolve();
        },
        logError: (input: { message: string; detail: Record<string, unknown> }) => {
          this.logErrors.push(input);
          return Promise.resolve();
        },
        send: (chatId: number, text: string, options: Record<string, unknown>) => {
          const row = this.rows.find((item) =>
            item.chat_id === chatId && item.status === "sending" &&
            (item.payload as { text?: string }).text === text
          ) ?? this.rows.find((item) => item.chat_id === chatId)!;
          return send(row, options);
        },
      },
    };
  }
}

Deno.test("outbox: dedupe key formati va bir xil slot ikki marta o'tmaydi", () => {
  assertEquals(
    outboxDedupeKey("reminder", -1001, 42, "all", 2),
    "reminder:-1001:42:all:2",
  );
  assertEquals(
    outboxDedupeKey("missed_task", -1001, 42, 7, "2026-12-17"),
    "missed_task:-1001:42:7:2026-12-17",
  );
  const queue = new FakeQueue(1_000_000);
  assert(queue.enqueue({ chat_id: -1001, text: "a", dedupe_key: "reminder:-1001:42:all:1" }));
  // Bir xil kalit (bir xil slot) ikkinchi marta qo'shilmaydi.
  assert(!queue.enqueue({ chat_id: -1001, text: "a", dedupe_key: "reminder:-1001:42:all:1" }));
  // Takroriy eslatma (2-slot) o'z kaliti bilan o'tadi.
  assert(queue.enqueue({ chat_id: -1001, text: "a", dedupe_key: "reminder:-1001:42:all:2" }));
  assertEquals(queue.rows.length, 2);
});

Deno.test("outbox: ikki parallel worker bitta xabarni bir marta oladi", async () => {
  const queue = new FakeQueue(1_000_000);
  queue.enqueue({ chat_id: -1001, text: "bitta xabar" });
  const sent: number[] = [];
  const send = (row: OutboxClaimRow) => {
    sent.push(row.id);
    return Promise.resolve(101);
  };
  const a = queue.deps(send);
  const b = queue.deps(send);
  const [ra, rb] = await Promise.all([drainOutbox(a.deps), drainOutbox(b.deps)]);
  assertEquals(sent.length, 1);
  assertEquals(ra.sent + rb.sent, 1);
  assertEquals(queue.rows[0].status, "sent");
});

Deno.test("outbox: 429 da retry_after hurmat qilinadi, 5 urinishdan keyin failed", async () => {
  const now = 2_000_000;
  const queue = new FakeQueue(now);
  queue.enqueue({ chat_id: -1001, text: "xabar" });
  const error = new TelegramError("sendMessage", "Too Many Requests: retry after 30", 429, 30);
  const classified = classifyOutboxError(error);
  assertEquals(classified.kind, "rate_limit");
  assertEquals(classified.retryAfterSec, 30);

  const run = queue.deps(() => Promise.reject(error), { maxAttempts: 5 });
  const first = await drainOutbox(run.deps);
  assertEquals(first.retried, 1);
  assertEquals(queue.rows[0].status, "pending");
  assertEquals(queue.rows[0].next_attempt_at, now + 30_000);
  assertEquals(queue.rows[0].last_error, "HTTP 429: retry_after=30");

  // Vaqti kelmasdan qayta olinmaydi.
  const tooEarly = await drainOutbox(run.deps);
  assertEquals(tooEarly.claimed, 0);

  // Vaqti kelgach urinishlar 5 ga yetguncha davom etadi, keyin failed.
  queue.rows[0].attempts = 4;
  queue.now = now + 31_000;
  const last = await drainOutbox(run.deps);
  assertEquals(last.failed, 1);
  assertEquals(queue.rows[0].status, "failed");
});

Deno.test("outbox: Forbidden (bot chiqarilgan / /start bosmagan) qayta urinilmaydi, bir marta log", async () => {
  const queue = new FakeQueue(3_000_000);
  queue.enqueue({ chat_id: 555, text: "dm" });
  const error = new TelegramError("sendMessage", "Forbidden: bot can't initiate conversation with a user", 403);
  const run = queue.deps(() => Promise.reject(error));
  const result = await drainOutbox(run.deps);
  assertEquals(result.failed, 1);
  assertEquals(result.retried, 0);
  assertEquals(queue.rows[0].status, "failed");
  assertEquals(queue.rows[0].attempts, 1);
  assertEquals(queue.rows[0].next_attempt_at, null);
  assert(queue.logErrors.length === 1, "xato bir marta ko'rinadigan joyga yoziladi");
  // Keyingi ticklarda qayta olinmaydi.
  const again = await drainOutbox(run.deps);
  assertEquals(again.claimed, 0);
  assertEquals(queue.logErrors.length, 1);
});

Deno.test("outbox: qotib qolgan sending 5 daqiqadan keyin qayta olinadi, yangisi olinmaydi", async () => {
  const now = 4_000_000;
  const queue = new FakeQueue(now);
  queue.enqueue({ chat_id: -1001, text: "qotgan" });
  queue.enqueue({ chat_id: -1002, text: "yangi sending" });
  queue.rows[0].status = "sending";
  queue.rows[0].locked_at = now - 6 * 60_000;
  queue.rows[0].attempts = 1;
  queue.rows[1].status = "sending";
  queue.rows[1].locked_at = now - 60_000;
  queue.rows[1].attempts = 1;

  const claimed = queue.claim(10, 20, 25);
  assertEquals(claimed.map((row) => row.id), [1]);
  assertEquals(queue.rows[0].status, "sending");
  assertEquals(queue.rows[0].attempts, 2);
  assertEquals(queue.rows[1].status, "sending");
});

Deno.test("outbox: per-chat tezlik chegarasi va global pauza", async () => {
  const now = 5_000_000;
  const queue = new FakeQueue(now);
  for (let i = 0; i < 6; i++) queue.enqueue({ chat_id: -1001, text: `x${i}` });
  const sent: number[] = [];
  const run = queue.deps((row) => {
    sent.push(row.id);
    return Promise.resolve(row.id);
  }, { perChat: 2, batch: 10 });
  const first = await drainOutbox(run.deps);
  assertEquals(first.sent, 2, "bir guruhga daqiqada 20 (testda 2) dan oshiq yuborilmaydi");
  // Global tezlik: 25/s => har bir yuborish orasida 40ms pauza (birinchi uchun yo'q).
  assertEquals(run.sleeps.length, 1);
  assertEquals(run.sleeps[0], 40);

  // Daqiqa o'tgach yana yuboriladi (oldingi 2 ta sent_at 60s dan oshdi).
  queue.now = now + 61_000;
  const second = await drainOutbox(run.deps);
  assertEquals(second.sent, 2);
  assertEquals(sent.length, 4);
});

Deno.test("outbox: forum mavzusi, parse_mode, reply va tugmalar saqlanadi", async () => {
  const queue = new FakeQueue(6_000_000);
  queue.enqueue({
    chat_id: -1001,
    thread_id: 77,
    text: "<b>Test</b>",
    reply_markup: { inline_keyboard: [[{ text: "Ok", callback_data: "x" }]] },
  });
  queue.rows[0].reply_to_message_id = 42;
  let captured: Record<string, unknown> | null = null;
  const run = queue.deps((_row) => Promise.resolve(1));
  run.deps.send = (chatId: number, text: string, options: Record<string, unknown>) => {
    captured = { chatId, text, ...options };
    return Promise.resolve(1);
  };
  await drainOutbox(run.deps);
  assert(captured);
  assertEquals((captured as Record<string, unknown>).threadId, 77);
  assertEquals((captured as Record<string, unknown>).replyTo, 42);
  assertEquals((captured as Record<string, unknown>).parseMode, "HTML");
  assert((captured as Record<string, unknown>).markup);
});
