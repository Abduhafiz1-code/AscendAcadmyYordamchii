/**
 * Birgalikda o'qish qoidalari: skrinshotdan o'qilgan davomiylik, ishtirokchilar,
 * hamkor @username va qaror (kamida 60 daqiqa, kamida 2 ishtirokchi).
 */
import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  formatDuration,
  formatHours,
  jointStudyPoints,
  jointVerdict,
  normalizeJointRead,
  parseDurationMinutes,
  parsePartnerMention,
  type JointRead,
} from "../functions/_shared/logic/jointStudy.ts";

const RULES = { minMinutes: 60, minLegibility: 0.55, minConfidence: 0.6 };

function read(overrides: Partial<JointRead> = {}): JointRead {
  return {
    durationMinutes: 75,
    participants: 2,
    participantNames: ["Ali", "Vali"],
    platform: "Telegram",
    legibility: 0.9,
    confidence: 0.9,
    suspicious: false,
    note: "Yuqori o'ng burchakda 01:15:00",
    ...overrides,
  };
}

Deno.test("davomiylik: 01:23:45, 1:05 va soat/daqiqa matni daqiqaga aylanadi", () => {
  assertEquals(parseDurationMinutes("01:23:45"), 83);
  assertEquals(parseDurationMinutes("1:05"), 65);
  assertEquals(parseDurationMinutes("1 soat 20 daqiqa"), 80);
  assertEquals(parseDurationMinutes("75 daqiqa"), 75);
  assertEquals(parseDurationMinutes("1h 30m"), 90);
  assertEquals(parseDurationMinutes("2 soat"), 120);
  assertEquals(parseDurationMinutes(94), 94);
});

Deno.test("davomiylik: ko'rinmasa 0, 24 soatdan katta chegaralanadi", () => {
  assertEquals(parseDurationMinutes("davomiylik ko'rinmayapti"), 0);
  assertEquals(parseDurationMinutes(""), 0);
  assertEquals(parseDurationMinutes(null), 0);
  assertEquals(parseDurationMinutes("30:00:00"), 1440);
});

Deno.test("AI javobi normallashtiriladi: ismlar va ishtirokchilar soni", () => {
  const parsed = normalizeJointRead({
    duration_minutes: "1 soat 12 daqiqa",
    participants: ["Ali", "Vali", ""],
    participants_count: 2,
    platform: "Google Meet",
    legibility: 0.82,
    confidence: 1.4,
    suspicious: "false",
    evidence: "Yuqorida 01:12:00",
  });
  assertEquals(parsed.durationMinutes, 72);
  assertEquals(parsed.participants, 2);
  assertEquals(parsed.participantNames, ["Ali", "Vali"]);
  assertEquals(parsed.platform, "Google Meet");
  assertEquals(parsed.legibility, 0.82);
  assertEquals(parsed.confidence, 1, "ishonch 1 dan oshmaydi");
  assertEquals(parsed.suspicious, false);
  assertEquals(parsed.note, "Yuqorida 01:12:00");
});

Deno.test("ishtirokchilar soni son sifatida ham qabul qilinadi", () => {
  const parsed = normalizeJointRead({ duration_minutes: 75, participants: 2 });
  assertEquals(parsed.participants, 2);
  assertEquals(parsed.participantNames, []);
});

Deno.test("izohdagi @username hamkor sifatida ajratiladi", () => {
  assertEquals(parsePartnerMention("Hamkor: @ali_99, Zoom").username, "ali_99");
  assertEquals(parsePartnerMention("bugun birga o'qidik").username, null);
  assertEquals(parsePartnerMention(null).username, null);
});

Deno.test("qaror: 60 daqiqa va 2 ishtirokchi — tasdiqlanadi", () => {
  assertEquals(jointVerdict(read({ durationMinutes: 60 }), RULES).kind, "ok");
  assertEquals(jointVerdict(read({ durationMinutes: 59 }), RULES).kind, "too_short");
});

Deno.test("qaror: davomiylik ko'rinmasa, 1 ishtirokchi bo'lsa yoki rasm xira bo'lsa rad etiladi", () => {
  assertEquals(jointVerdict(read({ durationMinutes: 0 }), RULES).kind, "no_duration");
  assertEquals(jointVerdict(read({ participants: 1 }), RULES).kind, "alone");
  assertEquals(jointVerdict(read({ legibility: 0.2 }), RULES).kind, "unclear");
});

Deno.test("qaror: shubhali yoki past ishonchli skrinshot ustozga qo'lda ketadi", () => {
  assertEquals(jointVerdict(read({ suspicious: true }), RULES).kind, "suspicious");
  assertEquals(jointVerdict(read({ confidence: 0.3 }), RULES).kind, "manual");
  assertEquals(jointVerdict(read({ durationMinutes: 2000 }), RULES).kind, "suspicious");
});

Deno.test("sozlama chegaralari: minimal 60 daqiqadan pastga tushmaydi", () => {
  // Ustoz 10 daqiqa qo'ysa ham talab kamida 1 daqiqa bo'lib qoladi (0 emas).
  assertEquals(jointVerdict(read({ durationMinutes: 5 }), { ...RULES, minMinutes: 1 }).kind, "ok");
  assertEquals(jointVerdict(read({ durationMinutes: 5 }), RULES).kind, "too_short");
});

Deno.test("davomiylik va soat ko'rinishi o'qiladi", () => {
  assertEquals(formatDuration(60), "1 soat");
  assertEquals(formatDuration(80), "1 soat 20 daqiqa");
  assertEquals(formatDuration(45), "45 daqiqa");
  assertEquals(formatHours(90), "1.5");
  assertEquals(formatHours(600), "10");
  assertEquals(formatHours(0), "0");
});

Deno.test("ball sozlamasi 0–50 oralig'ida chegaralanadi", () => {
  assertEquals(jointStudyPoints({ joint_study_points: 3 }), 3);
  assertEquals(jointStudyPoints({ joint_study_points: -5 }), 0);
  assertEquals(jointStudyPoints({ joint_study_points: 100 }), 50);
  assert(Number.isFinite(jointStudyPoints({ joint_study_points: Number.NaN })));
});
