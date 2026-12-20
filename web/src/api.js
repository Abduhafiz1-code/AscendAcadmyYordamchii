/* Ascend Academy web panel — API mijozi.
 *
 * Kirish: Telegram ID → bot yuborgan 6 xonali kod → Supabase Auth sessiyasi.
 * Barcha so'rovlar foydalanuvchi JWT si bilan ketadi; API RLS ostida ishlaydi.
 * Demo rejim yo'q. Mock ma'lumot yo'q.
 */
import { createClient } from "@supabase/supabase-js";

const API_BASE = String(import.meta.env.VITE_ASCEND_API_BASE || "").replace(/\/+$/, "");
const SUPABASE_URL = String(import.meta.env.VITE_SUPABASE_URL || "");
const SUPABASE_ANON_KEY = String(import.meta.env.VITE_SUPABASE_ANON_KEY || "");
const USER_KEY = "ascend.web.user";

const supabase = SUPABASE_URL && SUPABASE_ANON_KEY
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        storageKey: "ascend.web.auth",
      },
    })
  : null;

function ensureConfig() {
  if (!API_BASE) throw new Error("VITE_ASCEND_API_BASE sozlanmagan (.env ni to'ldiring)");
  if (!supabase) throw new Error("VITE_SUPABASE_URL va VITE_SUPABASE_ANON_KEY sozlanmagan");
}

function currentUser() {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || "null");
  } catch {
    return null;
  }
}

function saveUser(user) {
  if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
  else localStorage.removeItem(USER_KEY);
}

async function accessToken() {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

async function clearSession() {
  saveUser(null);
  if (supabase) {
    try {
      await supabase.auth.signOut();
    } catch {
      // lokal sessiya baribir tozalandi
    }
  }
}

async function setSession(session, user) {
  ensureConfig();
  const { error } = await supabase.auth.setSession({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  });
  if (error) throw new Error("Sessiya o'rnatilmadi: " + error.message);
  saveUser(user);
}

async function request(path, options) {
  ensureConfig();
  const opts = options || {};
  const token = opts.noAuth ? null : await accessToken();
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  let response;
  try {
    response = await fetch(API_BASE + path, {
      method: opts.method || "GET",
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new Error("Serverga ulanib bo'lmadi. Internetni tekshiring.");
  }
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const message = (data && (data.error || data.message)) || "So'rov bajarilmadi (" + response.status + ")";
    if (response.status === 401) await clearSession();
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return data;
}

const api = {
  configured: Boolean(API_BASE && supabase),
  currentUser,
  clearSession,

  async login(tgId) {
    return request("/login", { method: "POST", body: { tg_id: Number(tgId) }, noAuth: true });
  },

  async verify(tgId, code) {
    const result = await request("/verify", {
      method: "POST",
      body: { tg_id: Number(tgId), code: String(code) },
      noAuth: true,
    });
    if (!result || !result.session) throw new Error("Sessiya olinmadi");
    await setSession(result.session, result.user);
    return result;
  },

  overview: () => request("/overview"),
  groups: () => request("/groups"),
  tasks: () => request("/tasks"),
  students: () => request("/students"),
  teachers: () => request("/teachers"),
  createTeacherInvite: () => request("/teachers/invite", { method: "POST" }),
  settings: () => request("/settings"),
  saveSettings: (patch) => request("/settings", { method: "POST", body: patch }),
  templates: () => request("/templates"),
  saveTemplate: (payload) => request("/templates", { method: "POST", body: payload }),
  resetTemplate: (key) => request("/templates/reset", { method: "POST", body: { key } }),
  ratings: () => request("/ratings"),
  publishRating: (payload) => request("/ratings/publish", { method: "POST", body: payload }),
  ai: () => request("/ai"),
  testAi: () => request("/ai/test", { method: "POST" }),
  issues: () => request("/issues"),

  async publicRating(slug) {
    const data = await request("/ratings/" + encodeURIComponent(slug), { noAuth: true });
    return data;
  },

  publicUrl(slug) {
    const configured = String(import.meta.env.VITE_ASCEND_PUBLIC_URL || "").replace(/#.*$/, "");
    const base = configured
      ? configured.replace(/\/+$/, "")
      : location.origin + location.pathname;
    return base + "#/r/" + slug;
  },
};

export default api;
