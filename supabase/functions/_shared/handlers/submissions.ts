import {
  AiError,
  type GradeResult,
  gradeSubmission,
  readHandwriting,
  transcribeAudio,
} from "../ai.ts";
import { aiConfig, fallbackAiEnabled, groqConfig } from "../env.ts";
import { type AppContext, notifyStaff } from "../context.ts";
import { getAiRuntime, type AiRuntimeSettings } from "../logic/aiSettings.ts";
import { notifyAiProblem } from "../logic/aiAlerts.ts";
import { type AiTelemetryMeta, sanitizeLogText } from "../logic/aiTelemetry.ts";
import { decideGrade } from "../logic/decide.ts";
import {
  canResubmit,
  decideSubmissionStart,
  effectiveState,
  isExcused,
  pendingStateFor,
} from "../logic/workflow.ts";
import { docxToText } from "../logic/docx.ts";
import { esc, fmtPoints, truncate } from "../logic/format.ts";
import {
  canSendInline,
  isDocxFile,
  isHeicImage,
  isPlainTextMime,
  resolveMime,
} from "../logic/mime.ts";
import { clampScore, pointsKindForTask } from "../logic/points.ts";
import { fill, T, TASK_KIND_LABEL } from "../texts.ts";
import {
  extractContent,
  isForbidden,
  MediaTooLargeError,
  REACTION,
  reactionForScore,
  toBase64,
} from "../telegram.ts";
import { bonusTaskKeyboard, gradeKeyboard, readConfirmKeyboard, startBotKeyboard } from "../ui.ts";
import type { ExtractedContent } from "../telegram.ts";
import type { SubmissionRow, TaskRow, TgReplyMarkup, UserRow } from "../types.ts";

export const MAX_ATTEMPTS = 5;
/** AI qayta urinishlari soni (ikki provayder ham ishlamaganda). */
export const MAX_AI_ATTEMPTS = 3;
const MAX_TEXT_CHARS = 8000;
/** Muddatli qayta urinish: 1-urinish 2 daqiqa, keyin 5, 10. */
const AI_RETRY_MINUTES = [2, 5, 10];

/** Jarima chegarasi (foizda): shundan past natija qo'shimcha vazifa beradi. */
export function penaltyPercent(ctx: AppContext): number {
  const value = Number(ctx.settings.penalty_min_percent ?? 40);
  if (!Number.isFinite(value)) return 40;
  return Math.min(100, Math.max(0, value));
}

/** Ball 0–10 shkalada: 40% = 4 ball. */
export function belowThreshold(ctx: AppContext, score: number): boolean {
  return score * 10 < penaltyPercent(ctx);
}

function minLegibility(ctx: AppContext): number {
  const value = Number(ctx.settings.min_legibility ?? 0.55);
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.55;
}

function minAudioConfidence(ctx: AppContext): number {
  const value = Number(ctx.settings.min_audio_confidence ?? 0.5);
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5;
}

type PreparedFailReason =
  | "too_large"
  | "unsupported"
  | "download_failed"
  | "heic"
  | "audio_short";

interface PreparedOk {
  ok: true;
  text: string;
  media: { mimeType: string; base64: string }[];
  /** Ovoz matnga ko'chirilmadi — baholash xatosida sababga qo'shiladi. */
  transcriptionFailed?: boolean;
  /** Ovoz sifatiga ishonch (0–1). */
  audioQuality?: number;
  isAudio?: boolean;
  imageCount?: number;
  /** Transkripsiyada ishlatilgan haqiqiy AI urinishlari. */
  transcribeAttempts?: number;
}

type Prepared = PreparedOk | { ok: false; reason: PreparedFailReason };

/**
 * O'quvchi javobini AI uchun tayyorlaydi: matn, rasm, ovoz, video, PDF hammasi.
 * Qo'llab-quvvatlanmaydigan formatlar (zip, heic) ustozga yuboriladi.
 */
async function prepareAnswer(
  ctx: AppContext,
  content: ExtractedContent,
  runtime?: AiRuntimeSettings,
  meta?: AiTelemetryMeta,
): Promise<Prepared> {
  let text = content.text;
  const media: { mimeType: string; base64: string }[] = [];
  const isAudio = content.contentType === "voice" || content.contentType === "audio";
  let transcribeAttempts = 0;
  const model = runtime?.model ?? ctx.settings.ai_model;

  // 5 soniyadan qisqa ovozda javob bo'lmaydi: AI chaqirilmaydi.
  if (isAudio && content.duration !== null && content.duration !== undefined) {
    if (content.duration < 5) return { ok: false, reason: "audio_short" };
  }

  if (!content.fileId) {
    return text ? { ok: true, text, media } : { ok: false, reason: "unsupported" };
  }

  const mime = resolveMime(content.mimeType, content.fileName);
  try {
    const fileIds = (content.mediaFileIds?.length ? content.mediaFileIds : [content.fileId]).slice(
      0,
      10,
    );
    for (const fileId of fileIds) {
      const bytes = await ctx.tg.downloadFile(fileId);
      if (isDocxFile(mime)) {
        // `.docx` — ZIP: matnni ajratib, oddiy matn sifatida baholaymiz.
        const extracted = await docxToText(bytes);
        if (!extracted) return { ok: false, reason: "unsupported" };
        text = `${text}\n\n${extracted}`.trim();
      } else if (isPlainTextMime(mime)) {
        const decoded = new TextDecoder().decode(bytes).slice(0, MAX_TEXT_CHARS);
        text = `${text}\n\n${decoded}`.trim();
      } else if (canSendInline(mime)) {
        media.push({ mimeType: mime, base64: toBase64(bytes) });
      } else if (isHeicImage(mime)) {
        // Gemini HEIC o'qimaydi: o'quvchidan JPG/PNG so'raymiz, javob ustozga qo'lda ketadi.
        return { ok: false, reason: "heic" };
      } else {
        return { ok: false, reason: "unsupported" };
      }
    }
  } catch (error) {
    if (error instanceof MediaTooLargeError) return { ok: false, reason: "too_large" };
    console.error("media yuklab bo'lmadi", error);
    return { ok: false, reason: "download_failed" };
  }

  // Ovozli xabarni avval transkripsiya modeli bilan yozuvga aylantiramiz.
  // Asl audio ham baholovchiga qoladi: speaking topshirig'ida talaffuz uchun kerak.
  let transcriptionFailed = false;
  let audioQuality: number | undefined;
  if (isAudio && media.length > 0) {
    try {
      const transcript = await transcribeAudio({
        ...media[0],
        settingsModel: model,
        allowFallback: fallbackAiEnabled(ctx.settings.fallback_ai_enabled),
        providers: runtime?.providers,
        pricing: runtime?.pricing,
        meta: { ...(meta ?? { purpose: "transcribe" }), purpose: "transcribe" },
      });
      transcribeAttempts += transcript.attempts;
      audioQuality = transcript.audioQuality;
      text = `${text}${text ? "\n\n" : ""}Ovozdan olingan matn:\n${transcript.text}`;
    } catch (error) {
      // Transkripsiya xatosi topshiriqni yo'qotmasin; multimodal baholash davom etadi.
      transcriptionFailed = true;
      if (error instanceof AiError) transcribeAttempts += error.attempts;
      console.error(
        "ovoz transkripsiyasi bajarilmadi; audio bevosita baholanadi",
        error instanceof AiError ? error.errorType : "xato",
      );
    }
  }

  return {
    ok: true,
    text: text.slice(0, MAX_TEXT_CHARS),
    media,
    transcriptionFailed,
    audioQuality,
    isAudio,
    imageCount: media.filter((item) => item.mimeType.startsWith("image/")).length,
    transcribeAttempts,
  };
}

