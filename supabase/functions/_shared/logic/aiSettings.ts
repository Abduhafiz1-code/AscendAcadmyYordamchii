// AI sozlamalari: bot_settings birinchi manba, app_settings/env — zaxira.
// 30–60 soniyalik kesh; o'qish xatosida xavfsiz standart qaytadi.

import type { Db } from "../db.ts";
import type { SettingsRow } from "../types.ts";

export type AiProvider = "gemini" | "groq";

export interface AiPrice {
  in: number;
  out: number;
}

/** 1 mln token uchun AQSH dollari. Kalit: "provayder" yoki "provayder:model". */
export type AiPricing = Record<string, AiPrice>;

export const ZERO_PRICING: AiPricing = { default: { in: 0, out: 0 } };

export interface AiRuntimeSettings {
  /** Samarali kill switch: app_settings.ai_enabled AND bot_settings.ai.enabled. */
  enabled: boolean;
  model: string | null;
  dailyLimitPerStudent: number;
  maxAttemptsPerSubmission: number;
  queueBatchPerTick: number;
  providers: AiProvider[];
  pricing: AiPricing;
}

export function defaultAiRuntime(settings: SettingsRow): AiRuntimeSettings {
  return {
    enabled: settings.ai_enabled !== false,
    model: settings.ai_model ?? null,
    dailyLimitPerStudent: 20,
    maxAttemptsPerSubmission: 5,
    queueBatchPerTick: 3,
    providers: ["gemini", "groq"],
    pricing: ZERO_PRICING,
  };
}

function asNumber(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const number = Math.trunc(asNumber(value, Number.NaN));
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function normalizePricing(raw: unknown): AiPricing {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return ZERO_PRICING;
  const pricing: AiPricing = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const entry = value as Record<string, unknown>;
    pricing[key] = {
      in: Math.max(0, asNumber(entry.in, 0)),
      out: Math.max(0, asNumber(entry.out, 0)),
    };
  }
  return Object.keys(pricing).length > 0 ? pricing : ZERO_PRICING;
}

/** Taxminiy narx (USD): token * 1 mln token narxi. */
export function estimateAiCost(
  provider: string | null | undefined,
  model: string | null | undefined,
  tokensIn: number,
  tokensOut: number,
  pricing: AiPricing,
): number {
  const table = pricing && Object.keys(pricing).length > 0 ? pricing : ZERO_PRICING;
  const key = provider && model ? `${provider}:${model}` : null;
  const entry = (key ? table[key] : undefined) ?? (provider ? table[provider] : undefined) ??
    table.default ?? { in: 0, out: 0 };
  const input = Math.max(0, asNumber(tokensIn, 0));
  const output = Math.max(0, asNumber(tokensOut, 0));
  const cost = (input * asNumber(entry.in, 0) + output * asNumber(entry.out, 0)) / 1_000_000;
  return Number(cost.toFixed(6));
}

let runtimeCache: { at: number; value: AiRuntimeSettings } | null = null;
const RUNTIME_CACHE_MS = 30_000;

export function resetAiRuntimeCache(): void {
  runtimeCache = null;
}

type BotSettingsReader = (keys: string[]) => Promise<Record<string, Record<string, unknown> | null>>;

export async function getAiRuntime(database: Db, settings: SettingsRow): Promise<AiRuntimeSettings> {
  const reader = (database as { getBotSettings?: BotSettingsReader }).getBotSettings;
  const base = defaultAiRuntime(settings);
  if (typeof reader !== "function") return base;
  if (runtimeCache && Date.now() - runtimeCache.at < RUNTIME_CACHE_MS) return runtimeCache.value;
  try {
    const rows = await database.getBotSettings(["ai", "ai_pricing"]);
    const ai = (rows.ai ?? {}) as Record<string, unknown>;
    const enabled = base.enabled && ai.enabled !== false;
    const providersRaw = Array.isArray(ai.providers) ? ai.providers : [];
    const providers = providersRaw.filter((item): item is AiProvider =>
      item === "gemini" || item === "groq"
    );
    const model = typeof ai.model === "string" && ai.model.trim().length > 0
      ? ai.model.trim()
      : base.model;
    const value: AiRuntimeSettings = {
      enabled,
      model,
      dailyLimitPerStudent: clampInt(
        ai.daily_limit_per_student,
        0,
        1000,
        base.dailyLimitPerStudent,
      ),
      maxAttemptsPerSubmission: clampInt(
        ai.max_attempts_per_submission,
        1,
        20,
        base.maxAttemptsPerSubmission,
      ),
      queueBatchPerTick: clampInt(ai.queue_batch_per_tick, 1, 50, base.queueBatchPerTick),
      providers: providers.length > 0 ? providers : base.providers,
      pricing: rows.ai_pricing ? normalizePricing(rows.ai_pricing) : ZERO_PRICING,
    };
    runtimeCache = { at: Date.now(), value };
    return value;
  } catch (error) {
    console.error(
      "AI sozlamalari o'qilmadi; xavfsiz standart ishlatiladi",
      error instanceof Error ? error.name : "xato",
    );
    return base;
  }
}
