import {
  aiAudioConfig,
  aiConfig,
  type AiConfig,
  fallbackAiEnabled,
  groqConfig,
  type GroqConfig,
} from "./env.ts";
import {
  type JointReadResult,
  normalizeJointRead,
} from "./logic/jointStudy.ts";
import { clampScore } from "./logic/points.ts";
import type { TaskRow } from "./types.ts";

export class AiError extends Error {
  retryable: boolean;
  /** Kalit/so'rov xatosi — zaxiraga o'tishning ma'nosi yo'q (401/403/400). */
  fatal: boolean;
  /** Ikkala provayder ham ishlamadi — javob navbatga qo'yiladi. */
  allFailed: boolean;

  constructor(
    public reason: string,
    options: { retryable?: boolean; fatal?: boolean; allFailed?: boolean } = {},
  ) {
    super(reason);
    this.retryable = options.retryable ?? true;
    this.fatal = options.fatal ?? false;
    this.allFailed = options.allFailed ?? false;
  }
}

export interface AiPart {
  text?: string;
  inline?: { mimeType: string; base64: string };
}

export type AiProvider = "gemini" | "groq";

export interface GradeResult {
  score: number;
  feedback: string;
  confidence: number;
  done: boolean;
  /** Javob topshiriqqa aloqadormi (boshqa rasm/matn bo'lsa false). */
  relevant: boolean;
  model: string;
  /** Javob bergan provayder (submissions.ai_provider ga yoziladi). */
  provider: AiProvider;
}

/** Har bir AI so'rovi uchun qat'iy taym-aut — cheksiz kutish yo'q. */
const REQUEST_TIMEOUT_MS = 25_000;
const MAX_TOKENS_CAP = 16_384;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// ------------------------------------------------------------- circuit breaker
// Bir provayder ketma-ket 3 marta xato bersa, 5 daqiqa davomida o'tkazib yuboriladi:
// har so'rov bekorga vaqt yo'qotmaydi.
const BREAKER_THRESHOLD = 3;
const BREAKER_MS = 5 * 60_000;
const breaker = new Map<string, { failures: number; openUntil: number }>();

function breakerOpen(provider: AiProvider): boolean {
  const state = breaker.get(provider);
  return Boolean(state && state.openUntil > Date.now());
}

function recordSuccess(provider: AiProvider): void {
  breaker.delete(provider);
}

function recordFailure(provider: AiProvider, reason: string): void {
  const state = breaker.get(provider) ?? { failures: 0, openUntil: 0 };
  state.failures += 1;
  if (state.failures >= BREAKER_THRESHOLD) {
    state.openUntil = Date.now() + BREAKER_MS;
    state.failures = 0;
    console.error(`${provider} 5 daqiqaga to'xtatildi (ketma-ket xatolar): ${reason}`);
  }
  breaker.set(provider, state);
}

/** Test uchun: to'xtatish holatini tozalaydi. */
export function resetAiBreakers(): void {
  breaker.clear();
}

export function providerBlocked(provider: AiProvider): boolean {
  return breakerOpen(provider);
}

// ---------------------------------------------------------------- HTTP qatlami
async function requestJson(
  url: string,
  init: RequestInit,
  label: string,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<unknown> {
  let lastError: AiError | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.ok) return await response.json();
      const body = await response.text().catch(() => "");
      const status = response.status;
      const retryable = status === 408 || status === 429 || status >= 500;
      const fatal = status === 400 || status === 401 || status === 403;
      const error = new AiError(`${label}: HTTP ${status} ${body.slice(0, 220)}`, {
        retryable,
        fatal,
      });
      if (retryable && attempt === 0) {
        lastError = error;
        await sleep(1200);
        continue;
      }
      throw error;
    } catch (error) {
      if (error instanceof AiError) throw error;
      // AbortSignal.timeout yoki tarmoq xatosi — bir marta qayta urinamiz.
      lastError = new AiError(
        `${label}: ${error instanceof Error ? error.message : "tarmoq xatosi"}`,
        { retryable: true },
      );
      if (attempt === 0) {
        await sleep(800);
        continue;
      }
    }
  }
  throw lastError ?? new AiError(`${label}: urinishlar tugadi`);
}

