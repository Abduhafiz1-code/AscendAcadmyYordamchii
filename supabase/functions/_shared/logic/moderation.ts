/**
 * Janjal aniqlash: avval arzon filtr, faqat shubhali xabarga AI.
 *
 * - So'zlar ro'yxati bot_settings.group_guard / moderation dan.
 * - Takror/katta harf spami, qisqa vaqtda ko'p xabar (flood).
 * - AI o'chiq bo'lsa yoki guruh AI chegarasi tugasa — faqat filtr natijasi.
 * - moderation_events ga yoziladi; TO'LIQ matn saqlanMAYDI: maks 80 belgi,
 *   havola/telefon/username olib tashlangan excerpt (sozlamada o'chirish mumkin).
 * - Avtomatik mute/ban/o'chirish YO'Q. Jazo faqat ustoz/admin tasdig'i bilan.
 */
import type { ModerationEventRow, SettingsRow, UserRow } from "../types.ts";

export interface ModerationSettings {
  enabled: boolean;
  warningEnabled: boolean;
  aiCheck: boolean;
  aiDailyPerGroup: number;
  cooldownMinutes: number;
  excerptEnabled: boolean;
  excerptRetentionDays: number;
  floodCount: number;
  floodWindowSeconds: number;
  words: string[];
  /** Ogohlantirishdan keyin jazo tugmalari eskirgan vaqt (ms). */
  eventMaxAgeMs: number;
}

export const DEFAULT_MODERATION_WORDS = [
  "ahmoq",
  "tentak",
  "jinni",
  "josus",
  "o'ldiraman",
  "seni o'ldiraman",
  "la'nat",
  "sharmanda",
];

export const DEFAULT_MODERATION: ModerationSettings = {
  enabled: true,
  warningEnabled: true,
  aiCheck: true,
  aiDailyPerGroup: 50,
  cooldownMinutes: 30,
  excerptEnabled: true,
  excerptRetentionDays: 30,
  floodCount: 5,
  floodWindowSeconds: 10,
  words: DEFAULT_MODERATION_WORDS,
  eventMaxAgeMs: 24 * 3_600_000,
};

