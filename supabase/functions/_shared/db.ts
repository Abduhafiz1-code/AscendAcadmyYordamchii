// Supabase (PostgREST) qatlami. Edge Function service_role kaliti bilan ishlaydi.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { env, requireEnv } from "./env.ts";
import type {
  FeedbackRow,
  InviteRow,
  JointStudyRow,
  LeaderboardRow,
  Role,
  SettingsRow,
  SubmissionRow,
  SubmissionState,
  SubmissionStatus,
  TaskKind,
  ModerationEventRow,
  OutboxRow,
  ScheduledAnnouncementRow,
  TaskRow,
  TemplateRow,
  TgMessage,
  TopicRow,
  TopicType,
  UserRow,
  UserStatus,
} from "./types.ts";

interface ResultLike<T> {
  data: T | null;
  error: { message: string } | null;
}

function unwrapOne<T>(result: ResultLike<T>, label: string): T | null {
  if (result.error) throw new Error(`${label}: ${result.error.message}`);
  return result.data;
}

function unwrapMany<T>(result: ResultLike<T[]>, label: string): T[] {
  if (result.error) throw new Error(`${label}: ${result.error.message}`);
  return result.data ?? [];
}

function mustOne<T>(result: ResultLike<T>, label: string): T {
  const value = unwrapOne(result, label);
  if (!value) throw new Error(`${label}: yozuv yaratilmadi`);
  return value;
}

export type TaskPatch = Partial<
  Pick<
    TaskRow,
    | "title"
    | "prompt"
    | "answer_key"
    | "criteria"
    | "chat_id"
    | "thread_id"
    | "message_id"
    | "assigned_user_id"
    | "points_mode"
    | "fixed_points"
    | "attachment_file_id"
    | "attachment_type"
    | "due_at"
    | "allow_late"
    | "allow_resubmit"
    | "reminded_at"
    | "reported_at"
    | "status"
    | "created_by"
  >
>;

export type SubmissionPatch = Partial<
  Pick<
    SubmissionRow,
    | "status"
    | "state"
    | "submitted_at"
    | "is_late"
    | "ai_score"
    | "ai_feedback"
    | "ai_confidence"
    | "ai_model"
    | "ai_provider"
    | "transcript"
    | "attempts"
    | "ai_retry_at"
    | "ai_limit_charged"
    | "ai_limit_day"
    | "ai_total_attempts"
    | "final_score"
    | "reviewed_by"
    | "reviewed_at"
    | "graded_at"
  >
>;

export interface CreateTaskInput {
  kind: TaskKind;
  prompt: string;
  title?: string | null;
  answer_key?: string | null;
  criteria?: string | null;
  chat_id?: number | null;
  thread_id?: number | null;
  message_id?: number | null;
  assigned_user_id?: number | null;
  points_mode?: "graded" | "fixed";
  fixed_points?: number | null;
  attachment_file_id?: string | null;
  attachment_type?: string | null;
  due_at?: string | null;
  created_by?: number | null;
}

export type JointStudyPatch = Partial<
  Pick<
    JointStudyRow,
    | "partner_user_id"
    | "partner_name"
    | "platform"
    | "duration_minutes"
    | "participants"
    | "participant_names"
    | "status"
    | "legibility"
    | "confidence"
    | "suspicious"
    | "ai_note"
    | "ai_provider"
    | "ai_model"
    | "points_awarded"
    | "partner_points_awarded"
    | "reviewed_by"
    | "reviewed_at"
  >
>;

export interface CreateJointStudyInput {
  user_id: number;
  partner_user_id?: number | null;
  partner_name?: string | null;
  chat_id?: number | null;
  message_id?: number | null;
  file_id?: string | null;
  file_unique_id?: string | null;
  platform?: string | null;
  duration_minutes?: number | null;
  participants?: number | null;
  participant_names?: string[];
  status?: JointStudyRow["status"];
  legibility?: number | null;
  confidence?: number | null;
  suspicious?: boolean;
  ai_note?: string | null;
  ai_provider?: string | null;
  ai_model?: string | null;
}

export interface CreateSubmissionInput {
  task_id: number;
  user_id: number;
  chat_id?: number | null;
  thread_id?: number | null;
  message_id?: number | null;
  content_type: string;
  text_content?: string | null;
  file_id?: string | null;
  media_file_ids?: string[];
  media_message_ids?: number[];
  file_name?: string | null;
  status?: SubmissionStatus;
  state?: SubmissionState | null;
  submitted_at?: string | null;
  is_late?: boolean;
  final_score?: number | null;
  reviewed_by?: number | null;
  reviewed_at?: string | null;
  graded_at?: string | null;
  transcript?: string | null;
  ai_feedback?: string | null;
}

export interface PointEventInput {
  user_id: number;
  kind:
    | "task"
    | "self_study"
    | "bot_task"
    | "joint_study"
    | "penalty"
    | "adjustment"
    | "bonus";
  points: number;
  task_id?: number | null;
  submission_id?: number | null;
  note?: string | null;
  day?: string | null;
}

export class Db {
  readonly client: SupabaseClient;

