/**
 * Javob holatlari (TZ 5-band) uchun sof mantiq.
 * Bot `state` va eski `status` ni birga yozadi. Bu modul qarorlarni beradi,
 * bazaga yozmaydi — shuning uchun test qilish oson.
 */
import type { SubmissionRow, SubmissionState, SubmissionStatus, TaskRow } from "../types.ts";

export const SUBMISSION_STATES: SubmissionState[] = [
  "topshirildi",
  "tekshirildi",
  "kechikdi",
  "bajarilmadi",
  "uzrli",
  "qaytarildi",
];

/** Eski `status` -> yangi `state` (D8 jadvali, SQL bridge trigger bilan bir xil). */
export function stateFromLegacyStatus(status: string | null | undefined): SubmissionState | null {
  switch (status) {
    case "pending":
    case "pending_ai":
    case "manual":
    case "needs_teacher":
      return "topshirildi";
    case "ai_graded":
    case "graded":
      return "tekshirildi";
    case "missed":
      return "bajarilmadi";
    case "rejected":
    case "needs_resubmit":
      return "qaytarildi";
    default:
      return null;
  }
}

/** Muddatli vazifa muddati o'tganmi. Muddatsiz vazifa hech qachon kechikmaydi. */
export function isOverdue(
  task: Pick<TaskRow, "due_at">,
  now: Date = new Date(),
): boolean {
  if (!task.due_at) return false;
  const due = new Date(task.due_at).getTime();
  return Number.isFinite(due) && due < now.getTime();
}

export interface SubmissionStart {
  state: SubmissionState;
  status: Extract<SubmissionStatus, "pending" | "missed">;
  isLate: boolean;
  lateRejected: boolean;
  submittedAt: string;
}

/**
 * Birinchi javob uchun boshlang'ich holat:
 * - muddatsiz yoki muddat ichida -> topshirildi;
 * - muddat o'tgan + allow_late -> kechikdi (qabul qilinadi);
 * - muddat o'tgan + allow_late emas -> bajarilmadi (yozuv saqlanadi, AI chaqirilmaydi).
 */
export function decideSubmissionStart(
  task: Pick<TaskRow, "due_at" | "allow_late">,
  now: Date = new Date(),
): SubmissionStart {
  const submittedAt = now.toISOString();
  if (!isOverdue(task, now)) {
    return { state: "topshirildi", status: "pending", isLate: false, lateRejected: false, submittedAt };
  }
  if (task.allow_late === true) {
    return { state: "kechikdi", status: "pending", isLate: true, lateRejected: false, submittedAt };
  }
  return { state: "bajarilmadi", status: "missed", isLate: true, lateRejected: true, submittedAt };
}

/** Kechikkan javob keyingi bosqichlarda (navbat, qo'lda) "kechikdi" holatini saqlaydi. */
export function pendingStateFor(current: SubmissionState | null | undefined): SubmissionState {
  return current === "kechikdi" ? "kechikdi" : "topshirildi";
}

const ACCEPTED_STATES = new Set<SubmissionState>(["topshirildi", "tekshirildi", "kechikdi", "uzrli"]);

/** Qayta topshirish mumkinmi: allow_resubmit o'chirilgan bo'lsa, qabul qilingan javobdan keyin yo'q. */
export function canResubmit(
  task: Pick<TaskRow, "allow_resubmit">,
  existingStates: (SubmissionState | null | undefined)[],
): boolean {
  if (task.allow_resubmit !== false) return true;
  return !existingStates.some((state) => state != null && ACCEPTED_STATES.has(state));
}

/** Eski yozuvlarda state bo'lmasa, status'dan hisoblaydi. */
export function effectiveState(
  submission: Pick<SubmissionRow, "state" | "status">,
): SubmissionState | null {
  if (submission.state) return submission.state;
  return stateFromLegacyStatus(submission.status);
}

export function isExcused(submission: Pick<SubmissionRow, "state" | "status">): boolean {
  return effectiveState(submission) === "uzrli";
}

/** Tekshirilgan (baholangan) javobmi. Uzrli bunday emas. */
export function isScored(submission: Pick<SubmissionRow, "state" | "status">): boolean {
  return effectiveState(submission) === "tekshirildi";
}

export function isWaiting(submission: Pick<SubmissionRow, "state" | "status">): boolean {
  const state = effectiveState(submission);
  return state === "topshirildi" || state === "kechikdi";
}

export function isMissed(submission: Pick<SubmissionRow, "state" | "status">): boolean {
  return effectiveState(submission) === "bajarilmadi";
}

export function isReturned(submission: Pick<SubmissionRow, "state" | "status">): boolean {
  return effectiveState(submission) === "qaytarildi";
}

/**
 * Worker: muddati o'tgan vazifadagi "qaytarildi" javob "bajarilmadi" ga o'tadimi.
 * Agar o'quvchi keyin qabul qilingan javob yuborgan bo'lsa — yo'q.
 */
export function returnedShouldBecomeMissed(input: {
  submission: Pick<SubmissionRow, "state" | "status">;
  taskDueAt: string | null;
  now: Date;
  laterAcceptedExists: boolean;
}): boolean {
  if (!isReturned(input.submission)) return false;
  if (!input.taskDueAt) return false;
  const due = new Date(input.taskDueAt).getTime();
  if (!Number.isFinite(due) || due >= input.now.getTime()) return false;
  return !input.laterAcceptedExists;
}