// --------------------------------------------------------------------- Gemini
async function geminiGenerate(
  config: AiConfig,
  system: string,
  parts: AiPart[],
  json: boolean,
  maxTokens: number,
): Promise<string> {
  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/${
      encodeURIComponent(config.model)
    }:generateContent`;

  const payload = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{
      role: "user",
      parts: parts.map((part) =>
        part.inline
          ? { inline_data: { mime_type: part.inline.mimeType, data: part.inline.base64 } }
          : { text: part.text ?? "" }
      ),
    }],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: maxTokens,
      ...(json ? { responseMimeType: "application/json" } : {}),
    },
  };

  type GeminiResponse = {
    candidates?: {
      content?: { parts?: { text?: string; thought?: boolean }[] };
      finishReason?: string;
    }[];
    promptFeedback?: { blockReason?: string };
  };

  // Yangi Gemini modellari "o'ylash" (thinking) tokenlarini ham maxOutputTokens ichida
  // sarflaydi: kichik limitda javob matni butunlay bo'sh qaytadi (finishReason MAX_TOKENS).
  let budget = Math.max(maxTokens, 2048);
  for (let attempt = 0; attempt < 2; attempt++) {
    payload.generationConfig.maxOutputTokens = budget;
    const data = await requestJson(
      url,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": config.apiKey },
        body: JSON.stringify(payload),
      },
      "Gemini",
    ) as GeminiResponse;

    if (data.promptFeedback?.blockReason) {
      throw new AiError(`AI so'rovi bloklandi: ${data.promptFeedback.blockReason}`, {
        retryable: false,
      });
    }
    const candidate = data.candidates?.[0];
    // thought: true — modelning ichki fikrlashi, uni javob matniga qo'shmaymiz.
    const text = (candidate?.content?.parts ?? [])
      .filter((part) => !part.thought)
      .map((part) => part.text ?? "")
      .join("")
      .trim();
    if (text) return text;

    const finish = candidate?.finishReason;
    if (attempt === 0 && (finish === "MAX_TOKENS" || finish === undefined)) {
      budget = Math.min(Math.max(budget * 2, 4096), MAX_TOKENS_CAP);
      continue;
    }
    throw new AiError(`AI bo'sh javob qaytardi${finish ? ` (${finish})` : ""}`);
  }
  throw new AiError("AI bo'sh javob qaytardi");
}

// ----------------------------------------------------------------------- Groq
/**
 * Groq — OpenAI formatidagi zaxira. Matn va rasmni qabul qiladi; ovoz alohida
 * transkripsiya endpointida, PDF/video esa zaxiraga umuman yuborilmaydi.
 */
async function groqChat(
  config: GroqConfig,
  system: string,
  parts: AiPart[],
  json: boolean,
  maxTokens: number,
): Promise<string> {
  const content: Record<string, unknown>[] = [];
  let hasImage = false;
  for (const part of parts) {
    if (part.text) {
      content.push({ type: "text", text: part.text });
      continue;
    }
    if (!part.inline) continue;
    if (part.inline.mimeType.startsWith("image/")) {
      hasImage = true;
      content.push({
        type: "image_url",
        image_url: { url: `data:${part.inline.mimeType};base64,${part.inline.base64}` },
      });
      continue;
    }
    throw new AiError(
      `Zaxira AI (Groq) ${part.inline.mimeType} formatini qabul qilmaydi — javob ustozga yuboriladi.`,
      { retryable: false },
    );
  }

  const data = await requestJson(
    `${config.baseUrl}/chat/completions`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: hasImage ? config.visionModel : config.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content },
        ],
        temperature: 0.2,
        max_tokens: maxTokens,
        ...(json ? { response_format: { type: "json_object" } } : {}),
      }),
    },
    "Groq",
  ) as { choices?: { message?: { content?: string } }[] };

  const text = data.choices?.[0]?.message?.content?.trim() ?? "";
  if (!text) throw new AiError("Zaxira AI bo'sh javob qaytardi");
  return text;
}

// ---------------------------------------------------------------- yagona kirish
interface CallOptions {
  json?: boolean;
  maxTokens?: number;
  settingsModel?: string | null;
  /** JSON javobni tekshirish; xato bo'lsa boshqa provayder sinaladi. */
  validate?: (text: string) => boolean;
  /** Zaxira provayderga o'tish mumkinmi (sozlamadan). */
  allowFallback?: boolean;
  /**
   * Faqat Gemini'ga qo'shiladigan qismlar (masalan ovoz fayli). Zaxira AI
   * (Groq) ularni ko'rmaydi — u transkript matni bo'yicha baholaydi.
   */
  geminiParts?: AiPart[];
}

interface CallResult {
  text: string;
  model: string;
  provider: AiProvider;
}

