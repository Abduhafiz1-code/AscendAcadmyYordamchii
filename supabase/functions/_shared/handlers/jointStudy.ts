import { AiError, verifyJointStudy } from "../ai.ts";
import { type AppContext, clearState, notifyStaff, reply, setState } from "../context.ts";
import { fallbackAiEnabled } from "../env.ts";
import { getAiRuntime } from "../logic/aiSettings.ts";
import { esc, fmtDateTime, fmtPoints, truncate } from "../logic/format.ts";
import {
  formatDuration,
  formatHours,
  jointStudyPoints,
  jointVerdict,
  type JointReadResult,
  parsePartnerMention,
} from "../logic/jointStudy.ts";
import { resolveMime } from "../logic/mime.ts";
import { fill, T } from "../texts.ts";
import { MediaTooLargeError, REACTION, toBase64 } from "../telegram.ts";
import { jointReviewKeyboard } from "../ui.ts";
import type { JointStudyRow, UserRow } from "../types.ts";

const DAILY_WINDOW_MS = 86_400_000;
const MAX_IMAGES = 4;

function jointRules(ctx: AppContext) {
  return {
    // Talab qat'iy: birgalikda o'qish kamida 1 soat bo'lishi kerak.
    minMinutes: Math.max(60, Number(ctx.settings.joint_study_min_minutes ?? 60)),
    minLegibility: Number(ctx.settings.min_legibility ?? 0.55),
    minConfidence: Number(ctx.settings.joint_study_min_confidence ?? 0.6),
  };
}

function pointsOf(ctx: AppContext): number {
  return jointStudyPoints(ctx.settings);
}

/** O'quvchi birgalikda o'qishni boshlaydi: holat + yo'riqnoma. */
export async function startJointStudy(ctx: AppContext, user: UserRow): Promise<void> {
  if (!ctx.settings.joint_study_enabled) {
    await reply(ctx, T.jointDisabled);
    return;
  }
  if (user.role !== "student" || user.status !== "active") {
    await reply(ctx, T.onlyStudent);
    return;
  }
  const limit = Math.max(1, Number(ctx.settings.joint_study_max_per_day ?? 3));
  const used = await ctx.db.jointStudyCountSince(user.id, new Date(Date.now() - DAILY_WINDOW_MS));
  if (used >= limit) {
    await reply(ctx, fill(T.jointLimit, { limit }));
    return;
  }
  const minutes = Number(ctx.settings.joint_study_min_minutes ?? 60);
  await setState(ctx, "joint_study");
  await reply(ctx, fill(T.jointAsk, {
    min: minutes,
    minHours: formatHours(minutes),
    points: fmtPoints(pointsOf(ctx)),
    left: limit - used,
  }));
}

/** Ustozga skrinshotni nusxalab, qo'lda tasdiqlash tugmalarini yuboradi. */
async function sendJointToStaff(
  ctx: AppContext,
  session: JointStudyRow,
  student: UserRow,
  note: string,
): Promise<void> {
  const header = fill(T.jointStaffAsk, {
    name: esc(student.full_name ?? "O'quvchi"),
    duration: session.duration_minutes
      ? formatDuration(Number(session.duration_minutes))
      : "aniqlanmadi",
    participants: session.participants ?? "—",
    note: esc(truncate(note || session.ai_note || "—", 300)),
  }) + `\n🆔 #${session.id}`;

  const targets: { chatId: number; threadId?: number }[] = [];
  const groupId = ctx.settings.group_chat_id;
  const staffThread = ctx.settings.staff_thread_id;
  if (groupId && staffThread) {
    targets.push({ chatId: Number(groupId), threadId: Number(staffThread) });
  } else {
    for (const staff of await ctx.db.staff()) {
      targets.push({ chatId: Number(staff.tg_id) });
    }
  }

  const message = ctx.message;
  for (const target of targets) {
    try {
      if (message) {
        await ctx.tg.copyMessage(
          target.chatId,
          ctx.chatId,
          message.message_id,
          target.threadId,
        );
      }
      await ctx.tg.sendMessage(target.chatId, header, {
        threadId: target.threadId,
        markup: jointReviewKeyboard(session.id),
      });
    } catch (error) {
      console.error("birgalikda o'qish skrinshoti ustozga yuborilmadi", target.chatId, error);
    }
  }
}

