// Web boshqaruv paneli API: Supabase Edge Function.
//
// Kirish: Telegram ID → bot 6 xonali kod yuboradi → kod tasdiqlangach
// Supabase Auth sessiyasi beriladi (parolsiz: generateLink + verifyOtp).
// Keyingi barcha so'rovlar foydalanuvchi JWT si bilan ketadi va RLS ostida ishlaydi.
// service_role faqat login/verify oqimida ishlatiladi (kod, Auth foydalanuvchisi, profil).
// Ommaviy reyting anon + public_rating(token) funksiyasi orqali ishlaydi.
import { answerQuestion, pingProviders } from "../_shared/ai.ts";
import { env } from "../_shared/env.ts";
import { randomToken, slugify } from "../_shared/logic/token.ts";
import { botApi } from "../_shared/telegram.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const CODE_TTL_MS = 10 * 60_000;
const CODE_MAX_ATTEMPTS = 5;
const LOGIN_COOLDOWN_MS = 60_000;
const STAFF_EMAIL_DOMAIN = "staff.ascend.local";

class HttpError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

// --------------------------------------------------------------------- CORS
function allowedOrigins(): string[] {
  const list = new Set<string>();
  const pub = env("WEB_PUBLIC_URL");
  if (pub) {
    try {
      list.add(new URL(pub).origin);
    } catch {
      // noto'g'ri URL — e'tiborsiz
    }
  }
  for (const item of (env("WEB_ALLOWED_ORIGINS") ?? "").split(/[,\s]+/)) {
    if (!item) continue;
    try {
      list.add(new URL(item).origin);
    } catch {
      // noto'g'ri URL — e'tiborsiz
    }
  }
  list.add("http://127.0.0.1:8123");
  list.add("http://localhost:8123");
  return [...list];
}

function corsHeaders(req: Request): Record<string, string> {
  const headers: Record<string, string> = {
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, authorization, apikey, x-client-info",
    "access-control-max-age": "86400",
    vary: "Origin",
  };
  const origin = req.headers.get("origin") ?? "";
  if (origin && allowedOrigins().includes(origin)) {
    headers["access-control-allow-origin"] = origin;
  }
  return headers;
}

function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...corsHeaders(req),
    },
  });
}

// ---------------------------------------------------------------- mijozlar
function supabaseUrl(): string {
  const url = env("SUPABASE_URL");
  if (!url) throw new HttpError("Server sozlamasi yo'q (SUPABASE_URL)", 500);
  return url;
}

function serviceClient(): SupabaseClient {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!key) throw new HttpError("Server sozlamasi yo'q (SERVICE_ROLE)", 500);
  return createClient(supabaseUrl(), key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { "x-application-name": "ascend-academy-web" } },
  });
}

