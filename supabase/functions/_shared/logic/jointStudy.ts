/**
 * Birgalikda o'qish (joint study) qoidalari.
 *
 * AI skrinshotdan davomiylik va ishtirokchilarni o'qiydi; bu fayl faqat
 * qaror qabul qiladi — tarmoq, baza yoki Telegram'ga bog'lanmaydi, shuning
 * uchun osongina test qilinadi.
 */

export interface JointRead {
  /** Skrinshotda ko'ringan dars davomiyligi (daqiqa). Ko'rinmasa 0. */
  durationMinutes: number;
  /** Ko'ringan ishtirokchilar soni. */
  participants: number;
  /** Ko'ringan ishtirokchilar ismlari. */
  participantNames: string[];
  platform: string | null;
  /** 0–1: davomiylik va ishtirokchilar qanchalik aniq o'qilgani. */
  legibility: number;
  /** 0–1: AI o'z xulosasiga ishonchi. */
  confidence: number;
  /** Montaj, kesilgan rasm yoki nomuvofiqlik belgisi. */
  suspicious: boolean;
  /** Nima asosda o'qilgani (ustozga ko'rsatiladi). */
  note: string;
}

export interface JointReadResult extends JointRead {
  provider: "gemini" | "groq";
  model: string;
}

export type JointVerdictKind =
  | "ok"
  | "no_duration"
  | "too_short"
  | "alone"
  | "unclear"
  | "suspicious"
  | "manual";

export interface JointVerdict {
  kind: JointVerdictKind;
  /** Ustoz/o'quvchiga ko'rsatiladigan qisqa sabab. */
  reason: string;
}

export interface JointRules {
  minMinutes: number;
  minLegibility: number;
  minConfidence: number;
}

const MAX_DURATION_MINUTES = 24 * 60;

function clamp01(value: unknown, fallback: number): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(1, Math.max(0, number));
}

/**
 * Davomiylikni daqiqaga aylantiradi. AI turli ko'rinishda qaytarishi mumkin:
 * 83, "83", "01:23:45", "1 soat 23 daqiqa", "83 daqiqa", "1h 23m".
 */
export function parseDurationMinutes(value: unknown): number {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
  }
  if (typeof value !== "string") return 0;
  const text = value.toLowerCase().replace(/,/g, ".").replace(/\s+/g, " ").trim();
  if (!text) return 0;

  // 01:23:45 yoki 1:23 (soat:daqiqa). Sekundlar davomiylikni o'zgartirmaydi.
  const clock = text.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (clock) {
    const minutes = Number(clock[1]) * 60 + Number(clock[2]);
    return Math.max(0, Math.min(MAX_DURATION_MINUTES, Math.round(minutes)));
  }

  const hours = text.match(/(\d+(?:\.\d+)?)\s*(?:soat|soatlik|hour|hours|hr|h)\b/);
  const mins = text.match(/(\d+)\s*(?:daqiqa|minut|minutes|min|m)\b/);
  if (hours || mins) {
    const total = (hours ? Number(hours[1]) * 60 : 0) + (mins ? Number(mins[1]) : 0);
    return Math.max(0, Math.min(MAX_DURATION_MINUTES, Math.round(total)));
  }

  // Faqat son: "83". Yil sanasi kabi uzun sonlarni davomiylik deb olmaymiz.
  if (/^\d{1,4}$/.test(text)) {
    return Math.max(0, Math.min(MAX_DURATION_MINUTES, Number(text)));
  }
  return 0;
}

