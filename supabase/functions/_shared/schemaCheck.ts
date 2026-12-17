/**
 * Sxema qo'riqchisi: kod ishlatadigan jadval va ustunlar bazada borligini tekshiradi.
 *
 * Maqsad: "kod bor, lekin bazada ustun yo'q" turidagi xatolar (masalan
 * `Could not find the 'status' column of 'processed_updates'`) ishga tushishdan
 * oldin aniqlansin va adminga aniq ko'rsatma berilsin.
 *
 * `REQUIRED_SCHEMA` ni `db.ts` bilan sinxron saqlaydi `tests/reliability_test.ts`
 * dagi test: har bir ustun migration fayllarida e'lon qilingan bo'lishi shart.
 */
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export const REQUIRED_SCHEMA: Record<string, string[]> = {
  app_settings: [
    "id",
    "group_chat_id",
    "group_title",
    "tasks_thread_id",
    "self_study_thread_id",
    "staff_thread_id",
    "questions_thread_id",
    "invite_code",
    "tz",
    "self_study_points",
    "bot_task_points",
    "daily_penalty",
    "bot_tasks_per_day",
    "ai_tutor_per_day",
    "ai_enabled",
    "ai_model",
    "last_penalty_day",
    "updated_at",
    "default_due_hours",
    "penalty_min_percent",
    "remedial_due_hours",
    "reminder_hours_before",
    "optional_task_points",
    "optional_tasks_per_day",
    "ai_min_confidence",
    "min_legibility",
    "min_audio_confidence",
    "max_resubmit_attempts",
    "fallback_ai_enabled",
    "joint_study_enabled",
    "joint_study_min_minutes",
    "joint_study_points",
    "joint_study_max_per_day",
    "joint_study_min_confidence",
  ],
  users: [
    "id",
    "tg_id",
    "role",
    "status",
    "full_name",
    "username",
    "group_name",
    "phone",
    "teacher_id",
    "topic_thread_id",
    "bot_tasks_date",
    "bot_tasks_count",
    "ai_date",
    "ai_count",
    "approved_at",
    "approved_by",
    "created_at",
    "updated_at",
    "dm_open",
    "dm_nudged_at",
    "onboarded",
    "admin_opt_out",
  ],
  tasks: [
    "id",
    "kind",
    "prompt",
    "title",
    "answer_key",
    "criteria",
    "chat_id",
    "thread_id",
    "message_id",
    "assigned_user_id",
    "points_mode",
    "fixed_points",
    "attachment_file_id",
    "attachment_type",
    "due_at",
    "allow_late",
    "allow_resubmit",
    "max_score",
    "reminded_at",
    "reported_at",
    "status",
    "created_by",
    "created_at",
  ],
  submissions: [
    "id",
    "task_id",
    "user_id",
    "chat_id",
    "thread_id",
    "message_id",
    "content_type",
    "text_content",
    "file_id",
    "file_name",
    "status",
    "state",
    "submitted_at",
    "is_late",
    "ai_score",
    "ai_feedback",
    "ai_confidence",
    "ai_model",
    "final_score",
    "reviewed_by",
    "reviewed_at",
    "created_at",
    "graded_at",
    "media_file_ids",
    "media_message_ids",
    "transcript",
    "ai_provider",
    "attempts",
    "ai_retry_at",
    "ai_limit_charged",
    "ai_limit_day",
    "ai_total_attempts",
  ],
  point_events: [
    "id",
    "user_id",
    "kind",
    "points",
    "task_id",
    "submission_id",
    "note",
    "day",
    "created_at",
  ],
  bot_sessions: ["chat_id", "user_id", "state", "data", "updated_at"],
  processed_updates: [
    "update_id",
    "created_at",
    "status",
    "claimed_at",
    "attempts",
    "failed_at",
    "last_error",
  ],
  topics: ["id", "chat_id", "thread_id", "name", "type", "track", "last_seen", "announced"],
  bot_chats: ["chat_id", "title", "linked_at", "active", "migrated_from"],
  chat_members: ["chat_id", "user_id", "last_seen"],
  feedback: ["id", "user_id", "text", "status", "created_at"],
  invites: ["code", "role", "created_by", "expires_at", "used_by", "used_at", "created_at"],
  joint_study_sessions: [
    "id",
    "user_id",
    "partner_user_id",
    "partner_name",
    "chat_id",
    "message_id",
    "file_id",
    "file_unique_id",
    "platform",
    "duration_minutes",
    "participants",
    "participant_names",
    "status",
    "legibility",
    "confidence",
    "suspicious",
    "ai_note",
    "ai_provider",
    "ai_model",
    "points_awarded",
    "partner_points_awarded",
    "reviewed_by",
    "reviewed_at",
    "created_at",
  ],
  telegram_media_group_items: [
    "chat_id",
    "media_group_id",
    "message_id",
    "payload",
    "claimed_at",
    "created_at",
  ],
  bot_settings: ["key", "value", "updated_by", "updated_at"],
  message_templates: [
    "id",
    "key",
    "chat_id",
    "title",
    "body",
    "enabled",
    "send_time",
    "repeat_count",
    "repeat_interval_minutes",
    "updated_at",
  ],
  outbox: [
    "id",
    "chat_id",
    "thread_id",
    "kind",
    "payload",
    "status",
    "attempts",
    "scheduled_at",
    "next_attempt_at",
    "sent_at",
    "last_error",
    "dedupe_key",
    "locked_at",
    "claimed_by",
    "parse_mode",
    "reply_to_message_id",
    "reply_markup",
    "disable_notification",
  ],
  moderation_events: [
    "id",
    "chat_id",
    "message_id",
    "user_id",
    "group_id",
    "kind",
    "severity",
    "detail",
    "excerpt",
    "confidence",
    "signals",
    "status",
    "acted_by",
    "acted_at",
    "warning_sent_at",
    "teacher_notified_at",
    "created_at",
  ],
  worker_leases: ["name", "locked_until", "locked_by", "updated_at"],
  moderation_ai_usage: ["group_id", "day", "count", "updated_at"],
  ai_daily_usage: ["user_id", "day", "count", "updated_at"],
  ai_checks: [
    "id",
    "submission_id",
    "status",
    "model",
    "provider",
    "latency_ms",
    "tokens_in",
    "tokens_out",
    "cost_usd",
    "confidence",
    "created_at",
  ],
};