function anonClient(): SupabaseClient {
  const key = env("SUPABASE_ANON_KEY");
  if (!key) throw new HttpError("Server sozlamasi yo'q (SUPABASE_ANON_KEY)", 500);
  return createClient(supabaseUrl(), key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Foydalanuvchi JWT si bilan ishlaydigan mijoz: barcha so'rovlar RLS ostida. */
function userClient(token: string): SupabaseClient {
  const key = env("SUPABASE_ANON_KEY");
  if (!key) throw new HttpError("Server sozlamasi yo'q (SUPABASE_ANON_KEY)", 500);
  return createClient(supabaseUrl(), key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

function publicBase(): string {
  return (env("WEB_PUBLIC_URL") ?? "").replace(/\/+$/, "");
}

// -------------------------------------------------------------- yordamchilar
function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function dayLabels(days: number): { key: string; label: string }[] {
  const out: { key: string; label: string }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(Date.now() - i * 86_400_000);
    out.push({ key: dayKey(date), label: String(date.getUTCDate()).padStart(2, "0") });
  }
  return out;
}

function sinceFor(period: string): string {
  if (period === "month") return new Date(Date.now() - 30 * 86_400_000).toISOString();
  if (period === "all" || period === "custom") return "2020-01-01T00:00:00.000Z";
  return new Date(Date.now() - 7 * 86_400_000).toISOString();
}

/** Ommaviy reytingda ism: "Ism Familiya" → "Ism F." */
function displayName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "O'quvchi";
  if (parts.length === 1) return parts[0];
  const initial = parts[parts.length - 1].charAt(0).toUpperCase();
  return `${parts[0]} ${initial}.`;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ------------------------------------------------------------- admin ro'yxati
function envAdminIds(): number[] {
  return (env("ADMIN_TELEGRAM_IDS") ?? "")
    .split(/[,\s]+/)
    .map((part) => Number(part))
    .filter((id) => Number.isSafeInteger(id) && id > 0);
}

async function adminIdSet(db: SupabaseClient): Promise<Set<number>> {
  const set = new Set<number>(envAdminIds());
  const { data } = await db.from("admin_telegram_ids").select("tg_id");
  for (const row of data ?? []) set.add(Number(row.tg_id));
  return set;
}

// -------------------------------------------------------------------- actor
interface GroupRow {
  id: number;
  title: string;
  chat_id: number | null;
}

interface Actor {
  uid: string;
  userId: number;
  tgId: number;
  role: "admin" | "teacher";
  name: string;
  username: string;
  groups: GroupRow[];
}

function requireAdmin(actor: Actor): void {
  if (actor.role !== "admin") throw new HttpError("Faqat admin uchun", 403);
}

async function getActor(req: Request, db: SupabaseClient): Promise<Actor> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.replace(/^Bearer\s+/i, "").trim();
  if (!token) throw new HttpError("Avval tizimga kiring", 401);

  const { data: authData, error: authError } = await db.auth.getUser(token);
  if (authError || !authData?.user) throw new HttpError("Sessiya tugadi. Qaytadan kiring.", 401);
  const uid = authData.user.id;

  // RLS: foydalanuvchi faqat o'z profilini ko'radi.
  const { data: profile } = await db.from("profiles")
    .select("id, user_id, role, telegram_id, full_name, username, group_id")
    .eq("id", uid).maybeSingle();
  if (!profile || (profile.role !== "admin" && profile.role !== "teacher")) {
    throw new HttpError("Ruxsat yo'q", 403);
  }

  // RLS: admin hamma guruhni, ustoz faqat o'z guruhlarini ko'radi.
  const { data: groups } = await db.from("groups")
    .select("id, title, chat_id").order("title", { ascending: true });

  return {
    uid,
    userId: Number(profile.user_id),
    tgId: Number(profile.telegram_id),
    role: profile.role,
    name: profile.full_name ?? profile.username ?? "Foydalanuvchi",
    username: profile.username ?? "",
    groups: (groups ?? []) as GroupRow[],
  };
}

async function audit(
  db: SupabaseClient,
  action: string,
  entity?: string,
  entityId?: string,
  detail?: Record<string, unknown>,
): Promise<void> {
  try {
    await db.rpc("write_audit", {
      p_action: action,
      p_entity: entity ?? null,
      p_entity_id: entityId ?? null,
      p_detail: detail ?? {},
    });
  } catch (error) {
    console.error("audit yozilmadi", action, error);
  }
}

// -------------------------------------------------------------------- login
async function sendLoginCode(req: Request, db: SupabaseClient): Promise<Response> {
  const body = await req.json().catch(() => ({})) as { tg_id?: unknown };
  const tgId = Number(body.tg_id);
  if (!Number.isSafeInteger(tgId) || tgId <= 0) throw new HttpError("Telegram ID noto'g'ri");

  const { data: user } = await db.from("users").select("id, role, status")
    .eq("tg_id", tgId).maybeSingle();
  // O'quvchi panelga kirmaydi. Kim bor-yo'qligini oshkor qilmaymiz.
  if (!user || user.role === "student" || user.status !== "active") {
    throw new HttpError("Bu ID uchun panel ruxsati yo'q", 403);
  }

  const { data: last } = await db.from("web_login_codes").select("created_at")
    .eq("tg_id", tgId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (last && Date.now() - new Date(last.created_at).getTime() < LOGIN_COOLDOWN_MS) {
    throw new HttpError("Yangi kod uchun biroz kuting (1 daqiqa).", 429);
  }

  const code = String(Math.floor(100000 + Math.random() * 900000));
  await db.from("web_login_codes")
    .update({ used_at: new Date().toISOString() })
    .eq("tg_id", tgId).is("used_at", null);

  const { error } = await db.from("web_login_codes").insert({
    tg_id: tgId,
    code_hash: await sha256Hex(code),
    expires_at: new Date(Date.now() + CODE_TTL_MS).toISOString(),
  });
  if (error) throw new HttpError(`Kod saqlanmadi: ${error.message}`, 500);

  const minutes = Math.round(CODE_TTL_MS / 60_000);
  try {
    await botApi().sendMessage(
      tgId,
      `🔐 <b>Panelga kirish kodi</b>\n\n<code>${code}</code>\n\nKod ${minutes} daqiqa amal qiladi. ` +
        "Agar siz so'ramagan bo'lsangiz, bu xabarni tashlab yuboring.",
    );
  } catch (error) {
    throw new HttpError(
      `Kodni yuborib bo'lmadi. Avval botga /start bosing. (${
        error instanceof Error ? error.message.slice(0, 120) : "xato"
      })`,
      502,
    );
  }
  return json(req, { ok: true, sent: true });
}

async function verifyLogin(
  req: Request,
  db: SupabaseClient,
  anon: SupabaseClient,
): Promise<Response> {
  const body = await req.json().catch(() => ({})) as { tg_id?: unknown; code?: unknown };
  const tgId = Number(body.tg_id);
  const code = String(body.code ?? "").replace(/\s/g, "");
  if (!Number.isSafeInteger(tgId) || tgId <= 0) throw new HttpError("Telegram ID noto'g'ri");
  if (!/^\d{6}$/.test(code)) throw new HttpError("Kod 6 xonali bo'lishi kerak");

  const { data: row } = await db.from("web_login_codes").select("*")
    .eq("tg_id", tgId).is("used_at", null)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!row) throw new HttpError("Kod topilmadi. Yangi kod so'rang.", 401);
  if (new Date(row.expires_at).getTime() < Date.now()) {
    throw new HttpError("Kod muddati tugadi. Yangi kod so'rang.", 401);
  }
  if (num(row.attempts) >= CODE_MAX_ATTEMPTS) {
    throw new HttpError("Juda ko'p urinish. Yangi kod so'rang.", 429);
  }
  if (await sha256Hex(code) !== row.code_hash) {
    await db.from("web_login_codes").update({ attempts: num(row.attempts) + 1 }).eq("id", row.id);
    throw new HttpError("Kod noto'g'ri", 401);
  }

  const { data: user } = await db.from("users")
    .select("id, tg_id, role, full_name, username, group_name, status")
    .eq("tg_id", tgId).maybeSingle();
  if (!user || user.status !== "active" || (user.role !== "admin" && user.role !== "teacher")) {
    throw new HttpError("Ruxsat yo'q", 403);
  }

  // Rol sinxronizatsiyasi: admin ro'yxati env + bazadan olinadi.
  const admins = await adminIdSet(db);
  const expectedRole: "admin" | "teacher" = admins.has(tgId)
    ? "admin"
    : (user.role === "admin" ? "teacher" : "teacher");
  if (user.role !== expectedRole) {
    await db.from("users").update({ role: expectedRole }).eq("id", user.id);
    await db.from("audit_log").insert({
      actor_user_id: user.id,
      actor_role: "system",
      action: "role_sync",
      entity: "users",
      entity_id: String(user.id),
      detail: { from: user.role, to: expectedRole, tg_id: tgId },
    });
  }

  const email = `tg_${tgId}@${STAFF_EMAIL_DOMAIN}`;
  const { data: profile } = await db.from("profiles")
    .select("id, user_id, role").eq("user_id", user.id).maybeSingle();

  let authUserId: string | null = null;
  if (profile) {
    const { data: existingAuth } = await db.auth.admin.getUserById(profile.id);
    const existingId = profile.id;
    if (existingAuth?.user && profile.role === expectedRole) {
      // app_metadata dagi rolni yangilab turamiz.
      const { error: metaError } = await db.auth.admin.updateUserById(existingId, {
        app_metadata: { telegram_id: tgId, role: expectedRole },
      });
      if (metaError) {
        await db.auth.admin.deleteUser(existingId).catch(() => null);
      } else {
        authUserId = existingId;
      }
    } else {
      // Rol o'zgargan yoki Auth foydalanuvchisi yo'q — eski sessiyalar tugaydi.
      await db.auth.admin.deleteUser(existingId).catch(() => null);
      await db.from("profiles").delete().eq("id", existingId);
    }
  }

  if (!authUserId) {
    // Egassiz qolgan Auth foydalanuvchisi bo'lsa, o'chiramiz (email unikal).
    const { data: staleId } = await db.rpc("web_lookup_auth_user", { p_email: email });
    if (staleId) await db.auth.admin.deleteUser(String(staleId)).catch(() => null);

    const { data: created, error: createError } = await db.auth.admin.createUser({
      email,
      email_confirm: true,
      app_metadata: { telegram_id: tgId, role: expectedRole },
      user_metadata: { full_name: user.full_name ?? "" },
    });
    if (createError || !created?.user) {
      throw new HttpError(
        `Auth foydalanuvchisi yaratilmadi: ${createError?.message ?? "xato"}`,
        500,
      );
    }
    authUserId = created.user.id;
    const { error: profileError } = await db.from("profiles").insert({
      id: authUserId,
      user_id: user.id,
      role: expectedRole,
      telegram_id: tgId,
      full_name: user.full_name ?? null,
      username: user.username ?? null,
    });
    if (profileError) {
      await db.auth.admin.deleteUser(authUserId).catch(() => null);
      throw new HttpError(`Profil saqlanmadi: ${profileError.message}`, 500);
    }
  } else {
    // Ism o'zgargan bo'lsa, profilni yangilaymiz.
    await db.from("profiles").update({
      full_name: user.full_name ?? null,
      username: user.username ?? null,
      role: expectedRole,
      updated_at: new Date().toISOString(),
    }).eq("id", authUserId);
  }

  // Parolsiz sessiya: magiclink yaratamiz (xat yuborilmaydi) va OTP ni tasdiqlaymiz.
  const { data: linkData, error: linkError } = await db.auth.admin.generateLink({
    type: "magiclink",
    email,
  });
  const hashedToken = linkData?.properties?.hashed_token;
  if (linkError || !hashedToken) {
    throw new HttpError(
      `Kirish havolasi yasalmadi: ${linkError?.message ?? "token yo'q"}`,
      500,
    );
  }
  const { data: otpData, error: otpError } = await anon.auth.verifyOtp({
    type: "magiclink",
    token_hash: hashedToken,
  });
  const session = otpData?.session;
  if (otpError || !session?.access_token || !session?.refresh_token) {
    throw new HttpError(`Sessiya olinmadi: ${otpError?.message ?? "sessiya yo'q"}`, 500);
  }

  await db.from("web_login_codes").update({ used_at: new Date().toISOString() }).eq("id", row.id);
  await db.from("audit_log").insert({
    actor_profile_id: authUserId,
    actor_user_id: user.id,
    actor_role: expectedRole,
    action: "login",
    entity: "profiles",
    entity_id: authUserId,
    detail: { tg_id: tgId, role: expectedRole },
  });

  return json(req, {
    ok: true,
    session: {
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_at: session.expires_at,
      expires_in: session.expires_in,
      token_type: session.token_type,
    },
    user: {
      tg_id: user.tg_id,
      role: expectedRole,
      name: user.full_name ?? user.username ?? "",
      username: user.username ?? "",
      group: user.group_name ?? null,
    },
  });
}

// ------------------------------------------------------------------ guruhlar
interface ChatRow {
  chat_id: number;
  title: string | null;
  active: boolean | null;
  linked_at: string | null;
}

async function chatList(db: SupabaseClient): Promise<ChatRow[]> {
  const { data } = await db.from("bot_chats").select("chat_id, title, active, linked_at")
    .order("title", { ascending: true }).limit(100);
  return (data ?? []) as ChatRow[];
}

async function groupsView(req: Request, db: SupabaseClient): Promise<Response> {
  const chats = await chatList(db);
  const { data: users } = await db.from("users").select("group_name, role, status, full_name")
    .eq("status", "active").limit(5000);
  const { data: tasks } = await db.from("tasks").select("chat_id, status").eq("status", "active")
    .limit(5000);
  const { data: groupRows } = await db.from("groups").select("chat_id, title").limit(500);

  const students = new Map<string, number>();
  const teachers = new Map<string, string>();
  for (const user of users ?? []) {
    const name = user.group_name ?? "";
    if (!name) continue;
    if (user.role === "student") students.set(name, (students.get(name) ?? 0) + 1);
    if (user.role === "teacher") teachers.set(name, user.full_name ?? "");
  }
  const tasksByChat = new Map<number, number>();
  for (const task of tasks ?? []) {
    if (task.chat_id == null) continue;
    tasksByChat.set(task.chat_id, (tasksByChat.get(task.chat_id) ?? 0) + 1);
  }
  const titleByChat = new Map<number, string>();
  for (const group of groupRows ?? []) {
    if (group.chat_id != null) titleByChat.set(group.chat_id, group.title);
  }

  // Guruhlar jadvalida bor, lekin bot_chats da yo'q chatlar ham ko'rinadi.
  const rows: Record<string, unknown>[] = [];
  for (const chat of chats) {
    const title = titleByChat.get(chat.chat_id) ?? chat.title ?? `Chat ${chat.chat_id}`;
    rows.push({
      chat_id: chat.chat_id,
      title,
      students: students.get(title) ?? 0,
      tasks: tasksByChat.get(chat.chat_id) ?? 0,
      active: chat.active !== false,
      bot_admin: null,
      threads: 0,
      teacher: teachers.get(title) || null,
    });
  }
  for (const group of groupRows ?? []) {
    if (group.chat_id != null && !chats.some((c) => c.chat_id === group.chat_id)) {
      rows.push({
        chat_id: null,
        title: group.title,
        students: students.get(group.title) ?? 0,
        tasks: 0,
        active: false,
        bot_admin: null,
        threads: 0,
        teacher: teachers.get(group.title) || null,
      });
    }
  }
  return json(req, rows);
}

// -------------------------------------------------------------------- tasks
async function tasksView(req: Request, db: SupabaseClient): Promise<Response> {
  const chats = await chatList(db);
  const titles = new Map(chats.map((chat) => [chat.chat_id, chat.title ?? ""]));
  const { data } = await db.from("tasks")
    .select("id, title, kind, chat_id, due_at, status, points_mode, created_by, created_at, allow_late, allow_resubmit, max_score")
    .order("created_at", { ascending: false }).limit(300);
  const taskRows = data ?? [];

  const ids = taskRows.map((row) => row.id);
  const counts = new Map<number, number>();
  if (ids.length > 0) {
    const { data: subs } = await db.from("submissions").select("task_id").in("task_id", ids)
      .limit(10_000);
    for (const sub of subs ?? []) counts.set(sub.task_id, (counts.get(sub.task_id) ?? 0) + 1);
  }

  const { data: students } = await db.from("users").select("group_name, role")
    .eq("role", "student").eq("status", "active").limit(5000);
  const groupSize = new Map<string, number>();
  for (const student of students ?? []) {
    const name = student.group_name ?? "";
    groupSize.set(name, (groupSize.get(name) ?? 0) + 1);
  }

  const { data: creators } = await db.from("users").select("id, full_name, username")
    .in("id", [...new Set(taskRows.map((t) => t.created_by).filter((id) => id != null))].slice(0, 100));
  const creatorName = new Map((creators ?? []).map((u) => [u.id, u.full_name ?? u.username ?? ""]));

  const rows = taskRows.map((task) => {
    const group = task.chat_id == null ? "" : titles.get(task.chat_id) ?? "";
    return {
      id: task.id,
      title: task.title ?? "Nomsiz vazifa",
      kind: task.kind,
      group,
      due_at: task.due_at,
      allow_late: task.allow_late,
      allow_resubmit: task.allow_resubmit,
      max_score: task.max_score,
      status: task.status,
      submissions: counts.get(task.id) ?? 0,
      total: groupSize.get(group) ?? 0,
      points_mode: task.points_mode,
      created_by: task.created_by == null ? "" : creatorName.get(task.created_by) ?? "",
    };
  });
  return json(req, rows);
}

// ---------------------------------------------------------------- students
async function studentsView(req: Request, db: SupabaseClient): Promise<Response> {
  const { data, error } = await db.rpc("web_leaderboard", {
    p_since: new Date(Date.now() - 30 * 86_400_000).toISOString(),
    p_group_name: null,
  });
  if (error) throw new HttpError(`Reyting o'qilmadi: ${error.message}`, 500);

  const { data: users } = await db.from("users")
    .select("id, tg_id, full_name, username, group_name, status, updated_at")
    .eq("role", "student").limit(5000);
  const byId = new Map((users ?? []).map((user) => [user.id, user]));

  const rows = (data ?? []).map((row: Record<string, unknown>) => {
    const user = byId.get(num(row.user_id));
    return {
      id: num(row.user_id),
      name: String(row.full_name ?? user?.full_name ?? "O'quvchi"),
      username: user?.username ?? "",
      group: String(row.group_name ?? user?.group_name ?? ""),
      points: round1(num(row.points)),
      tasks: num(row.tasks_done) + num(row.self_study_done) + num(row.bot_tasks_done),
      penalty: num(row.penalties),
      status: user?.status ?? "active",
      last: user?.updated_at ?? "",
    };
  });
  return json(req, rows);
}

// ----------------------------------------------------------------- teachers
async function teachersView(req: Request, actor: Actor, db: SupabaseClient): Promise<Response> {
  requireAdmin(actor);
  const { data } = await db.from("users")
    .select("id, full_name, username, group_name, status, updated_at")
    .eq("role", "teacher").order("full_name", { ascending: true }).limit(200);
  const { data: students } = await db.from("users").select("group_name")
    .eq("role", "student").eq("status", "active").limit(5000);
  const { data: tasks } = await db.from("tasks").select("created_by").limit(5000);
  const studentCount = new Map<string, number>();
  for (const s of students ?? []) {
    const name = s.group_name ?? "";
    if (name) studentCount.set(name, (studentCount.get(name) ?? 0) + 1);
  }
  const taskCount = new Map<number, number>();
  for (const t of tasks ?? []) {
    if (t.created_by != null) taskCount.set(t.created_by, (taskCount.get(t.created_by) ?? 0) + 1);
  }
  return json(req, (data ?? []).map((row) => ({
    id: row.id,
    name: row.full_name ?? row.username ?? "Ustoz",
    username: row.username ?? "",
    groups: row.group_name ? 1 : 0,
    students: row.group_name ? studentCount.get(row.group_name) ?? 0 : 0,
    tasks: taskCount.get(row.id) ?? 0,
    status: row.status,
    last: row.updated_at,
  })));
}

// ------------------------------------------------------------ teacher invite
const INVITE_TTL_DAYS = 2;

/** Bot username: avval TELEGRAM_BOT_USERNAME, keyin Telegram getMe. */
async function botUsername(): Promise<string> {
  const fromEnv = (env("TELEGRAM_BOT_USERNAME") ?? "").replace(/^@+/, "").trim();
  if (fromEnv) return fromEnv;
  const me = await botApi().getMe();
  return (me.username ?? "").trim();
}

async function teacherInvite(req: Request, actor: Actor, db: SupabaseClient): Promise<Response> {
  requireAdmin(actor);
  let username = "";
  try {
    username = await botUsername();
  } catch (error) {
    const detail = error instanceof Error ? error.message.slice(0, 120) : "xato";
    throw new HttpError(
      `Havola yasalmadi: bot username aniqlanmadi. TELEGRAM_BOT_USERNAME ni qo'shing yoki TELEGRAM_BOT_TOKEN ni tekshiring (${detail})`,
      502,
    );
  }
  if (!username) {
    throw new HttpError(
      "Havola yasalmadi: bot username aniqlanmadi. TELEGRAM_BOT_USERNAME ni qo'shing yoki TELEGRAM_BOT_TOKEN ni tekshiring.",
      502,
    );
  }
  const code = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000).toISOString();
  // invites jadvali authenticated uchun yopiq (RLS revoke): yozish service_role bilan.
  const { error } = await serviceClient().from("invites").insert({
    code,
    role: "teacher",
    created_by: actor.userId,
    expires_at: expiresAt,
  });
  if (error) throw new HttpError(`Havola saqlanmadi: ${error.message}`, 500);
  await audit(db, "teacher_invite", "invites", code, { expires_at: expiresAt });
  return json(req, {
    ok: true,
    code,
    link: `https://t.me/${username}?start=t_${code}`,
    expires_at: expiresAt,
    days: INVITE_TTL_DAYS,
  });
}

// ---------------------------------------------------------------- overview
async function overview(req: Request, actor: Actor, db: SupabaseClient): Promise<Response> {
  const days = dayLabels(14);

  const { data: users } = await db.from("users").select("group_name, role, status").limit(5000);
  const activeStudents = (users ?? []).filter((user) => user.role === "student" && user.status === "active");
  const groupCount = new Map<string, number>();
  for (const student of activeStudents) {
    const name = student.group_name ?? "Guruhsiz";
    groupCount.set(name, (groupCount.get(name) ?? 0) + 1);
  }

  const { data: tasks } = await db.from("tasks").select("chat_id, status, due_at").limit(5000);
  const chats = await chatList(db);

  const since = new Date(Date.now() - 24 * 86_400_000).toISOString();
  let submissions: Record<string, unknown>[] = [];
  {
    const { data } = await db.from("submissions")
      .select("id, created_at, status, state, ai_score, final_score, ai_confidence, ai_provider, chat_id, tasks(title), users(full_name, group_name)")
      .gte("created_at", since).order("created_at", { ascending: false }).limit(1000);
    submissions = (data ?? []) as Record<string, unknown>[];
  }

  const trendStart = new Date(Date.now() - 14 * 86_400_000).toISOString();
  const { data: trendRows } = await db.from("submissions").select("created_at, state, final_score, ai_score")
    .gte("created_at", trendStart).order("created_at", { ascending: false }).limit(4000);
  const inbox = new Map<string, number>();
  const graded = new Map<string, number>();
  for (const row of trendRows ?? []) {
    // Uzrli (excused) yozuv — o'quvchi javobi emas: hisobotga kirmaydi.
    if (String(row.state ?? "") === "uzrli") continue;
    const key = String(row.created_at).slice(0, 10);
    inbox.set(key, (inbox.get(key) ?? 0) + 1);
    if (row.final_score != null || row.ai_score != null) {
      graded.set(key, (graded.get(key) ?? 0) + 1);
    }
  }
  const trend = days.map((day) => ({
    label: day.label,
    inbound: inbox.get(day.key) ?? 0,
    graded: graded.get(day.key) ?? 0,
  }));

  // final_score = null (uzrli yoki baholanmagan) => NaN emas, hisobga kirmaydi.
  const isScoredRow = (row: Record<string, unknown>) =>
    String(row.state ?? "") !== "uzrli" && (row.final_score != null || row.ai_score != null);
  const scored = submissions.filter(isScoredRow);
  const avgScore = scored.length > 0
    ? scored.reduce((sum, row) =>
      sum + (row.final_score != null ? num(row.final_score) : num(row.ai_score)), 0) / scored.length
    : 0;
  const confidences = scored.map((row) => num(row.ai_confidence)).filter((value) => value > 0);
  const avgConfidence = confidences.length > 0
    ? confidences.reduce((sum, value) => sum + value, 0) / confidences.length
    : 0;
  const pending = submissions.filter((row) =>
    ["needs_teacher", "pending_ai", "pending", "manual"].includes(String(row.status))
  ).length;

  const activity = submissions.slice(0, 6).map((row) => {
    const user = row.users as { full_name?: string | null; group_name?: string | null } | null;
    return {
      name: user?.full_name ?? "O'quvchi",
      group: user?.group_name ?? "",
      score: String(row.state ?? "") === "uzrli" ? null : row.final_score ?? row.ai_score ?? null,
      provider: row.ai_provider ?? "—",
      time: String(row.created_at),
      status: row.state ?? row.status,
    };
  });

  let ai: Record<string, unknown>;
  if (actor.role === "admin") {
    const providers = await pingProviders().catch(() => []);
    const gemini = providers.find((item) => item.name.toLowerCase().includes("gemini"));
    const groq = providers.find((item) => item.name.toLowerCase().includes("groq"));
    ai = {
      enabled: true,
      fallback: Boolean(env("GROQ_API_KEY")),
      model: env("AI_MODEL") ?? "",
      gemini: { ok: Boolean(gemini?.ok), ms: gemini?.ms ?? 0, model: gemini?.name ?? "Gemini", note: gemini?.detail ?? "" },
      groq: { ok: Boolean(groq?.ok), ms: groq?.ms ?? 0, model: groq?.name ?? "Groq", note: groq?.detail ?? "" },
    };
  } else {
    // Ustoz faqat oddiy AI holatini ko'radi (ai_status view). Texnik ma'lumot yo'q.
    const { data: statusRow } = await db.from("ai_status").select("status, last_checked_at").maybeSingle();
    const ok = (statusRow?.status ?? "ishlayapti") === "ishlayapti";
    ai = {
      enabled: ok,
      fallback: null,
      model: "",
      gemini: { ok, ms: 0, model: "", note: "" },
      groq: { ok, ms: 0, model: "", note: "" },
      status: statusRow?.status ?? "ishlayapti",
      last_checked_at: statusRow?.last_checked_at ?? null,
    };
  }

  return json(req, {
    students: activeStudents.length,
    active_tasks: (tasks ?? []).filter((task) => task.status === "active").length,
    submissions_24h: submissions.length,
    avg_score: round1(avgScore),
    ai_confidence: Math.round((avgConfidence || 0) * 100) / 100,
    pending_review: pending,
    trend,
    groups: [...groupCount.entries()].map(([name, value]) => ({ name, students: value }))
      .sort((a, b) => b.students - a.students),
    groups_count: chats.filter((chat) => chat.active !== false).length,
    activity,
    ai,
    daily: trend.map((row) => row.inbound),
  });
}

// ----------------------------------------------------------------- settings
const SETTING_KEYS = [
  "tz",
  "self_study_points",
  "bot_task_points",
  "daily_penalty",
  "bot_tasks_per_day",
  "ai_tutor_per_day",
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
  "ai_enabled",
  "ai_model",
] as const;

const TEXT_KEYS = new Set(["tz", "ai_model"]);
const BOOL_KEYS = new Set(["fallback_ai_enabled", "joint_study_enabled", "ai_enabled"]);

async function settingsView(actor: Actor, db: SupabaseClient, req: Request, method: string) {
  const { data, error } = await db.from("app_settings").select("*").eq("id", true).maybeSingle();
  if (error) throw new HttpError(`Sozlamalar o'qilmadi: ${error.message}`, 500);
  if (method === "GET") {
    const out: Record<string, unknown> = {};
    for (const key of SETTING_KEYS) out[key] = data ? data[key] : null;
    return json(req, out);
  }

  requireAdmin(actor);
  const patch = await req.json().catch(() => ({})) as Record<string, unknown>;
  const update: Record<string, unknown> = {};
  for (const key of SETTING_KEYS) {
    if (!(key in patch)) continue;
    const value = patch[key];
    if (TEXT_KEYS.has(key)) {
      update[key] = value == null || value === "" ? null : String(value).slice(0, 60);
      continue;
    }
    if (BOOL_KEYS.has(key)) {
      update[key] = Boolean(value);
      continue;
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) continue;
    update[key] = key.includes("confidence") || key === "min_legibility"
      ? Math.min(1, Math.max(0, parsed))
      : parsed;
  }
  if (Object.keys(update).length === 0) throw new HttpError("O'zgartirish uchun maydon yo'q");
  update.updated_at = new Date().toISOString();

  const { error: updateError } = await db.from("app_settings").update(update).eq("id", true);
  if (updateError) throw new HttpError(`Sozlama saqlanmadi: ${updateError.message}`, 500);
  await audit(db, "settings_update", "app_settings", "true", { keys: Object.keys(update) });

  const { data: fresh } = await db.from("app_settings").select("*").eq("id", true).maybeSingle();
  const out: Record<string, unknown> = {};
  for (const key of SETTING_KEYS) out[key] = fresh ? fresh[key] : null;
  return json(req, { ok: true, settings: out });
}

// ---------------------------------------------------------------- templates
const TEMPLATE_META: Record<string, { title: string; icon: string; placeholders: string[] }> = {
  conflict: { title: "O'quvchilar janjal qilsa", icon: "shield", placeholders: ["name", "group", "teacher"] },
  missed_task: { title: "Vazifa qilmagan o'quvchiga", icon: "clock", placeholders: ["name", "title", "group", "points"] },
  overdue: { title: "Muddat o'tib ketganda", icon: "alert", placeholders: ["name", "title", "hours"] },
  reminder: { title: "Muddat tugashidan oldin eslatma", icon: "bell", placeholders: ["title", "hours", "count", "names"] },
  rating_announce: { title: "Reyting e'loni", icon: "trophy", placeholders: ["title", "period", "link", "group"] },
  resubmit: { title: "Qayta topshirish so'rovi", icon: "refresh", placeholders: ["name", "title", "reason"] },
  new_task: { title: "Yangi vazifa berildi", icon: "clipboard", placeholders: ["title", "due", "group"] },
};

interface TemplateRow {
  key: string;
  chat_id: number | null;
  title: string;
  body: string;
  enabled: boolean | null;
  send_time: string | null;
  repeat_count: number | null;
  repeat_interval_minutes: number | null;
  updated_at: string;
}

/** Ustoz uchun shablon qaysi chatga yoziladi: birinchi o'z guruhi. */
function ownChatId(actor: Actor): number | null {
  const withChat = actor.groups.find((group) => group.chat_id != null);
  return withChat?.chat_id ?? null;
}

async function templatesView(
  actor: Actor,
  db: SupabaseClient,
  req: Request,
  method: string,
  reset: boolean,
): Promise<Response> {
  const ownChat = ownChatId(actor);

  if (method === "GET") {
    const { data } = await db.from("message_templates")
      .select("key, chat_id, title, body, enabled, send_time, repeat_count, repeat_interval_minutes, updated_at")
      .limit(300);
    const rows = (data ?? []) as TemplateRow[];
    return json(req, Object.entries(TEMPLATE_META).map(([key, meta]) => {
      const own = actor.role === "admin"
        ? rows.find((row) => row.key === key && row.chat_id == null)
        : rows.find((row) => row.key === key && row.chat_id === ownChat);
      const base = rows.find((row) => row.key === key && row.chat_id == null);
      const row = own ?? base;
      return {
        key,
        title: meta.title,
        icon: meta.icon,
        placeholders: meta.placeholders,
        body: row?.body ?? "",
        default_body: base?.body ?? "",
        enabled: row?.enabled !== false,
        send_time: row?.send_time ?? null,
        repeat_count: row?.repeat_count ?? 1,
        repeat_interval_minutes: row?.repeat_interval_minutes ?? 0,
        updated_at: row?.updated_at ?? null,
      };
    }));
  }

  const body = await req.json().catch(() => ({})) as {
    key?: unknown;
    body?: unknown;
    chat_id?: unknown;
    enabled?: unknown;
    send_time?: unknown;
    repeat_count?: unknown;
    repeat_interval_minutes?: unknown;
  };
  const key = String(body.key ?? "");
  if (!TEMPLATE_META[key]) throw new HttpError("Bunday xabar turi yo'q");

  // Admin: chat_id berilmasa — umumiy matn (null). Ustoz: faqat o'z guruhi.
  let chatId: number | null = null;
  if (actor.role === "teacher") {
    if (ownChat == null) throw new HttpError("Sizga biriktirilgan guruh yo'q", 403);
    chatId = ownChat;
  } else if (body.chat_id != null && body.chat_id !== "") {
    const wanted = Number(body.chat_id);
    const groups = await db.from("groups").select("chat_id").eq("chat_id", wanted).maybeSingle();
    if (!groups.data) throw new HttpError("Bunday guruh yo'q");
    chatId = wanted;
  }

  if (reset) {
    const { data: base } = await db.from("message_templates").select("body")
      .eq("key", key).is("chat_id", null).maybeSingle();
    if (chatId != null) {
      await db.from("message_templates").delete().eq("key", key).eq("chat_id", chatId);
    }
    await audit(db, "template_reset", "message_templates", key, { chat_id: chatId });
    return json(req, { ok: true, template: { key, body: base?.body ?? "" } });
  }

  const text = String(body.body ?? "").slice(0, 3000).trim();
  if (!text) throw new HttpError("Matn bo'sh bo'lmasligi kerak");
  const enabled = body.enabled === undefined ? true : Boolean(body.enabled);
  const sendTime = body.send_time ? String(body.send_time).slice(0, 8) : null;
  const repeatCount = Math.min(10, Math.max(1, num(body.repeat_count, 1)));
  const repeatInterval = Math.max(0, num(body.repeat_interval_minutes, 0));

  // Mavjud qatorni topamiz (chat_id null uchun alohida).
  const existingQuery = db.from("message_templates").select("id").eq("key", key);
  const { data: existing } = chatId == null
    ? await existingQuery.is("chat_id", null).maybeSingle()
    : await existingQuery.eq("chat_id", chatId).maybeSingle();

  const payload = {
    key,
    chat_id: chatId,
    title: TEMPLATE_META[key].title,
    body: text,
    enabled,
    send_time: sendTime,
    repeat_count: repeatCount,
    repeat_interval_minutes: repeatInterval,
    updated_by: actor.userId,
    updated_at: new Date().toISOString(),
  };
  if (existing) {
    const { error } = await db.from("message_templates").update(payload).eq("id", existing.id);
    if (error) throw new HttpError(`Matn saqlanmadi: ${error.message}`, 500);
  } else {
    const { error } = await db.from("message_templates").insert(payload);
    if (error) throw new HttpError(`Matn saqlanmadi: ${error.message}`, 500);
  }
  await audit(db, "template_save", "message_templates", key, { chat_id: chatId });
  return json(req, {
    ok: true,
    template: { key, body: text, enabled, send_time: sendTime, repeat_count: repeatCount, repeat_interval_minutes: repeatInterval },
  });
}

// ------------------------------------------------------------------ ratings
async function ratingsView(req: Request, actor: Actor, db: SupabaseClient): Promise<Response> {
  const { data } = await db.from("announcements")
    .select("public_token, title, period_kind, group_id, status, published_at, announced_at, views, groups(title)")
    .order("created_at", { ascending: false }).limit(50);
  return json(req, (data ?? []).map((row) => {
    const group = row.groups as { title?: string } | null;
    return {
      slug: row.public_token,
      title: row.title,
      period: row.period_kind,
      group_name: group?.title ?? null,
      published_at: row.published_at,
      announced: Boolean(row.announced_at),
      views: num(row.views),
      status: row.status,
      can_disable: actor.role === "admin" || actor.role === "teacher",
    };
  }));
}

async function publishRating(actor: Actor, db: SupabaseClient, req: Request): Promise<Response> {
  const body = await req.json().catch(() => ({})) as {
    title?: unknown;
    period?: unknown;
    group_name?: unknown;
    share?: unknown;
    publish_at?: unknown;
  };
  const title = String(body.title ?? "").trim().slice(0, 120) || "Haftalik reyting";
  const period = ["week", "month", "all", "custom"].includes(String(body.period)) ? String(body.period) : "week";
  const share = Boolean(body.share);

  // Guruh tanlash: admin istalgan guruh yoki umumiy (null); ustoz faqat o'z guruhi.
  let group: GroupRow | null = null;
  let groupName: string | null = null;
  if (actor.role === "teacher") {
    const wanted = body.group_name ? String(body.group_name) : "";
    group = wanted ? actor.groups.find((g) => g.title === wanted) ?? null : actor.groups[0] ?? null;
    if (!group) throw new HttpError("Bu guruh sizga tegishli emas", 403);
    groupName = group.title;
  } else if (body.group_name) {
    const wanted = String(body.group_name);
    const { data } = await db.from("groups").select("id, title, chat_id").eq("title", wanted).maybeSingle();
    if (!data) throw new HttpError("Bunday guruh yo'q");
    group = data as GroupRow;
    groupName = group.title;
  }

  const { data: rows, error } = await db.rpc("web_leaderboard", {
    p_since: sinceFor(period),
    p_group_name: groupName,
  });
  if (error) throw new HttpError(`Reyting o'qilmadi: ${error.message}`, 500);

  interface RatingRow {
    place: number;
    user_id: number;
    display_name: string;
    name: string;
    group: string;
    points: number;
    tasks: number;
  }
  const top: RatingRow[] = (rows ?? []).slice(0, 50).map((row: Record<string, unknown>) => ({
    place: num(row.place),
    user_id: num(row.user_id),
    display_name: displayName(String(row.full_name ?? "O'quvchi")),
    name: displayName(String(row.full_name ?? "O'quvchi")),
    group: String(row.group_name ?? ""),
    points: round1(num(row.points)),
    tasks: num(row.tasks_done) + num(row.self_study_done) + num(row.bot_tasks_done),
  }));
  if (top.length === 0) throw new HttpError("Reyting bo'sh — hali ball to'planmagan");

  // D9/D15: web faqat e'lonni `scheduled` qiladi (RLS ostida, faqat ruxsatli guruh).
  // Snapshot, `published` va outbox'ga xabar qo'yish WORKER da bajariladi.
  const token = `${slugify(title).slice(0, 16)}-${randomToken(20)}`;
  const nowIso = new Date().toISOString();
  let publishAt = nowIso;
  if (body.publish_at != null && body.publish_at !== "") {
    const parsed = new Date(String(body.publish_at));
    if (Number.isNaN(parsed.getTime())) throw new HttpError("E'lon vaqti noto'g'ri");
    publishAt = parsed.toISOString();
  }
  const { data: inserted, error: insertError } = await db.from("announcements").insert({
    public_token: token,
    title,
    period_kind: period,
    group_id: group?.id ?? null,
    status: "scheduled",
    publish_at: publishAt,
    published_by: actor.uid,
  }).select("id, public_token, title, period_kind, publish_at").single();
  if (insertError || !inserted) {
    throw new HttpError(`Reyting saqlanmadi: ${insertError?.message ?? "xato"}`, 500);
  }

  const base = publicBase();
  const link = base ? `${base}/#/r/${token}` : token;

  await audit(db, "rating_schedule", "announcements", String(inserted.id), {
    group: groupName,
    period,
    share,
    publish_at: publishAt,
  });

  return json(req, {
    ok: true,
    scheduled: true,
    rating: {
      slug: inserted.public_token,
      title: inserted.title,
      period: inserted.period_kind,
      group_name: groupName,
      published_at: null,
      publish_at: inserted.publish_at,
      announced: false,
      status: "scheduled",
      views: 0,
    },
    link,
    sent: 0,
  });
}

async function publicRating(req: Request, anon: SupabaseClient, token: string): Promise<Response> {
  // Faqat tokenli funksiya: anon hech qanday jadvalni ko'ra olmaydi.
  if (!token || token.length < 20) throw new HttpError("Reyting topilmadi", 404);
  const { data, error } = await anon.rpc("public_rating", { p_token: token });
  if (error) throw new HttpError("Reyting topilmadi", 404);
  const rows = (data ?? []) as Record<string, unknown>[];
  if (rows.length === 0) throw new HttpError("Reyting topilmadi", 404);

  const first = rows[0];
  return json(req, {
    slug: token,
    title: first.title,
    period: first.period_kind,
    group_name: first.group_name ?? null,
    published_at: first.published_at,
    rows: rows.map((row) => ({
      place: num(row.place),
      name: String(row.display_name ?? "O'quvchi"),
      group: String(row.group_name ?? ""),
      points: round1(num(row.points)),
      tasks: num(row.tasks_done),
    })),
  });
}

// ----------------------------------------------------------------------- AI
async function aiView(actor: Actor, db: SupabaseClient, req: Request, test: boolean): Promise<Response> {
  if (test) {
    requireAdmin(actor);
    const { data: settings } = await db.from("app_settings")
      .select("ai_model").eq("id", true).maybeSingle();
    const started = Date.now();
    try {
      const answer = await answerQuestion({
        question: "Salom! Bir gapda o'zingni tanishtir.",
        studentName: "Admin",
        settingsModel: settings?.ai_model ?? null,
      });
      await audit(db, "ai_test", "ai", "test", { ok: true, ms: Date.now() - started });
      return json(req, { ok: true, ms: Date.now() - started, answer: answer.slice(0, 400) });
    } catch (error) {
      await audit(db, "ai_test", "ai", "test", { ok: false });
      return json(req, {
        ok: false,
        ms: Date.now() - started,
        error: error instanceof Error ? error.message.slice(0, 300) : "AI javob bermadi",
      });
    }
  }

  if (actor.role !== "admin") {
    // Ustoz: faqat oddiy holat. Model, token, narx va loglar yo'q.
    const { data: statusRow } = await db.from("ai_status").select("status, last_checked_at").maybeSingle();
    return json(req, {
      simple: true,
      status: statusRow?.status ?? "ishlayapti",
      last_checked_at: statusRow?.last_checked_at ?? null,
      providers: [],
      decisions: [],
    });
  }

  const { data: settings } = await db.from("app_settings")
    .select("ai_enabled, fallback_ai_enabled, ai_model, ai_min_confidence").eq("id", true).maybeSingle();
  const providers = await pingProviders(settings?.ai_model ?? null).catch(() => []);
  const { data: recent } = await db.from("submissions")
    .select("id, created_at, status, state, ai_score, final_score, ai_confidence, ai_provider, users(full_name)")
    .order("created_at", { ascending: false }).limit(20);
  const decisions = (recent ?? [])
    .filter((row) => String(row.state ?? "") !== "uzrli")
    .map((row) => ({
      name: (row.users as { full_name?: string | null } | null)?.full_name ?? "O'quvchi",
      kind: "javob",
      score: row.final_score ?? row.ai_score ?? null,
      confidence: row.ai_confidence ?? 0,
      provider: row.ai_provider ?? "—",
      time: row.created_at,
    }));

  return json(req, {
    enabled: settings?.ai_enabled !== false,
    fallback: Boolean(settings?.fallback_ai_enabled),
    model: settings?.ai_model ?? env("AI_MODEL") ?? "",
    confidence: num(settings?.ai_min_confidence, 0.7),
    providers: providers.map((item) => ({
      name: item.name,
      ok: item.ok,
      ms: item.ms,
      model: item.name,
      detail: item.detail ?? "",
    })),
    decisions,
  });
}

// ------------------------------------------------------------------- issues
async function issuesView(actor: Actor, db: SupabaseClient, req: Request): Promise<Response> {
  requireAdmin(actor);
  const issues: { severity: string; title: string; detail: string; time: string; source: string }[] = [];
  const now = new Date().toISOString();

  for (const secret of ["AI_API_KEY", "GROQ_API_KEY", "TELEGRAM_BOT_TOKEN", "SUPABASE_SERVICE_ROLE_KEY"]) {
    if (!env(secret)) {
      issues.push({
        severity: "error",
        title: `${secret} sozlanmagan`,
        detail: "Bu kalit bo'lmasa tegishli funksiya ishlamaydi.",
        time: now,
        source: "env",
      });
    }
  }

  const chats = await chatList(db);
  for (const chat of chats) {
    if (chat.active === false) {
      issues.push({
        severity: "warn",
        title: `«${chat.title ?? chat.chat_id}» nofaol`,
        detail: "Bot guruhdan chiqarilgan yoki ulanish uzilgan.",
        time: chat.linked_at ?? now,
        source: "group",
      });
    }
  }

  const { data: failed } = await db.from("submissions")
    .select("id, created_at, status, ai_provider").eq("status", "needs_teacher")
    .order("created_at", { ascending: false }).limit(10);
  if ((failed ?? []).length > 0) {
    issues.push({
      severity: "info",
      title: `${(failed ?? []).length} javob ustoz tekshiruvini kutmoqda`,
      detail: "AI ishonchi past bo'ldi yoki fayl formatini qabul qilmadi.",
      time: failed?.[0]?.created_at ?? now,
      source: "ai",
    });
  }

  const { data: retry } = await db.from("submissions")
    .select("id, created_at").eq("status", "pending_ai")
    .order("created_at", { ascending: false }).limit(1);
  if ((retry ?? []).length > 0) {
    issues.push({
      severity: "warn",
      title: "AI navbatida javob bor",
      detail: "Ikkala provayder javob bermadi — worker qayta uradi.",
      time: retry?.[0]?.created_at ?? now,
      source: "ai",
    });
  }

  const { data: logs } = await db.from("error_logs")
    .select("id, source, level, message, created_at, group_id")
    .order("created_at", { ascending: false }).limit(20);
  for (const log of logs ?? []) {
    issues.push({
      severity: log.level === "error" ? "error" : log.level === "warn" ? "warn" : "info",
      title: `${log.source}: ${String(log.message).slice(0, 120)}`,
      detail: "error_logs jadvalidan.",
      time: log.created_at,
      source: log.source,
    });
  }

  return json(req, issues);
}

// ------------------------------------------------------------------- router
const FUNCTION_NAME = "web";

function safeDecode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/**
 * Edge runtime yo'lini qismlarga ajratadi.
 * Hosted Supabase funksiya nomini ham beradi: "/web/login".
 * Boshqa muhitlarda "/functions/v1/web/login" yoki "/login" bo'lishi mumkin.
 * Uchala ko'rinish, oxiridagi "/" va katta-kichik harf bir xil natija beradi.
 * route — kichik harfli birinchi qism, segments — qolgan qismlar (asl holida).
 */
export function parseWebPath(pathname: string): { route: string; segments: string[] } {
  const raw = pathname.split("/").filter((part) => part.length > 0).map(safeDecode);
  const lower = raw.map((part) => part.toLowerCase());
  let index = 0;
  if (lower[index] === "functions") {
    index++;
    if (/^v\d+$/.test(lower[index] ?? "")) index++;
    if (lower[index] === FUNCTION_NAME) index++;
  } else if (lower[index] === FUNCTION_NAME) {
    index++;
  }
  const segments = raw.slice(index);
  return { route: (segments[0] ?? "").toLowerCase(), segments };
}

async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const { route, segments } = parseWebPath(url.pathname);

  if (route === "health" || !route) {
    return json(req, { ok: true, service: "ascend-academy-web" });
  }

  // Ommaviy marshrutlar: login, verify, e'lon qilingan reyting.
  if (route === "login" && req.method === "POST") {
    return await sendLoginCode(req, serviceClient());
  }
  if (route === "verify" && req.method === "POST") {
    return await verifyLogin(req, serviceClient(), anonClient());
  }
  if (route === "ratings" && segments[1] && segments[1].toLowerCase() !== "publish" && req.method === "GET") {
    return await publicRating(req, anonClient(), segments[1]);
  }

  // Qolgan hamma so'rov: foydalanuvchi JWT si + RLS.
  const header = req.headers.get("authorization") ?? "";
  const token = header.replace(/^Bearer\s+/i, "").trim();
  if (!token) throw new HttpError("Avval tizimga kiring", 401);
  const db = userClient(token);
  const actor = await getActor(req, db);

  switch (route) {
    case "overview":
      return await overview(req, actor, db);
    case "groups":
      return await groupsView(req, db);
    case "tasks":
      return await tasksView(req, db);
    case "students":
      return await studentsView(req, db);
    case "teachers":
      if (segments[1]?.toLowerCase() === "invite" && req.method === "POST") {
        return await teacherInvite(req, actor, db);
      }
      return await teachersView(req, actor, db);
    case "settings":
      return await settingsView(actor, db, req, req.method);
    case "templates":
      if (segments[1] === "reset") return await templatesView(actor, db, req, "POST", true);
      return await templatesView(actor, db, req, req.method, false);
    case "ratings":
      if (segments[1]?.toLowerCase() === "publish" && req.method === "POST") {
        return await publishRating(actor, db, req);
      }
      return await ratingsView(req, actor, db);
    case "ai":
      return await aiView(actor, db, req, segments[1] === "test" && req.method === "POST");
    case "issues":
      return await issuesView(actor, db, req);
    default:
      throw new HttpError("Yo'l topilmadi", 404);
  }
}

/** Edge Function kirish nuqtasi: index.ts shu funksiyani Deno.serve ga beradi. */
export async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }
  try {
    return await handle(req);
  } catch (error) {
    if (error instanceof HttpError) {
      return json(req, { ok: false, error: error.message }, error.status);
    }
    console.error("web panel xatosi", error);
    const message = error instanceof Error ? error.message : "Kutilmagan xato";
    return json(req, { ok: false, error: message.slice(0, 300) }, 500);
  }
}
