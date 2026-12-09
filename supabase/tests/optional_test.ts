/**
 * Ixtiyoriy vazifa (M1): qat'iy bonus ball va kunlik limit mantig'i.
 *
 * `deno test --allow-env --allow-read supabase/tests`
 */
import { assertEquals } from "jsr:@std/assert@1";
import { decideGrade } from "../functions/_shared/logic/decide.ts";
import { fixedPointsFor, pointsKindForTask } from "../functions/_shared/logic/points.ts";
import type { SettingsRow } from "../functions/_shared/types.ts";

const SETTINGS = {
  self_study_points: 2,
  bot_task_points: 3,
  optional_task_points: 1.5,
} as unknown as Pick<SettingsRow, "self_study_points" | "bot_task_points" | "optional_task_points">;

Deno.test("ixtiyoriy vazifa: bajarilsa qat'iy bonus ball beriladi", () => {
  const decision = decideGrade({
    kind: "optional",
    score: 7,
    confidence: 0.9,
    done: true,
    settings: SETTINGS,
  });
  assertEquals(decision.type, "fixed");
  if (decision.type === "fixed") {
    assertEquals(decision.awarded, true);
    assertEquals(decision.points, 1.5);
  }
});

Deno.test("ixtiyoriy vazifa: bajarilmasa ball qo'shilmaydi", () => {
  const decision = decideGrade({
    kind: "optional",
    score: 7,
    confidence: 0.9,
    done: false,
    settings: SETTINGS,
  });
  assertEquals(decision.type, "fixed");
  if (decision.type === "fixed") {
    assertEquals(decision.awarded, false);
    assertEquals(decision.points, 0);
  }
});

Deno.test("ixtiyoriy vazifa balli 'bonus' turida yoziladi (jarimaga ta'sir qilmaydi)", () => {
  assertEquals(pointsKindForTask("optional"), "bonus");
  assertEquals(fixedPointsFor("optional", SETTINGS), 1.5);
});