  constructor(client?: SupabaseClient) {
    this.client = client ??
      createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { headers: { "x-application-name": "ascend-academy-bot" } },
      });
  }

  // ------------------------------------------------------------------ settings
  async getSettings(): Promise<SettingsRow> {
    return withSettingsCache(async () => {
      const existing = unwrapOne(
        await this.client.from("app_settings").select("*").eq("id", true).maybeSingle<
          SettingsRow
        >(),
        "app_settings",
      );
      if (existing) return normalizeSettings(existing);
      const created = mustOne(
        await this.client.from("app_settings").insert({ id: true }).select("*").single<
          SettingsRow
        >(),
        "app_settings insert",
      );
      return normalizeSettings(created);
    });
  }

  async updateSettings(patch: Record<string, unknown>): Promise<void> {
    invalidateSettingsCache();
    const { error } = await this.client
      .from("app_settings")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", true);
    if (error) throw new Error(`app_settings update: ${error.message}`);
  }

  // ------------------------------------------------------------ bot_settings / AI
  /** Bir necha bot_settings kalitini o'qish: key -> value. */
  async getBotSettings(
    keys: string[],
  ): Promise<Record<string, Record<string, unknown> | null>> {
    const { data, error } = await this.client.from("bot_settings")
      .select("key, value").in("key", keys);
    if (error) throw new Error(`bot_settings: ${error.message}`);
    const result: Record<string, Record<string, unknown> | null> = {};
    for (const row of (data ?? []) as { key: string; value: Record<string, unknown> | null }[]) {
      result[row.key] = row.value ?? null;
    }
    return result;
  }

  /** Kunlik AI limiti: atomik oshirish. Limit olingan kunni qaytaradi, aks holda null. */
  async consumeAiDailyLimit(userId: number, limit: number): Promise<string | null> {
    const { data, error } = await this.client.rpc("ai_daily_consume", {
      p_user_id: userId,
      p_limit: limit,
    });
    if (error) throw new Error(`ai_daily_consume: ${error.message}`);
    return data ? String(data) : null;
  }

  /** Kunlik AI limitini qaytarish (AI xato berib baho qaytmasa). */
  async refundAiDailyLimit(userId: number, day: string | null): Promise<boolean> {
    const { data, error } = await this.client.rpc("ai_daily_refund", {
      p_user_id: userId,
      p_day: day,
    });
    if (error) throw new Error(`ai_daily_refund: ${error.message}`);
    return Boolean(data);
  }

  /** Admin signali uchun atomik compare-and-set (kamida `minutes` daqiqa oraliq). */
  async claimAiAlert(key: string, minutes: number): Promise<boolean> {
    const { data, error } = await this.client.rpc("ai_alert_claim", {
      p_key: key,
      p_min_interval: `${Math.max(1, Math.trunc(minutes))} minutes`,
    });
    if (error) throw new Error(`ai_alert_claim: ${error.message}`);
    return Boolean(data);
  }

  /** AI holati ko'rinishi (oddiy 2 ustun) — admin/ustoz uchun. */
  async aiStatus(): Promise<{ status: string; last_checked_at: string | null } | null> {
    const { data, error } = await this.client.from("ai_status")
      .select("status, last_checked_at").maybeSingle();
    if (error) throw new Error(`ai_status: ${error.message}`);
    return (data as { status: string; last_checked_at: string | null } | null) ?? null;
  }

  // --------------------------------------------------------------- AI telemetriya
  async insertAiCheck(record: Record<string, unknown>): Promise<void> {
    const { error } = await this.client.from("ai_checks").insert(record);
    if (error) throw new Error(error.message);
  }

  async insertAiUsage(record: Record<string, unknown>): Promise<void> {
    const { error } = await this.client.from("ai_usage").insert(record);
    if (error) throw new Error(error.message);
  }

  async insertErrorLog(record: Record<string, unknown>): Promise<void> {
    const { error } = await this.client.from("error_logs").insert(record);
    if (error) throw new Error(error.message);
  }

  // ------------------------------------------------------------------- guruhlar
  /** Guruhni botga ulaydi. Har bir guruh o'z vazifalari va bo'limlari bilan mustaqil ishlaydi. */
  async linkChat(chatId: number, title: string | null): Promise<void> {
    const { error } = await this.client.from("bot_chats").upsert({
      chat_id: chatId,
      title,
      linked_at: new Date().toISOString(),
    }, { onConflict: "chat_id" });
    if (error) throw new Error(`bot_chats upsert: ${error.message}`);
  }

  /** Guruh botga ulanganmi va faolmi. Jadval bo'lmasa false (eski sozlama ishlayveradi). */
  async isLinkedChat(chatId: number): Promise<boolean> {
    try {
      const { data, error } = await this.client.from("bot_chats").select("chat_id,active")
        .eq("chat_id", chatId).maybeSingle<{ chat_id: number; active: boolean | null }>();
      if (error) throw new Error(error.message);
      return Boolean(data) && data?.active !== false;
    } catch (error) {
      console.error("bot_chats tekshirilmadi", error);
      return false;
    }
  }

  async chatTitle(chatId: number): Promise<string | null> {
    try {
      const { data, error } = await this.client.from("bot_chats").select("title")
        .eq("chat_id", chatId).maybeSingle<{ title: string | null }>();
      if (error) throw new Error(error.message);
      return data?.title ?? null;
    } catch (error) {
      console.error("guruh nomi o'qilmadi", error);
      return null;
    }
  }

  async linkedChats(): Promise<{ chat_id: number; title: string | null }[]> {
    try {
      const { data, error } = await this.client.from("bot_chats")
        .select("chat_id,title,active").eq("active", true).order("title", { ascending: true });
      if (error) throw new Error(error.message);
      return (data ?? []) as { chat_id: number; title: string | null }[];
    } catch (error) {
      console.error("ulangan guruhlar o'qilmadi", error);
      return [];
    }
  }

  /** Bot guruhdan chiqarildi — guruh nofaol bo'ladi, xato bermaydi. */
  async deactivateChat(chatId: number): Promise<void> {
    try {
      const { error } = await this.client.from("bot_chats")
        .update({ active: false }).eq("chat_id", chatId);
      if (error) throw new Error(error.message);
    } catch (error) {
      console.error("guruh nofaol qilinmadi", chatId, error);
    }
  }

  /**
   * Guruh superguruhga aylandi: eski chat_id hamma joyda yangisiga almashtiriladi.
   * Aks holda eski guruh ma'lumotlari (vazifalar, bo'limlar) yo'qoladi.
   */
  async migrateChat(oldId: number, newId: number, title: string | null): Promise<void> {
    if (oldId === newId) return;
    await this.client.from("bot_chats").upsert(
      { chat_id: newId, title, linked_at: new Date().toISOString(), active: true },
      { onConflict: "chat_id" },
    );
    await this.client.from("bot_chats").delete().eq("chat_id", oldId);
    for (const table of ["tasks", "submissions", "topics", "outbox", "moderation_events"]) {
      const { error } = await this.client.from(table).update({ chat_id: newId })
        .eq("chat_id", oldId);
      if (error) console.error(`chat migratsiyasi (${table})`, error.message);
    }
    const { error } = await this.client.from("app_settings")
      .update({ group_chat_id: newId }).eq("group_chat_id", oldId);
    if (error) console.error("chat migratsiyasi (app_settings)", error.message);
    invalidateSettingsCache();
  }

  /** Guruhda ko'rilgan foydalanuvchi (ro'yxatlar guruh bo'yicha ajratiladi). */
  async touchMember(chatId: number, userId: number): Promise<void> {
    try {
      const { error } = await this.client.from("chat_members").upsert({
        chat_id: chatId,
        user_id: userId,
        last_seen: new Date().toISOString(),
      }, { onConflict: "chat_id,user_id" });
      if (error) throw new Error(error.message);
    } catch (error) {
      console.error("chat_members yozilmadi", error);
    }
  }

  async membersOfChat(chatId: number): Promise<UserRow[]> {
    try {
      const { data, error } = await this.client.from("chat_members")
        .select("user_id, users(*)").eq("chat_id", chatId).limit(500);
      if (error) throw new Error(error.message);
      const rows = (data ?? []) as unknown as { users: UserRow | UserRow[] | null }[];
      return rows
        .map((row) => (Array.isArray(row.users) ? row.users[0] ?? null : row.users))
        .filter((row): row is UserRow => Boolean(row));
    } catch (error) {
      console.error("chat_members o'qilmadi", error);
      return [];
    }
  }

  // ------------------------------------------------- guruh / admin-o'quvchi
  /** Guruhdagi admin_student a'zolari user_id to'plami. */
  async adminStudentIds(chatId: number): Promise<Set<number>> {
    try {
      const { data: group } = await this.client.from("groups").select("id")
        .eq("chat_id", chatId).maybeSingle<{ id: number }>();
      if (!group) return new Set();
      const { data, error } = await this.client.from("group_members").select("user_id")
        .eq("group_id", group.id).eq("role", "admin_student");
      if (error) throw new Error(error.message);
      return new Set((data ?? []).map((row: { user_id: number }) => Number(row.user_id)));
    } catch (error) {
      console.error("admin_student ro'yxati o'qilmadi", error);
      return new Set();
    }
  }

  /** `chatId` guruhining ustozi `userId` mi (group_members.role = 'teacher'). */
  async isGroupTeacher(chatId: number, userId: number): Promise<boolean> {
    try {
      const { data: group } = await this.client.from("groups").select("id")
        .eq("chat_id", chatId).maybeSingle<{ id: number }>();
      if (!group) return false;
      const { data, error } = await this.client.from("group_members").select("user_id")
        .eq("group_id", group.id).eq("user_id", userId).eq("role", "teacher")
        .maybeSingle<{ user_id: number }>();
      if (error) throw new Error(error.message);
      return Boolean(data);
    } catch (error) {
      console.error("guruh ustozi tekshirilmadi", error);
      return false;
    }
  }

  /**
   * Admin guruhda o'quvchi sifatida: group_members(admin_student) qo'shadi
   * (mavjud a'zolikni o'zgartirmaydi) va users.group_name ni guruh nomiga sinxronlaydi.
   */
  async ensureAdminStudent(
    chatId: number,
    userId: number,
    groupTitle: string | null,
  ): Promise<void> {
    try {
      let group: { id: number; title: string } | null = null;
      const current = await this.client.from("groups").select("id, title")
        .eq("chat_id", chatId).maybeSingle<{ id: number; title: string }>();
      if (current.error) throw new Error(current.error.message);
      group = current.data;
      if (!group) {
        const title = (groupTitle ?? "").trim() || `Guruh ${chatId}`;
        const created = await this.client.from("groups")
          .insert({ chat_id: chatId, title, active: true })
          .select("id, title").single<{ id: number; title: string }>();
        if (created.error) throw new Error(created.error.message);
        group = created.data;
      }
      const member = await this.client.from("group_members").upsert(
        { group_id: group.id, user_id: userId, role: "admin_student" },
        { onConflict: "group_id,user_id", ignoreDuplicates: true },
      );
      if (member.error) throw new Error(member.error.message);
      const title = group.title ?? groupTitle;
      if (title) {
        const sync = await this.client.from("users")
          .update({ group_name: title, updated_at: new Date().toISOString() }).eq("id", userId);
        if (sync.error) throw new Error(sync.error.message);
      }
    } catch (error) {
      console.error("admin_student a'zoligi yozilmadi", error);
    }
  }

  async addMediaGroupMessage(message: TgMessage): Promise<void> {
    const mediaGroupId = message.media_group_id;
    if (!mediaGroupId) return;
    const expired = new Date(Date.now() - 14 * 86_400_000).toISOString();
    const cleanup = await this.client.from("telegram_media_group_items").delete().lt(
      "created_at",
      expired,
    );
    if (cleanup.error) throw new Error(`media group cleanup: ${cleanup.error.message}`);
    const { error } = await this.client.from("telegram_media_group_items").upsert({
      chat_id: message.chat.id,
      media_group_id: mediaGroupId,
      message_id: message.message_id,
      payload: message,
    }, { onConflict: "chat_id,media_group_id,message_id", ignoreDuplicates: true });
    if (error) throw new Error(`media group insert: ${error.message}`);
  }

  /** Albom xabarlarining hammasini bitta workerga atomar tarzda topshiradi. */
  async claimMediaGroup(chatId: number, mediaGroupId: string): Promise<TgMessage[]> {
    const { data, error } = await this.client.from("telegram_media_group_items")
      .update({ claimed_at: new Date().toISOString() })
      .eq("chat_id", chatId).eq("media_group_id", mediaGroupId).is("claimed_at", null)
      .select("payload");
    if (error) throw new Error(`media group claim: ${error.message}`);
    return (data ?? []).map((row: { payload: TgMessage }) => row.payload)
      .sort((a, b) => a.message_id - b.message_id);
  }

  // --------------------------------------------------------------------- users
  async userByTg(tgId: number): Promise<UserRow | null> {
    return unwrapOne(
      await this.client.from("users").select("*").eq("tg_id", tgId).maybeSingle<UserRow>(),
      "users by tg",
    );
  }

  async userById(id: number): Promise<UserRow | null> {
    return unwrapOne(
      await this.client.from("users").select("*").eq("id", id).maybeSingle<UserRow>(),
      "users by id",
    );
  }

  async userByThread(threadId: number): Promise<UserRow | null> {
    return unwrapOne(
      await this.client.from("users").select("*").eq("topic_thread_id", threadId)
        .maybeSingle<UserRow>(),
      "users by thread",
    );
  }

  async userByUsername(username: string): Promise<UserRow | null> {
    return unwrapOne(
      await this.client.from("users").select("*").eq("username", username.replace(/^@/, ""))
        .maybeSingle<UserRow>(),
      "users by username",
    );
  }

  async createUser(input: {
    tg_id: number;
    full_name: string | null;
    username: string | null;
    group_name?: string | null;
    role?: Role;
    status?: UserStatus;
    approved_at?: string | null;
    dm_open?: boolean;
  }): Promise<UserRow> {
    return mustOne(
      await this.client.from("users").insert(input).select("*").single<UserRow>(),
      "users insert",
    );
  }

  async updateUser(id: number, patch: Partial<UserRow>): Promise<UserRow> {
    return mustOne(
      await this.client.from("users").update({ ...patch, updated_at: new Date().toISOString() })
        .eq("id", id).select("*").single<UserRow>(),
      "users update",
    );
  }

  async pendingUsers(): Promise<UserRow[]> {
    return unwrapMany(
      await this.client.from("users").select("*").eq("status", "pending")
        .order("created_at", { ascending: true }).limit(50),
      "pending users",
    ) as UserRow[];
  }

  async activeStudents(groupName: string | null = null): Promise<UserRow[]> {
    let query = this.client.from("users").select("*").eq("role", "student").eq("status", "active");
    if (groupName) query = query.eq("group_name", groupName);
    return unwrapMany(
      await query.order("full_name", { ascending: true }),
      "active students",
    ) as UserRow[];
  }

  async staff(): Promise<UserRow[]> {
    return unwrapMany(
      await this.client.from("users").select("*").in("role", ["admin", "teacher"])
        .eq("status", "active"),
      "staff",
    ) as UserRow[];
  }

  // -------------------------------------------------------------------- topics
  async topicByThread(chatId: number, threadId: number): Promise<TopicRow | null> {
    return unwrapOne(
      await this.client.from("topics").select("*").eq("chat_id", chatId)
        .eq("thread_id", threadId).maybeSingle<TopicRow>(),
      "topic by thread",
    );
  }

  async topicById(id: number): Promise<TopicRow | null> {
    return unwrapOne(
      await this.client.from("topics").select("*").eq("id", id).maybeSingle<TopicRow>(),
      "topic by id",
    );
  }

  /** Bo'limni yozib qo'yadi/yangilaydi. Yangi bo'lim `ignore` bo'lib qo'shiladi (keyin tur taxmin qilinadi). */
  async upsertTopic(
    chatId: number,
    threadId: number,
    name?: string | null,
  ): Promise<TopicRow> {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      thread_id: threadId,
      last_seen: new Date().toISOString(),
    };
    if (name) payload.name = name;
    return mustOne(
      await this.client.from("topics").upsert(payload, { onConflict: "chat_id,thread_id" })
        .select("*").single<TopicRow>(),
      "topics upsert",
    );
  }

  async updateTopic(
    id: number,
    patch: { type?: TopicType; track?: string | null; name?: string | null; announced?: boolean },
  ): Promise<void> {
    const { error } = await this.client.from("topics")
      .update({ ...patch, last_seen: new Date().toISOString() }).eq("id", id);
    if (error) throw new Error(`topics update: ${error.message}`);
  }

  /**
   * Bo'limni "e'lon qilingan" deb belgilaydi. Faqat birinchi chaqiruvchiga true qaytaradi
   * (parallel update'lar ustozlarga ikki marta xabar yubormasligi uchun).
   */
  async claimTopicAnnounce(id: number): Promise<boolean> {
    const { data, error } = await this.client.from("topics")
      .update({ announced: true }).eq("id", id).eq("announced", false).select("id");
    if (error) throw new Error(`topics announce: ${error.message}`);
    return (data?.length ?? 0) > 0;
  }

  async topicsOfChat(chatId: number): Promise<TopicRow[]> {
    return unwrapMany(
      await this.client.from("topics").select("*").eq("chat_id", chatId)
        .order("thread_id", { ascending: true }).limit(200),
      "topics of chat",
    ) as TopicRow[];
  }

  async announceTopics(chatId: number): Promise<TopicRow[]> {
    return unwrapMany(
      await this.client.from("topics").select("*").eq("chat_id", chatId).eq("type", "announce"),
      "announce topics",
    ) as TopicRow[];
  }

  // ----------------------------------------------------------------- feedback
  async createFeedback(userId: number | null, text: string): Promise<FeedbackRow> {
    return mustOne(
      await this.client.from("feedback").insert({ user_id: userId, text }).select("*")
        .single<FeedbackRow>(),
      "feedback insert",
    );
  }

  async recentFeedback(limit = 10): Promise<(FeedbackRow & { author: string | null })[]> {
    const rows = unwrapMany(
      await this.client.from("feedback").select("*, users(full_name, username)")
        .order("created_at", { ascending: false }).limit(limit),
      "feedback list",
    ) as (FeedbackRow & { users?: { full_name: string | null; username: string | null } | null })[];
    return rows.map((row) => ({
      ...row,
      author: row.users?.full_name ?? row.users?.username ?? null,
    }));
  }

  async newFeedbackCount(): Promise<number> {
    const { count, error } = await this.client.from("feedback")
      .select("id", { count: "exact", head: true }).eq("status", "new");
    if (error) throw new Error(`feedback count: ${error.message}`);
    return count ?? 0;
  }

  // ------------------------------------------------------------------- invites
  async createInvite(
    input: { code: string; role: Role; createdBy: number | null; days?: number },
  ): Promise<void> {
    const expires = new Date(Date.now() + (input.days ?? 2) * 86_400_000).toISOString();
    const { error } = await this.client.from("invites").insert({
      code: input.code,
      role: input.role,
      created_by: input.createdBy,
      expires_at: expires,
    });
    if (error) throw new Error(`invites insert: ${error.message}`);
  }

  /** Bir martalik taklif havolasini tekshiradi va ishlatilgan deb belgilaydi. */
  async redeemInvite(code: string, tgId: number): Promise<InviteRow | null> {
    const row = unwrapOne(
      await this.client.from("invites").select("*").eq("code", code).maybeSingle<InviteRow>(),
      "invite",
    );
    if (!row || row.used_at) return null;
    if (new Date(row.expires_at).getTime() < Date.now()) return null;
    const { error } = await this.client.from("invites").update({
      used_by: tgId,
      used_at: new Date().toISOString(),
    }).eq("code", code).is("used_at", null);
    if (error) throw new Error(`invites update: ${error.message}`);
    return row;
  }

  /** Botda umuman admin bormi — birinchi adminni aniqlash uchun. */
  async hasAdmin(): Promise<boolean> {
    const { count, error } = await this.client.from("users")
      .select("id", { count: "exact", head: true }).eq("role", "admin");
    if (error) throw new Error(`admin check: ${error.message}`);
    return (count ?? 0) > 0;
  }

  async hasOtherAdmin(userId: number): Promise<boolean> {
    const { count, error } = await this.client.from("users")
      .select("id", { count: "exact", head: true }).eq("role", "admin").neq("id", userId);
    if (error) throw new Error(`admin check: ${error.message}`);
    return (count ?? 0) > 0;
  }

  async findStudent(query: string): Promise<UserRow | null> {
    const needle = query.trim();
    if (!needle) return null;
    if (/^-?\d{5,}$/.test(needle)) {
      const byTg = await this.userByTg(Number(needle));
      if (byTg) return byTg;
    }
    const rows = unwrapMany(
      await this.client.from("users").select("*").eq("role", "student")
        .ilike("full_name", `%${needle}%`).limit(1),
      "find student",
    ) as UserRow[];
    return rows[0] ?? null;
  }

  /** Yangi o'quvchi uchun forum mavzusi nomi: "Ali Valiyev". */
  async createTopicForUser(user: UserRow, threadId: number): Promise<void> {
    await this.updateUser(user.id, { topic_thread_id: threadId });
  }

  // --------------------------------------------------------------------- tasks
  async createTask(input: CreateTaskInput): Promise<TaskRow> {
    return mustOne(
      await this.client.from("tasks").insert(input).select("*").single<TaskRow>(),
      "tasks insert",
    );
  }

  async taskById(id: number): Promise<TaskRow | null> {
    return unwrapOne(
      await this.client.from("tasks").select("*").eq("id", id).maybeSingle<TaskRow>(),
      "tasks by id",
    );
  }

  async taskByMessage(chatId: number, messageId: number): Promise<TaskRow | null> {
    return unwrapOne(
      await this.client.from("tasks").select("*").eq("chat_id", chatId)
        .eq("message_id", messageId).maybeSingle<TaskRow>(),
      "tasks by message",
    );
  }

  async updateTask(id: number, patch: TaskPatch): Promise<void> {
    const { error } = await this.client.from("tasks").update(patch).eq("id", id);
    if (error) throw new Error(`tasks update: ${error.message}`);
  }

  /**
   * O'quvchi javob berishi mumkin bo'lgan eng so'nggi vazifa:
   * shaxsiy → umumiy → bot → self study. Ball olgan vazifalar qaytarilmaydi.
   */
  async answerableTask(
    userId: number,
    kinds: TaskKind[] = ["personal", "class", "bot", "self_study"],
  ): Promise<TaskRow | null> {
    const rows = unwrapMany(
      await this.client.from("tasks").select("*").eq("status", "active")
        .in("kind", kinds)
        .or(`assigned_user_id.is.null,assigned_user_id.eq.${userId}`)
        .order("created_at", { ascending: false }).limit(25),
      "answerable tasks",
    ) as TaskRow[];

    const candidates = rows.filter((task) =>
      task.kind !== "personal" && task.kind !== "bot" ? true : task.assigned_user_id === userId
    );
    if (candidates.length === 0) return null;

    const scored = await this.scoredTaskIds(
      userId,
      candidates.map((task) => task.id),
    );
    const rank: Record<string, number> = { personal: 0, class: 1, bot: 2, self_study: 3 };
    const open = candidates
      .filter((task) => !scored.has(task.id))
      .sort((a, b) => {
        const byKind = (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9);
        if (byKind !== 0) return byKind;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });
    return open[0] ?? null;
  }

  /** Shu guruhdagi o'quvchiga ochiq barcha vazifalar (bo'limlar aralashib ketmasligi uchun chat bilan cheklanadi). */
  async answerableTasksInChat(userId: number, chatId: number): Promise<TaskRow[]> {
    const rows = unwrapMany(
      await this.client.from("tasks").select("*").eq("status", "active").eq("chat_id", chatId)
        .in("kind", ["personal", "class", "self_study", "bot"])
        .or(`assigned_user_id.is.null,assigned_user_id.eq.${userId}`)
        .order("created_at", { ascending: false }).limit(50),
      "answerable tasks in chat",
    ) as TaskRow[];
    const candidates = rows.filter((task) =>
      task.kind !== "personal" && task.kind !== "bot" || task.assigned_user_id === userId
    );
    const scored = await this.scoredTaskIds(userId, candidates.map((task) => task.id));
    return candidates.filter((task) => !scored.has(task.id));
  }

  /**
   * Shu bo'limdagi (thread) eng so'nggi faol vazifa. Boshqa bo'limdagi vazifalar bilan aralashmaydi:
   * Writing dagi javob Speaking vazifasiga ketmaydi. Eski vazifaga javob berish uchun
   * o'quvchi o'sha vazifa xabariga reply qiladi.
   */
  async latestTaskInThread(
    chatId: number,
    threadId: number | null,
    kinds: TaskKind[] = ["class", "self_study"],
  ): Promise<TaskRow | null> {
    let query = this.client.from("tasks").select("*").eq("status", "active")
      .in("kind", kinds).eq("chat_id", chatId);
    query = threadId === null ? query.is("thread_id", null) : query.eq("thread_id", threadId);
    const rows = unwrapMany(
      await query.order("created_at", { ascending: false }).limit(1),
      "latest task in thread",
    ) as TaskRow[];
    return rows[0] ?? null;
  }

  /**
   * Bo'limdagi eng so'nggi vazifa — holatidan qat'i nazar.
   * O'quvchi kech javob yuborganda "muddat o'tdi" deb tushuntirish uchun.
   */
  async lastTaskInThreadAnyStatus(
    chatId: number,
    threadId: number | null,
  ): Promise<TaskRow | null> {
    let query = this.client.from("tasks").select("*").eq("chat_id", chatId)
      .neq("status", "deleted");
    query = threadId === null ? query.is("thread_id", null) : query.eq("thread_id", threadId);
    const rows = unwrapMany(
      await query.order("created_at", { ascending: false }).limit(1),
      "last task in thread",
    ) as TaskRow[];
    return rows[0] ?? null;
  }

  async pointsByTask(userId: number, taskIds: number[]): Promise<Map<number, number>> {
    if (taskIds.length === 0) return new Map();
    const rows = unwrapMany(
      await this.client.from("point_events").select("task_id, points").eq("user_id", userId)
        .in("task_id", taskIds),
      "task points",
    ) as { task_id: number | null; points: number }[];
    return new Map(rows.map((row) => [Number(row.task_id), Number(row.points)]));
  }

  async scoredTaskIds(userId: number, taskIds: number[]): Promise<Set<number>> {
    if (taskIds.length === 0) return new Set();
    const rows = unwrapMany(
      await this.client.from("point_events").select("task_id").eq("user_id", userId)
        .in("task_id", taskIds),
      "scored tasks",
    ) as { task_id: number | null }[];
    return new Set(rows.map((row) => Number(row.task_id)).filter((id) => id > 0));
  }

  async recentPrompts(limit = 8): Promise<string[]> {
    const rows = unwrapMany(
      await this.client.from("tasks").select("prompt").eq("status", "active")
        .order("created_at", { ascending: false }).limit(limit),
      "recent prompts",
    ) as { prompt: string }[];
    return rows.map((row) => row.prompt);
  }

  async activeTasks(limit = 20): Promise<TaskRow[]> {
    return unwrapMany(
      await this.client.from("tasks").select("*").eq("status", "active")
        .order("created_at", { ascending: false }).limit(limit),
      "active tasks",
    ) as TaskRow[];
  }

  /** Joriy guruhdagi faol vazifalar (guruh buyruqlari uchun). */
  async activeTasksInChat(chatId: number, limit = 10): Promise<TaskRow[]> {
    return unwrapMany(
      await this.client.from("tasks").select("*").eq("status", "active").eq("chat_id", chatId)
        .order("created_at", { ascending: false }).limit(limit),
      "active tasks in chat",
    ) as TaskRow[];
  }

  async activeTaskCount(): Promise<number> {
    const { count, error } = await this.client.from("tasks")
      .select("id", { count: "exact", head: true }).eq("status", "active");
    if (error) throw new Error(`active tasks count: ${error.message}`);
    return count ?? 0;
  }

  async activeTasksForStudent(user: UserRow): Promise<TaskRow[]> {
    return unwrapMany(
      await this.client.from("tasks").select("*").eq("status", "active")
        .in("kind", ["personal", "class", "self_study", "bot"])
        .or(`assigned_user_id.is.null,assigned_user_id.eq.${user.id}`)
        .order("created_at", { ascending: false }).limit(30),
      "student active tasks",
    ) as TaskRow[];
  }

  async tasksDueBefore(now: Date): Promise<TaskRow[]> {
    return unwrapMany(
      await this.client.from("tasks").select("*").eq("status", "active")
        .not("due_at", "is", null).lt("due_at", now.toISOString())
        .limit(100),
      "due tasks",
    ) as TaskRow[];
  }

  async tasksDueBetween(from: Date, to: Date): Promise<TaskRow[]> {
    return unwrapMany(
      await this.client.from("tasks").select("*").eq("status", "active")
        .not("due_at", "is", null).gte("due_at", from.toISOString())
        .lt("due_at", to.toISOString()).is("reminded_at", null)
        .limit(100),
      "tasks due soon",
    ) as TaskRow[];
  }

  // --------------------------------------------------------------- submissions
  async createSubmission(input: CreateSubmissionInput): Promise<SubmissionRow> {
    return mustOne(
      await this.client.from("submissions").insert(input).select("*").single<SubmissionRow>(),
      "submissions insert",
    );
  }

  async submissionById(id: number): Promise<SubmissionRow | null> {
    return unwrapOne(
      await this.client.from("submissions").select("*").eq("id", id)
        .maybeSingle<SubmissionRow>(),
      "submission by id",
    );
  }

  async submissionByMessage(chatId: number, messageId: number): Promise<SubmissionRow | null> {
    return unwrapOne(
      await this.client.from("submissions").select("*").eq("chat_id", chatId)
        .eq("message_id", messageId).maybeSingle<SubmissionRow>(),
      "submission by message",
    );
  }

  async updateSubmission(id: number, patch: SubmissionPatch): Promise<void> {
    const { error } = await this.client.from("submissions").update(patch).eq("id", id);
    if (error) throw new Error(`submissions update: ${error.message}`);
  }

  /** Vazifa + o'quvchi bo'yicha javoblar (yangi birinchi). */
  async submissionsForTaskUser(taskId: number, userId: number): Promise<SubmissionRow[]> {
    return unwrapMany(
      await this.client.from("submissions").select("*").eq("task_id", taskId)
        .eq("user_id", userId).order("created_at", { ascending: false }).limit(20),
      "submissions for task user",
    ) as SubmissionRow[];
  }

  /** O'quvchi shu vazifadan uzrli (ozod qilingan) mi. */
  async isExcused(taskId: number, userId: number): Promise<boolean> {
    const { count, error } = await this.client.from("submissions")
      .select("id", { count: "exact", head: true })
      .eq("task_id", taskId).eq("user_id", userId).eq("state", "uzrli");
    if (error) throw new Error(`excused check: ${error.message}`);
    return (count ?? 0) > 0;
  }

  /** Vazifa + o'quvchi uchun ball yozuvi (qaysi submission ga bog'langanligi bilan). */
  async pointEventForTaskUser(
    userId: number,
    taskId: number,
  ): Promise<{ id: number; points: number; submission_id: number | null } | null> {
    return unwrapOne(
      await this.client.from("point_events").select("id, points, submission_id")
        .eq("user_id", userId).eq("task_id", taskId)
        .maybeSingle<{ id: number; points: number; submission_id: number | null }>(),
      "point event for task user",
    );
  }

  /** audit_log ga yozish (service_role). Xatolar ish oqimini to'xtatmaydi. */
  async writeAudit(input: {
    actor_user_id?: number | null;
    actor_role?: string | null;
    action: string;
    entity?: string | null;
    entity_id?: string | null;
    detail?: Record<string, unknown>;
  }): Promise<void> {
    try {
      const { error } = await this.client.from("audit_log").insert({
        actor_user_id: input.actor_user_id ?? null,
        actor_role: input.actor_role ?? null,
        action: input.action.slice(0, 120),
        entity: input.entity ?? null,
        entity_id: input.entity_id ?? null,
        detail: input.detail ?? {},
      });
      if (error) throw new Error(error.message);
    } catch (error) {
      console.error("audit_log yozilmadi", error);
    }
  }

  /** Worker uchun: qaytarilgan (qayta topshirishga ochiq) javoblar. */
  async returnedSubmissions(limit = 200): Promise<SubmissionRow[]> {
    return unwrapMany(
      await this.client.from("submissions").select("*").eq("state", "qaytarildi")
        .order("created_at", { ascending: true }).limit(limit),
      "returned submissions",
    ) as SubmissionRow[];
  }

  /** Shu vazifaga javob yuborgan o'quvchilar (muddat hisoboti uchun). */
  async submittedUserIds(taskId: number): Promise<Set<number>> {
    const rows = unwrapMany(
      await this.client.from("submissions").select("user_id").eq("task_id", taskId)
        .neq("status", "missed"),
      "task submitters",
    ) as { user_id: number }[];
    return new Set(rows.map((row) => Number(row.user_id)));
  }

  /** Bugun shu guruhda o'quvchi boshlagan ixtiyoriy vazifalar soni (kunlik limit). */
  async optionalTasksSince(userId: number, chatId: number, since: Date): Promise<number> {
    const { count, error } = await this.client.from("tasks")
      .select("id", { count: "exact", head: true })
      .eq("kind", "optional").eq("chat_id", chatId).eq("assigned_user_id", userId)
      .gte("created_at", since.toISOString());
    if (error) throw new Error(`optional tasks count: ${error.message}`);
    return count ?? 0;
  }

  async hasMissedSubmission(taskId: number, userId: number): Promise<boolean> {
    const { count, error } = await this.client.from("submissions")
      .select("id", { count: "exact", head: true })
      .eq("task_id", taskId).eq("user_id", userId).eq("status", "missed");
    if (error) throw new Error(`missed check: ${error.message}`);
    return (count ?? 0) > 0;
  }

  /** O'quvchi shu vazifaga javob yuborganmi (eslatmani takrorlamaslik uchun). */
  async hasSubmitted(taskId: number, userId: number): Promise<boolean> {
    const { count, error } = await this.client.from("submissions")
      .select("id", { count: "exact", head: true })
      .eq("task_id", taskId).eq("user_id", userId).neq("status", "missed");
    if (error) throw new Error(`submitted check: ${error.message}`);
    return (count ?? 0) > 0;
  }

  async attemptsFor(taskId: number, userId: number): Promise<number> {
    const { count, error } = await this.client.from("submissions")
      .select("id", { count: "exact", head: true })
      .eq("task_id", taskId).eq("user_id", userId);
    if (error) throw new Error(`attempts: ${error.message}`);
    return count ?? 0;
  }

  async manualQueue(limit = 10): Promise<SubmissionRow[]> {
    return unwrapMany(
      await this.client.from("submissions").select("*").in("status", ["manual", "pending"])
        .order("created_at", { ascending: true }).limit(limit),
      "manual queue",
    ) as SubmissionRow[];
  }

  /** Shu guruhda ustoz tekshirishini kutayotgan javoblar. */
  async manualQueueInChat(chatId: number, limit = 6): Promise<SubmissionRow[]> {
    return unwrapMany(
      await this.client.from("submissions").select("*").eq("chat_id", chatId)
        .in("status", ["manual", "pending"])
        .order("created_at", { ascending: true }).limit(limit),
      "manual queue in chat",
    ) as SubmissionRow[];
  }

  async userSubmissions(userId: number, limit = 8): Promise<SubmissionRow[]> {
    return unwrapMany(
      await this.client.from("submissions").select("*").eq("user_id", userId)
        .order("created_at", { ascending: false }).limit(limit),
      "user submissions",
    ) as SubmissionRow[];
  }

  async daySubmissions(from: Date, to: Date): Promise<{ user_id: number; task_id: number }[]> {
    const rows = unwrapMany(
      await this.client.from("submissions").select("user_id, task_id, state")
        .neq("status", "rejected")
        .gte("created_at", from.toISOString()).lt("created_at", to.toISOString()),
      "day submissions",
    ) as { user_id: number; task_id: number; state?: string | null }[];
    // Uzrli yozuv "topshirilgan" hisoblanmaydi.
    return rows.filter((row) => row.state !== "uzrli").map(({ user_id, task_id }) => ({ user_id, task_id }));
  }

  /** Guruh bo'yicha qisqa statistika: faol vazifalar, bugungi topshiriqlar, navbat. */
  async chatStats(
    chatId: number,
    since: Date,
  ): Promise<{ activeTasks: number; todaySubmissions: number; queue: number }> {
    const [tasks, today, queue] = await Promise.all([
      this.client.from("tasks").select("id", { count: "exact", head: true })
        .eq("status", "active").eq("chat_id", chatId),
      this.client.from("submissions").select("id", { count: "exact", head: true })
        .eq("chat_id", chatId).gte("created_at", since.toISOString()),
      this.client.from("submissions").select("id", { count: "exact", head: true })
        .eq("chat_id", chatId).in("status", ["manual", "pending"]),
    ]);
    for (const result of [tasks, today, queue]) {
      if (result.error) throw new Error(`chat stats: ${result.error.message}`);
    }
    return {
      activeTasks: tasks.count ?? 0,
      todaySubmissions: today.count ?? 0,
      queue: queue.count ?? 0,
    };
  }

  // ------------------------------------------------------------- joint study
  async createJointStudy(input: CreateJointStudyInput): Promise<JointStudyRow> {
    return mustOne(
      await this.client.from("joint_study_sessions").insert(input).select("*")
        .single<JointStudyRow>(),
      "joint study insert",
    );
  }

  async jointStudyById(id: number): Promise<JointStudyRow | null> {
    return unwrapOne(
      await this.client.from("joint_study_sessions").select("*").eq("id", id)
        .maybeSingle<JointStudyRow>(),
      "joint study by id",
    );
  }

  /** Bir skrinshot qayta ishlatilmasligi uchun `file_unique_id` bo'yicha qidiruv. */
  async jointStudyByFileUnique(fileUniqueId: string): Promise<JointStudyRow | null> {
    return unwrapOne(
      await this.client.from("joint_study_sessions").select("*").eq("file_unique_id", fileUniqueId)
        .maybeSingle<JointStudyRow>(),
      "joint study by file",
    );
  }

  async updateJointStudy(id: number, patch: JointStudyPatch): Promise<void> {
    const { error } = await this.client.from("joint_study_sessions").update(patch).eq("id", id);
    if (error) throw new Error(`joint study update: ${error.message}`);
  }

  async jointStudiesForUser(userId: number, limit = 6): Promise<JointStudyRow[]> {
    return unwrapMany(
      await this.client.from("joint_study_sessions").select("*").eq("user_id", userId)
        .order("created_at", { ascending: false }).limit(limit),
      "joint studies for user",
    ) as JointStudyRow[];
  }

  /** Oxirgi 24 soatdagi urinishlar soni (kunlik limit uchun). */
  async jointStudyCountSince(userId: number, since: Date): Promise<number> {
    const { count, error } = await this.client.from("joint_study_sessions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId).gte("created_at", since.toISOString());
    if (error) throw new Error(`joint study count: ${error.message}`);
    return count ?? 0;
  }

  async pendingJointStudies(limit = 6): Promise<JointStudyRow[]> {
    return unwrapMany(
      await this.client.from("joint_study_sessions").select("*").in("status", ["manual", "pending"])
        .order("created_at", { ascending: true }).limit(limit),
      "pending joint studies",
    ) as JointStudyRow[];
  }

  async recentJointStudies(since: Date | null, limit = 8): Promise<JointStudyRow[]> {
    let query = this.client.from("joint_study_sessions").select("*");
    if (since) query = query.gte("created_at", since.toISOString());
    return unwrapMany(
      await query.order("created_at", { ascending: false }).limit(limit),
      "recent joint studies",
    ) as JointStudyRow[];
  }

  /** Tasdiqlangan darslar bo'yicha qisqa statistika (daqiqa va o'quvchilar). */
  async jointStudyStats(
    since: Date,
  ): Promise<{ sessions: number; minutes: number; students: number }> {
    const rows = unwrapMany(
      await this.client.from("joint_study_sessions")
        .select("user_id, partner_user_id, duration_minutes")
        .eq("status", "verified").gte("created_at", since.toISOString()),
      "joint study stats",
    ) as { user_id: number; partner_user_id: number | null; duration_minutes: number | null }[];
    const students = new Set<number>();
    let minutes = 0;
    for (const row of rows) {
      minutes += Number(row.duration_minutes ?? 0);
      students.add(Number(row.user_id));
      if (row.partner_user_id) students.add(Number(row.partner_user_id));
    }
    return { sessions: rows.length, minutes, students: students.size };
  }

  // -------------------------------------------------------------------- points
  async upsertPointEvent(input: PointEventInput): Promise<void> {
    if (input.task_id) {
      const { error } = await this.client.from("point_events")
        .upsert(
          {
            user_id: input.user_id,
            kind: input.kind,
            points: input.points,
            task_id: input.task_id,
            submission_id: input.submission_id ?? null,
            note: input.note ?? null,
            ...(input.day ? { day: input.day } : {}),
          },
          { onConflict: "user_id,task_id" },
        );
      if (error) throw new Error(`point_events upsert: ${error.message}`);
      return;
    }
    const { error } = await this.client.from("point_events").insert({
      user_id: input.user_id,
      kind: input.kind,
      points: input.points,
      submission_id: input.submission_id ?? null,
      note: input.note ?? null,
      ...(input.day ? { day: input.day } : {}),
    });
    if (error) throw new Error(`point_events insert: ${error.message}`);
  }

  async leaderboard(
    since: Date | null,
    groupName: string | null = null,
  ): Promise<LeaderboardRow[]> {
    return unwrapMany(
      await this.client.rpc("leaderboard", {
        p_since: since ? since.toISOString() : null,
        p_group_name: groupName,
      }),
      "leaderboard rpc",
    ) as LeaderboardRow[];
  }

  async pointEventsForDay(
    day: string,
  ): Promise<{ user_id: number; kind: string; points: number }[]> {
    const rows = unwrapMany(
      await this.client.from("point_events")
        .select("user_id, kind, points, submissions(state)").eq("day", day),
      "point events for day",
    ) as {
      user_id: number;
      kind: string;
      points: number;
      submissions?: { state?: string | null } | null;
    }[];
    // Uzrli javobga bog'langan ball kunlik hisobotga ham kirmaydi.
    return rows.filter((row) => row.submissions?.state !== "uzrli")
      .map(({ user_id, kind, points }) => ({ user_id, kind, points }));
  }

  async applyDailyPenalties(day?: string): Promise<number> {
    const { data, error } = await this.client.rpc("apply_daily_penalties", {
      p_day: day ?? null,
    });
    if (error) throw new Error(`apply_daily_penalties: ${error.message}`);
    return Number(data ?? 0);
  }

  // ------------------------------------------------------------------ sessions
  async getSession(chatId: number, userId: number): Promise<Record<string, unknown>> {
    const row = unwrapOne(
      await this.client.from("bot_sessions").select("state, data").eq("chat_id", chatId)
        .eq("user_id", userId).maybeSingle<{ state: string; data: Record<string, unknown> }>(),
      "get session",
    );
    if (!row) return {};
    return { __state: row.state, ...(row.data ?? {}) };
  }

  async setSession(
    chatId: number,
    userId: number,
    state: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    const { error } = await this.client.from("bot_sessions").upsert({
      chat_id: chatId,
      user_id: userId,
      state,
      data,
      updated_at: new Date().toISOString(),
    }, { onConflict: "chat_id,user_id" });
    if (error) throw new Error(`set session: ${error.message}`);
  }

  async clearSession(chatId: number, userId: number): Promise<void> {
    const { error } = await this.client.from("bot_sessions").delete().eq("chat_id", chatId)
      .eq("user_id", userId);
    if (error) throw new Error(`clear session: ${error.message}`);
  }

  // ------------------------------------------------------------------- updates
  /**
   * Telegram qayta yuborgan update'ni bir marta ishlatish uchun.
   * Ikki bosqich: `processing` → (muvaffaqiyat) `done`. Xato bo'lsa urinish sanaladi va
   * Telegram qayta yuborganda update qayta ishlanadi (javob yo'qolmaydi).
   * 3 daqiqadan oshgan `processing` eskirgan hisoblanadi va qayta olinadi.
   * 3 urinishdan keyin `failed` bo'ladi — cheksiz takrorlanish bo'lmaydi.
   */
  async claimUpdate(updateId: number, maxAttempts = 3): Promise<ClaimResult> {
    const staleMs = 3 * 60_000;
    const now = new Date();
    const { error } = await this.client.from("processed_updates").insert({
      update_id: updateId,
      status: "processing",
      claimed_at: now.toISOString(),
      attempts: 1,
    });
    if (!error) return "fresh";
    if (error.code !== "23505") throw new Error(`claim update: ${error.message}`);

    // Yozuv bor: bajarilgan yoki urinishlar tugagan bo'lsa — haqiqiy dublikat.
    const existing = unwrapOne(
      await this.client.from("processed_updates")
        .select("status, claimed_at, created_at, attempts").eq("update_id", updateId)
        .maybeSingle<{
          status: string | null;
          claimed_at: string | null;
          created_at: string | null;
          attempts: number | null;
        }>(),
      "processed_update",
    );
    if (!existing) return "fresh"; // o'chirilgan (xato) — qayta ishlaymiz
    if (existing.status === "done" || existing.status === "failed") return "duplicate";

    const attempts = Number(existing.attempts ?? 0);
    const claimedAt = new Date(existing.claimed_at ?? existing.created_at ?? 0).getTime();
    if (Number.isFinite(claimedAt) && Date.now() - claimedAt < staleMs) return "duplicate";

    if (attempts >= maxAttempts) {
      await this.failUpdate(updateId, `${maxAttempts} urinishdan keyin ham bajarilmadi`);
      return "failed";
    }

    const { data, error: updateError } = await this.client.from("processed_updates")
      .update({ status: "processing", claimed_at: now.toISOString(), attempts: attempts + 1 })
      .eq("update_id", updateId).eq("status", "processing").select("update_id");
    if (updateError) throw new Error(`claim update retry: ${updateError.message}`);
    return (data?.length ?? 0) > 0 ? "fresh" : "duplicate";
  }

  /** Update muvaffaqiyatli bajarildi — endi takrorlansa dublikat hisoblanadi. */
  async finishUpdate(updateId: number): Promise<void> {
    const { error } = await this.client.from("processed_updates")
      .update({ status: "done" }).eq("update_id", updateId);
    if (error) throw new Error(`finish update: ${error.message}`);
  }

  /** Urinishlar tugadi: update `failed` bo'ladi va boshqa qayta ishlanmaydi. */
  async failUpdate(updateId: number, reason: string): Promise<void> {
    const { error } = await this.client.from("processed_updates").update({
      status: "failed",
      failed_at: new Date().toISOString(),
      last_error: reason.slice(0, 500),
    }).eq("update_id", updateId);
    if (error) console.error("fail update xatosi", updateId, error.message);
  }

  /**
   * Xato bo'ldi — update qayta urinish uchun qoldiriladi, lekin urinishlar soni
   * saqlanadi (cheksiz takrorlanish bo'lmasin). `claimed_at` eskirgan qilib qo'yiladi,
   * shuning uchun keyingi urinish darhol olinadi.
   */
  async releaseUpdate(updateId: number): Promise<void> {
    const staleAt = new Date(Date.now() - 3 * 60_000).toISOString();
    const { error } = await this.client.from("processed_updates")
      .update({ status: "processing", claimed_at: staleAt }).eq("update_id", updateId);
    if (error) console.error("release update xatosi", updateId, error.message);
  }

  /** /health uchun: oxirgi davrda ishlangan va xato bilan tugagan update'lar. */
  async processedUpdateStats(since: Date): Promise<{ total: number; failed: number }> {
    const [total, failed] = await Promise.all([
      this.client.from("processed_updates").select("update_id", { count: "exact", head: true })
        .gte("created_at", since.toISOString()),
      this.client.from("processed_updates").select("update_id", { count: "exact", head: true })
        .eq("status", "failed").gte("created_at", since.toISOString()),
    ]);
    if (total.error) throw new Error(`update stats: ${total.error.message}`);
    if (failed.error) throw new Error(`update stats: ${failed.error.message}`);
    return { total: total.count ?? 0, failed: failed.count ?? 0 };
  }

  /** AI navbatida turib, vaqti kelgan javoblar (worker qayta baholaydi). */
  async pendingAiSubmissions(now: Date, limit = 5): Promise<SubmissionRow[]> {
    return unwrapMany(
      await this.client.from("submissions").select("*").eq("status", "pending_ai")
        .not("ai_retry_at", "is", null).lte("ai_retry_at", now.toISOString())
        .order("ai_retry_at", { ascending: true }).limit(limit),
      "pending ai submissions",
    ) as SubmissionRow[];
  }

  /**
   * Navbatdagi bitta javobni atomik "ushlash": shartli update (status = pending_ai
   * va ai_retry_at <= now). Ikki worker bir vaqtda bir javobni olmaydi.
   * Muvaffaqiyatli bo'lsa yangilangan qatorni, aks holda null qaytaradi.
   */
  async claimPendingAiSubmission(id: number, now: Date): Promise<SubmissionRow | null> {
    const lease = new Date(now.getTime() + 5 * 60_000).toISOString();
    const { data, error } = await this.client.from("submissions")
      .update({ ai_retry_at: lease })
      .eq("id", id).eq("status", "pending_ai").lte("ai_retry_at", now.toISOString())
      .select("*");
    if (error) throw new Error(`claim pending ai: ${error.message}`);
    const rows = (data ?? []) as SubmissionRow[];
    return rows[0] ?? null;
  }

  async cleanup(olderThan: Date): Promise<void> {
    const iso = olderThan.toISOString();
    await this.client.from("processed_updates").delete().lt("created_at", iso);
    await this.client.from("bot_sessions").delete().lt("updated_at", iso);
  }

  // ------------------------------------------------------- shablonlar / outbox
  /** Shu chat uchun shablonlar: guruh + global qatorlar. */
  async templateRows(chatId: number | null): Promise<TemplateRow[]> {
    let query = this.client.from("message_templates").select("*");
    query = chatId != null
      ? query.or(`chat_id.is.null,chat_id.eq.${Number(chatId)}`)
      : query.is("chat_id", null);
    return unwrapMany(await query.limit(200), "message_templates") as TemplateRow[];
  }

  /** Outbox navbatiga qo'shadi. dedupe_key takrorlansa false qaytaradi. */
  async enqueueOutbox(input: {
    chat_id: number;
    thread_id?: number | null;
    kind: string;
    text: string;
    dedupe_key?: string | null;
    scheduled_at?: string;
    parse_mode?: string | null;
    reply_to_message_id?: number | null;
    reply_markup?: Record<string, unknown> | null;
    disable_notification?: boolean;
  }): Promise<boolean> {
    const row = {
      chat_id: Number(input.chat_id),
      thread_id: input.thread_id ?? null,
      kind: input.kind,
      payload: { text: input.text },
      status: "pending",
      dedupe_key: input.dedupe_key ?? null,
      scheduled_at: input.scheduled_at ?? new Date().toISOString(),
      parse_mode: input.parse_mode ?? "HTML",
      reply_to_message_id: input.reply_to_message_id ?? null,
      reply_markup: input.reply_markup ?? null,
      disable_notification: Boolean(input.disable_notification),
    };
    const { error } = await this.client.from("outbox").insert(row);
    if (error) {
      const code = (error as { code?: string }).code;
      if (code === "23505") return false;
      throw new Error(`outbox insert: ${error.message}`);
    }
    return true;
  }

  async claimOutbox(
    batch: number,
    perChatPerMin: number,
    globalPerSec: number,
    worker: string,
  ): Promise<OutboxRow[]> {
    const { data, error } = await this.client.rpc("outbox_claim", {
      p_batch: batch,
      p_per_chat_per_min: perChatPerMin,
      p_global_per_sec: globalPerSec,
      p_worker: worker,
    });
    if (error) throw new Error(`outbox_claim: ${error.message}`);
    return (data ?? []) as OutboxRow[];
  }

  async markOutboxSent(id: number, messageId?: number): Promise<void> {
    const patch: Record<string, unknown> = {
      status: "sent",
      sent_at: new Date().toISOString(),
      locked_at: null,
      last_error: null,
    };
    if (messageId) patch.payload = { sent_message_id: messageId };
    const { error } = await this.client.from("outbox").update(patch).eq("id", id);
    if (error) throw new Error(`outbox sent: ${error.message}`);
  }

  async markOutboxFailed(id: number, reason: string): Promise<void> {
    const { error } = await this.client.from("outbox")
      .update({ status: "failed", last_error: reason.slice(0, 200), locked_at: null })
      .eq("id", id);
    if (error) throw new Error(`outbox failed: ${error.message}`);
  }

  async rescheduleOutbox(id: number, nextAttemptAt: string, reason: string): Promise<void> {
    const { error } = await this.client.from("outbox")
      .update({
        status: "pending",
        next_attempt_at: nextAttemptAt,
        last_error: reason.slice(0, 200),
        locked_at: null,
        claimed_by: null,
      })
      .eq("id", id);
    if (error) throw new Error(`outbox reschedule: ${error.message}`);
  }

  /** Worker lease: atomik olish (muddat tugagan bo'lsa qayta olinadi). */
  async acquireLease(name: string, owner: string, ttlSeconds = 240): Promise<boolean> {
    const { data, error } = await this.client.rpc("worker_lease_acquire", {
      p_name: name,
      p_owner: owner,
      p_ttl_seconds: ttlSeconds,
    });
    if (error) throw new Error(`worker_lease_acquire: ${error.message}`);
    return Boolean(data);
  }

  async releaseLease(name: string, owner: string): Promise<void> {
    const { error } = await this.client.rpc("worker_lease_release", {
      p_name: name,
      p_owner: owner,
    });
    if (error) throw new Error(`worker_lease_release: ${error.message}`);
  }

  // ------------------------------------------------ rejalashtiruvchi yordamchilari
  async eligibleStudents(chatId: number): Promise<UserRow[]> {
    try {
      const { data: group } = await this.client.from("groups").select("id")
        .eq("chat_id", chatId).maybeSingle<{ id: number }>();
      if (!group) return await this.membersOfChat(chatId);
      const { data: members, error: memberError } = await this.client.from("group_members")
        .select("user_id, role, rating_included").eq("group_id", group.id);
      if (memberError) throw new Error(memberError.message);
      const included = new Set<number>();
      for (const row of (members ?? []) as { user_id: number; role: string; rating_included: boolean | null }[]) {
        if (row.role === "student") included.add(Number(row.user_id));
        else if (row.role === "admin_student" && row.rating_included === true) {
          included.add(Number(row.user_id));
        }
      }
      if (included.size === 0) return [];
      const { data: users, error } = await this.client.from("users").select("*")
        .in("id", [...included]).eq("status", "active");
      if (error) throw new Error(error.message);
      return ((users ?? []) as UserRow[]).filter((user) =>
        user.role === "student" || user.role === "admin"
      );
    } catch (error) {
      console.error("eligibleStudents o'qilmadi", error);
      return [];
    }
  }

  /** admin_student + rating_included=true bo'lgan admin-o'quvchilar user_id to'plami. */
  async adminIncludedIds(chatId: number): Promise<Set<number>> {
    try {
      const { data: group } = await this.client.from("groups").select("id")
        .eq("chat_id", chatId).maybeSingle<{ id: number }>();
      if (!group) return new Set();
      const { data, error } = await this.client.from("group_members").select("user_id")
        .eq("group_id", group.id).eq("role", "admin_student").eq("rating_included", true);
      if (error) throw new Error(error.message);
      return new Set((data ?? []).map((row: { user_id: number }) => Number(row.user_id)));
    } catch (error) {
      console.error("adminIncludedIds o'qilmadi", error);
      return new Set();
    }
  }

  /** Reyting e'lonlari: vaqti kelgan scheduled yoki published+announced emas. */
  async scheduledAnnouncements(now: Date): Promise<ScheduledAnnouncementRow[]> {
    const iso = now.toISOString();
    const { data, error } = await this.client.from("announcements")
      .select("id, public_token, title, period_kind, group_id, status, publish_at, published_at, announced_at")
      .or(`and(status.eq.scheduled,or(publish_at.is.null,publish_at.lte.${iso})),and(status.eq.published,announced_at.is.null)`)
      .order("id", { ascending: true }).limit(20);
    if (error) throw new Error(`scheduled announcements: ${error.message}`);
    return (data ?? []) as ScheduledAnnouncementRow[];
  }

  async claimAnnouncement(id: number, nowIso: string): Promise<boolean> {
    const { data, error } = await this.client.from("announcements")
      .update({ status: "published", published_at: nowIso })
      .eq("id", id).eq("status", "scheduled").select("id");
    if (error) throw new Error(`claim announcement: ${error.message}`);
    return ((data ?? []) as { id: number }[]).length > 0;
  }

  async groupByChat(chatId: number): Promise<{ id: number; title: string; chat_id: number | null } | null> {
    const { data, error } = await this.client.from("groups").select("id,title,chat_id")
      .eq("chat_id", chatId).maybeSingle<{ id: number; title: string; chat_id: number | null }>();
    if (error) throw new Error(`group by chat: ${error.message}`);
    return data ?? null;
  }

  async groupById(id: number): Promise<{ id: number; title: string; chat_id: number | null } | null> {
    const { data, error } = await this.client.from("groups").select("id,title,chat_id")
      .eq("id", id).maybeSingle<{ id: number; title: string; chat_id: number | null }>();
    if (error) throw new Error(`group by id: ${error.message}`);
    return data ?? null;
  }

  async snapshotCount(announcementId: number): Promise<number> {
    const { count, error } = await this.client.from("rating_snapshots")
      .select("id", { count: "exact", head: true }).eq("announcement_id", announcementId);
    if (error) throw new Error(`snapshot count: ${error.message}`);
    return count ?? 0;
  }

  async insertRatingSnapshots(rows: Record<string, unknown>[]): Promise<void> {
    if (rows.length === 0) return;
    const { error } = await this.client.from("rating_snapshots").insert(rows);
    if (error) throw new Error(`rating_snapshots insert: ${error.message}`);
  }

  async updateAnnouncement(id: number, patch: Record<string, unknown>): Promise<void> {
    const { error } = await this.client.from("announcements")
      .update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) throw new Error(`announcements update: ${error.message}`);
  }

  async purgeModerationExcerpts(before: Date): Promise<number> {
    const { data, error } = await this.client.from("moderation_events")
      .update({ excerpt: null }).not("excerpt", "is", null)
      .lt("created_at", before.toISOString()).select("id");
    if (error) throw new Error(`purge moderation excerpts: ${error.message}`);
    return ((data ?? []) as { id: number }[]).length;
  }

  // ---------------------------------------------------------------- moderatsiya
  async consumeModerationAi(groupId: number, limit: number): Promise<string | null> {
    const { data, error } = await this.client.rpc("moderation_ai_consume", {
      p_group_id: groupId,
      p_limit: limit,
    });
    if (error) throw new Error(`moderation_ai_consume: ${error.message}`);
    return data ? String(data) : null;
  }

  async createModerationEvent(input: {
    chat_id: number;
    message_id?: number | null;
    user_id?: number | null;
    group_id?: number | null;
    kind: string;
    severity?: string;
    detail?: string | null;
    excerpt?: string | null;
    confidence?: number | null;
    signals?: Record<string, unknown>;
  }): Promise<ModerationEventRow> {
    return mustOne(
      await this.client.from("moderation_events").insert(input).select("*").single<ModerationEventRow>(),
      "moderation_events insert",
    );
  }

  async updateModerationEvent(id: number, patch: Record<string, unknown>): Promise<void> {
    const { error } = await this.client.from("moderation_events").update(patch).eq("id", id);
    if (error) throw new Error(`moderation_events update: ${error.message}`);
  }

  /** Atomik qaror: faqat hali ko'rilmagan hodisa o'zgartiriladi. Ikki marta bosilsa ikkinchisi false. */
  async claimModerationDecision(
    id: number,
    chatId: number,
    status: string,
    actedBy: number,
    nowIso: string,
  ): Promise<boolean> {
    const { data, error } = await this.client.from("moderation_events")
      .update({ status, acted_by: actedBy, acted_at: nowIso })
      .eq("id", id).eq("chat_id", chatId).in("status", ["new", "warned"]).select("id");
    if (error) throw new Error(`claim moderation decision: ${error.message}`);
    return ((data ?? []) as { id: number }[]).length > 0;
  }

  async moderationEventById(id: number): Promise<ModerationEventRow | null> {
    const { data, error } = await this.client.from("moderation_events").select("*")
      .eq("id", id).maybeSingle<ModerationEventRow>();
    if (error) throw new Error(`moderation event: ${error.message}`);
    return data ?? null;
  }

  async hasRecentModerationWarning(chatId: number, userId: number, sinceIso: string): Promise<boolean> {
    const { data, error } = await this.client.from("moderation_events").select("id")
      .eq("chat_id", chatId).eq("user_id", userId).not("warning_sent_at", "is", null)
      .gte("warning_sent_at", sinceIso).limit(1);
    if (error) throw new Error(`moderation cooldown: ${error.message}`);
    return ((data ?? []) as { id: number }[]).length > 0;
  }

  async groupTeacherTgIds(chatId: number): Promise<number[]> {
    try {
      const { data: group } = await this.client.from("groups").select("id")
        .eq("chat_id", chatId).maybeSingle<{ id: number }>();
      if (!group) return [];
      const { data: members, error } = await this.client.from("group_members")
        .select("user_id, users(tg_id, role, status)")
        .eq("group_id", group.id).eq("role", "teacher");
      if (error) throw new Error(error.message);
      const out: number[] = [];
      for (const row of (members ?? []) as unknown as { users: { tg_id: number; role: string; status: string } | { tg_id: number; role: string; status: string }[] | null }[]) {
        const user = Array.isArray(row.users) ? row.users[0] : row.users;
        if (user && user.status === "active") out.push(Number(user.tg_id));
      }
      return out;
    } catch (error) {
      console.error("groupTeacherTgIds o'qilmadi", error);
      return [];
    }
  }
}