async function callAi(system: string, parts: AiPart[], options: CallOptions = {}): Promise<CallResult> {
  const gemini = aiConfig(options.settingsModel);
  const groq = groqConfig();
  const allowFallback = options.allowFallback !== false;
  const errors: string[] = [];
  let fatalSeen = false;

  const attempts: { provider: AiProvider; model: string; run: () => Promise<string> }[] = [];
  if (gemini) {
    attempts.push({
      provider: "gemini",
      model: gemini.model,
      run: () =>
        geminiGenerate(
          gemini,
          system,
          options.geminiParts?.length ? [...parts, ...options.geminiParts] : parts,
          options.json ?? false,
          options.maxTokens ?? 1000,
        ),
    });
  }
  if (groq && allowFallback) {
    attempts.push({
      provider: "groq",
      model: groq.model,
      run: () => groqChat(groq, system, parts, options.json ?? false, options.maxTokens ?? 1000),
    });
  }
  if (attempts.length === 0) {
    throw new AiError("AI_API_KEY sozlanmagan (na Gemini, na Groq)");
  }

  for (const attempt of attempts) {
    if (breakerOpen(attempt.provider)) {
      errors.push(`${attempt.provider}: vaqtincha to'xtatilgan`);
      continue;
    }
    for (let tryIndex = 0; tryIndex < 2; tryIndex++) {
      try {
        const text = await attempt.run();
        if (!text.trim()) throw new AiError(`${attempt.provider}: bo'sh javob`, { retryable: true });
        if (options.validate && !options.validate(text)) {
          throw new AiError(`${attempt.provider}: javob JSON sxemaga mos emas`, {
            retryable: true,
          });
        }
        recordSuccess(attempt.provider);
        return { text, model: attempt.model, provider: attempt.provider };
      } catch (error) {
        const aiError = error instanceof AiError
          ? error
          : new AiError(error instanceof Error ? error.message : String(error));
        recordFailure(attempt.provider, aiError.reason);
        if (aiError.fatal) {
          // Kalit yoki so'rov xatosi: boshqa provayder ham shu tarzda ishlamaydi,
          // lekin Gemini 400 bersa Groq hali sinalmagan bo'lishi mumkin — faqat
          // shu provayderdan chiqamiz.
          fatalSeen = true;
          errors.push(aiError.reason);
          break;
        }
        if (!aiError.retryable || tryIndex === 1) {
          errors.push(aiError.reason);
          break;
        }
        await sleep(900);
      }
    }
  }

  const detail = errors.join(" | ").slice(0, 400);
  throw new AiError(
    `Ikkala AI ham javob bermadi: ${detail || "sabab noma'lum"}`,
    { allFailed: !fatalSeen },
  );
}

// ---------------------------------------------------------------------------
// Ovoz transkripsiyasi
// ---------------------------------------------------------------------------
const AUDIO_API_ROOT = "https://generativelanguage.googleapis.com/v1beta";

/** Interactions API qabul qiladigan audio MIME turlari. */
const AUDIO_MIME: Record<string, string> = {
  "audio/ogg": "audio/ogg",
  "audio/oga": "audio/ogg",
  "audio/opus": "audio/opus",
  "audio/mpeg": "audio/mpeg",
  "audio/mp3": "audio/mp3",
  "audio/mp4": "audio/m4a",
  "audio/m4a": "audio/m4a",
  "audio/x-m4a": "audio/m4a",
  "audio/wav": "audio/wav",
  "audio/x-wav": "audio/wav",
  "audio/webm": "audio/webm",
  "audio/aac": "audio/aac",
  "audio/flac": "audio/flac",
  "audio/x-flac": "audio/flac",
  "audio/aiff": "audio/aiff",
  "audio/amr": "audio/amr",
};

function audioMime(mimeType: string): string {
  const base = mimeType.toLowerCase().split(";")[0].trim();
  const mapped = AUDIO_MIME[base];
  if (!mapped) throw new AiError(`Qo'llab-quvvatlanmaydigan audio format: ${base}`);
  return mapped;
}

const TRANSCRIBE_SYSTEM =
  "Audio ichidagi nutqni aynan eshitilgan tilida, so'zma-so'z matnga ko'chir. " +
  "Tarjima, xulosa yoki javob qo'shma. Tushunarsiz qismlarni taxmin qilma.";

function interactionText(data: {
  output_text?: string;
  steps?: { content?: { text?: string }[] }[];
}): string {
  return (data.output_text ??
    (data.steps ?? [])
      .flatMap((step) => step.content ?? [])
      .map((part) => part.text ?? "")
      .join(""))
    .trim();
}

/** Ovozni maxsus transkripsiya modeli bilan matnga aylantiradi (Interactions API). */
async function geminiTranscribe(
  config: AiConfig,
  mimeType: string,
  base64: string,
): Promise<string> {
  const data = await requestJson(
    `${AUDIO_API_ROOT}/interactions`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": config.apiKey },
      body: JSON.stringify({
        model: config.model,
        input: [{ type: "audio", data: base64, mime_type: audioMime(mimeType) }],
        generation_config: { transcription_config: { mode: "smart" } },
      }),
    },
    "Transkripsiya",
  ) as {
    status?: string;
    output_text?: string;
    steps?: { content?: { text?: string }[] }[];
  };

  const text = interactionText(data);
  if (!text) {
    throw new AiError(
      `Transkripsiya bo'sh javob qaytardi${data.status ? ` (${data.status})` : ""}`,
    );
  }
  return text;
}

interface WhisperResult {
  text: string;
  noSpeechProb: number;
  avgLogprob: number | null;
}

