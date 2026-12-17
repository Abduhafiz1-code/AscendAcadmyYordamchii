import { assert, assertEquals, assertMatch } from "jsr:@std/assert@1";
import { randomToken, slugify } from "../functions/_shared/logic/token.ts";

Deno.test("token: randomToken kamida 20 bayt entropiya va URL-xavfsiz", () => {
  const a = randomToken();
  const b = randomToken();
  assert(a !== b, "ikki token har xil bo'lsin");
  assert(a.length >= 27, `20 bayt => kamida 27 belgi (olindi ${a.length})`);
  assertMatch(a, /^[A-Za-z0-9_-]+$/, "URL-xavfsiz belgilar");
  assertEquals(randomToken(20).length >= 27, true, "20 baytdan kam bo'lmasin");
});

Deno.test("token: randomToken takrorlanish ehtimoli juda past", () => {
  const set = new Set<string>();
  for (let i = 0; i < 500; i++) set.add(randomToken(20));
  assertEquals(set.size, 500);
});

Deno.test("token: slugify xavfsiz va bo'sh bo'lmasin", () => {
  assertEquals(slugify("Haftalik reyting!"), "haftalik-reyting");
  assertEquals(slugify("   "), "reyting");
  assert(slugify("A".repeat(100)).length <= 40);
  assertMatch(slugify("O'zbekcha 2026"), /^[a-z0-9-]+$/);
});