/** Saqlangan javobni qayta baholash uchun (worker navbati) fayllarni qayta yuklaydi. */
async function prepareStoredAnswer(
  ctx: AppContext,
  submission: SubmissionRow,
  runtime?: AiRuntimeSettings,
): Promise<Prepared> {
  const fileIds = (submission.media_file_ids?.length
    ? submission.media_file_ids
    : submission.file_id
    ? [submission.file_id]
    : []).filter(Boolean);
  if (fileIds.length === 0) {
    const text = (submission.text_content ?? "").trim();
    return text ? { ok: true, text, media: [] } : { ok: false, reason: "unsupported" };
  }
  const isPhoto = submission.content_type === "photo";
  const content: ExtractedContent = {
    contentType: submission.content_type as ExtractedContent["contentType"],
    text: submission.text_content ?? "",
    fileId: fileIds[0],
    fileName: submission.file_name,
    mimeType: isPhoto ? "image/jpeg" : resolveMime(null, submission.file_name),
    fileSize: null,
    mediaFileIds: fileIds,
  };
  return await prepareAnswer(ctx, content, runtime, {
    purpose: "grade",
    submissionId: submission.id,
    taskId: submission.task_id,
    userId: submission.user_id,
  });
}

async function taskMedia(ctx: AppContext, task: TaskRow) {
  if (!task.attachment_file_id) return null;
  const mime = resolveMime(task.attachment_type, null);
  if (!mime.startsWith("image/") && mime !== "application/pdf") return null;
  try {
    const bytes = await ctx.tg.downloadFile(task.attachment_file_id);
    return { mimeType: mime, base64: toBase64(bytes) };
  } catch (error) {
    console.error("vazifa ilovasi yuklanmadi", error);
    return null;
  }
}

const NUDGE_EVERY_MS = 3 * 86_400_000;

/**
 * Vazifaning yo'nalishi (Writing, Speaking, ...) — baholash mezonini tanlash uchun.
 * Kodda hech qanday nom qotirilmagan: yo'nalish `topics` jadvalidan olinadi.
 */
async function trackOf(ctx: AppContext, task: TaskRow): Promise<string | null> {
  if (task.thread_id === null) return null;
  const chatId = Number(task.chat_id ?? ctx.chatId);
  const topic = await ctx.db.topicByThread(chatId, Number(task.thread_id));
  return topic?.track ?? null;
}

/**
 * O'quvchiga natijani SHAXSIY chatda yuboradi (guruh toza qoladi).
 * Bot bloklangan yoki o'quvchi /start bosmagan bo'lsa, guruhda bir marta (3 kunda
 * bir martadan ko'p emas) "botni ishga tushiring" tugmasi ko'rsatiladi.
 */
export async function dmStudent(
  ctx: AppContext,
  student: UserRow,
  text: string,
  options: {
    markup?: TgReplyMarkup;
    nudgeIn?: { chatId: number; threadId?: number | null; replyTo?: number | null };
  } = {},
): Promise<boolean> {
  try {
    await ctx.tg.sendMessage(Number(student.tg_id), text, { markup: options.markup });
    if (!student.dm_open) await ctx.db.updateUser(student.id, { dm_open: true });
    return true;
  } catch (error) {
    console.error(
      "o'quvchiga DM yuborilmadi",
      student.id,
      error instanceof Error ? error.message : error,
    );
    // 403 — kutilgan holat: o'quvchi botni bloklagan yoki /start bosmagan.
    if (isForbidden(error) && student.dm_open) {
      await ctx.db.updateUser(student.id, { dm_open: false });
      void notifyStaff(
        ctx,
        fill(T.dmClosedStaff, { name: esc(student.full_name ?? "O'quvchi") }),
      ).catch(() => undefined);
    }
  }
  const nudge = options.nudgeIn;
  const last = student.dm_nudged_at ? new Date(student.dm_nudged_at).getTime() : 0;
  if (nudge && Date.now() - last > NUDGE_EVERY_MS) {
    try {
      const me = await ctx.tg.getMe();
      if (me.username) {
        await ctx.tg.sendMessage(
          nudge.chatId,
          fill(T.dmNudge, { name: esc(student.full_name ?? "O'quvchi") }),
          {
            threadId: nudge.threadId ?? undefined,
            replyTo: nudge.replyTo ?? undefined,
            markup: startBotKeyboard(me.username, T.dmNudgeButton),
          },
        );
        await ctx.db.updateUser(student.id, { dm_nudged_at: new Date().toISOString() });
      }
    } catch (error) {
      console.error("start tugmasi yuborilmadi", error);
    }
  }
  return false;
}