/** Groq Whisper: transkript + ishonch ko'rsatkichlari (verbose_json). */
async function groqTranscribe(
  config: GroqConfig,
  mimeType: string,
  base64: string,
): Promise<WhisperResult> {
  const form = new FormData();
  const bytes = fromBase64(base64);
  form.set(
    "file",
    new Blob([bytes as unknown as BlobPart], { type: mimeType }),
    `voice.${mimeType.includes("ogg") ? "ogg" : mimeType.includes("mp4") ? "m4a" : "mp3"}`,
  );
  form.set("model", config.audioModel);
  form.set("response_format", "verbose_json");
  form.set("temperature", "0");

  const response = await fetch(`${config.baseUrl}/audio/transcriptions`, {
    method: "POST",
    headers: { authorization: `Bearer ${config.apiKey}` },
    body: form,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new AiError(`Groq Whisper: HTTP ${response.status} ${body.slice(0, 200)}`, {
      retryable: response.status === 429 || response.status >= 500,
    });
  }
  const data = await response.json() as {
    text?: string;
    segments?: { no_speech_prob?: number; avg_logprob?: number }[];
  };
  const text = (data.text ?? "").trim();
  if (!text) throw new AiError("Groq Whisper bo'sh javob qaytardi");
  const segments = data.segments ?? [];
  const noSpeechProb = segments.reduce(
    (max, segment) => Math.max(max, Number(segment.no_speech_prob ?? 0)),
    0,
  );
  const logprobs = segments
    .map((segment) => Number(segment.avg_logprob))
    .filter((value) => Number.isFinite(value));
  const avgLogprob = logprobs.length > 0
    ? logprobs.reduce((sum, value) => sum + value, 0) / logprobs.length
    : null;
  return { text, noSpeechProb, avgLogprob };
}

export interface TranscriptResult {
  text: string;
  model: string;
  provider: AiProvider;
  /** 0–1: nutq borligiga ishonch. Past bo'lsa javob baholanmaydi. */
  audioQuality: number;
}

/**
 * Audio/voice faylini matnga aylantiradi.
 * Tartib: Gemini transkripsiya modeli → Groq Whisper → Gemini asosiy modeli.
 * Ovozli javob hech qachon jimgina yo'qolmaydi.
 */
export async function transcribeAudio(input: {
  mimeType: string;
  base64: string;
  settingsModel?: string | null;
  allowFallback?: boolean;
}): Promise<TranscriptResult> {
  const config = aiAudioConfig(input.settingsModel);
  const groq = groqConfig();
  const allowFallback = input.allowFallback !== false && fallbackAiEnabled();
  const errors: string[] = [];

  if (config && config.provider === "gemini" && !breakerOpen("gemini")) {
    try {
      const text = await geminiTranscribe(config, input.mimeType, input.base64);
      recordSuccess("gemini");
      return { text, model: config.model, provider: "gemini", audioQuality: 0.85 };
    } catch (error) {
      recordFailure("gemini", error instanceof AiError ? error.reason : String(error));
      errors.push(error instanceof AiError ? error.reason : String(error));
      console.error("transkripsiya modeli xatosi; zaxira sinaladi", errors.at(-1));
    }
  }

  if (groq && allowFallback) {
    try {
      const whisper = await groqTranscribe(groq, input.mimeType, input.base64);
      // Whisper ishonchi: no_speech_prob yuqori bo'lsa nutq yo'q; avg_logprob past bo'lsa shovqin.
      const speech = 1 - Math.min(1, Math.max(0, whisper.noSpeechProb));
      const clarity = whisper.avgLogprob === null
        ? 0.8
        : Math.min(1, Math.max(0, (whisper.avgLogprob + 1.2) / 1.2));
      return {
        text: whisper.text,
        model: groq.audioModel,
        provider: "groq",
        audioQuality: Math.min(speech, clarity),
      };
    } catch (error) {
      errors.push(error instanceof AiError ? error.reason : String(error));
      console.error("Groq Whisper xatosi; Gemini asosiy modeli sinaladi", errors.at(-1));
    }
  }

  const main = aiConfig(input.settingsModel);
  if (!main) throw new AiError("AI_API_KEY sozlanmagan");
  const text = await geminiGenerate(
    main,
    TRANSCRIBE_SYSTEM,
    [{ inline: { mimeType: input.mimeType, base64: input.base64 } }],
    false,
    4096,
  );
  return { text, model: main.model, provider: "gemini", audioQuality: 0.7 };
}

export function parseJsonLoose(raw: string): Record<string, unknown> | null {
  const cleaned = raw.replace(/```(?:json)?/gi, "").replace(/```/g, "").trim();
  try {
    const parsed = JSON.parse(cleaned);
    return typeof parsed === "object" && parsed !== null ? parsed as Record<string, unknown> : null;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1));
      return typeof parsed === "object" && parsed !== null ? parsed as Record<string, unknown> : null;
    } catch {
      return null;
    }
  }
}

