// Telegram Bot API va ma'lumotlar bazasi uchun minimal turlar.

export interface TgUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
}

export interface TgChat {
  id: number;
  type: "private" | "group" | "supergroup" | "channel";
  title?: string;
  username?: string;
  is_forum?: boolean;
}

export interface TgChatMember {
  status: "creator" | "administrator" | "member" | "restricted" | "left" | "kicked";
  user: TgUser;
  is_member?: boolean;
}

/** Guruh superguruhga aylanganda yoki bot chiqarilganda keladigan xizmat update'i. */
export interface TgChatMemberUpdated {
  chat: TgChat;
  from: TgUser;
  date: number;
  old_chat_member: TgChatMember;
  new_chat_member: TgChatMember;
}

export interface TgFile {
  file_id: string;
  file_unique_id: string;
  file_size?: number;
  duration?: number;
  mime_type?: string;
  file_name?: string;
  width?: number;
  height?: number;
}

export interface TgMessage {
  message_id: number;
  message_thread_id?: number;
  is_topic_message?: boolean;
  from?: TgUser;
  /** Telegram anonim admin yoki chat nomidan yuborilgan xabar. */
  sender_chat?: TgChat;
  author_signature?: string;
  chat: TgChat;
  date: number;
  text?: string;
  caption?: string;
  reply_to_message?: TgMessage;
  contact?: { phone_number: string; user_id?: number; first_name: string };
  photo?: TgFile[];
  media_group_id?: string;
  media_group_file_ids?: string[];
  media_group_message_ids?: number[];
  /** Guruh superguruhga aylanganda eski chat ID si. */
  migrate_to_chat_id?: number;
  voice?: TgFile;
  audio?: TgFile;
  video?: TgFile;
  video_note?: TgFile;
  document?: TgFile;
  sticker?: TgFile;
  forum_topic_created?: { name: string; icon_color?: number };
  forum_topic_edited?: { name?: string };
  new_chat_members?: TgUser[];
}

export interface TgCallbackQuery {
  id: string;
  from: TgUser;
  message?: TgMessage;
  data?: string;
  chat_instance: string;
}

export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  edited_message?: TgMessage;
  callback_query?: TgCallbackQuery;
  my_chat_member?: TgChatMemberUpdated;
}

export interface TgInlineButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface TgReplyMarkup {
  inline_keyboard?: TgInlineButton[][];
  keyboard?: { text: string; request_contact?: boolean }[][];
  resize_keyboard?: boolean;
  one_time_keyboard?: boolean;
  is_persistent?: boolean;
}

// ---------------------------------------------------------------------------

export type Role = "admin" | "teacher" | "student";
export type UserStatus = "pending" | "active" | "rejected" | "blocked";
export type TaskKind = "personal" | "class" | "self_study" | "bot" | "optional";
export type PointsMode = "graded" | "fixed";
export type SubmissionStatus =
  | "pending"
  | "ai_graded"
  | "manual"
  | "graded"
  | "missed"
  | "rejected"
  | "needs_resubmit"
  | "needs_teacher"
  | "pending_ai";
export type SubmissionState =
  | "topshirildi"
  | "tekshirildi"
  | "kechikdi"
  | "bajarilmadi"
  | "uzrli"
  | "qaytarildi";
export type Period = "week" | "month" | "all";
export type TopicKind = "tasks" | "self_study" | "staff" | "questions";
/** Guruh bo'limi turi: bot shunga qarab ish tutadi. */
export type TopicType = "task" | "questions" | "announce" | "ignore";

export interface UserRow {
  id: number;
  tg_id: number;
  role: Role;
  admin_opt_out?: boolean;
  status: UserStatus;
  full_name: string | null;
  username: string | null;
  group_name: string | null;
  phone: string | null;
  teacher_id: number | null;
  topic_thread_id: number | null;
  /** O'quvchiga shaxsiy xabar yuborish mumkin (botga /start bosgan). */
  dm_open: boolean;
  dm_nudged_at: string | null;
  onboarded: boolean;
  bot_tasks_date: string | null;
  bot_tasks_count: number;
  ai_date: string | null;
  ai_count: number;
  approved_at: string | null;
  approved_by: number | null;
  created_at: string;
  updated_at: string;
}