async function notifyPartner(
  ctx: AppContext,
  partner: UserRow | null,
  student: UserRow,
  minutes: number,
  points: number,
): Promise<void> {
  if (!partner || partner.id === student.id || points <= 0) return;
  try {
    await ctx.tg.sendMessage(
      Number(partner.tg_id),
      fill(T.jointPartner, {
        name: esc(student.full_name ?? "O'quvchi"),
        duration: formatDuration(minutes),
        points: fmtPoints(points),
      }),
    );
  } catch (error) {
    console.error("hamkorga birgalikda o'qish xabari yuborilmadi", partner.id, error);
  }
}

async function awardSession(
  ctx: AppContext,
  session: JointStudyRow,
  student: UserRow,
  partner: UserRow | null,
): Promise<{ points: number; partnerPoints: number }> {
  const points = pointsOf(ctx);
  let awarded = 0;
  let partnerAwarded = 0;
  if (points > 0) {
    await ctx.db.upsertPointEvent({
      user_id: student.id,
      kind: "joint_study",
      points,
      note: `Birgalikda o'qish #${session.id} · ${
        formatDuration(Number(session.duration_minutes ?? 0))
      }`,
    });
    awarded = points;
    if (partner && partner.id !== student.id) {
      await ctx.db.upsertPointEvent({
        user_id: partner.id,
        kind: "joint_study",
        points,
        note: `Birgalikda o'qish #${session.id} (${student.full_name ?? "hamkor"})`,
      });
      partnerAwarded = points;
    }
  }
  await ctx.db.updateJointStudy(session.id, {
    points_awarded: awarded,
    partner_points_awarded: partnerAwarded,
  });
  return { points: awarded, partnerPoints: partnerAwarded };
}

