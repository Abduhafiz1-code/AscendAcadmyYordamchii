/**
 * camelRun agenti — Claude Managed Agents API (beta `managed-agents-2026-04-01`).
 *
 * camelRun Anthropic'ning Managed Agents API sini `https://run.camelai.com/anthropic`
 * manzilida takrorlaydi: kod va rasmiy `@anthropic-ai/sdk` o'zgarmaydi, faqat baza URL
 * va kalit almashadi. SDK `managed-agents-2026-04-01` beta sarlavhasini agents,
 * environments va sessions so'rovlariga o'zi qo'shadi.
 *
 * Kalit faqat serverda: `CAMELRUN_API_KEY` (camelRun tenant kaliti, `cr_live_...`).
 * Bot/Telegram tomoniga hech qachon berilmaydi.
 *
 * Sessiya davomiy (durable): muhit, agent va sessiya camelRun tomonida saqlanadi.
 * Shu sababli bitta sessiyada ketma-ket xabar (davom) yuborish mumkin — tarix va ish
 * papkasi sessiya o'chirilmaguncha qoladi.
 */
import Anthropic from "npm:@anthropic-ai/sdk@1.17.0";
import { env, requireEnv } from "./env.ts";

/** camelRun SDK baza URL — oxirida `/v1` YOZILMAYDI (SDK o'zi qo'shadi). */
export const CAMELRUN_BASE_URL = "https://run.camelai.com/anthropic";

/** Managed Agents betasi — SDK shu sarlavhani so'rovlarga qo'shadi. */
export const CAMELRUN_BETA = "managed-agents-2026-04-01";

/** Standart model. `CAMELRUN_MODEL` bilan almashtiriladi (masalan `azure/gpt-6-luna`). */
export const CAMELRUN_DEFAULT_MODEL = "claude-sonnet-5-5";

/** Bitta burilish (turn) uchun kutish chegarasi. */
export const CAMELRUN_TIMEOUT_MS = 120_000;

export interface CamelrunConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

/** Kalit bo'lmasa `null` — chaqiruvchi xato xabarini o'zi beradi. */
export function camelrunConfig(): CamelrunConfig | null {
  const apiKey = env("CAMELRUN_API_KEY");
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: CAMELRUN_BASE_URL,
    model: env("CAMELRUN_MODEL") ?? CAMELRUN_DEFAULT_MODEL,
  };
}

/** Server uchun SDK klienti. Kalit yo'q bo'lsa xato beradi (jimgina ishlamaydi). */
export function camelrunClient(config?: CamelrunConfig): Anthropic {
  const resolved = config ?? camelrunConfig();
  const apiKey = resolved?.apiKey ?? requireEnv("CAMELRUN_API_KEY");
  return new Anthropic({
    apiKey,
    baseURL: resolved?.baseUrl ?? CAMELRUN_BASE_URL,
    timeout: 60_000,
    maxRetries: 2,
  });
}

export interface TurnInput {
  /** `agent.message` matnlari birlashtirilgan. */
  text: string;
  /** `session.status_idle` dagi `stop_reason.type`. */
  stopReason: string | null;
  /** `session.error` matni (bo'lsa). */
  error: string | null;
  /** Javob kutish vaqti tugadimi. */
  timedOut?: boolean;
}

export interface TurnVerdict {
  ok: boolean;
  reason: string;
}

/**
 * Terminal holat: agent javob yozdi (`agent.message`) va sessiya xatosiz
 * `end_turn` bilan to'xtadi (`session.status_idle`).
 */
export function turnVerdict(turn: TurnInput): TurnVerdict {
  if (turn.error) return { ok: false, reason: `session.error: ${turn.error}` };
  if (turn.timedOut) {
    return { ok: false, reason: "javob kutish vaqti tugadi (session.status_idle kelmadi)" };
  }
  if (!turn.text.trim()) return { ok: false, reason: "agent.message bo'sh — agent javob yozmadi" };
  if (turn.stopReason !== "end_turn") {
    return {
      ok: false,
      reason: `sessiya toza to'xtamadi: ${turn.stopReason ?? "stop_reason yo'q"}`,
    };
  }
  return { ok: true, reason: "end_turn" };
}

export interface AgentTurn extends TurnInput {
  sessionId: string;
  /** Oqimda ko'rilgan event'lar soni. */
  events: number;
  ok: boolean;
  reason: string;
}

