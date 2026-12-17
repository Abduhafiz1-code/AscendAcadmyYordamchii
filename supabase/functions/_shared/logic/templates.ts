/**
 * Xabar shablonlari: message_templates jadvalidan o'qish va o'zgaruvchilarni
 * xavfsiz to'ldirish.
 *
 * Qidirish tartibi:
 *   1) guruh shabloni (chat_id = guruh chat_id)
 *   2) global shablon (chat_id is null)
 *   3) kodda standart matn (DEFAULT_TEMPLATES)
 *
 * Jadval bo'sh yoki o'qib bo'lmasa — bot standart matn bilan ishlashda davom etadi.
 * O'zgaruvchilar: {ism} {vazifa} {muddat} {guruh} {link} va eski {{name}},
 * {{title}}, {{due}}, {{group}}, {{hours}}, {{names}} kabi sinonimlar.
 * Barcha qiymatlar HTML-escape qilinadi. Noma'lum o'zgaruvchi bo'sh bo'ladi.
 */
import { esc } from "./format.ts";

export type TemplateKey =
  | "new_task"
  | "reminder"
  | "overdue"
  | "missed_task"
  | "conflict"
  | "rating_announce"
  | "resubmit";

export const TEMPLATE_KEYS: TemplateKey[] = [
  "new_task",
  "reminder",
  "overdue",
  "missed_task",
  "conflict",
  "rating_announce",
  "resubmit",
];

/** Kodda standart matnlar (o'zbekcha, samimiy, haqoratsiz). */
export const DEFAULT_TEMPLATES: Record<TemplateKey, string> = {
  new_task: "📝 <b>Yangi vazifa</b>\n\n{vazifa}\nMuddat: {muddat}\nGuruh: {guruh}\n\n" +
    "Javobni shu bo'limga yuboring.",
  reminder: "⏰ <b>Eslatma:</b> «{vazifa}» vazifasiga {muddat} qoldi.\n" +
    "Javobni vazifaga reply qilib yuboring.",
  overdue: "⌛ <b>Muddat tugadi</b>\n\n📝 {vazifa}\n👥 {guruh}\n\n{ism}",
  missed_task: "⏰ {ism}, «{vazifa}» vazifasini hali topshirmadingiz.\n" +
    "Guruh: {guruh}. Vaqt bo'lsa — bugun yuboring.",
  conflict:
    "{ism}, guruhda hurmat saqlang. Bahsni davom ettirsangiz, ustozi bilan gaplashamiz.\n\n" +
    "Savolingiz bo'lsa — shaxsiy chatga yozing.",
  rating_announce: "🏆 <b>{vazifa}</b>\n\n{vazifa} e'lon qilindi. To'liq reyting:\n{link}",
  resubmit: "{ism}, «{vazifa}» javobini qayta yuboring.\n\nSabab: {sabab}.",
};

export interface TemplateRowLike {
  key: string;
  chat_id: number | null;
  body: string;
  enabled?: boolean | null;
  send_time?: string | null;
  repeat_count?: number | null;
  repeat_interval_minutes?: number | null;
}

export interface ResolvedTemplate {
  body: string;
  enabled: boolean;
  send_time: string | null;
  repeat_count: number;
  repeat_interval_minutes: number;
  source: "group" | "global" | "default";
}

const ALIASES: Record<string, string> = {
  name: "ism",
  ism: "ism",
  title: "vazifa",
  vazifa: "vazifa",
  task: "vazifa",
  due: "muddat",
  muddat: "muddat",
  hours: "muddat",
  group: "guruh",
  guruh: "guruh",
  link: "link",
  reason: "sabab",
  sabab: "sabab",
  count: "count",
  names: "names",
  royxat: "names",
  submitted: "submitted",
  total: "total",
  points: "ball",
  ball: "ball",
};

/** Shablon qatorlari orasidan eng mosini tanlaydi. */
export function resolveTemplate(
  rows: TemplateRowLike[],
  key: TemplateKey,
  chatId: number | null,
): ResolvedTemplate {
  const group = chatId != null
    ? rows.find((row) => row.key === key && row.chat_id != null && Number(row.chat_id) === Number(chatId))
    : undefined;
  const global = rows.find((row) => row.key === key && row.chat_id == null);
  const chosen = group ?? global;
  if (!chosen) {
    return {
      body: DEFAULT_TEMPLATES[key],
      enabled: true,
      send_time: null,
      repeat_count: 1,
      repeat_interval_minutes: 0,
      source: "default",
    };
  }
  return {
    body: chosen.enabled === false ? "" : String(chosen.body ?? DEFAULT_TEMPLATES[key]),
    enabled: chosen.enabled !== false,
    send_time: chosen.send_time ? String(chosen.send_time).slice(0, 8) : null,
    repeat_count: Math.min(10, Math.max(1, Number(chosen.repeat_count ?? 1) || 1)),
    repeat_interval_minutes: Math.max(0, Number(chosen.repeat_interval_minutes ?? 0) || 0),
    source: group ? "group" : "global",
  };
}

/**
 * Matnni to'ldiradi. `{ism}` va `{{name}}` ikkalasi ishlaydi.
 * Qiymatlar HTML-escape qilinadi; noma'lum o'zgaruvchi bo'sh qoladi.
 */
export function renderTemplate(
  body: string,
  values: Record<string, string | number | null | undefined>,
): string {
  const normalized = new Map<string, string>();
  for (const [rawKey, rawValue] of Object.entries(values)) {
    const key = ALIASES[rawKey] ?? rawKey;
    if (rawValue === null || rawValue === undefined) continue;
    normalized.set(key, esc(rawValue));
  }
  const lookup = (name: string): string => normalized.get(ALIASES[name] ?? name) ?? "";
  return body
    .replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, name: string) => lookup(name))
    .replace(/\{\s*([\w.-]+)\s*\}/g, (_, name: string) => lookup(name));
}

/** Standart yoki tanlangan shablon bo'yicha tayyor matn. */
export function templateText(
  rows: TemplateRowLike[],
  key: TemplateKey,
  chatId: number | null,
  values: Record<string, string | number | null | undefined>,
): { text: string; enabled: boolean; template: ResolvedTemplate } {
  const template = resolveTemplate(rows, key, chatId);
  if (!template.enabled) return { text: "", enabled: false, template };
  return { text: renderTemplate(template.body, values), enabled: true, template };
}

export interface TemplateSource {
  templateRows?(chatId: number | null): Promise<TemplateRowLike[]>;
}

/** Jadvaldan o'qish; xato bo'lsa bo'sh ro'yxat (standart matn ishlatiladi). */
export async function loadTemplateRows(
  database: TemplateSource,
  chatId: number | null,
): Promise<TemplateRowLike[]> {
  if (typeof database.templateRows !== "function") return [];
  try {
    return await database.templateRows(chatId);
  } catch (error) {
    console.error("message_templates o'qilmadi; standart matn ishlatiladi", error);
    return [];
  }
}

/** Bot uchun qulay yordamchi: o'qish + tanlash + to'ldirish. */
export async function renderForChat(
  database: TemplateSource,
  chatId: number | null,
  key: TemplateKey,
  values: Record<string, string | number | null | undefined>,
): Promise<{ text: string; enabled: boolean; template: ResolvedTemplate }> {
  const rows = await loadTemplateRows(database, chatId);
  return templateText(rows, key, chatId, values);
}