const GRADING_SYSTEM = `Sen "Ascend Academy" o'quv markazining qat'iy, adolatli va rag'batlantiruvchi ustozisan.
O'quvchining topshirig'ini tahlil qilib, 0.5 dan 10 gacha baho berasan.

Baho mezonlari:
- 0.5–2.5: javob bo'sh, mavzuga aloqasiz yoki deyarli hech narsa yo'q.
- 3–5.5: qisman bajarilgan, jiddiy xatolar bor.
- 6–8: yaxshi, asosiy fikr to'g'ri, kichik xatolar bor.
- 8.5–9.5: juda yaxshi, to'liq va aniq.
- 10: to'liq, xatosiz va namunali javob.

Qoidalar:
- Faqat o'zbek tilida yozasan.
- Javob rasmda yoki PDFda bo'lsa, avval ko'rinadigan yozuvni, qo'lyozmani va topshiriq talab qilgan tarjimani o'qi; shundan keyin bahola.
- Rasm xira yoki yozuv o'qilmasa, matnni taxmin qilma va confidence ni pasaytir.
- feedback 1–3 gap: aniq xato va kuchli tomonni ayt, umumiy gap yozma.
- Agar topshiriq "self study" yoki "kunlik mashq" bo'lsa, done = topshiriq haqiqatan bajarilganmi.
- Javob vazifaga aloqador bo'lmasa yoki bo'sh bo'lsa: score 0.5, done false, relevant false.
- relevant = false faqat javob butunlay boshqa narsa bo'lsa (boshqa fan, rasm, suhbat).
  Kichik xato, qisqa javob yoki past sifat — relevant true.
- Hech qachon 0.5 dan past yoki 10 dan yuqori baho berma.
- Faqat quyidagi JSON ni qaytar: {"score": number, "feedback": string, "confidence": number, "done": boolean, "relevant": boolean}
- confidence — 0 dan 1 gacha ishonch darajasi.`;

/**
 * Yo'nalish bo'yicha baholash mezoni. Kodda bo'lim ID si qotirilmagan:
 * yo'nalish `topics.track` dan olinadi (Writing, Speaking, ...).
 */
const TRACK_RUBRIC: Record<string, string> = {
  writing:
    "Writing mezoni: fikrning to'liqligi (25%), tuzilishi va bog'lanish (25%), lug'at boyligi (25%), grammatika va imlo (25%). Qo'lyozma/rasm bo'lsa, o'qilganini ayt.",
  speaking:
    "Speaking mezoni: topshiriqni bajarish (25%), ravonlik (25%), grammatika (25%), talaffuz va lug'at (25%). Ovoz transkripti bo'lsa, asl audio bilan solishtir va talaffuz xatolarini aniq ayt.",
  listening:
    "Listening mezoni: topshiriqni tushunish (40%), tafsilotlarni to'g'ri ajratish (30%), javobning ravonligi (30%). Xato bo'lsa, aynan qaysi tafsilot chalkashganini ayt.",
  reading:
    "Reading mezoni: matnni tushunish (40%), savolga aniq javob (30%), dalil keltirish (30%). Javob matnda bo'lmasa pasaytir.",
  grammar:
    "Grammar mezoni: qoidaning to'g'ri qo'llanishi (50%), xatolar soni va turi (30%), misollarning tabiiyligi (20%). Har bir xatoni aniq ko'rsat.",
  vocabulary:
    "Vocabulary mezoni: so'zning to'g'ri ma'nosi va qo'llanishi (50%), kontekstga mosligi (30%), xilma-xillik (20%).",
  pronunciation:
    "Pronunciation mezoni: tovushlar aniqligi (40%), urg'u va ohang (30%), ravonlik (30%).",
  translation:
    "Translation mezoni: ma'no aniqligi (50%), tabiiylik (30%), uslub (20%). So'zma-so'z tarjimani pasaytir.",
  self_study:
    "Self study mezoni: mashq haqiqatan bajarilganmi, topshiriq talabi to'liq bajarilganmi. Bajarilmagan bo'lsa done = false.",
};

function gradingSystem(track?: string | null, provider?: AiProvider): string {
  const rubric = track ? TRACK_RUBRIC[track.toLowerCase()] : null;
  let system = rubric ? `${GRADING_SYSTEM}\n\n${rubric}` : GRADING_SYSTEM;
  if (provider === "groq") {
    system +=
      "\n\nDIQQAT: bu javob zaxira AI orqali baholanmoqda. Talaffuz haqida umuman izoh berma; " +
      "faqat matn, grammatika, lug'at va mazmun bo'yicha bahola.";
  }
  return system;
}

export interface GradeInput {
  task: Pick<TaskRow, "kind" | "prompt" | "title" | "answer_key" | "criteria">;
  studentName: string;
  answerText: string;
  media: { mimeType: string; base64: string }[];
  /**
   * Ovozli javob fayli. Faqat Gemini'ga qo'shiladi (talaffuzni eshitadi);
   * Groq ovozni qabul qilmaydi va transkript matni bo'yicha baholaydi.
   */
  audio?: { mimeType: string; base64: string } | null;
  taskMedia?: { mimeType: string; base64: string } | null;
  /** Yo'nalish (writing, speaking, ...) — baholash mezoni uchun. */
  track?: string | null;
  settingsModel?: string | null;
  /** Zaxira AI ruxsat etilganmi (sozlamadan). */
  allowFallback?: boolean;
}