export interface SessionOptions {
  name?: string;
  model?: string;
  system?: string;
  /** Sessiya metadatasi (masalan `camelrun.idle_timeout_seconds`). */
  metadata?: Record<string, string>;
}

export interface CamelrunSession {
  environmentId: string;
  agentId: string;
  sessionId: string;
  model: string;
}

/** Agentning doimiy ko'rsatmasi. */
export const CAMELRUN_SYSTEM = `Sen "Ascend Academy" o'quv markazining yordamchi agentisan. ` +
  `O'quvchi va ustozga vazifa, ball va dars bo'yicha qisqa, aniq javob berasan. ` +
  `Javobni o'zbek tilida yoz; keraksiz uzun matn yozma.`;

/**
 * Bulutli muhit (cloud environment), agent va sessiya yaratadi.
 * Uchtasi ham camelRun tomonida saqlanadi — keyingi xabarlar shu sessiyaga ketadi.
 */
export async function startSession(
  client: Anthropic,
  options: SessionOptions = {},
): Promise<CamelrunSession> {
  const model = options.model ?? camelrunConfig()?.model ?? CAMELRUN_DEFAULT_MODEL;
  const name = options.name ?? env("CAMELRUN_AGENT_NAME") ?? "Ascend Academy yordamchi";

  const environment = await client.beta.environments.create({
    name,
    config: { type: "cloud" },
  });
  const agent = await client.beta.agents.create({
    name,
    model,
    system: options.system ?? CAMELRUN_SYSTEM,
    tools: [{ type: "agent_toolset_20260401" }],
  });
  const session = await client.beta.sessions.create({
    agent: agent.id,
    environment_id: environment.id,
    ...(options.metadata ? { metadata: options.metadata } : {}),
  });

  return { environmentId: environment.id, agentId: agent.id, sessionId: session.id, model };
}

export interface AskOptions {
  timeoutMs?: number;
  /** Javob bo'laklari kelganda chaqiriladi (masalan Telegramga jonli yuborish). */
  onText?: (text: string) => void;
}

function blockText(blocks: readonly { type: string; text?: string }[]): string {
  return blocks.map((block) => (block.type === "text" ? block.text ?? "" : "")).join("");
}

function describeError(error: { type?: string; message?: string }): string {
  const message = typeof error.message === "string" && error.message.trim().length > 0
    ? error.message
    : "sabab ko'rsatilmagan";
  return error.type ? `${error.type}: ${message}` : message;
}

/**
 * Sessiyaga bitta `user.message` yuboradi va javobni oxirigacha kutadi.
 * Oqim xabar yuborishdan OLDIN ochiladi, aks holda javobning boshi yo'qoladi.
 */
export async function ask(
  client: Anthropic,
  sessionId: string,
  prompt: string,
  options: AskOptions = {},
): Promise<AgentTurn> {
  const stream = await client.beta.sessions.events.stream(sessionId, {
    event_deltas: ["agent.message"],
  });
  const parts: string[] = [];
  let stopReason: string | null = null;
  let error: string | null = null;
  let events = 0;
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    stream.controller.abort();
  }, options.timeoutMs ?? CAMELRUN_TIMEOUT_MS);

  try {
    await client.beta.sessions.events.send(sessionId, {
      events: [{ type: "user.message", content: [{ type: "text", text: prompt }] }],
    });

    for await (const event of stream) {
      events += 1;
      if (event.type === "agent.message") {
        const text = blockText(event.content);
        if (text.trim().length > 0) {
          parts.push(text);
          options.onText?.(text);
        }
      } else if (event.type === "session.error") {
        error = describeError(event.error);
      } else if (event.type === "session.status_idle") {
        stopReason = event.stop_reason?.type ?? null;
        break;
      }
    }
  } catch (cause) {
    // Taym-aut oqimni to'xtatadi — bu xato emas, pastda `timedOut` bo'yicha baholanadi.
    if (!timedOut) throw cause;
  } finally {
    clearTimeout(timer);
    stream.controller.abort();
  }

  const text = parts.join("\n").trim();
  const verdict = turnVerdict({ text, stopReason, error, timedOut });
  return {
    sessionId,
    text,
    stopReason,
    error,
    timedOut,
    events,
    ok: verdict.ok,
    reason: verdict.reason,
  };
}