export async function sendToStudent(
  ctx: AppContext,
  submission: SubmissionRow,
  text: string,
  markup?: TgReplyMarkup,
): Promise<void> {
  const student = await ctx.db.userById(submission.user_id);
  if (!student) return;
  await dmStudent(ctx, student, text, {
    markup,
    nudgeIn: submission.chat_id
      ? {
        chatId: Number(submission.chat_id),
        threadId: submission.thread_id,
        replyTo: submission.message_id,
      }
      : undefined,
  });
}

function taskLabel(task: TaskRow): string {
  return esc(truncate(task.title ?? task.prompt, 60));
}

/** To'g'ri javob (ustoz kiritgan kalit) — baholangandan keyin o'quvchiga ko'rsatiladi. */
function answerKeyBlock(task: TaskRow): string {
  const key = task.answer_key?.trim();
  return key ? `\n\n${fill(T.dmAnswerKey, { key: esc(truncate(key, 800)) })}` : "";
}

/** Bitta vazifa uchun eng yaxshi ball saqlanadi: qayta topshirish ballni faqat oshiradi. */
async function awardBest(
  ctx: AppContext,
  input: Parameters<AppContext["db"]["upsertPointEvent"]>[0] & { task_id: number },
): Promise<number> {
  let existing: number | undefined;
  const row = typeof ctx.db.pointEventForTaskUser === "function"
    ? await ctx.db.pointEventForTaskUser(input.user_id, input.task_id)
    : null;
  if (row) {
    existing = row.points;
    // Uzrli javobga bog'langan eski ball hisobga olinmaydi: yangi javob balli yoziladi.
    if (row.submission_id) {
      const previous = await ctx.db.submissionById(row.submission_id);
      if (previous && isExcused(previous)) existing = undefined;
    }
  }
  if (existing === undefined) {
    existing = (await ctx.db.pointsByTask(input.user_id, [input.task_id])).get(input.task_id);
  }
  if (existing !== undefined && existing >= input.points) return existing;
  await ctx.db.upsertPointEvent(input);
  return input.points;
}

/** Past baho yoki tugallanmagan ish uchun bitta shaxsiy qo'shimcha vazifa ochadi. */
async function issueRemedialTask(
  ctx: AppContext,
  task: TaskRow,
  student: UserRow,
): Promise<void> {
  if (task.prompt.toLowerCase().includes("[qo'shimcha:")) return;
  const marker = `[qo'shimcha:${task.id}]`;
  const open = await ctx.db.activeTasksForStudent(student);
  if (open.some((item) => item.prompt.toLowerCase().includes(marker))) return;
  const percent = penaltyPercent(ctx);
  const hours = Number(ctx.settings.remedial_due_hours ?? 24) || 24;
  const prompt =
    `${marker} Ustoz bergan vazifa to'liq bajarilmadi yoki natija ${percent}% dan past.\n\n` +
    `Qo'shimcha vazifa: <b>${esc(truncate(task.title ?? task.prompt, 300))}</b>\n` +
    `Muddat: ${hours} soat. Vazifani qayta, to'liq bajaring va shu xabarga javob qilib yuboring.`;
  const remedial = await ctx.db.createTask({
    kind: "bot",
    prompt: prompt.replace(/<[^>]+>/g, ""),
    title: `Qo'shimcha vazifa #${task.id}`,
    chat_id: Number(student.tg_id),
    assigned_user_id: student.id,
    points_mode: "fixed",
    fixed_points: ctx.settings.bot_task_points,
    due_at: new Date(Date.now() + hours * 3_600_000).toISOString(),
    created_by: task.created_by,
  });
  try {
    const messageId = await ctx.tg.sendMessage(Number(student.tg_id), prompt);
    await ctx.db.updateTask(remedial.id, { message_id: messageId });
  } catch (error) {
    console.error("qo'shimcha vazifa yuborilmadi", student.id, error);
    await ctx.db.updateTask(remedial.id, { status: "closed" });
  }
}

/** Qo'lda tekshirish uchun ustozlarga javobni nusxalab yuboradi. */
export async function forwardToStaff(
  ctx: AppContext,
  submission: SubmissionRow,
  task: TaskRow,
  student: UserRow,
  reason: string,
  ai?: GradeResult | null,
): Promise<void> {
  const groupId = ctx.settings.group_chat_id;
  const threadId = ctx.settings.staff_thread_id;
  const header = fill(T.needManual, {
    name: esc(student.full_name ?? "O'quvchi"),
    task: esc(truncate(task.title ?? task.prompt, 70)),
  }) + `\n\n📌 Sabab: ${reason}\n🆔 Topshiriq #${submission.id}` +
    (submission.file_name ? `\n📎 ${esc(truncate(submission.file_name, 40))}` : "") +
    (ai
      ? `\n🤖 AI taklifi: <b>${fmtPoints(ai.score)}</b>/10 (${Math.round(ai.confidence * 100)}%)`
      : "");

  const targets: { chatId: number; threadId?: number }[] = [];
  if (groupId && threadId) {
    targets.push({ chatId: Number(groupId), threadId: Number(threadId) });
  } else {
    for (const staff of await ctx.db.staff()) {
      targets.push({ chatId: Number(staff.tg_id) });
    }
  }

  for (const target of targets) {
    try {
      if (submission.chat_id && submission.message_id) {
        const albumIds = submission.media_message_ids ?? [];
        if (albumIds.length > 1) {
          try {
            await ctx.tg.copyMessages(
              target.chatId,
              Number(submission.chat_id),
              albumIds,
              target.threadId,
            );
          } catch (error) {
            console.error("albom ustozga uzatilmadi, birinchi rasm nusxalanadi", error);
            await ctx.tg.copyMessage(
              target.chatId,
              Number(submission.chat_id),
              Number(submission.message_id),
              target.threadId,
            );
          }
        } else {
          await ctx.tg.copyMessage(
            target.chatId,
            Number(submission.chat_id),
            Number(submission.message_id),
            target.threadId,
          );
        }
      }
      await ctx.tg.sendMessage(target.chatId, header, {
        threadId: target.threadId,
        markup: gradeKeyboard(submission.id),
      });
    } catch (error) {
      console.error("ustozga yuborilmadi", target.chatId, error);
    }
  }
}