/** O'quvchi yuborgan skrinshotni tekshiradi va natijani qaytaradi. */
export async function handleJointStudyMessage(ctx: AppContext, user: UserRow): Promise<void> {
  const message = ctx.message;
  if (!message) return;

  const content = extractJointContent(ctx);
  if (!content) {
    // Rasm bo'lmasa holat saqlanadi: o'quvchi qayta skrinshot yuborishi mumkin.
    await reply(ctx, T.jointNeedPhoto);
    return;
  }
  await clearState(ctx);

  const fileUniqueId = imageUniqueId(ctx);
  if (fileUniqueId) {
    const existing = await ctx.db.jointStudyByFileUnique(fileUniqueId);
    if (existing) {
      await reply(ctx, T.jointDuplicate);
      return;
    }
  }

  const partnerInfo = parsePartnerMention(content.caption);
  let partner = partnerInfo.username ? await ctx.db.userByUsername(partnerInfo.username) : null;
  if (partner && (partner.id === user.id || partner.role !== "student" || partner.status !== "active")) {
    partner = null;
  }
  const selfUsername = user.username?.toLowerCase() ?? null;
  const partnerName = partner?.full_name?.trim() ||
    (partnerInfo.username && partnerInfo.username.toLowerCase() !== selfUsername
      ? `@${partnerInfo.username}`
      : null);

  await ctx.tg.reactSafe(ctx.chatId, message.message_id, REACTION.seen);

  const media: { mimeType: string; base64: string }[] = [];
  try {
    for (const fileId of content.fileIds.slice(0, MAX_IMAGES)) {
      const bytes = await ctx.tg.downloadFile(fileId);
      media.push({ mimeType: content.mimeType, base64: toBase64(bytes) });
    }
  } catch (error) {
    console.error("birgalikda o'qish skrinshoti yuklanmadi", error);
    await reply(ctx, error instanceof MediaTooLargeError ? T.jointDownloadFailed : T.jointFailed);
    return;
  }

  const runtime = await getAiRuntime(ctx.db, ctx.settings);
  let read: JointReadResult | null = null;
  let aiError: string | null = null;
  if (!runtime.enabled) {
    aiError = "AI o'chirilgan";
  } else {
    try {
      read = await verifyJointStudy({
        media,
        caption: content.caption,
        settingsModel: runtime.model ?? ctx.settings.ai_model,
        allowFallback: fallbackAiEnabled(ctx.settings.fallback_ai_enabled),
        providers: runtime.providers,
        pricing: runtime.pricing,
        meta: { purpose: "joint", userId: user.id },
      });
    } catch (error) {
      aiError = error instanceof AiError ? error.reason : String(error);
      console.error("birgalikda o'qish AI tekshiruvi bajarilmadi", aiError);
    }
  }

  const verdict = read
    ? jointVerdict(read, jointRules(ctx))
    : { kind: "manual" as const, reason: "AI skrinshotni tekshira olmadi" };
  const status = verdict.kind === "ok"
    ? "verified" as const
    : verdict.kind === "suspicious" || verdict.kind === "manual"
    ? "manual" as const
    : "rejected" as const;

  let session: JointStudyRow;
  try {
    session = await ctx.db.createJointStudy({
      user_id: user.id,
      partner_user_id: partner?.id ?? null,
      partner_name: partnerName,
      chat_id: ctx.chatId,
      message_id: message.message_id,
      file_id: content.fileIds[0] ?? null,
      file_unique_id: fileUniqueId,
      platform: read?.platform ?? null,
      duration_minutes: read?.durationMinutes ?? null,
      participants: read?.participants ?? null,
      participant_names: read?.participantNames ?? [],
      status,
      legibility: read?.legibility ?? null,
      confidence: read?.confidence ?? null,
      suspicious: read?.suspicious ?? false,
      ai_note: read?.note ?? (aiError ? aiError.slice(0, 400) : null),
      ai_provider: read?.provider ?? null,
      ai_model: read?.model ?? null,
    });
  } catch (error) {
    const detail = String(error instanceof Error ? error.message : error);
    if (detail.includes("duplicate key") || detail.includes("unique")) {
      await reply(ctx, T.jointDuplicate);
      return;
    }
    console.error("birgalikda o'qish yozuvi saqlanmadi", error);
    await reply(ctx, T.jointFailed);
    await notifyStaff(
      ctx,
      `⚠️ Birgalikda o'qish yozuvi saqlanmadi. Supabase migrationlarini tekshiring.\n` +
        `<code>${esc(String(error instanceof Error ? error.message : error).slice(0, 500))}</code>`,
    ).catch(() => undefined);
    return;
  }

  if (verdict.kind === "ok" && read) {
    const awarded = await awardSession(ctx, session, user, partner);
    await reply(
      ctx,
      fill(T.jointVerified, {
        duration: formatDuration(read.durationMinutes),
        participants: read.participants,
        platform: esc(read.platform ?? "—"),
        partner: partnerName ? esc(partnerName) : "—",
        points: fmtPoints(awarded.points),
      }),
    );
    await notifyPartner(ctx, partner, user, read.durationMinutes, awarded.partnerPoints);
    return;
  }

  if (status === "manual") {
    await sendJointToStaff(ctx, session, user, verdict.reason);
    await reply(ctx, T.jointManual);
    return;
  }

  if (verdict.kind === "too_short" && read) {
    await reply(ctx, fill(T.jointTooShort, {
      duration: formatDuration(read.durationMinutes),
      min: jointRules(ctx).minMinutes,
    }));
    return;
  }
  if (verdict.kind === "no_duration") {
    await reply(ctx, T.jointNoDuration);
    return;
  }
  if (verdict.kind === "alone") {
    await reply(ctx, T.jointAlone);
    return;
  }
  await reply(ctx, T.jointUnclear);
}

interface JointContent {
  fileIds: string[];
  mimeType: string;
  caption: string;
}

/** Faqat rasm (photo yoki rasm sifatidagi hujjat) qabul qilinadi. */
function extractJointContent(ctx: AppContext): JointContent | null {
  const message = ctx.message;
  if (!message) return null;
  const caption = (message.caption ?? message.text ?? "").trim();
  if (message.photo?.length) {
    const largest = message.photo[message.photo.length - 1];
    return {
      fileIds: [largest.file_id],
      mimeType: "image/jpeg",
      caption,
    };
  }
  if (message.document) {
    const mime = resolveMime(message.document.mime_type, message.document.file_name);
    if (!mime.startsWith("image/")) return null;
    return {
      fileIds: [message.document.file_id],
      mimeType: mime,
      caption,
    };
  }
  return null;
}