/** AI JSON javobini xavfsiz, chegaralangan ko'rinishga keltiradi. */
export function normalizeJointRead(parsed: Record<string, unknown>): JointRead {
  const names = Array.isArray(parsed.participants)
    ? parsed.participants.map((item) => {
      if (item && typeof item === "object") {
        const record = item as Record<string, unknown>;
        return String(record.name ?? record.full_name ?? "").trim();
      }
      return String(item).trim();
    }).filter(Boolean).slice(0, 20)
    : [];
  const numericParticipants = !Array.isArray(parsed.participants) &&
      Number.isFinite(Number(parsed.participants))
    ? Math.round(Number(parsed.participants))
    : 0;
  const rawCount = Number(parsed.participants_count ?? parsed.participant_count);
  const participants = Number.isFinite(rawCount) && rawCount > 0
    ? Math.min(100, Math.round(rawCount))
    : names.length > 0
    ? names.length
    : Math.min(100, Math.max(0, numericParticipants));
  const suspiciousRaw = parsed.suspicious;
  const suspicious = suspiciousRaw === true ||
    ["true", "yes", "ha", "1"].includes(String(suspiciousRaw ?? "").toLowerCase());
  const platform = typeof parsed.platform === "string" && parsed.platform.trim()
    ? parsed.platform.trim().slice(0, 40)
    : null;
  const note = String(parsed.evidence ?? parsed.note ?? parsed.reason ?? "").trim().slice(0, 400);

  return {
    durationMinutes: parseDurationMinutes(parsed.duration_minutes ?? parsed.duration),
    participants,
    participantNames: names,
    platform,
    legibility: clamp01(parsed.legibility, 0.6),
    confidence: clamp01(parsed.confidence, 0.6),
    suspicious,
    note,
  };
}

/** Izohdagi birinchi @username ni ajratadi (hamkorni aniqlash uchun). */
export function parsePartnerMention(
  text: string | null | undefined,
): { username: string | null; caption: string } {
  const raw = (text ?? "").trim();
  const match = raw.match(/(?:^|\s)@([a-zA-Z0-9_]{3,32})\b/);
  const username = match ? match[1] : null;
  return { username, caption: raw };
}

/**
 * Qaror:
 * - davomiylik ko'rinmasa yoki 1 soatdan kam bo'lsa — rad;
 * - 2 dan kam ishtirokchi — rad;
 * - rasm xira — qayta yuborish;
 * - shubhali yoki AI ishonchi past — ustoz qo'lda tekshiradi.
 */
export function jointVerdict(read: JointRead, rules: JointRules): JointVerdict {
  const minMinutes = Number.isFinite(rules.minMinutes) ? Math.max(1, rules.minMinutes) : 60;
  const minLegibility = Number.isFinite(rules.minLegibility)
    ? Math.min(1, Math.max(0, rules.minLegibility))
    : 0.5;
  const minConfidence = Number.isFinite(rules.minConfidence)
    ? Math.min(1, Math.max(0, rules.minConfidence))
    : 0.6;

  if (read.durationMinutes <= 0) {
    return { kind: "no_duration", reason: "Skrinshotda dars davomiyligi ko'rinmadi" };
  }
  if (read.durationMinutes > MAX_DURATION_MINUTES) {
    return { kind: "suspicious", reason: "Davomiylik 24 soatdan katta — ishonchsiz" };
  }
  if (read.durationMinutes < minMinutes) {
    return {
      kind: "too_short",
      reason: `Davomiylik ${read.durationMinutes} daqiqa, kamida ${minMinutes} daqiqa kerak`,
    };
  }
  if (read.participants < 2) {
    return { kind: "alone", reason: "Skrinshotda kamida 2 ishtirokchi ko'rinmadi" };
  }
  if (read.legibility < minLegibility) {
    return { kind: "unclear", reason: "Skrinshot xira — davomiylik aniq o'qilmadi" };
  }
  if (read.suspicious) {
    return { kind: "suspicious", reason: "Skrinshotda ishonchsizlik belgilari bor" };
  }
  if (read.confidence < minConfidence) {
    return { kind: "manual", reason: "AI ishonchi past — ustoz tekshirsin" };
  }
  return { kind: "ok", reason: "Tasdiqlangan" };
}

/** "1 soat 20 daqiqa" ko'rinishida. */
export function formatDuration(minutes: number): string {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours === 0) return `${rest} daqiqa`;
  if (rest === 0) return `${hours} soat`;
  return `${hours} soat ${rest} daqiqa`;
}

/** Soat ko'rinishi (statistika uchun): 95 → "1.6". */
export function formatHours(minutes: number): string {
  const total = Math.max(0, Number(minutes) || 0);
  const hours = total / 60;
  if (hours === 0) return "0";
  return hours >= 10 ? String(Math.round(hours)) : (Math.round(hours * 10) / 10).toFixed(1);
}

export function jointStudyPoints(settings: { joint_study_points: number }): number {
  const value = Number(settings.joint_study_points ?? 3);
  return Number.isFinite(value) ? Math.max(0, Math.min(50, value)) : 3;
}