async function markManual(
  ctx: AppContext,
  submission: SubmissionRow,
  task: TaskRow,
  student: UserRow,
  reason: string,
  ai?: GradeResult | null,
  /** O'quvchiga ketadigan matn (standart: "ustoz tekshiradi"). */
  studentText?: string,
): Promise<void> {
  await ctx.db.updateSubmission(submission.id, {
    status: "manual",
    state: pendingStateFor(submission.state),
    ...(ai
      ? {
        ai_score: ai.score,
        ai_feedback: ai.feedback,
        ai_confidence: ai.confidence,
        ai_model: ai.model,
        ai_provider: ai.provider,
      }
      : {}),
  });
  // Guruhda 👀 reaksiya qoladi; izoh shaxsiy chatga ketadi.
  await sendToStudent(
    ctx,
    submission,
    studentText ?? fill(T.dmManual, { task: taskLabel(task) }),
  );
  await forwardToStaff(ctx, submission, task, student, reason, ai);
}

/** O'quvchi javobni qayta yuborishi so'raladi (past ishonch: rasm/ovoz o'qilmadi). */
async function askResubmit(
  ctx: AppContext,
  submission: SubmissionRow,
  task: TaskRow,
  student: UserRow,
  reason: "image" | "audio",
  detail: string,
): Promise<void> {
  const max = Number(ctx.settings.max_resubmit_attempts ?? 2);
  const used = Math.max(0, (await ctx.db.attemptsFor(task.id, student.id)) - 1);
  await ctx.db.updateSubmission(submission.id, {
    status: "needs_resubmit",
    state: "qaytarildi",
    ai_feedback: detail.slice(0, 500),
  });
  if (used >= max) {
    await markManual(
      ctx,
      submission,
      task,
      student,
      `${reason === "image" ? "Rasm" : "Ovoz"} ${max + 1} urinishda ham aniq o'qilmadi`,
    );
    return;
  }
  await sendToStudent(
    ctx,
    submission,
    reason === "image" ? T.dmImageUnclear : T.dmAudioUnclear,
  );
}

/** AI navbatiga qo'yish: worker keyinroq qayta baholaydi. */
async function enqueueAi(
  ctx: AppContext,
  submission: SubmissionRow,
  task: TaskRow,
  student: UserRow,
  reason: string,
  options: { temporary?: boolean } = {},
): Promise<boolean> {
  const safeReason = sanitizeLogText(reason, [], 200);
  if (options.temporary) {
    // Kill switch, kalit yo'q yoki breaker: urinish sanalmaydi, pending_ai kutadi.
    await ctx.db.updateSubmission(submission.id, {
      status: "pending_ai",
      state: pendingStateFor(submission.state),
      ai_retry_at: new Date(Date.now() + AI_RETRY_MINUTES[0] * 60_000).toISOString(),
      ai_feedback: safeReason,
    });
    await sendToStudent(ctx, submission, fill(T.dmAiDelayed, { task: taskLabel(task) }));
    return true;
  }
  const attempts = Math.max(0, Number(submission.attempts ?? 0)) + 1;
  if (attempts >= MAX_AI_ATTEMPTS) return false;
  const delay = AI_RETRY_MINUTES[Math.min(attempts - 1, AI_RETRY_MINUTES.length - 1)];
  await ctx.db.updateSubmission(submission.id, {
    status: "pending_ai",
    state: pendingStateFor(submission.state),
    attempts,
    ai_retry_at: new Date(Date.now() + delay * 60_000).toISOString(),
    ai_feedback: safeReason,
  });
  await sendToStudent(ctx, submission, fill(T.dmAiDelayed, { task: taskLabel(task) }));
  return true;
}

// ------------------------------------------------------------- AI limiti/urinish
function dbSupports(ctx: AppContext, name: string): boolean {
  return typeof (ctx.db as unknown as Record<string, unknown>)[name] === "function";
}

function modelOf(ctx: AppContext, runtime: AiRuntimeSettings): string | null {
  return runtime.model ?? ctx.settings.ai_model;
}

/** Kamida bitta provayder kaliti bor va provayder tartibida ruxsat etilgan. */
function providerReady(ctx: AppContext, runtime: AiRuntimeSettings): boolean {
  const model = modelOf(ctx, runtime);
  const gemini = Boolean(aiConfig(model));
  const groq = fallbackAiEnabled(ctx.settings.fallback_ai_enabled) && Boolean(groqConfig());
  const order = runtime.providers.length > 0 ? runtime.providers : ["gemini" as const, "groq" as const];
  return order.some((provider) => provider === "gemini" ? gemini : groq);
}

function totalAiAttempts(submission: SubmissionRow): number {
  return Math.max(0, Number(submission.ai_total_attempts ?? 0));
}

function attemptsExhausted(submission: SubmissionRow, runtime: AiRuntimeSettings): boolean {
  return totalAiAttempts(submission) >= runtime.maxAttemptsPerSubmission;
}

async function addAiAttempts(
  ctx: AppContext,
  submission: SubmissionRow,
  delta: number,
): Promise<number> {
  const safe = Math.max(0, Math.trunc(Number(delta) || 0));
  if (safe === 0) return totalAiAttempts(submission);
  const total = totalAiAttempts(submission) + safe;
  submission.ai_total_attempts = total;
  try {
    await ctx.db.updateSubmission(submission.id, { ai_total_attempts: total });
  } catch (error) {
    console.error("AI urinishlari yozilmadi", error instanceof Error ? error.name : "xato");
  }
  return total;
}

/** Birinchi AI urinishida kunlik limitni atomik oladi; keyingi urinishlar qayta yemaydi. */
async function chargeAiLimit(
  ctx: AppContext,
  submission: SubmissionRow,
  runtime: AiRuntimeSettings,
): Promise<"charged" | "already" | "limit" | "error"> {
  if (submission.ai_limit_charged) return "already";
  if (!dbSupports(ctx, "consumeAiDailyLimit")) return "already";
  try {
    const day = await ctx.db.consumeAiDailyLimit(submission.user_id, runtime.dailyLimitPerStudent);
    if (!day) return "limit";
    await ctx.db.updateSubmission(submission.id, {
      ai_limit_charged: true,
      ai_limit_day: day,
    });
    submission.ai_limit_charged = true;
    submission.ai_limit_day = day;
    return "charged";
  } catch (error) {
    console.error("AI kunlik limiti tekshirilmadi", error instanceof Error ? error.name : "xato");
    return "error";
  }
}

