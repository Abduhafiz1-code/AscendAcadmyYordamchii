// AI telemetriyasi: ai_checks, ai_usage, error_logs yozuvlari.
// Birorta telemetriya xatosi asosiy oqimni to'xtatmaydi — faqat qisqa konsol xabari.
// Bu faylga o'quvchi matni, rasm/ovoz mazmuni yoki kalitlar yozilmaydi.

import type { AiPricing } from "./aiSettings.ts";

export interface AiTelemetryMeta {
  /** Tekshiruv turi: grade, read, transcribe, joint, tutor, daily_task. */
  purpose: string;
  submissionId?: number | null;
  taskId?: number | null;
  userId?: number | null;
  groupId?: number | null;
}

export interface AiCheckRecord {
  submission_id?: number | null;
  task_id?: number | null;
  user_id?: number | null;
  group_id?: number | null;
  status: "ok" | "fail" | "fallback" | "error";
  score?: number | null;
  errors?: unknown[];
  model?: string | null;
  provider?: string | null;
  latency_ms?: number | null;
  tokens_in?: number | null;
  tokens_out?: number | null;
  cost_usd?: number | null;
  confidence?: number | null;
}

export interface AiUsageRecord {
  provider?: string | null;
  model?: string | null;
  purpose?: string | null;
  tokens_in?: number | null;
  tokens_out?: number | null;
  cost_usd?: number | null;
  latency_ms?: number | null;
  submission_id?: number | null;
  user_id?: number | null;
}

export interface AiErrorLogRecord {
  source: string;
  level?: "error" | "warn" | "info";
  message: string;
  detail?: Record<string, unknown>;
  task_id?: number | null;
  submission_id?: number | null;
  group_id?: number | null;
}

export interface AiTelemetrySink {
  insertAiCheck(record: AiCheckRecord): Promise<unknown> | unknown;
  insertAiUsage(record: AiUsageRecord): Promise<unknown> | unknown;
  insertErrorLog(record: AiErrorLogRecord): Promise<unknown> | unknown;
}

let sink: AiTelemetrySink | null = null;

/** Bot kirish nuqtalarida o'rnatiladi. Testlarda null (yoki soxta sink). */
export function setAiTelemetrySink(next: AiTelemetrySink | null): void {
  sink = next;
}

export function getAiTelemetrySink(): AiTelemetrySink | null {
  return sink;
}

/** Maxfiy matnni tozalash: kalitlar, tokenlar, base64 va berilgan taqiqlangan matnlar. */
const SECRET_PATTERNS: RegExp[] = [
  /\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g,
  /\bAIza[A-Za-z0-9_-]{10,}\b/g,
  /\bsk-[A-Za-z0-9_-]{10,}\b/g,
  /\bgsk_[A-Za-z0-9_-]{10,}\b/g,
  /\bsb_secret_[A-Za-z0-9_-]{6,}\b/g,
  /\bcr_live_[A-Za-z0-9_-]{6,}\b/g,
  /\bBearer\s+[A-Za-z0-9._\-]+/gi,
  /x-goog-api-key\s*[:=]\s*[^\s,;]+/gi,
  /(?:api[_-]?key|access[_-]?token|secret|authorization)\s*[:=]\s*["']?[^\s"',;]+/gi,
  /[A-Za-z0-9+/=_-]{80,}/g,
];

export function sanitizeLogText(
  raw: string,
  forbiddenTexts: string[] = [],
  maxLength = 300,
): string {
  let text = String(raw ?? "");
  for (const item of forbiddenTexts) {
    const needle = String(item ?? "").trim();
    if (needle.length >= 8) text = text.split(needle).join("[matn]");
  }
  for (const pattern of SECRET_PATTERNS) text = text.replace(pattern, "***");
  return text.replace(/\s+/g, " ").trim().slice(0, maxLength);
}

/** Qisqa, maxfiy ma'lumotsiz xato tavsifi (error_logs.message uchun). */
export function aiFailureLogMessage(input: {
  errorType?: string | null;
  provider?: string | null;
  httpStatus?: number | null;
  submissionId?: number | null;
}): string {
  const parts = ["AI xatosi"];
  if (input.errorType) parts.push(`tur=${input.errorType}`);
  if (input.provider) parts.push(`provayder=${input.provider}`);
  if (input.httpStatus) parts.push(`http=${input.httpStatus}`);
  if (input.submissionId) parts.push(`submission=${input.submissionId}`);
  return sanitizeLogText(parts.join(", "), [], 200);
}

function shortError(error: unknown): string {
  return sanitizeLogText(error instanceof Error ? error.message : String(error), [], 120);
}

export async function recordAiCheck(record: AiCheckRecord): Promise<void> {
  if (!sink) return;
  try {
    await sink.insertAiCheck(record);
  } catch (error) {
    console.error("ai_checks yozilmadi", shortError(error));
  }
}

export async function recordAiUsage(record: AiUsageRecord): Promise<void> {
  if (!sink) return;
  try {
    await sink.insertAiUsage(record);
  } catch (error) {
    console.error("ai_usage yozilmadi", shortError(error));
  }
}

export async function recordAiError(record: AiErrorLogRecord): Promise<void> {
  if (!sink) return;
  try {
    await sink.insertErrorLog(record);
  } catch (error) {
    console.error("error_logs yozilmadi", shortError(error));
  }
}

export type { AiPricing };