export interface SettingsRow {
  id: boolean;
  group_chat_id: number | null;
  group_title: string | null;
  tasks_thread_id: number | null;
  self_study_thread_id: number | null;
  staff_thread_id: number | null;
  questions_thread_id: number | null;
  invite_code: string | null;
  tz: string;
  self_study_points: number;
  bot_task_points: number;
  daily_penalty: number;
  default_due_hours: number;
  /** Shu foizdan past ball - jarima (qo'shimcha vazifa). */
  penalty_min_percent: number;
  /** Qo'shimcha vazifa uchun muddat (soat). */
  remedial_due_hours: number;
  /** Ixtiyoriy (o'quvchi o'zi boshlagan) vazifa uchun ball. */
  optional_task_points: number;
  /** Kuniga nechta ixtiyoriy vazifa ball oladi. */
  optional_tasks_per_day: number;
  /** Muddat tugashidan necha soat oldin eslatma yuboriladi. */
  reminder_hours_before: number;
  bot_tasks_per_day: number;
  ai_tutor_per_day: number;
  /** AI bahosiga avtomatik ishonish uchun minimal ishonch (0–1). */
  ai_min_confidence: number;
  /** Qo'lyozma rasmini baholash uchun minimal o'qilish ishonchi (0–1). */
  min_legibility: number;
  /** Ovozli javobni baholash uchun minimal ishonch (0–1). */
  min_audio_confidence: number;
  /** Rasm/ovoz qaytadan so'raladigan urinishlar soni. */
  max_resubmit_attempts: number;
  /** Gemini ishlamasa Groq zaxirasiga o'tish. */
  fallback_ai_enabled: boolean;
  /** Birgalikda o'qish funksiyasi yoqilganmi. */
  joint_study_enabled: boolean;
  /** Birgalikda o'qish uchun minimal davomiylik (daqiqa). */
  joint_study_min_minutes: number;
  /** Tasdiqlangan birgalikdagi dars uchun ball. */
  joint_study_points: number;
  /** Kuniga birgalikda o'qish urinishlari soni. */
  joint_study_max_per_day: number;
  /** Skrinshotni avtomatik tasdiqlash uchun minimal AI ishonchi. */
  joint_study_min_confidence: number;
  ai_enabled: boolean;
  ai_model: string | null;
  last_penalty_day: string | null;
  updated_at: string;
}

export interface TaskRow {
  id: number;
  kind: TaskKind;
  prompt: string;
  title: string | null;
  answer_key: string | null;
  criteria: string | null;
  chat_id: number | null;
  thread_id: number | null;
  message_id: number | null;
  assigned_user_id: number | null;
  points_mode: PointsMode;
  fixed_points: number | null;
  attachment_file_id: string | null;
  attachment_type: string | null;
  due_at: string | null;
  allow_late?: boolean;
  allow_resubmit?: boolean;
  max_score?: number;
  status: "active" | "closed" | "deleted";
  reminded_at: string | null;
  /** Muddat tugagach topshirmaganlar hisoboti yuborilgan vaqt. */
  reported_at: string | null;
  created_by: number | null;
  created_at: string;
}

export interface SubmissionRow {
  id: number;
  task_id: number;
  user_id: number;
  chat_id: number | null;
  thread_id: number | null;
  message_id: number | null;
  content_type: string;
  text_content: string | null;
  file_id: string | null;
  media_file_ids?: string[];
  media_message_ids?: number[];
  file_name: string | null;
  status: SubmissionStatus;
  /** Yangi holat: topshirildi | tekshirildi | kechikdi | bajarilmadi | uzrli | qaytarildi. */
  state?: SubmissionState | null;
  /** Javob yuborilgan vaqt (UTC). */
  submitted_at?: string | null;
  /** Muddatdan keyin yuborilganmi. */
  is_late?: boolean;
  /** Ovoz/rasm AI tomonidan qanday o'qilgani (o'quvchiga ko'rsatiladi). */
  transcript: string | null;
  ai_score: number | null;
  ai_feedback: string | null;
  ai_confidence: number | null;
  ai_model: string | null;
  /** Javob bergan provayder: gemini | groq. */
  ai_provider: string | null;
  /** AI urinishlari soni (navbatda qayta urinish uchun). */
  attempts: number;
  /** `pending_ai` holatida keyingi urinish vaqti. */
  ai_retry_at: string | null;
  /** Shu topshiriq uchun kunlik AI limiti hisoblanganmi. */
  ai_limit_charged?: boolean;
  /** Limit qaysi kunga (Asia/Tashkent) hisoblangan. */
  ai_limit_day?: string | null;
  /** Barcha haqiqiy AI urinishlari (provayder chaqiruvlari). */
  ai_total_attempts?: number;
  final_score: number | null;
  reviewed_by: number | null;
  reviewed_at: string | null;
  created_at: string;
  graded_at: string | null;
}

