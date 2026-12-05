export function env(name: string): string | undefined {
  const value = Deno.env.get(name);
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function requireEnv(name: string): string {
  const value = env(name);
  if (!value) throw new Error(`${name} sozlanmagan (Supabase secrets ga qo'shing).`);
  return value;
}

export function parseAdminTgIds(value: string | undefined): number[] {
  if (!value) return [];
  return [
    ...new Set(
      value.split(/[,\s]+/)
        .map((part) => Number(part))
        .filter((id) => Number.isSafeInteger(id) && id > 0),
    ),
  ];
}

export function adminTgIds(): number[] {
  // Support the current name and common names used by older deployments.
  return parseAdminTgIds(
    env("ADMIN_TELEGRAM_IDS") ?? env("ADMIN_TELEGRAM_ID") ?? env("ADMIN_IDS") ??
      env("ADMIN_ID"),
  );
}

export interface AiConfig {
  provider: "gemini" | "openai";
  apiKey: string;
  model: string;
  baseUrl: string;
}

export function aiConfig(settingsModel?: string | null): AiConfig | null {
  const apiKey = env("AI_API_KEY");
  if (!apiKey) return null;
  const provider = (env("AI_PROVIDER") ?? "gemini").toLowerCase() === "openai"
    ? "openai"
    : "gemini";
  const model = settingsModel?.trim() ||
    env("AI_MODEL") ||
    (provider === "gemini" ? "gemini-4-neon" : "gpt-4o-mini");
  return {
    provider,
    apiKey,
    model,
    baseUrl: (env("AI_BASE_URL") ?? "https://api.openai.com/v1").replace(/\/+$/, ""),
  };
}

/** Ovozdan matn olish uchun alohida model; AI_AUDIO_MODEL bilan almashtirish mumkin. */
export function aiAudioConfig(settingsModel?: string | null): AiConfig | null {
  const config = aiConfig(settingsModel);
  if (!config || config.provider !== "gemini") return config;
  return { ...config, model: env("AI_AUDIO_MODEL") ?? "gemini-3.5-transcribe" };
}

export function webhookSecret(): string | undefined {
  return env("TELEGRAM_WEBHOOK_SECRET");
}

export function workerSecret(): string | undefined {
  return env("WORKER_SECRET");
}

// --------------------------------------------------------------------- zaxira AI
// Groq — Gemini ishlamaganda ishlatiladigan zaxira. Model nomlari kodda qotirilmaydi:
// har biri secret orqali almashtiriladi. Standart qiymatlar Groq hujjatidagi
// amaldagi modellar (2026-yil noyabr): openai/gpt-oss-120b, qwen/qwen3.8-27b (rasm),
// whisper-large-v3-turbo (ovoz).

export interface GroqConfig {
  apiKey: string;
  model: string;
  visionModel: string;
  audioModel: string;
  baseUrl: string;
}

export function groqConfig(): GroqConfig | null {
  const apiKey = env("GROQ_API_KEY");
  if (!apiKey) return null;
  return {
    apiKey,
    model: env("GROQ_MODEL") ?? "openai/gpt-oss-120b",
    visionModel: env("GROQ_VISION_MODEL") ?? "qwen/qwen3.8-27b",
    audioModel: env("GROQ_AUDIO_MODEL") ?? "whisper-large-v3-turbo",
    baseUrl: (env("GROQ_BASE_URL") ?? "https://api.groq.com/openai/v1").replace(/\/+$/, ""),
  };
}

/** Gemini kaliti bormi (asosiy provayder). */
export function hasGemini(): boolean {
  return Boolean(env("AI_API_KEY"));
}

/** Zaxira AI: sozlama ustun, env faqat standart qiymat beradi. */
export function fallbackAiEnabled(settingsValue?: boolean | null): boolean {
  if (settingsValue !== undefined && settingsValue !== null) return Boolean(settingsValue);
  const raw = (env("FALLBACK_AI_ENABLED") ?? "true").toLowerCase();
  return raw !== "0" && raw !== "false" && raw !== "off";
}

/** /health uchun: qiymatlar ko'rsatilmaydi, faqat bor/yo'q. */
export const SECRET_NAMES = [
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_WEBHOOK_SECRET",
  "AI_API_KEY",
  "GROQ_API_KEY",
  "ADMIN_TELEGRAM_IDS",
  "WORKER_SECRET",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
] as const;

export function secretStatus(): { name: string; present: boolean }[] {
  return SECRET_NAMES.map((name) => ({ name, present: Boolean(env(name)) }));
}
