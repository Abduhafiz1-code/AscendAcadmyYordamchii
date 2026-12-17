// 3c: xabar shablonlari (message_templates) testlari — kalitsiz, tarmoqsiz.
import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { splitMessage } from "../functions/_shared/logic/format.ts";
import {
  DEFAULT_TEMPLATES,
  loadTemplateRows,
  renderForChat,
  renderTemplate,
  resolveTemplate,
  templateText,
} from "../functions/_shared/logic/templates.ts";

const GLOBAL_REMINDER = {
  key: "reminder",
  chat_id: null,
  body: "GLOBAL {ism} {vazifa} {muddat}",
  enabled: true,
  send_time: null,
  repeat_count: 1,
  repeat_interval_minutes: 0,
};

Deno.test("templates: qidirish tartibi guruh -> global -> standart", () => {
  const rows = [
    GLOBAL_REMINDER,
    { ...GLOBAL_REMINDER, chat_id: -1001, body: "GURUH {ism}" },
  ];
  // Guruh shabloni bor -> guruhniki.
  const group = resolveTemplate(rows, "reminder", -1001);
  assertEquals(group.source, "group");
  assertEquals(group.body, "GURUH {ism}");
  // Guruhda yo'q -> global.
  const global = resolveTemplate(rows, "reminder", -2002);
  assertEquals(global.source, "global");
  assertEquals(global.body, GLOBAL_REMINDER.body);
  // Jadval bo'sh -> kodda standart.
  const fallback = resolveTemplate([], "reminder", -1001);
  assertEquals(fallback.source, "default");
  assertEquals(fallback.body, DEFAULT_TEMPLATES.reminder);
  // Boshqa tur ham standartdan.
  const missed = resolveTemplate([], "missed_task", null);
  assertEquals(missed.body, DEFAULT_TEMPLATES.missed_task);
});

Deno.test("templates: o'zgaruvchilar yangi {ism} va eski {{name}} sintaksisi", () => {
  const text = renderTemplate(
    "{ism} — {{title}} / {vazifa} / {muddat} / {{hourz}} / {guruh} / {link}",
    {
      name: "Ali",
      title: "Essay",
      muddat: "2 soat",
      hours: "2 soat",
      group: "IELTS-1",
      link: "https://example.uz/r/abc",
    },
  );
  assertStringIncludes(text, "Ali — Essay / Essay / 2 soat");
  assertStringIncludes(text, "https://example.uz/r/abc");
  assertStringIncludes(text, "IELTS-1");
  // Noma'lum o'zgaruvchi bo'sh qoladi, xom {soxta} qolmaydi.
  const unknown = renderTemplate("Salom {soxta} va {{nomalum}}!", { ism: "Ali" });
  assertEquals(unknown, "Salom  va !");
  assert(!unknown.includes("{"));
});

Deno.test("templates: HTML escape — ism ichidagi < > & xabarni buzmaydi", () => {
  const text = renderTemplate("<b>{ism}</b> — {vazifa}", {
    ism: "<b>Ali</b> & <script>alert(1)</script>",
    vazifa: "A < B & C > D",
  });
  assertEquals(text, "<b>&lt;b&gt;Ali&lt;/b&gt; &amp; &lt;script&gt;alert(1)&lt;/script&gt;</b> — A &lt; B &amp; C &gt; D");
  assert(!text.includes("<script>"));
  // Shablonning o'z HTML teglari saqlanadi.
  const html = templateText([], "new_task", -1001, {
    vazifa: "<i>Xavfli</i>",
    muddat: "ertaga",
    guruh: "G & G",
  }).text;
  assertStringIncludes(html, "<b>Yangi vazifa</b>");
  assertStringIncludes(html, "&lt;i&gt;Xavfli&lt;/i&gt;");
  assertStringIncludes(html, "G &amp; G");
});

Deno.test("templates: enabled=false bo'lsa matn yuborilmaydi (guruh/global)", () => {
  const disabled = resolveTemplate(
    [{ ...GLOBAL_REMINDER, chat_id: -1001, enabled: false }],
    "reminder",
    -1001,
  );
  assertEquals(disabled.enabled, false);
  assertEquals(disabled.body, "");
  const result = templateText(
    [{ ...GLOBAL_REMINDER, enabled: false }],
    "reminder",
    -1001,
    { ism: "Ali", vazifa: "Essay", muddat: "1 soat" },
  );
  assertEquals(result.enabled, false);
  assertEquals(result.text, "");
  // Xatto guruhda o'chirilgan bo'lsa, globalga qaytmaydi (ataylab o'chirilgan).
  const blocked = resolveTemplate(
    [GLOBAL_REMINDER, { ...GLOBAL_REMINDER, chat_id: -1001, enabled: false }],
    "reminder",
    -1001,
  );
  assertEquals(blocked.enabled, false);
});

Deno.test("templates: jadval bo'sh yoki xato bo'lsa standart matn bilan davom etadi", async () => {
  const broken = {
    templateRows: () => Promise.reject(new Error("baza xatosi")),
  };
  const rows = await loadTemplateRows(broken, -1001);
  assertEquals(rows.length, 0);
  const rendered = await renderForChat(broken, -1001, "conflict", { ism: "Ali" });
  assertEquals(rendered.enabled, true);
  assertStringIncludes(rendered.text, "Ali");
  assertStringIncludes(rendered.text, "hurmat");
  // Bo'sh jadval.
  const empty = await renderForChat({ templateRows: () => Promise.resolve([]) }, -1001, "resubmit", {
    ism: "Ali",
    vazifa: "Writing",
    sabab: "aniq emas",
  });
  assertStringIncludes(empty.text, "Ali");
  assertStringIncludes(empty.text, "Writing");
  assertStringIncludes(empty.text, "aniq emas");
});

Deno.test("templates: uzun matn Telegram limitida bo'laklanadi (mavjud splitter)", () => {
  const long = renderTemplate("{vazifa}", { vazifa: "x ".repeat(6000) });
  const parts = splitMessage(long);
  assert(parts.length >= 2, "uzun matn bir necha bo'lakka bo'linishi kerak");
  for (const part of parts) assert(part.length <= 3900);
});