function gradeValidator(raw: string): boolean {
  const parsed = parseJsonLoose(raw);
  if (!parsed) return false;
  const score = Number(parsed.score);
  return Number.isFinite(score) && typeof parsed.feedback === "string";
}

export async function gradeSubmission(input: GradeInput): Promise<GradeResult> {
  const task = input.task;
  const lines = [
    `Vazifa turi: ${task.kind}`,
    `Vazifa nomi: ${task.title ?? "(nomsiz)"}`,
    "Vazifa matni:",
    task.prompt,
  ];
  if (task.answer_key) lines.push("", "Kutilgan javob / kalit:", task.answer_key);
  if (task.criteria) lines.push("", "Baholash mezonlari:", task.criteria);
  lines.push("", `O'quvchi: ${input.studentName}`);
  lines.push(
    "",
    "O'quvchi javobi:",
    input.answerText.trim() || "(javob media faylda — ilova qilingan faylni ko'rib baholang)",
  );

  const parts: AiPart[] = [{ text: lines.join("\n") }];
  if (input.taskMedia) {
    parts.push({ text: "Vazifa ilovasi (topshiriq sharti):" });
    parts.push({ inline: input.taskMedia });
  }
  if (input.media.length > 0) {
    parts.push({ text: "O'quvchi yuborgan fayl(lar):" });
    for (const media of input.media) parts.push({ inline: media });
  }

  const geminiParts: AiPart[] = [];
  if (input.audio) {
    geminiParts.push({ text: "O'quvchi yuborgan ovoz (talaffuzni eshitib baholang):" });
    geminiParts.push({ inline: input.audio });
  }

  const { text, model, provider } = await callAi(
    gradingSystem(input.track),
    parts,
    {
      json: true,
      maxTokens: 900,
      settingsModel: input.settingsModel,
      validate: gradeValidator,
      allowFallback: input.allowFallback,
      geminiParts,
    },
  );

  const parsed = parseJsonLoose(text);
  if (!parsed) throw new AiError("AI javobini o'qib bo'lmadi");

  const score = clampScore(parsed.score);
  const feedback = String(parsed.feedback ?? "").trim().slice(0, 900) ||
    "Baholandi. Keyingi safar javobni to'liqroq yozing.";
  const rawConfidence = Number(parsed.confidence);
  const confidence = Number.isFinite(rawConfidence)
    ? Math.min(1, Math.max(0, rawConfidence))
    : 0.7;
  const done = typeof parsed.done === "boolean" ? parsed.done : score >= 6;
  // AI maydonni qaytarmasa, javob aloqador deb qabul qilinadi (eski javoblar buzilmasin).
  const relevant = typeof parsed.relevant === "boolean" ? parsed.relevant : true;

  return { score, feedback, confidence, done, relevant, model, provider };
}

// --------------------------------------------------------- qo'lyozmani o'qish
const READ_SYSTEM = `Sen qo'lyozma va bosma matnni o'qiydigan yordamchisan.
Vazifa: rasm/fayldagi yozuvni SO'ZMA-SO'Z ko'chirish.

Qoidalar:
- Imlo va grammatika xatolarini TUZATMA — o'quvchi yozganidek yoz.
- Tushunarsiz joyni [?] bilan belgila.
- Hech narsa o'ylab topma.
- Faqat JSON qaytar: {"transcript": string, "legibility": number, "unreadable_parts": string[]}
- legibility — 0 dan 1 gacha: rasm qanchalik aniq o'qilgani (0 = umuman o'qilmaydi).`;

export interface HandwritingResult {
  transcript: string;
  legibility: number;
  unreadableParts: string[];
  provider: AiProvider;
  model: string;
}

/** Birinchi bosqich: faqat o'qish. Baholash keyin, ishonch yetarli bo'lsa bo'ladi. */
export async function readHandwriting(input: {
  media: { mimeType: string; base64: string }[];
  text?: string;
  settingsModel?: string | null;
  allowFallback?: boolean;
}): Promise<HandwritingResult> {
  const parts: AiPart[] = [];
  if (input.text?.trim()) parts.push({ text: input.text.trim() });
  parts.push({ text: "Quyidagi rasm(lar)dagi yozuvni o'qi." });
  for (const media of input.media) parts.push({ inline: media });

  const { text, model, provider } = await callAi(READ_SYSTEM, parts, {
    json: true,
    maxTokens: 1200,
    settingsModel: input.settingsModel,
    validate: (raw) => {
      const parsed = parseJsonLoose(raw);
      return parsed !== null && typeof parsed.transcript === "string";
    },
    allowFallback: input.allowFallback,
  });

  const parsed = parseJsonLoose(text) ?? {};
  const legibilityRaw = Number(parsed.legibility);
  // Zaxira AI (Groq) qo'lyozmada ishonchli emas — baribir ustoz tekshiradi.
  const legibility = provider === "groq"
    ? 0
    : Number.isFinite(legibilityRaw)
    ? Math.min(1, Math.max(0, legibilityRaw))
    : 0.6;
  return {
    transcript: String(parsed.transcript ?? "").slice(0, 6000),
    legibility,
    unreadableParts: Array.isArray(parsed.unreadable_parts)
      ? parsed.unreadable_parts.map((part) => String(part)).slice(0, 10)
      : [],
    provider,
    model,
  };
}