function numOr(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function parseModerationSettings(
  moderationRaw: unknown,
  groupGuardRaw: unknown,
): ModerationSettings {
  const m = (moderationRaw && typeof moderationRaw === "object" ? moderationRaw : {}) as Record<string, unknown>;
  const g = (groupGuardRaw && typeof groupGuardRaw === "object" ? groupGuardRaw : {}) as Record<string, unknown>;
  const wordsRaw = [m.words, g.words].find((item) => Array.isArray(item)) as unknown[] | undefined;
  const words = (wordsRaw ?? DEFAULT_MODERATION.words)
    .map((word) => String(word ?? "").trim().toLowerCase())
    .filter((word) => word.length >= 3);
  return {
    enabled: m.enabled !== false && g.enabled !== false,
    warningEnabled: m.warning_enabled !== false && g.warning_enabled !== false,
    aiCheck: m.ai_check !== false && g.ai_check !== false,
    aiDailyPerGroup: Math.max(0, Math.trunc(numOr(m.ai_daily_per_group, DEFAULT_MODERATION.aiDailyPerGroup))),
    cooldownMinutes: Math.max(0, numOr(m.cooldown_minutes, DEFAULT_MODERATION.cooldownMinutes)),
    excerptEnabled: m.excerpt_enabled !== false,
    excerptRetentionDays: Math.max(1, Math.trunc(numOr(m.excerpt_retention_days, DEFAULT_MODERATION.excerptRetentionDays))),
    floodCount: Math.max(2, Math.trunc(numOr(m.flood_count, DEFAULT_MODERATION.floodCount))),
    floodWindowSeconds: Math.max(1, Math.trunc(numOr(m.flood_window_seconds, DEFAULT_MODERATION.floodWindowSeconds))),
    words: [...new Set(words)],
    eventMaxAgeMs: DEFAULT_MODERATION.eventMaxAgeMs,
  };
}

// ------------------------------------------------------------------ filtrlash
export interface FilterInput {
  text: string;
  /** Shu o'quvchining yaqin vaqtdagi xabarlari (matn + vaqt ms). */
  recent?: { text: string; at: number }[];
  nowMs?: number;
  settings?: ModerationSettings;
}

export interface FilterResult {
  suspicious: boolean;
  kind: "conflict" | "spam" | "flood" | "off_topic" | "other";
  confidence: number;
  signals: {
    words: string[];
    caps: boolean;
    repeat: boolean;
    flood: boolean;
    lessonContext: boolean;
  };
}

/** Emoji/raqam/bo'sh joylarni olib tashlaganda qoladigan mazmunli harflar. */
function meaningfulText(text: string): string {
  return text.replace(/[\s\p{P}\p{S}\p{Emoji_Presentation}\p{Extended_Pictographic}]+/gu, " ").trim();
}

const LESSON_WORDS = [
  "dars",
  "mavzu",
  "grammatika",
  "grammar",
  "misol",
  "tarjima",
  "vazifa",
  "so'z",
  "so‘z",
  "gap",
  "tushuntir",
  "mashq",
  "test",
  "writing",
  "speaking",
  "reading",
  "listening",
];

/** Dars mavzusidagi misol/so'z muhokamasi — haqorat emas. */
export function isLessonContext(text: string): boolean {
  const lower = text.toLowerCase();
  if (lower.length < 24) return false;
  const inQuotes = /["'«»“”‘’].{2,}["'«»“”‘’]/.test(text) && /\b(so'z|so‘z|degan|ma'no|tarjima)\b/i.test(lower);
  if (inQuotes) return true;
  return LESSON_WORDS.some((word) => lower.includes(word)) &&
    /\b(so'z|so‘z|degan|misol|tarjima|mashq|gap|grammatika|darsda|mavzu)\b/i.test(lower);
}

/** Katta harf spami: kamida 12 harf va 75%+ katta. */
export function isCapsSpam(text: string): boolean {
  const letters = text.replace(/[^\p{L}]/gu, "");
  if (letters.length < 12) return false;
  const upper = letters.replace(/[^\p{Lu}]/gu, "").length;
  return upper / letters.length >= 0.75;
}

/** Takror spami: aynan bir xil matn (yoki bitta belgi 8+ marta takrori). */
export function isRepeatSpam(text: string, recent: { text: string; at: number }[] = []): boolean {
  if (/(.)\1{7,}/u.test(text.replace(/\s+/g, ""))) return true;
  const normalized = text.toLowerCase().replace(/\s+/g, " ").trim();
  if (normalized.length < 3) return false;
  const same = recent.filter((item) => item.text.toLowerCase().replace(/\s+/g, " ").trim() === normalized);
  return same.length >= 2;
}

/** Arzon filtr: shubhali bo'lsagina true. Oddiy qisqa xabar, "lol", emoji — xavfsiz. */
export function cheapFilter(input: FilterInput): FilterResult {
  const settings = input.settings ?? DEFAULT_MODERATION;
  const text = String(input.text ?? "").trim();
  const nowMs = input.nowMs ?? Date.now();
  const recent = input.recent ?? [];
  const signals: FilterResult["signals"] = {
    words: [],
    caps: false,
    repeat: false,
    flood: false,
    lessonContext: false,
  };
  const meaningful = meaningfulText(text);
  if (!meaningful) {
    return { suspicious: false, kind: "conflict", confidence: 0, signals };
  }
  const lower = text.toLowerCase();

  // Dars mavzusidagi qattiq so'zlar haqorat emas.
  signals.lessonContext = isLessonContext(text);

  if (!signals.lessonContext) {
    for (const word of settings.words) {
      const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // O'zbekcha qo'shimchalar ham qamrab olinadi: "ahmoqsan" = "ahmoq" + qo'shimcha.
      const pattern = new RegExp(`(^|[^\\p{L}])${escaped}`, "iu");
      if (pattern.test(lower)) signals.words.push(word);
    }
  }
  signals.caps = isCapsSpam(text);
  signals.repeat = isRepeatSpam(text, recent);
  const windowMs = settings.floodWindowSeconds * 1000;
  const inWindow = recent.filter((item) => nowMs - item.at <= windowMs).length;
  signals.flood = inWindow + 1 >= settings.floodCount;

  // Qisqa neytral xabar ("lol", "ok", emoji) hech qachon shubhali emas.
  const shortNeutral = meaningful.length <= 6 && !signals.words.length && !signals.caps &&
    !signals.flood && !signals.repeat;
  const suspicious = !shortNeutral &&
    (signals.words.length > 0 || signals.caps || signals.repeat || signals.flood);

  let kind: FilterResult["kind"] = "conflict";
  if (signals.flood) kind = "flood";
  else if (signals.repeat || signals.caps) kind = "spam";
  else if (signals.words.length > 0) kind = "conflict";

  let confidence = 0;
  if (signals.words.length > 0) confidence = 0.6;
  if (signals.caps) confidence = Math.max(confidence, 0.45);
  if (signals.repeat) confidence = Math.max(confidence, 0.5);
  if (signals.flood) confidence = Math.max(confidence, 0.55);

  return { suspicious, kind, confidence, signals };
}

// --------------------------------------------------------------------- excerpt
/**
 * Qisqa, tozalangan parcha: havola, telefon, @username, ortiqcha bo'shliq
 * olib tashlanadi; maksimum 80 belgi. To'liq matn SAQLANMAYDI.
 */
export function sanitizeExcerpt(text: string, max = 80): string {
  let clean = String(text ?? "")
    .replace(/https?:\/\/\S+|t\.me\/\S+|www\.\S+/gi, " ")
    .replace(/@[A-Za-z0-9_]{3,}/g, " ")
    .replace(/\+?\d[\d\s().-]{6,}\d/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  if (clean.length > max) {
    clean = `${clean.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
  }
  return clean.slice(0, max);
}

export function buildExcerpt(text: string, settings: ModerationSettings, max = 80): string | null {
  if (!settings.excerptEnabled) return null;
  const clean = sanitizeExcerpt(text, max);
  return clean.length > 0 ? clean : null;
}

// --------------------------------------------------------------- AI qarori
export interface ModerationAiCheck {
  conflict: boolean;
  kind: "conflict" | "spam" | "flood" | "off_topic" | "other";
  confidence: number;
}

export interface ModerationAiDeps {
  /** Kill switch: AI o'chiq bo'lsa false. */
  aiEnabled: () => Promise<boolean> | boolean;
  /** Guruh kunlik AI limitidan atomik olish; limit tugasa null. */
  consumeGroupQuota: (groupId: number, limit: number) => Promise<string | null>;
  classify: (text: string) => Promise<ModerationAiCheck>;
}

export interface ModerationAnalysis {
  flagged: boolean;
  kind: FilterResult["kind"];
  confidence: number;
  usedAi: boolean;
  signals: FilterResult["signals"];
  filter: FilterResult;
  ai?: ModerationAiCheck;
  quotaExhausted?: boolean;
  aiError?: boolean;
}

/**
 * Ikki bosqichli tahlil: filtr → faqat shubhali bo'lsa AI.
 * AI xatosi yoki o'chiq bo'lsa filtr natijasi saqlanadi (xabar yo'qolmaydi).
 */
export async function analyzeModeration(
  input: FilterInput & { groupId: number | null },
  settings: ModerationSettings,
  aiDeps?: ModerationAiDeps,
): Promise<ModerationAnalysis> {
  const filter = cheapFilter({ ...input, settings });
  if (!filter.suspicious) {
    return {
      flagged: false,
      kind: filter.kind,
      confidence: filter.confidence,
      usedAi: false,
      signals: filter.signals,
      filter,
    };
  }
  if (!settings.aiCheck || !aiDeps || input.groupId == null) {
    return {
      flagged: true,
      kind: filter.kind,
      confidence: filter.confidence,
      usedAi: false,
      signals: filter.signals,
      filter,
    };
  }
  let enabled = false;
  try {
    enabled = await aiDeps.aiEnabled();
  } catch {
    enabled = false;
  }
  if (!enabled) {
    return {
      flagged: true,
      kind: filter.kind,
      confidence: filter.confidence,
      usedAi: false,
      signals: filter.signals,
      filter,
    };
  }
  let day: string | null = null;
  try {
    day = await aiDeps.consumeGroupQuota(input.groupId, settings.aiDailyPerGroup);
  } catch {
    day = null;
  }
  if (!day) {
    return {
      flagged: true,
      kind: filter.kind,
      confidence: filter.confidence,
      usedAi: false,
      quotaExhausted: true,
      signals: filter.signals,
      filter,
    };
  }
  try {
    const ai = await aiDeps.classify(String(input.text ?? "").slice(0, 1000));
    if (ai.conflict) {
      return {
        flagged: true,
        kind: ai.kind,
        confidence: Math.min(1, Math.max(filter.confidence, ai.confidence)),
        usedAi: true,
        signals: filter.signals,
        filter,
        ai,
      };
    }
    // AI "janjal emas" desa — ogohlantirish yo'q (yolg'on ijobiy kamayadi).
    return {
      flagged: false,
      kind: filter.kind,
      confidence: ai.confidence,
      usedAi: true,
      signals: filter.signals,
      filter,
      ai,
    };
  } catch {
    return {
      flagged: true,
      kind: filter.kind,
      confidence: filter.confidence,
      usedAi: false,
      aiError: true,
      signals: filter.signals,
      filter,
    };
  }
}

// ------------------------------------------------------------ callback huquqlari
export function isEligibleActor(role: string | null | undefined, isGroupTeacher: boolean): boolean {
  if (role === "admin") return true;
  return role === "teacher" && isGroupTeacher;
}

export function isEventStale(createdAt: string, now: Date, maxAgeMs: number): boolean {
  const at = new Date(createdAt).getTime();
  if (!Number.isFinite(at)) return true;
  return now.getTime() - at > maxAgeMs;
}

/** Mute faqat o'quvchiga qo'llanadi (ustoz/admin/botga emas). */
export function canMuteTarget(target: Pick<UserRow, "role"> | null): boolean {
  return Boolean(target) && target?.role === "student";
}

export function moderationWarningKey(
  chatId: number,
  messageId: number,
  userId: number,
): string {
  return `conflict:${chatId}:${messageId}:${userId}:warn`;
}

export function moderationTeacherKey(
  teacherTgId: number,
  eventId: number,
): string {
  return `conflict_teacher:${teacherTgId}:${eventId}:all:notify`;
}

export function moderationLink(chatId: number, messageId: number): string {
  const raw = String(chatId).replace(/^-100/, "").replace(/^-/, "");
  return `https://t.me/c/${raw}/${messageId}`;
}

/** Bot/ustoz/admin xabarlariga moderator javob bermaydi. */
export function shouldModerateSender(input: {
  isBot: boolean;
  isTeacher: boolean;
  isAdmin: boolean;
  role: string | null | undefined;
  status: string | null | undefined;
  text: string;
  isCommand: boolean;
}): boolean {
  if (input.isBot || input.isTeacher || input.isAdmin) return false;
  if (input.role !== "student" || input.status !== "active") return false;
  if (input.isCommand) return false;
  return input.text.trim().length > 0;
}

export function moderationSettingsFromBot(
  bot: Record<string, Record<string, unknown> | null> | undefined,
): ModerationSettings {
  return parseModerationSettings(bot?.moderation ?? null, bot?.group_guard ?? null);
}

export type { ModerationEventRow, SettingsRow };