// ---------------------------------------------------------------------------
// Sozlamalar bir so'rov ichida bir necha marta o'qiladi — keshlaymiz.
// ---------------------------------------------------------------------------
let settingsCache: { row: SettingsRow; at: number } | null = null;

function invalidateSettingsCache(): void {
  settingsCache = null;
}

async function withSettingsCache(load: () => Promise<SettingsRow>): Promise<SettingsRow> {
  if (settingsCache && Date.now() - settingsCache.at < 15_000) {
    return settingsCache.row;
  }
  const row = await load();
  settingsCache = { row, at: Date.now() };
  return row;
}

function normalizeSettings(row: SettingsRow): SettingsRow {
  return {
    ...row,
    self_study_points: Number(row.self_study_points ?? 2),
    bot_task_points: Number(row.bot_task_points ?? 3),
    daily_penalty: Number(row.daily_penalty ?? 5),
    default_due_hours: Number(row.default_due_hours ?? 48),
    penalty_min_percent: Number(row.penalty_min_percent ?? 40),
    remedial_due_hours: Number(row.remedial_due_hours ?? 24),
    reminder_hours_before: Number(row.reminder_hours_before ?? 1),
    optional_task_points: Number(row.optional_task_points ?? 1),
    optional_tasks_per_day: Number(row.optional_tasks_per_day ?? 2),
    bot_tasks_per_day: Number(row.bot_tasks_per_day ?? 3),
    ai_tutor_per_day: Number(row.ai_tutor_per_day ?? 100),
    ai_min_confidence: Number(row.ai_min_confidence ?? 0.55),
    min_legibility: Number(row.min_legibility ?? 0.55),
    min_audio_confidence: Number(row.min_audio_confidence ?? 0.5),
    max_resubmit_attempts: Number(row.max_resubmit_attempts ?? 2),
    fallback_ai_enabled: row.fallback_ai_enabled ?? true,
    joint_study_enabled: row.joint_study_enabled ?? true,
    joint_study_min_minutes: Number(row.joint_study_min_minutes ?? 60),
    joint_study_points: Number(row.joint_study_points ?? 3),
    joint_study_max_per_day: Number(row.joint_study_max_per_day ?? 3),
    joint_study_min_confidence: Number(row.joint_study_min_confidence ?? 0.6),
  };
}