// ------------------------------------------------- birgalikda o'qishni tekshirish
const JOINT_SYSTEM = `Sen "Ascend Academy" o'quv markazining nazoratchisisan.
O'quvchi onlayn darsni (Telegram, Zoom, Google Meet, Discord va h.k.) birgalikda o'tganini skrinshot bilan isbotlaydi.
Vazifa: skrinshotdagi dalillarni o'qib, JSON qaytarish.

Nimalarni aniqlaysan:
- duration_minutes — skrinshotda ko'ringan qo'ng'iroq/dars davomiyligi DAQIQADA.
  "01:23:45" → 83, "1:20" → 80, "1 soat 20 daqiqa" → 80, "75 daqiqa" → 75.
  Davomiylik ko'rinmasa yoki o'qilmasa — 0. Taxmin qilma.
- participants — skrinshotda ko'ringan ishtirokchilar ismlari (massiv).
- participants_count — ko'ringan ishtirokchilar soni: video qatorlari, ishtirokchilar ro'yxati yoki qo'ng'iroq ishtirokchilari.
- platform — Telegram, Zoom, Google Meet, Discord, Skype, boshqa.
- evidence — davomiylik qayerda ko'ringanini qisqa tasvirlash (masalan "yuqori o'ng burchakda 01:12:04").
- legibility — 0 dan 1 gacha: davomiylik va ishtirokchilar qanchalik aniq o'qildi.
- confidence — 0 dan 1 gacha: xulosaga ishonch.
- suspicious — true, agar montaj/kesish belgisi, nomuvofiq vaqt, faqat chat (qo'ng'iroq emas) yoki boshqa ishonchsizlik bo'lsa.

Qoidalar:
- Faqat skrinshotda ko'rinadigan narsaga tayan; o'ylab topma.
- Bitta odamning o'zi yoki faqat chat ko'rinib, dars/qo'ng'iroq ko'rinmasa participants_count ni 1 qil va suspicious = true.
- Faqat JSON qaytar:
{"duration_minutes": number, "participants": string[], "participants_count": number, "platform": string, "evidence": string, "legibility": number, "confidence": number, "suspicious": boolean}`;

function jointValidator(raw: string): boolean {
  const parsed = parseJsonLoose(raw);
  if (!parsed) return false;
  return parsed.duration_minutes !== undefined || parsed.duration !== undefined ||
    Array.isArray(parsed.participants);
}

/**
 * Birgalikda o'qish skrinshotini o'qiydi: davomiylik, ishtirokchilar va
 * ishonchsizlik belgilari. Qaror `logic/jointStudy.ts` da qabul qilinadi.
 */
export async function verifyJointStudy(input: {
  media: { mimeType: string; base64: string }[];
  caption?: string;
  settingsModel?: string | null;
  allowFallback?: boolean;
}): Promise<JointReadResult> {
  const parts: AiPart[] = [];
  if (input.caption?.trim()) {
    parts.push({ text: `O'quvchi izohi: ${input.caption.trim().slice(0, 500)}` });
  }
  parts.push({
    text:
      "Quyidagi skrinshot(lar)dan birgalikda o'qish dalillarini o'qi: dars davomiyligi, ishtirokchilar va platforma.",
  });
  for (const media of input.media) parts.push({ inline: media });

  const { text, model, provider } = await callAi(JOINT_SYSTEM, parts, {
    json: true,
    maxTokens: 900,
    settingsModel: input.settingsModel,
    validate: jointValidator,
    allowFallback: input.allowFallback,
  });

  const parsed = parseJsonLoose(text);
  if (!parsed) throw new AiError("Birgalikda o'qish javobini o'qib bo'lmadi");
  return { ...normalizeJointRead(parsed), provider, model };
}

export interface ProviderPing {
  name: string;
  ok: boolean;
  ms: number;
  detail?: string;
}

/**
 * /health uchun: har bir provayderning kaliti va model nomi amaldaligini
 * arzon so'rov bilan tekshiradi (generatsiya qilmaydi — kredit sarflamaydi).
 */
