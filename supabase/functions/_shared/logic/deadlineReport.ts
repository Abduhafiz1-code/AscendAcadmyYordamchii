import type { UserRow } from "../types.ts";
import { esc } from "./format.ts";

/**
 * Muddat hisoboti uchun o'quvchilarni ikki guruhga ajratadi:
 * topshirganlar va topshirmaganlar. Bu yerda faqat sof mantiq — test oson.
 */
export function splitSubmitters(
  students: UserRow[],
  submitted: Set<number>,
): { done: UserRow[]; missing: UserRow[] } {
  const done: UserRow[] = [];
  const missing: UserRow[] = [];
  for (const student of students) {
    if (submitted.has(Number(student.id))) done.push(student);
    else missing.push(student);
  }
  return { done, missing };
}

/**
 * Topshirmaganlarni Telegram mention ko'rinishida yozadi — ular xabarni
 * ko'rgani haqida bildirishnoma oladi. Ro'yxat juda uzun bo'lsa qisqartiriladi.
 */
export function mentionList(students: UserRow[], limit = 50): string {
  const shown = students.slice(0, limit).map((student) =>
    `<a href="tg://user?id=${Number(student.tg_id)}">${esc(student.full_name ?? "O'quvchi")}</a>`
  );
  if (students.length > shown.length) shown.push(`+${students.length - shown.length}`);
  return shown.join(", ");
}