/** Baho qaytmasa hisoblangan limitni qaytaradi. */
async function refundAiLimit(ctx: AppContext, submission: SubmissionRow): Promise<void> {
  if (!submission.ai_limit_charged) return;
  if (!dbSupports(ctx, "refundAiDailyLimit")) {
    submission.ai_limit_charged = false;
    submission.ai_limit_day = null;
    return;
  }
  try {
    await ctx.db.refundAiDailyLimit(submission.user_id, submission.ai_limit_day ?? null);
    await ctx.db.updateSubmission(submission.id, { ai_limit_charged: false, ai_limit_day: null });
    submission.ai_limit_charged = false;
    submission.ai_limit_day = null;
  } catch (error) {
    console.error("AI limiti qaytarilmadi", error instanceof Error ? error.name : "xato");
  }
}

export interface SubmissionOptions {
  /** Muddat o'tganda yoki "topshira olmadim" bosilganda majburiy ustozga yuborish. */
  forceManual?: boolean;
  forceManualReason?: string;
}

/**
 * Tayyorlangan javobni baholaydi va natijani yetkazadi.
 * Worker ham (navbatdan) shu funksiyadan foydalanadi — `ctx.message` shart emas.
 */
export async function gradeAndDeliver(
  ctx: AppContext,
  submission: SubmissionRow,
  task: TaskRow,
  student: UserRow,
  prepared: PreparedOk,
): Promise<void> {
  const react = (emoji: string | null) =>
    ctx.tg.reactSafe(Number(submission.chat_id ?? task.chat_id ?? ctx.chatId), submission.message_id ?? undefined, emoji);

  let answerText = prepared.text;
  let transcript: string | null = null;

  const runtime = await getAiRuntime(ctx.db, ctx.settings);
  if (!runtime.enabled || !providerReady(ctx, runtime)) {
    await enqueueAi(
      ctx,
      submission,
      task,
      student,
      !runtime.enabled ? "AI o'chirilgan (kill switch)" : "AI provayderi sozlanmagan",
      { temporary: true },
    );
    return;
  }
  if (attemptsExhausted(submission, runtime)) {
    await markManual(ctx, submission, task, student, "AI urinishlar chegarasi tugadi");
    return;
  }
  const charge = await chargeAiLimit(ctx, submission, runtime);
  if (charge === "limit") {
    await markManual(
      ctx,
      submission,
      task,
      student,
      "Kunlik AI limiti tugadi — ustoz tekshiradi",
      null,
      fill(T.aiLimitStudent, { task: taskLabel(task) }),
    );
    return;
  }
  if (charge === "error") {
    await markManual(
      ctx,
      submission,
      task,
      student,
      "AI limitini tekshirib bo'lmadi — ustoz tekshiradi",
    );
    return;
  }
  const metaBase: AiTelemetryMeta = {
    purpose: "grade",
    submissionId: submission.id,
    taskId: task.id,
    userId: student.id,
  };
  if ((prepared.transcribeAttempts ?? 0) > 0) {
    await addAiAttempts(ctx, submission, prepared.transcribeAttempts ?? 0);
  }
  const handleAiFailure = async (error: unknown): Promise<void> => {
    const aiError = error instanceof AiError
      ? error
      : new AiError(error instanceof Error ? error.name : "xato");
    const temporary = aiError.unavailable || aiError.attempts === 0;
    if (aiError.attempts > 0) await addAiAttempts(ctx, submission, aiError.attempts);
    await refundAiLimit(ctx, submission);
    if (temporary) {
      // Haqiqiy chaqiruv bo'lmadi: urinish sanalmaydi, pending_ai kutadi.
      await enqueueAi(ctx, submission, task, student, aiError.reason, { temporary: true });
      return;
    }
    console.error("AI baholashda xato", aiError.errorType, aiError.provider ?? "-");
    await notifyAiProblem({
      db: ctx.db,
      settings: ctx.settings,
      info: {
        errorType: aiError.errorType,
        provider: aiError.provider ?? null,
        httpStatus: aiError.httpStatus ?? null,
        submissionId: submission.id,
      },
    }).catch(() => undefined);
    if (attemptsExhausted(submission, runtime)) {
      await markManual(
        ctx,
        submission,
        task,
        student,
        `AI urinishlar chegarasi tugadi (${aiError.errorType})`,
      );
      return;
    }
    if (aiError.allFailed && await enqueueAi(ctx, submission, task, student, aiError.reason)) return;
    await markManual(
      ctx,
      submission,
      task,
      student,
      `AI javob bera olmadi (${aiError.errorType})`,
    );
  };

  // 4.3) Qo'lyozma: avval faqat o'qish, keyin baholash. O'qilmagan rasm baholanmaydi.
  if ((prepared.imageCount ?? 0) > 0 && prepared.media.length > 0) {
    if (attemptsExhausted(submission, runtime)) {
      await refundAiLimit(ctx, submission);
      await markManual(ctx, submission, task, student, "AI urinishlar chegarasi tugadi");
      return;
    }
    try {
      const read = await readHandwriting({
        media: prepared.media,
        text: prepared.text,
        settingsModel: modelOf(ctx, runtime),
        allowFallback: fallbackAiEnabled(ctx.settings.fallback_ai_enabled),
        providers: runtime.providers,
        pricing: runtime.pricing,
        meta: { ...metaBase, purpose: "read" },
      });
      await addAiAttempts(ctx, submission, read.attempts);
      transcript = read.transcript || null;
      if (transcript) answerText = `${answerText}\n\nRasmdan o'qilgan matn:\n${transcript}`;
      await ctx.db.updateSubmission(submission.id, {
        transcript: transcript?.slice(0, 6000) ?? null,
      });
      const hasUnclear = Boolean(
        (read.transcript && /\[unclear\]/i.test(read.transcript)) ||
          read.unreadableParts.length > 0,
      );
      if (hasUnclear) {
        // O'qilmagan qism bo'lsa AI taxmin qilmaydi — javob ustozga yuboriladi.
        await markManual(
          ctx,
          submission,
          task,
          student,
          "Rasmda o'qilmagan qism bor ([unclear]) — ustoz tekshirsin",
        );
        return;
      }
      const legibility = read.legibility;
      if (legibility < minLegibility(ctx)) {
        await askResubmit(
          ctx,
          submission,
          task,
          student,
          "image",
          `Rasm ishonchi past (${Math.round(legibility * 100)}%)`,
        );
        return;
      }
    } catch (error) {
      console.error(
        "qo'lyozma o'qilmadi",
        error instanceof AiError ? error.errorType : "xato",
      );
      await handleAiFailure(error);
      return;
    }
  }

  // 4.4) Ovoz sifati past bo'lsa baholanmaydi.
  if (prepared.isAudio && prepared.audioQuality !== undefined) {
    if (prepared.audioQuality < minAudioConfidence(ctx)) {
      await askResubmit(
        ctx,
        submission,
        task,
        student,
        "audio",
        `Ovoz sifati past (${Math.round(prepared.audioQuality * 100)}%)`,
      );
      return;
    }
  } else if (prepared.isAudio && prepared.transcriptionFailed) {
    await askResubmit(ctx, submission, task, student, "audio", "Ovoz matnga ko'chirilmadi");
    return;
  }

  // Ovoz Groq'ga yuborilmaydi (u audio formatini qabul qilmaydi): zaxira AI
  // transkript matni bo'yicha baholaydi, Gemini esa ovozni eshitadi.
  const gradedMedia = prepared.media.filter((item) => !item.mimeType.startsWith("audio/"));
  const audioPart = prepared.isAudio
    ? prepared.media.find((item) => item.mimeType.startsWith("audio/")) ?? null
    : null;

  if (attemptsExhausted(submission, runtime)) {
    await refundAiLimit(ctx, submission);
    await markManual(ctx, submission, task, student, "AI urinishlar chegarasi tugadi");
    return;
  }
  let result: GradeResult;
  try {
    result = await gradeSubmission({
      task,
      studentName: student.full_name ?? "O'quvchi",
      answerText,
      media: gradedMedia,
      audio: audioPart,
      taskMedia: await taskMedia(ctx, task),
      track: await trackOf(ctx, task),
      settingsModel: modelOf(ctx, runtime),
      allowFallback: fallbackAiEnabled(ctx.settings.fallback_ai_enabled),
      providers: runtime.providers,
      pricing: runtime.pricing,
      meta: metaBase,
    });
  } catch (error) {
    await handleAiFailure(error);
    return;
  }
  await addAiAttempts(ctx, submission, result.attempts);

  // Vazifaga aloqasiz javob (boshqa rasm yoki matn) baholanmaydi: ball berilmaydi,
  // o'quvchi topshiriq bo'yicha qayta yuborishga chaqiriladi.
  if (!result.relevant && task.kind !== "optional") {
    await ctx.db.updateSubmission(submission.id, {
      status: "rejected",
      state: "qaytarildi",
      ai_score: result.score,
      ai_feedback: result.feedback,
      ai_confidence: result.confidence,
      ai_model: result.model,
      ai_provider: result.provider,
    });
    await sendToStudent(ctx, submission, fill(T.dmOffTopic, { task: taskLabel(task) }));
    await react(REACTION.think);
    console.log(`off_topic: task=${task.id} submission=${submission.id} user=${student.id}`);
    return;
  }

  // Qo'l yozuvini zaxira AI baholamaydi (4.3.5): ustoz tekshiradi.
  if ((prepared.imageCount ?? 0) > 0 && result.provider === "groq") {
    await markManual(
      ctx,
      submission,
      task,
      student,
      "Qo'lyozma zaxira AI bilan baholanmadi — ustoz tekshirsin",
      result,
    );
    return;
  }

  const decision = decideGrade({
    kind: task.kind,
    score: result.score,
    confidence: result.confidence,
    done: result.done,
    settings: ctx.settings,
    minConfidence: Number(ctx.settings.ai_min_confidence ?? 0.55),
    pointsMode: task.points_mode,
    fixedPoints: task.fixed_points,
  });

  // Ixtiyoriy mashq uchun qo'shimcha vazifa berilmaydi — o'quvchi o'zi boshlagan.
  if (task.kind !== "optional" && (!result.done || belowThreshold(ctx, result.score))) {
    await issueRemedialTask(ctx, task, student);
  }

  if (decision.type === "manual") {
    await markManual(
      ctx,
      submission,
      task,
      student,
      "AI ishonchi past — ustoz tasdiqlasin",
      result,
    );
    return;
  }

  await ctx.db.updateSubmission(submission.id, {
    status: decision.status,
    state: "tekshirildi",
    ai_score: result.score,
    ai_feedback: result.feedback,
    ai_confidence: result.confidence,
    ai_model: result.model,
    ai_provider: result.provider,
    final_score: decision.finalScore,
    graded_at: new Date().toISOString(),
    ...(transcript ? { transcript: transcript.slice(0, 6000) } : {}),
  });

  const points = await awardBest(ctx, {
    user_id: student.id,
    kind: pointsKindForTask(task.kind),
    points: decision.points,
    task_id: task.id,
    submission_id: submission.id,
    note: task.kind === "self_study" || task.kind === "bot" ? "AI: bajarildi" : "AI bahosi",
  });

  let text: string;
  if (task.kind === "optional") {
    text = decision.type === "fixed" && decision.awarded
      ? fill(T.dmOptional, {
        task: taskLabel(task),
        points: fmtPoints(points),
        feedback: esc(result.feedback),
      })
      : fill(T.dmOptionalNot, { task: taskLabel(task), feedback: esc(result.feedback) });
  } else if (decision.type === "fixed") {
    text = decision.awarded
      ? fill(T.dmFixed, {
        task: taskLabel(task),
        points: fmtPoints(points),
        feedback: esc(result.feedback),
      })
      : fill(T.dmFixedNot, { task: taskLabel(task), feedback: esc(result.feedback) });
  } else {
    text = fill(T.dmScore, {
      task: taskLabel(task),
      score: fmtPoints(decision.points),
      feedback: esc(result.feedback),
    });
  }
  // Format: xato, to'g'ri variant, qisqa sabab (o'quvchiga o'zbekcha).
  if (result.errors.length > 0) {
    text += `\n\n${
      fill(T.dmErrors, { list: result.errors.map((item) => `• ${esc(item)}`).join("\n") })
    }`;
  }
  if (result.correctAnswer) {
    text += `\n\n${
      fill(T.dmCorrectAnswer, { answer: esc(truncate(result.correctAnswer, 500)) })
    }`;
  }
  if (result.reason) {
    text += `\n\n${fill(T.dmReason, { reason: esc(result.reason) })}`;
  }
  // Talaffuz haqida izoh faqat audioni eshitgan modeldan; zaxira rejimda aniq aytiladi.
  if (result.provider === "groq" && (prepared.isAudio || transcript)) {
    text += `\n\nℹ️ Talaffuz bahosi berilmadi — javob zaxira AI bilan matn bo'yicha baholandi.`;
  }
  text += answerKeyBlock(task);

  const showBonus = ctx.settings.ai_enabled && task.kind !== "bot" && task.kind !== "optional";
  const mediumConfidence = result.confidence < Math.min(1, minLegibility(ctx) + 0.25);
  if (transcript && mediumConfidence) {
    // O'rta ishonch: "men shunday o'qidim" — o'quvchi tasdiqlaydi yoki qayta yuboradi.
    text = `${text}\n\n${fill(T.dmReadBack, { transcript: esc(truncate(transcript, 700)) })}`;
  }
  await dmStudent(ctx, student, text, {
    markup: transcript && mediumConfidence
      ? readConfirmKeyboard(submission.id)
      : showBonus
      ? bonusTaskKeyboard()
      : undefined,
    nudgeIn: submission.chat_id
      ? {
        chatId: Number(submission.chat_id),
        threadId: submission.thread_id,
        replyTo: submission.message_id ?? null,
      }
      : undefined,
  });

  // Ixtiyoriy vazifa bir martalik — faol vazifalar ro'yxatida qolmasin.
  if (task.kind === "optional") await ctx.db.updateTask(task.id, { status: "closed" });

  // Guruhda faqat reaksiya.
  if (decision.type === "fixed" && !decision.awarded) await react(REACTION.think);
  else await react(reactionForScore(decision.type === "auto" ? decision.points : 0));
}

