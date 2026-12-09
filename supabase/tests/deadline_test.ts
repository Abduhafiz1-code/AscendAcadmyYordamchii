/**
 * Muddat eslatmasi va hisoboti qoidalari (T3/T4).
 *
 * `deno test --allow-env --allow-read supabase/tests`
 */
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { mentionList, splitSubmitters } from "../functions/_shared/logic/deadlineReport.ts";
import type { UserRow } from "../functions/_shared/types.ts";

function student(id: number, name: string): UserRow {
  return {
    id,
    tg_id: 1000 + id,
    full_name: name,
    role: "student",
    status: "active",
  } as unknown as UserRow;
}

Deno.test("hisobot: topshirganlar va topshirmaganlar ajratiladi", () => {
  const students = [student(1, "Ali"), student(2, "Vali"), student(3, "Zuhra")];
  const { done, missing } = splitSubmitters(students, new Set([2]));
  assertEquals(done.map((row) => row.full_name), ["Vali"]);
  assertEquals(missing.map((row) => row.full_name), ["Ali", "Zuhra"]);
});

Deno.test("eslatma: faqat topshirmagan o'quvchi mention qilinadi", () => {
  const students = [student(1, "Ali"), student(2, "Vali")];
  const { missing } = splitSubmitters(students, new Set([1]));
  const text = mentionList(missing);
  assertStringIncludes(text, "tg://user?id=1002");
  assertEquals(text.includes("Ali"), false, "topshirgan o'quvchi belgilanmaydi");
});

Deno.test("eslatma: juda uzun ro'yxat qisqartiriladi", () => {
  const students = Array.from({ length: 5 }, (_, index) => student(index + 1, `O'quvchi ${index}`));
  const text = mentionList(students, 3);
  assertStringIncludes(text, "+2");
});