export function defaultSettings(): SettingsRow {
  return {
    id: true,
    group_chat_id: null,
    group_title: null,
    tasks_thread_id: null,
    self_study_thread_id: null,
    staff_thread_id: null,
    questions_thread_id: null,
    invite_code: null,
    tz: "Asia/Tashkent",
    self_study_points: 2,
    bot_task_points: 3,
    daily_penalty: 5,
    default_due_hours: 48,
    penalty_min_percent: 40,
    remedial_due_hours: 24,
    reminder_hours_before: 1,
    optional_task_points: 1,
    optional_tasks_per_day: 2,
    bot_tasks_per_day: 3,
    ai_tutor_per_day: 100,
    ai_min_confidence: 0.55,
    min_legibility: 0.55,
    min_audio_confidence: 0.5,
    max_resubmit_attempts: 2,
    fallback_ai_enabled: true,
    joint_study_enabled: true,
    joint_study_min_minutes: 60,
    joint_study_points: 3,
    joint_study_max_per_day: 3,
    joint_study_min_confidence: 0.6,
    ai_enabled: true,
    ai_model: null,
    last_penalty_day: null,
    updated_at: new Date().toISOString(),
  };
}

export function db(): Db {
  if (!dbInstance) dbInstance = new Db();
  return dbInstance;
}

let dbInstance: Db | null = null;

export function hasDbConfig(): boolean {
  return Boolean(env("SUPABASE_URL") && env("SUPABASE_SERVICE_ROLE_KEY"));
}

export function statusOf(submission: SubmissionRow): SubmissionStatus {
  return submission.status;
}

export type ClaimResult = "fresh" | "duplicate" | "failed";
