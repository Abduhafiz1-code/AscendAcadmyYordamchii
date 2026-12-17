import { assertEquals } from "jsr:@std/assert@1";
import {
  canResubmit,
  decideSubmissionStart,
  effectiveState,
  isExcused,
  isMissed,
  isOverdue,
  isScored,
  isWaiting,
  pendingStateFor,
  returnedShouldBecomeMissed,
  stateFromLegacyStatus,
} from "../functions/_shared/logic/workflow.ts";

Deno.test("workflow: isOverdue muddatsiz va muddatli vazifalar", () => {
  const now = new Date("2026-12-16T12:00:00Z");
  assertEquals(isOverdue({ due_at: null }, now), false);
  assertEquals(isOverdue({ due_at: "2026-12-16T13:00:00Z" }, now), false);
  assertEquals(isOverdue({ due_at: "2026-12-16T12:00:00Z" }, now), false);
  assertEquals(isOverdue({ due_at: "2026-12-16T11:59:59Z" }, now), true);
});

Deno.test("workflow: muddat ichida -> topshirildi", () => {
  const now = new Date("2026-12-16T10:00:00Z");
  const start = decideSubmissionStart({ due_at: "2026-12-16T12:00:00Z", allow_late: false }, now);
  assertEquals(start.state, "topshirildi");
  assertEquals(start.status, "pending");
  assertEquals(start.isLate, false);
  assertEquals(start.lateRejected, false);
  assertEquals(start.submittedAt, now.toISOString());
});

Deno.test("workflow: kech + allow_late=true -> kechikdi (qabul qilinadi)", () => {
  const now = new Date("2026-12-16T13:00:00Z");
  const start = decideSubmissionStart({ due_at: "2026-12-16T12:00:00Z", allow_late: true }, now);
  assertEquals(start.state, "kechikdi");
  assertEquals(start.status, "pending");
  assertEquals(start.isLate, true);
  assertEquals(start.lateRejected, false);
});

Deno.test("workflow: kech + allow_late=false -> bajarilmadi (AI yo'q)", () => {
  const now = new Date("2026-12-16T13:00:00Z");
  for (const allow_late of [false, undefined] as const) {
    const start = decideSubmissionStart({ due_at: "2026-12-16T12:00:00Z", allow_late }, now);
    assertEquals(start.state, "bajarilmadi");
    assertEquals(start.status, "missed");
    assertEquals(start.isLate, true);
    assertEquals(start.lateRejected, true);
  }
});

Deno.test("workflow: kechikdi keyingi bosqichda saqlanadi", () => {
  assertEquals(pendingStateFor("kechikdi"), "kechikdi");
  assertEquals(pendingStateFor("topshirildi"), "topshirildi");
  assertEquals(pendingStateFor(null), "topshirildi");
});

Deno.test("workflow: allow_resubmit=false qabul qilingan javobdan keyin yopadi", () => {
  assertEquals(canResubmit({ allow_resubmit: true }, ["tekshirildi"]), true);
  assertEquals(canResubmit({}, ["tekshirildi"]), true);
  assertEquals(canResubmit({ allow_resubmit: false }, []), true);
  assertEquals(canResubmit({ allow_resubmit: false }, ["qaytarildi"]), true);
  assertEquals(canResubmit({ allow_resubmit: false }, ["bajarilmadi"]), true);
  assertEquals(canResubmit({ allow_resubmit: false }, ["topshirildi"]), false);
  assertEquals(canResubmit({ allow_resubmit: false }, ["kechikdi"]), false);
  assertEquals(canResubmit({ allow_resubmit: false }, ["tekshirildi"]), false);
  assertEquals(canResubmit({ allow_resubmit: false }, ["uzrli"]), false);
});

Deno.test("workflow: eski status mapping va yordamchilar", () => {
  assertEquals(stateFromLegacyStatus("pending"), "topshirildi");
  assertEquals(stateFromLegacyStatus("pending_ai"), "topshirildi");
  assertEquals(stateFromLegacyStatus("manual"), "topshirildi");
  assertEquals(stateFromLegacyStatus("needs_teacher"), "topshirildi");
  assertEquals(stateFromLegacyStatus("ai_graded"), "tekshirildi");
  assertEquals(stateFromLegacyStatus("graded"), "tekshirildi");
  assertEquals(stateFromLegacyStatus("missed"), "bajarilmadi");
  assertEquals(stateFromLegacyStatus("rejected"), "qaytarildi");
  assertEquals(stateFromLegacyStatus("needs_resubmit"), "qaytarildi");
  assertEquals(stateFromLegacyStatus("boshqa"), null);

  // state bo'lmasa eski statusdan hisoblanadi.
  assertEquals(effectiveState({ status: "graded" } as never), "tekshirildi");
  assertEquals(effectiveState({ status: "missed", state: null } as never), "bajarilmadi");

  const excused = { status: "graded", state: "uzrli" } as const;
  assertEquals(isExcused(excused as never), true);
  assertEquals(isScored(excused as never), false, "uzrli tekshirilgan hisoblanmaydi");
  assertEquals(isWaiting(excused as never), false);
  assertEquals(isMissed(excused as never), false);

  const checked = { status: "graded", state: "tekshirildi" } as const;
  assertEquals(isScored(checked as never), true);
  assertEquals(effectiveState(checked as never), "tekshirildi");
});

Deno.test("workflow: qaytarildi muddati o'tgach bajarilmadi bo'ladi", () => {
  const now = new Date("2026-12-16T13:00:00Z");
  const returned = { status: "rejected", state: "qaytarildi" } as const;
  assertEquals(
    returnedShouldBecomeMissed({
      submission: returned as never,
      taskDueAt: "2026-12-16T12:00:00Z",
      now,
      laterAcceptedExists: false,
    }),
    true,
  );
  assertEquals(
    returnedShouldBecomeMissed({
      submission: returned as never,
      taskDueAt: "2026-12-16T12:00:00Z",
      now,
      laterAcceptedExists: true,
    }),
    false,
    "keyin qabul qilingan javob bo'lsa, qaytarilgan eski yozuv bajarilmadi bo'lmaydi",
  );
  assertEquals(
    returnedShouldBecomeMissed({
      submission: returned as never,
      taskDueAt: "2026-12-16T14:00:00Z",
      now,
      laterAcceptedExists: false,
    }),
    false,
    "muddat hali o'tmagan",
  );
  assertEquals(
    returnedShouldBecomeMissed({
      submission: { status: "pending", state: "topshirildi" } as never,
      taskDueAt: "2026-12-16T12:00:00Z",
      now,
      laterAcceptedExists: false,
    }),
    false,
  );
});