export async function pingProviders(settingsModel?: string | null): Promise<ProviderPing[]> {
  const results: ProviderPing[] = [];

  const gemini = aiConfig(settingsModel);
  if (!gemini || gemini.provider !== "gemini") {
    results.push({ name: "Gemini", ok: false, ms: 0, detail: "AI_API_KEY yo'q" });
  } else {
    const started = Date.now();
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${
          encodeURIComponent(gemini.model)
        }`,
        {
          headers: { "x-goog-api-key": gemini.apiKey },
          signal: AbortSignal.timeout(15_000),
        },
      );
      const ms = Date.now() - started;
      results.push(response.ok
        ? { name: `Gemini (${gemini.model})`, ok: true, ms }
        : {
          name: `Gemini (${gemini.model})`,
          ok: false,
          ms,
          detail: `HTTP ${response.status} — model nomini tekshiring`,
        });
    } catch (error) {
      results.push({
        name: `Gemini (${gemini.model})`,
        ok: false,
        ms: Date.now() - started,
        detail: error instanceof Error ? error.name : "tarmoq xatosi",
      });
    }
  }

  const groq = groqConfig();
  if (!groq) {
    results.push({ name: "Groq (zaxira)", ok: false, ms: 0, detail: "GROQ_API_KEY yo'q" });
    return results;
  }
  const started = Date.now();
  try {
    const response = await fetch(`${groq.baseUrl}/models`, {
      headers: { authorization: `Bearer ${groq.apiKey}` },
      signal: AbortSignal.timeout(15_000),
    });
    const ms = Date.now() - started;
    if (!response.ok) {
      results.push({
        name: `Groq (${groq.model})`,
        ok: false,
        ms,
        detail: `HTTP ${response.status}`,
      });
      return results;
    }
    const data = await response.json() as { data?: { id?: string }[] };
    const ids = (data.data ?? []).map((model) => model.id ?? "");
    const missing = [groq.model, groq.visionModel, groq.audioModel]
      .filter((model) => !ids.includes(model));
    results.push({
      name: `Groq (${groq.model})`,
      ok: missing.length === 0,
      ms,
      detail: missing.length > 0 ? `model topilmadi: ${missing.join(", ")}` : undefined,
    });
  } catch (error) {
    results.push({
      name: `Groq (${groq.model})`,
      ok: false,
      ms: Date.now() - started,
      detail: error instanceof Error ? error.name : "tarmoq xatosi",
    });
  }
  return results;
}

const TASK_SYSTEM = `Sen "Ascend Academy" o'quv markazining ustozisan.
O'quvchiga berilgan mavzular asosida bitta qisqa amaliy mashq tuzasan.

Qoidalar:
- O'zbek tilida yozasan (ingliz tili mashqi bo'lsa, topshiriq ingliz tilida bo'lishi mumkin).
- Mashq 2–4 gapdan oshmasin, aniq va bajariladigan bo'lsin.
- Javob kaliti va qisqa baholash mezoni bo'lsin.
- Faqat JSON qaytar: {"prompt": string, "answer_key": string, "criteria": string}`;

export interface GeneratedTask {
  prompt: string;
  answerKey: string;
  criteria: string;
  model: string;
}

export async function generateDailyTask(options: {
  recentPrompts: string[];
  studentName: string;
  settingsModel?: string | null;
}): Promise<GeneratedTask> {
  const context = options.recentPrompts.length > 0
    ? options.recentPrompts.slice(0, 5).map((prompt, index) => `${index + 1}. ${prompt}`).join("\n")
    : "Hozircha mavzular yo'q — umumiy foydali mashq tuz (masalan, ingliz tili yoki mantiq).";

  const { text, model } = await callAi(
    TASK_SYSTEM,
    [{
      text:
        `O'quvchi: ${options.studentName}\n\nOxirgi mavzular:\n${context}\n\n` +
        "Shu mavzularga mos bitta yangi mashq tuz.",
    }],
    {
      json: true,
      maxTokens: 600,
      settingsModel: options.settingsModel,
      validate: (raw) => {
        const parsed = parseJsonLoose(raw);
        return parsed !== null && typeof parsed.prompt === "string";
      },
    },
  );

  const parsed = parseJsonLoose(text);
  if (!parsed) throw new AiError("Kunlik vazifa JSON ini o'qib bo'lmadi");
  const prompt = String(parsed.prompt ?? "").trim();
  if (!prompt) throw new AiError("Kunlik vazifa matni bo'sh");

  return {
    prompt: prompt.slice(0, 1500),
    answerKey: String(parsed.answer_key ?? "").slice(0, 800),
    criteria: String(parsed.criteria ?? "").slice(0, 600),
    model,
  };
}

const TUTOR_SYSTEM = `Sen "Ascend Academy" o'quv markazining yordamchi ustozisan.
O'quvchining savoliga o'zbek tilida qisqa va tushunarli javob berasan.

Qoidalar:
- Maksimal 6 gap. Kerak bo'lsa 2–4 banddan iborat ro'yxat ishlat.
- Oddiy matn yoz; HTML, Markdown va jadval ishlatma.
- Savol darsga oid bo'lmasa, muloyimlik bilan darsga qaytar.
- Ishonching komil bo'lmagan faktni o'ylab topma; "aniq emas" deb ayt.`;

export async function answerQuestion(options: {
  question: string;
  studentName: string;
  settingsModel?: string | null;
}): Promise<string> {
  const { text } = await callAi(
    TUTOR_SYSTEM,
    [{
      text: `O'quvchi: ${options.studentName}\nSavol: ${options.question.slice(0, 2000)}`,
    }],
    { maxTokens: 900, settingsModel: options.settingsModel },
  );
  return text.slice(0, 3500);
}