/**
 * O'quvchi xabarini vazifa javobi sifatida qabul qiladi.
 * Guruhda faqat reaksiya qo'yiladi (👀 → 👍 / 🔥 / 💯); ball, izoh va to'g'ri javob shaxsiy chatga ketadi.
 */
export async function handleSubmission(
  ctx: AppContext,
  task: TaskRow,
  student: UserRow,
  options: SubmissionOptions = {},
): Promise<void> {
  const message = ctx.message;
  if (!message) return;
  const react = (emoji: string | null) => ctx.tg.reactSafe(ctx.chatId, message.message_id, emoji);
  const nudgeIn = { chatId: ctx.chatId, threadId: ctx.threadId, replyTo: message.message_id };

  const content = extractContent(message);
  if (!content) {
    await react(REACTION.nothing);
    return;
  }

  // Yangi javob holati: topshirildi / kechikdi (allow_late) / bajarilmadi (muddat o'tdi).
  const start = decideSubmissionStart(task, new Date());
  const previous = typeof ctx.db.submissionsForTaskUser === "function"
    ? await ctx.db.submissionsForTaskUser(task.id, student.id)
    : [];

  const attempts = await ctx.db.attemptsFor(task.id, student.id);
  const alreadyScored = (await ctx.db.scoredTaskIds(student.id, [task.id])).has(task.id);
  if (!alreadyScored && !canResubmit(task, previous.map((row) => effectiveState(row)))) {
    await react(REACTION.think);
    await dmStudent(ctx, student, fill(T.resubmitNotAllowed, { task: taskLabel(task) }), { nudgeIn });
    return;
  }
  if (!alreadyScored && attempts >= MAX_ATTEMPTS) {
    await react(REACTION.think);
    await dmStudent(ctx, student, T.dmAttemptsExhausted, { nudgeIn });
    return;
  }

  let submission: SubmissionRow;
  try {
    submission = await ctx.db.createSubmission({
      task_id: task.id,
      user_id: student.id,
      chat_id: ctx.chatId,
      thread_id: ctx.threadId,
      message_id: message.message_id,
      content_type: content.contentType,
      text_content: content.text || null,
      file_id: content.fileId,
      media_file_ids: content.mediaFileIds ?? (content.fileId ? [content.fileId] : []),
      media_message_ids: message.media_group_message_ids ?? [message.message_id],
      file_name: content.fileName,
      status: start.status,
      state: start.state,
      submitted_at: start.submittedAt,
      is_late: start.isLate,
    });
  } catch (error) {
    // Telegram bir xil xabarni qayta yuborgan bo'lsa (unique chat_id+message_id) — ikki marta sanamaymiz.
    console.error("topshiriq saqlanmadi (dublikat bo'lishi mumkin)", error);
    return;
  }

  await react(REACTION.seen);
  // Qabul qilingan xabar logga yoziladi — qaysi topshiriq qanday javobga bog'landi.
  console.log(
    `accepted: task=${task.id} kind=${task.kind} submission=${submission.id} ` +
      `chat=${ctx.chatId} thread=${ctx.threadId ?? "-"} user=${student.id} ` +
      `type=${content.contentType}`,
  );

  // Muddat o'tdi va allow_late=false: AI chaqirilmaydi, ball yo'q, yozuv bajarilmadi bo'lib qoladi.
  if (start.lateRejected) {
    await dmStudent(ctx, student, fill(T.taskLateRejected, { task: taskLabel(task) }), { nudgeIn });
    await react(REACTION.think);
    return;
  }

  if (options.forceManual) {
    await markManual(
      ctx,
      submission,
      task,
      student,
      options.forceManualReason ?? "Qo'lda tekshirish so'ralgan",
      null,
      start.state === "kechikdi" ? T.taskLateAccepted : undefined,
    );
    return;
  }

  const runtime = await getAiRuntime(ctx.db, ctx.settings);
  if (!runtime.enabled || !providerReady(ctx, runtime)) {
    await enqueueAi(
      ctx,
      submission,
      task,
      student,
      !runtime.enabled ? "AI o'chirilgan (kill switch)" : "AI provayderi sozlanmagan",
      { temporary: true },
    );
    return;
  }

  const prepared = await prepareAnswer(ctx, content, runtime, {
    purpose: "grade",
    submissionId: submission.id,
    taskId: task.id,
    userId: student.id,
  });
  if (!prepared.ok) {
    if (prepared.reason === "too_large") {
      await dmStudent(ctx, student, T.dmFileTooLarge, { nudgeIn });
    }
    if (prepared.reason === "heic") {
      await dmStudent(ctx, student, T.dmHeicAsk, { nudgeIn });
    }
    if (prepared.reason === "audio_short") {
      await dmStudent(ctx, student, T.dmAudioTooShort, { nudgeIn });
    }
    const reason = prepared.reason === "too_large"
      ? "Fayl 14 MB dan katta"
      : prepared.reason === "heic"
      ? "HEIC rasm — AI o'qiy olmaydi (JPG/PNG kerak)"
      : prepared.reason === "audio_short"
      ? "Ovoz 5 soniyadan qisqa"
      : prepared.reason === "unsupported"
      ? "AI bu fayl formatini o'qiy olmaydi"
      : "Faylni yuklab bo'lmadi";
    await markManual(ctx, submission, task, student, reason);
    return;
  }

  await gradeAndDeliver(ctx, submission, task, student, prepared);
}

