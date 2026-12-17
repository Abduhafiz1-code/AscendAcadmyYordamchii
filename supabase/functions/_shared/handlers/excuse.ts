/**
 * /uzrli — o'quvchini vazifadan uzrli qilish (TZ 3a).
 * - point_events O'CHIRILMAYDI (reyting SQL tomonida uzrli javoblarni chiqarib tashlaydi).
 * - Eski ball, eski state/status va sabab audit_log.detail ga yoziladi.
 * - Allaqachon tekshirilgan javob uchun inline "Ha/Yo'q" tasdiqi so'raladi.
 * - Faqat shu guruh ustozi yoki admin ishlata oladi.
 */
import { type AppContext, reply } from "../context.ts";
import { esc, fmtPoints, truncate } from "../logic/format.ts";
import { effectiveState, isExcused, isScored } from "../logic/workflow.ts";
import { fill, T } from "../texts.ts";
import { excuseConfirmKeyboard } from "../ui.ts";
import type { SubmissionRow, TaskRow, UserRow } from "../types.ts";
import { dmStudent } from "./submissions.ts";

const CONFIRM_STATE = "uzrli_confirm";
const MAX_REASON = 300;

function cleanReason(raw: string | undefined): string {
  const reason = (raw ?? "").replace(/\s+/g, " ").trim();
  return truncate(reason || "Sabab ko'rsatilmagan", MAX_REASON);
}

/** Buyruq huquqi: admin yoki shu guruh ustozi (group_members.role='teacher'). */
async function canExcuse(ctx: AppContext): Promise<boolean> {
  if (ctx.isAdmin) return true;
  if (!ctx.user || ctx.user.status !== "active") return false;
  if (ctx.user.role !== "teacher" && ctx.user.role !== "admin") return false;
  return await ctx.db.isGroupTeacher(ctx.chatId, ctx.user.id);
}

async function applyExcuseNow(
  ctx: AppContext,
  task: TaskRow,
  student: UserRow,
  submission: SubmissionRow | null,
  reason: string,
): Promise<string> {
  const nowIso = new Date().toISOString();
  const actorId = ctx.user?.id ?? null;
  const actorRole = ctx.isAdmin ? "admin" : "teacher";
  const oldState = submission ? effectiveState(submission) : null;
  const oldStatus = submission?.status ?? null;
  const oldFinalScore = submission?.final_score ?? null;
  const pointRow = typeof ctx.db.pointEventForTaskUser === "function"
    ? await ctx.db.pointEventForTaskUser(student.id, task.id)
    : null;
  const oldPoints = pointRow?.points ?? 0;

  let targetId: number;
  if (submission) {
    // Ball yozuvi o'chirilmaydi; reyting `s.state = 'uzrli'` ni chiqarib tashlaydi.
    await ctx.db.updateSubmission(submission.id, {
      status: "graded",
      state: "uzrli",
      final_score: null,
      reviewed_by: ctx.sender.id,
      reviewed_at: nowIso,
    });
    targetId = submission.id;
  } else {
    const created = await ctx.db.createSubmission({
      task_id: task.id,
      user_id: student.id,
      chat_id: ctx.chatId,
      thread_id: ctx.threadId,
      content_type: "text",
      text_content: "Uzrli — javob topshirmadi",
      status: "graded",
      state: "uzrli",
      submitted_at: nowIso,
      is_late: false,
      final_score: null,
      reviewed_by: ctx.sender.id,
      reviewed_at: nowIso,
    });
    targetId = created.id;
  }

  await ctx.db.writeAudit({
    actor_user_id: actorId,
    actor_role: actorRole,
    action: "submission.excused",
    entity: "submission",
    entity_id: String(targetId),
    detail: {
      task_id: task.id,
      student_id: student.id,
      student_tg_id: student.tg_id,
      old_state: oldState,
      old_status: oldStatus,
      old_final_score: oldFinalScore,
      old_points: oldPoints,
      point_event_id: pointRow?.id ?? null,
      reason,
      created_submission: !submission,
      chat_id: ctx.chatId,
    },
  });

  const name = esc(student.full_name ?? "O'quvchi");
  const title = esc(truncate(task.title ?? task.prompt, 70));
  await dmStudent(ctx, student, fill(T.excuseStudent, { task: title }));
  return fill(T.excuseDone, { name, task: title, reason: esc(reason) });
}

async function askConfirm(
  ctx: AppContext,
  submission: SubmissionRow,
  task: TaskRow,
  student: UserRow,
  reason: string,
): Promise<string> {
  if (!ctx.user) return T.excuseOnlyStaff;
  await ctx.db.setSession(ctx.chatId, ctx.user.id, CONFIRM_STATE, {
    submission_id: submission.id,
    task_id: task.id,
    student_id: student.id,
    reason,
  });
  const name = esc(student.full_name ?? "O'quvchi");
  const title = esc(truncate(task.title ?? task.prompt, 70));
  const score = submission.final_score ?? submission.ai_score;
  const text = score !== null && score !== undefined
    ? fill(T.excuseConfirmAsk, { name, task: title, reason: esc(reason), score: fmtPoints(score) })
    : fill(T.excuseConfirmScoreNone, { name, task: title, reason: esc(reason) });
  await reply(ctx, text, { markup: excuseConfirmKeyboard(submission.id) });
  return "";
}

