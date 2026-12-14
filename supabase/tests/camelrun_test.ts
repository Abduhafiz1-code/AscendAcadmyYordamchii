/**
 * camelRun integratsiyasi: baza URL (oxirida /v1 yo'q), kalit va model
 * sozlamasi hamda terminal holat tekshiruvi (`agent.message` + `end_turn`).
 */
import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  CAMELRUN_BASE_URL,
  CAMELRUN_DEFAULT_MODEL,
  camelrunConfig,
  turnVerdict,
} from "../functions/_shared/camelrun.ts";

function withEnv(name: string, value: string | undefined, run: () => void): void {
  const saved = Deno.env.get(name);
  try {
    if (value === undefined) Deno.env.delete(name);
    else Deno.env.set(name, value);
    run();
  } finally {
    if (saved === undefined) Deno.env.delete(name);
    else Deno.env.set(name, saved);
  }
}

Deno.test("baza URL: camelRun manzili, oxirida /v1 yo'q", () => {
  assertEquals(CAMELRUN_BASE_URL, "https://run.camelai.com/anthropic");
  assert(!CAMELRUN_BASE_URL.endsWith("/v1"), "/v1 ni SDK o'zi qo'shadi");
});

Deno.test("kalit bo'lmasa sozlama null (integratsiya jimgina ishlamaydi)", () => {
  withEnv("CAMELRUN_API_KEY", undefined, () => assertEquals(camelrunConfig(), null));
});

Deno.test("kalit o'qiladi, model CAMELRUN_MODEL bilan almashtiriladi", () => {
  withEnv("CAMELRUN_API_KEY", "cr_live_test", () => {
    withEnv("CAMELRUN_MODEL", undefined, () => {
      assertEquals(camelrunConfig()?.model, CAMELRUN_DEFAULT_MODEL);
    });
    withEnv("CAMELRUN_MODEL", "azure/gpt-6-luna", () => {
      const config = camelrunConfig();
      assertEquals(config?.model, "azure/gpt-6-luna");
      assertEquals(config?.baseUrl, CAMELRUN_BASE_URL);
    });
  });
});

Deno.test("terminal holat: agent.message va end_turn — muvaffaqiyat", () => {
  assertEquals(
    turnVerdict({ text: "Birdan uchgacha: bir, ikki, uch.", stopReason: "end_turn", error: null }),
    {
      ok: true,
      reason: "end_turn",
    },
  );
});

Deno.test("terminal holat: bo'sh javob, xato va notoza to'xtash rad etiladi", () => {
  const empty = turnVerdict({ text: "  ", stopReason: "end_turn", error: null });
  assert(!empty.ok);
  assert(empty.reason.includes("agent.message"), empty.reason);

  const failed = turnVerdict({
    text: "qisman",
    stopReason: "retries_exhausted",
    error: "billing_error: kredit tugadi",
  });
  assert(!failed.ok);
  assert(failed.reason.includes("billing_error"), failed.reason);

  assertEquals(
    turnVerdict({ text: "javob", stopReason: "budget_reached", error: null }).ok,
    false,
  );
  assertEquals(
    turnVerdict({ text: "javob", stopReason: null, error: null, timedOut: true }).ok,
    false,
  );
});