/** Muddat o'tib javob berilmagan vazifa uchun ustozga xabar. */
export async function reportMissed(
  ctx: AppContext,
  task: TaskRow,
  student: UserRow | null,
): Promise<void> {
  if (!student) return;
  if (typeof ctx.db.isExcused === "function" && await ctx.db.isExcused(task.id, student.id)) return;
  const name = esc(student.full_name ?? "O'quvchi");
  const text = fill(T.overdueStaff, {
    name,
    title: esc(truncate(task.title ?? task.prompt, 70)),
  });
  await notifyStaff(ctx, text);
  await ctx.db.createSubmission({
    task_id: task.id,
    user_id: student.id,
    chat_id: task.chat_id,
    thread_id: task.thread_id,
    content_type: "text",
    text_content: "Muddat o'tdi — javob yuborilmadi",
    status: "missed",
    state: "bajarilmadi",
    submitted_at: new Date().toISOString(),
    is_late: true,
  });
  await ctx.db.updateTask(task.id, { status: "closed" });
}

/** Ustoz bahosi. 0.5–10 oralig'ida qat'iy ball. */
export async function applyTeacherGrade(
  ctx: AppContext,
  submission: SubmissionRow,
  score: number,
  reviewerTgId: number,
  feedback?: string,
): Promise<{ points: number }> {
  const task = await ctx.db.taskById(submission.task_id);
  if (!task) throw new Error("Vazifa topilmadi");
  const normalized = clampScore(score);
  const fixed = task.kind === "self_study" || task.kind === "bot" ||
    task.kind === "optional" ||
    (task.points_mode === "fixed" && Number(task.fixed_points ?? 0) > 0);
  const points = fixed
    ? Number(
      task.kind === "self_study"
        ? ctx.settings.self_study_points
        : task.kind === "bot"
        ? ctx.settings.bot_task_points
        : task.kind === "optional"
        ? ctx.settings.optional_task_points
        : task.fixed_points,
    )
    : normalized;

  await ctx.db.updateSubmission(submission.id, {
    status: "graded",
    state: "tekshirildi",
    final_score: normalized,
    ...(feedback ? { ai_feedback: feedback } : {}),
    reviewed_by: reviewerTgId,
    reviewed_at: new Date().toISOString(),
    graded_at: new Date().toISOString(),
  });

  // Ustoz bahosi AI bahosini almashtiradi (ustoz so'zi oxirgi) — shuning uchun to'g'ridan-to'g'ri yoziladi.
  await ctx.db.upsertPointEvent({
    user_id: submission.user_id,
    kind: pointsKindForTask(task.kind),
    points,
    task_id: task.id,
    submission_id: submission.id,
    note: "Ustoz bahosi",
  });

  await sendToStudent(
    ctx,
    submission,
    fill(T.dmTeacherScore, {
      task: taskLabel(task),
      score: fmtPoints(normalized),
      feedback: esc(feedback ?? task.criteria ?? "Ustoz baholadi."),
    }) + answerKeyBlock(task),
    ctx.settings.ai_enabled && task.kind !== "bot" ? bonusTaskKeyboard() : undefined,
  );

  if (task.kind !== "optional" && belowThreshold(ctx, normalized)) {
    const student = await ctx.db.userById(submission.user_id);
    if (student) await issueRemedialTask(ctx, task, student);
  }
  if (task.kind === "optional") await ctx.db.updateTask(task.id, { status: "closed" });

  // Guruhdagi topshiriq xabariga natija reaksiyasi.
  if (submission.chat_id && submission.message_id) {
    await ctx.tg.reactSafe(
      Number(submission.chat_id),
      Number(submission.message_id),
      reactionForScore(normalized),
    );
  }

  return { points };
}

/** Navbatdagi yoki qayta yuborilgan javob uchun: saqlangan fayllardan qayta baholash. */
export async function regradeStored(
  ctx: AppContext,
  submission: SubmissionRow,
): Promise<void> {
  const task = await ctx.db.taskById(submission.task_id);
  const student = await ctx.db.userById(submission.user_id);
  if (!task || !student) return;
  const runtime = await getAiRuntime(ctx.db, ctx.settings);
  if (!runtime.enabled || !providerReady(ctx, runtime)) {
    await enqueueAi(
      ctx,
      submission,
      task,
      student,
      !runtime.enabled ? "AI o'chirilgan (kill switch)" : "AI provayderi sozlanmagan",
      { temporary: true },
    );
    return;
  }
  const prepared = await prepareStoredAnswer(ctx, submission, runtime);
  if (!prepared.ok) {
    await markManual(
      ctx,
      submission,
      task,
      student,
      `Faylni qayta yuklab bo'lmadi (${prepared.reason})`,
    );
    return;
  }
  await gradeAndDeliver(ctx, submission, task, student, prepared);
}

export function taskKindLabel(task: TaskRow): string {
  return TASK_KIND_LABEL[task.kind];
}