async function resolveTargetFromTaskReply(
  ctx: AppContext,
  task: TaskRow,
  args: string,
): Promise<{ student: UserRow; reason: string } | string> {
  const match = args.trim().match(/^(@\S+|id_\d+)(?:\s+([\s\S]+))?$/);
  if (!match) return T.excuseUsage;
  const token = match[1];
  const reason = cleanReason(match[2]);
  const members = await ctx.db.membersOfChat(ctx.chatId);
  let student: UserRow | null = null;
  if (token.startsWith("id_")) {
    const tgId = Number(token.slice(3));
    student = members.find((row) => Number(row.tg_id) === tgId) ?? null;
  } else {
    const username = token.slice(1).toLowerCase();
    student = members.find((row) => (row.username ?? "").toLowerCase() === username) ?? null;
  }
  if (!student) return T.excuseStudentNotFound;
  return { student, reason };
}

export async function handleExcuseCommand(ctx: AppContext, args: string): Promise<void> {
  if (!(await canExcuse(ctx)) || !ctx.user) {
    await reply(ctx, T.excuseOnlyStaff);
    return;
  }
  const replyFrom = ctx.message?.reply_to_message;
  if (!replyFrom) {
    await reply(ctx, T.excuseUsage);
    return;
  }

  let submission = await ctx.db.submissionByMessage(ctx.chatId, replyFrom.message_id);
  let task: TaskRow | null = null;
  let student: UserRow | null = null;
  let reason = cleanReason(args);

  if (submission) {
    task = await ctx.db.taskById(submission.task_id);
    student = await ctx.db.userById(submission.user_id);
    if (!task || !student) {
      await reply(ctx, T.excuseNoTask);
      return;
    }
  } else {
    task = await ctx.db.taskByMessage(ctx.chatId, replyFrom.message_id);
    if (!task) {
      await reply(ctx, T.excuseUsage);
      return;
    }
    const resolved = await resolveTargetFromTaskReply(ctx, task, args);
    if (typeof resolved === "string") {
      await reply(ctx, resolved);
      return;
    }
    student = resolved.student;
    reason = resolved.reason;
    const rows = typeof ctx.db.submissionsForTaskUser === "function"
      ? await ctx.db.submissionsForTaskUser(task.id, student.id)
      : [];
    submission = null;
    const latest = rows[0] ?? null;
    if (latest) {
      submission = latest;
    }
  }

  if (submission && isExcused(submission)) {
    await reply(ctx, fill(T.excuseAlready, {
      name: esc(student.full_name ?? "O'quvchi"),
      task: esc(truncate(task.title ?? task.prompt, 70)),
    }));
    return;
  }

  if (submission && isScored(submission)) {
    const prompt = await askConfirm(ctx, submission, task, student, reason);
    if (prompt) await reply(ctx, prompt);
    return;
  }

  await reply(ctx, await applyExcuseNow(ctx, task, student, submission, reason));
}

export interface ExcuseCallbackResult {
  message: string;
  toast: string;
}

/** Callback: `uz:ok:<submissionId>` / `uz:no:<submissionId>`. */
export async function handleExcuseCallback(
  ctx: AppContext,
  submissionId: number,
  approved: boolean,
): Promise<ExcuseCallbackResult> {
  if (!(await canExcuse(ctx)) || !ctx.user) throw new Error(T.excuseOnlyStaff);
  const session = await ctx.db.getSession(ctx.chatId, ctx.user.id);
  const sessionSubmission = Number(session.submission_id);
  if (
    session.__state !== CONFIRM_STATE ||
    !Number.isFinite(sessionSubmission) ||
    sessionSubmission !== submissionId
  ) {
    throw new Error(T.excuseConfirmExpired);
  }
  await ctx.db.clearSession(ctx.chatId, ctx.user.id);

  if (!approved) {
    return { message: T.excuseCancelled, toast: "Bekor qilindi" };
  }
  const submission = await ctx.db.submissionById(submissionId);
  if (!submission) throw new Error(T.gradeNoSubmission);
  const task = await ctx.db.taskById(submission.task_id);
  const student = await ctx.db.userById(submission.user_id);
  if (!task || !student) throw new Error(T.excuseNoTask);
  const reason = cleanReason(typeof session.reason === "string" ? session.reason : undefined);
  const message = await applyExcuseNow(ctx, task, student, submission, reason);
  return { message, toast: "Uzrli qilindi" };
}