export type JointStudyStatus = "pending" | "verified" | "rejected" | "manual";

/** Birgalikda onlayn o'qish isboti (skrinshot tekshiruvi). */
export interface JointStudyRow {
  id: number;
  user_id: number;
  partner_user_id: number | null;
  partner_name: string | null;
  chat_id: number | null;
  message_id: number | null;
  file_id: string | null;
  file_unique_id: string | null;
  platform: string | null;
  duration_minutes: number | null;
  participants: number | null;
  participant_names: string[];
  status: JointStudyStatus;
  legibility: number | null;
  confidence: number | null;
  suspicious: boolean;
  ai_note: string | null;
  ai_provider: string | null;
  ai_model: string | null;
  points_awarded: number;
  partner_points_awarded: number;
  reviewed_by: number | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface LeaderboardRow {
  user_id: number;
  tg_id: number;
  full_name: string;
  group_name: string;
  points: number;
  tasks_done: number;
  self_study_done: number;
  bot_tasks_done: number;
  penalties: number;
  place: number;
  /** Admin-o'quvchi (reytingda "dasturchi") bo'lsa true. */
  is_admin?: boolean;
}

export interface TopicRow {
  id: number;
  chat_id: number;
  thread_id: number;
  name: string | null;
  type: TopicType;
  track: string | null;
  last_seen: string;
  /** Ustozlarga "yangi bo'lim" xabari yuborilganmi. */
  announced: boolean;
}

export interface FeedbackRow {
  id: number;
  user_id: number | null;
  text: string;
  status: "new" | "seen" | "done";
  created_at: string;
}

export interface InviteRow {
  code: string;
  role: Role;
  created_by: number | null;
  expires_at: string;
  used_by: number | null;
  used_at: string | null;
  created_at: string;
}

export interface TemplateRow {
  id: number;
  key: string;
  chat_id: number | null;
  title: string;
  body: string;
  enabled: boolean;
  send_time: string | null;
  repeat_count: number;
  repeat_interval_minutes: number;
  updated_at: string;
}

export interface OutboxRow {
  id: number;
  chat_id: number;
  thread_id: number | null;
  kind: string;
  payload: Record<string, unknown>;
  status: "pending" | "sending" | "sent" | "failed";
  attempts: number;
  scheduled_at: string;
  next_attempt_at: string | null;
  sent_at: string | null;
  last_error: string | null;
  dedupe_key: string | null;
  locked_at: string | null;
  claimed_by: string | null;
  parse_mode: string | null;
  reply_to_message_id: number | null;
  reply_markup: Record<string, unknown> | null;
  disable_notification: boolean;
  created_at: string;
}

export interface ModerationEventRow {
  id: number;
  chat_id: number | null;
  message_id: number | null;
  user_id: number | null;
  group_id: number | null;
  kind: string;
  severity: string;
  detail: string | null;
  excerpts?: string | null;
  excerpt?: string | null;
  confidence?: number | null;
  signals?: Record<string, unknown>;
  status: string;
  acted_by?: number | null;
  acted_at?: string | null;
  warning_sent_at?: string | null;
  teacher_notified_at?: string | null;
  created_at: string;
}

export interface ScheduledAnnouncementRow {
  id: number;
  public_token: string;
  title: string;
  period_kind: string;
  group_id: number | null;
  status: string;
  publish_at: string | null;
  published_at: string | null;
  announced_at: string | null;
}

export interface BotSession {
  chat_id: number;
  user_id: number;
  state: string;
  data: Record<string, unknown>;
  updated_at: string;
}