function imageUniqueId(ctx: AppContext): string | null {
  const message = ctx.message;
  if (!message) return null;
  if (message.photo?.length) return message.photo[message.photo.length - 1].file_unique_id ?? null;
  return message.document?.file_unique_id ?? null;
}

/** /birgalikda — o'quvchi uchun tarix, ustoz uchun panel bo'limi. */
export async function renderJointHistory(ctx: AppContext, user: UserRow): Promise<string> {
  const rows = await ctx.db.jointStudiesForUser(user.id, 8);
  const verified = rows.filter((row) => row.status === "verified");
  const minutes = verified.reduce((sum, row) => sum + Number(row.duration_minutes ?? 0), 0);
  const points = rows.reduce((sum, row) => sum + Number(row.points_awarded ?? 0), 0);
  if (rows.length === 0) {
    return `${T.jointHistoryTitleEmpty}\n\n${T.jointHistoryEmpty}`;
  }
  const statusIcon: Record<string, string> = {
    verified: "✅",
    rejected: "❌",
    manual: "⏳",
    pending: "⏳",
  };
  const list = rows.map((row) => {
    const status = row.status === "verified"
      ? T.jointStatusVerified
      : row.status === "rejected"
      ? T.jointStatusRejected
      : row.status === "manual"
      ? T.jointStatusManual
      : T.jointStatusPending;
    return fill(T.jointHistoryLine, {
      icon: statusIcon[row.status] ?? "•",
      date: fmtDateTime(row.created_at, ctx.settings.tz),
      duration: row.duration_minutes ? formatDuration(Number(row.duration_minutes)) : "—",
      platform: esc(row.platform ?? "—"),
      status,
    });
  }).join("\n");
  return fill(T.jointHistoryTitle, {
    count: verified.length,
    hours: formatHours(minutes),
    points: fmtPoints(points),
    list,
  });
}

/** Ustoz qo'lda tasdiqlaydi yoki rad etadi. */
export async function reviewJointStudy(
  ctx: AppContext,
  sessionId: number,
  approve: boolean,
  reviewerTgId: number,
): Promise<string> {
  const session = await ctx.db.jointStudyById(sessionId);
  if (!session) return T.jointReviewMissing;
  if (session.status === "verified" || session.status === "rejected") {
    return T.jointReviewDone;
  }
  const student = await ctx.db.userById(session.user_id);
  if (!student) return T.studentNotFound;
  const partner = session.partner_user_id
    ? await ctx.db.userById(session.partner_user_id)
    : null;

  if (!approve) {
    await ctx.db.updateJointStudy(session.id, {
      status: "rejected",
      reviewed_by: reviewerTgId,
      reviewed_at: new Date().toISOString(),
      ai_note: session.ai_note ?? "Ustoz tasdiqlamadi",
    });
    try {
      await ctx.tg.sendMessage(
        Number(student.tg_id),
        fill(T.jointRejected, {
          reason: "Ustoz skrinshotni tasdiqlamadi.",
          min: jointRules(ctx).minMinutes,
        }),
      );
    } catch (error) {
      console.error("birgalikda o'qish rad etilgani o'quvchiga yuborilmadi", error);
    }
    return fill(T.jointReviewRejected, { id: session.id });
  }

  const awarded = session.points_awarded > 0
    ? { points: Number(session.points_awarded), partnerPoints: Number(session.partner_points_awarded) }
    : await awardSession(ctx, session, student, partner);
  await ctx.db.updateJointStudy(session.id, {
    status: "verified",
    reviewed_by: reviewerTgId,
    reviewed_at: new Date().toISOString(),
  });
  try {
    await ctx.tg.sendMessage(
      Number(student.tg_id),
      fill(T.jointApproved, {
        duration: formatDuration(Number(session.duration_minutes ?? 0)),
        points: fmtPoints(awarded.points),
      }),
    );
  } catch (error) {
    console.error("birgalikda o'qish tasdiqlangani o'quvchiga yuborilmadi", error);
  }
  const minutes = Number(session.duration_minutes ?? 0);
  await notifyPartner(ctx, partner, student, minutes, awarded.partnerPoints);
  return fill(T.jointReviewApproved, { id: session.id, points: fmtPoints(awarded.points) });
}