export interface MissingTable {
  table: string;
  /** Bo'sh bo'lsa jadvalning o'zi yo'q. */
  columns: string[];
}

const COLUMN_BLOCKLIST = new Set([
  "unique",
  "primary",
  "constraint",
  "check",
  "foreign",
  "exclude",
  "like",
]);

/**
 * SQL migration matnidan jadval → ustunlar xaritasini ajratadi.
 * Testda `REQUIRED_SCHEMA` har bir ustuni migrationlarda e'lon qilinganini
 * tekshirish uchun ishlatiladi (bu funksiya ataylab oddiy).
 */
export function parseDeclaredSchema(sql: string): Map<string, Set<string>> {
  const schema = new Map<string, Set<string>>();
  const add = (table: string, column: string) => {
    const key = table.toLowerCase();
    const set = schema.get(key) ?? new Set<string>();
    set.add(column.toLowerCase());
    schema.set(key, set);
  };

  const createTable = /create\s+table\s+if\s+not\s+exists\s+public\.(\w+)\s*\(([\s\S]*?)\n\);/gi;
  for (const match of sql.matchAll(createTable)) {
    const [, table, body] = match;
    for (const line of body.split("\n")) {
      const column = line.match(/^\s{2}([a-z_][a-z0-9_]*)\s+[a-z]/i);
      if (!column) continue;
      if (COLUMN_BLOCKLIST.has(column[1].toLowerCase())) continue;
      add(table, column[1]);
    }
  }

  const addColumn =
    /alter\s+table\s+(?:if\s+exists\s+)?public\.(\w+)\s+add\s+column\s+if\s+not\s+exists\s+(\w+)/gi;
  for (const match of sql.matchAll(addColumn)) {
    add(match[1], match[2]);
  }

  return schema;
}

/** `REQUIRED_SCHEMA` da bor, lekin migrationlarda e'lon qilinmagan ustunlar. */
export function schemaGaps(declared: Map<string, Set<string>>): string[] {
  const gaps: string[] = [];
  for (const [table, columns] of Object.entries(REQUIRED_SCHEMA)) {
    const known = declared.get(table.toLowerCase());
    if (!known) {
      gaps.push(`${table} (jadval)`);
      continue;
    }
    for (const column of columns) {
      if (!known.has(column.toLowerCase())) gaps.push(`${table}.${column}`);
    }
  }
  return gaps;
}

let cache: { at: number; missing: MissingTable[] } | null = null;
const CACHE_MS = 10 * 60_000;

/** Har bir jadval uchun `select <ustunlar> limit 0` yuboradi. */
export async function checkSchema(
  client: SupabaseClient,
  options: { force?: boolean } = {},
): Promise<MissingTable[]> {
  if (!options.force && cache && Date.now() - cache.at < CACHE_MS) return cache.missing;

  const missing: MissingTable[] = [];
  for (const [table, columns] of Object.entries(REQUIRED_SCHEMA)) {
    const probe = await client.from(table).select(columns.join(",")).limit(0);
    if (!probe.error) continue;

    // Javob "column ... does not exist" bo'lsa, qaysi ustunlar yetishmasligini aniqlaymiz.
    const lost: string[] = [];
    for (const column of columns) {
      const single = await client.from(table).select(column).limit(0);
      if (single.error) lost.push(column);
    }
    missing.push({ table, columns: lost.length === columns.length ? [] : lost });
  }

  cache = { at: Date.now(), missing };
  return missing;
}

/** Inson o'qiydigan xulosa: mos bo'lsa null. */
export function schemaMessage(missing: MissingTable[]): string | null {
  if (missing.length === 0) return null;
  const parts = missing.map((entry) =>
    entry.columns.length === 0
      ? `${entry.table} (jadval yo'q)`
      : `${entry.table}: ${entry.columns.join(", ")}`
  );
  return `Bazada yetishmayapti: ${parts.join(" · ")}. \`supabase db push\` ni ishga tushiring.`;
}

export function resetSchemaCache(): void {
  cache = null;
}
