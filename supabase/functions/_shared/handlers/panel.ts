import { type AppContext, clearState, reply, setState, stateData } from "../context.ts";
import { esc, fmtPoints, truncate } from "../logic/format.ts";
import { formatDuration, formatHours } from "../logic/jointStudy.ts";
import { fill, T, TASK_KIND_LABEL } from "../texts.ts";
import { panelKeyboard, settingsKeyboard, topicsListKeyboard } from "../ui.ts";
import { fmtDateTime } from "../logic/format.ts";
import { renderHealth } from "./health.ts";
import { effectiveState } from "../logic/workflow.ts";
import type { TgReplyMarkup, UserRow } from "../types.ts";

const STATUS_ICON: Record<string, string> = {
  pending: "⏳",
  ai_graded: "🤖",
  manual: "👨‍🏫",
  graded: "✅",
  missed: "⌛",
  rejected: "❌",
};

export async function renderResults(ctx: AppContext, user: UserRow): Promise<string> {
  const rows = await ctx.db.leaderboard(null, user.group_name);
  const mine = rows.find((row) => Number(row.tg_id) === Number(user.tg_id));
  const submissions = await ctx.db.userSubmissions(user.id, 6);
  const lines = [T.myResultsTitle, ""];

  if (mine) {
    lines.push(
      `🏅 Jami ball: <b>${fmtPoints(mine.points)}</b>`,
      `🎯 O'rin: <b>${mine.place}/${rows.length}</b>`,
      `📌 Vazifalar: <b>${mine.tasks_done}</b> · 📖 Self study: <b>${mine.self_study_done}</b>` +
        ` · 🤖 Bot: <b>${mine.bot_tasks_done}</b>`,
    );
    if (mine.penalties > 0) lines.push(`⚠️ Jarima: <b>${mine.penalties}</b> kun`);
  } else {
    lines.push("Hali ball yo'q — birinchi vazifani bajaring!");
  }

  if (submissions.length > 0) {
    lines.push("", "🕘 <b>Oxirgi topshiriqlar</b>");
    for (const submission of submissions) {
      const task = await ctx.db.taskById(submission.task_id);
      const state = effectiveState(submission);
      const score = state === "uzrli" ? null : (submission.final_score ?? submission.ai_score);
      const icon = state === "uzrli" ? "🕊" : (STATUS_ICON[submission.status] ?? "•");
      lines.push(
        `${icon} ${esc(truncate(task?.title ?? "Vazifa", 32))}` +
          ` · ${score === null ? "—" : `${fmtPoints(score)}/10`}`,
      );
    }
  }
  return lines.join("\n");
}

export async function renderMyTasks(ctx: AppContext, user: UserRow): Promise<string> {
  const tasks = await ctx.db.activeTasksForStudent(user);
  if (tasks.length === 0) return `${T.tasksTitle}\n\n${T.tasksEmpty}`;
  const points = await ctx.db.pointsByTask(user.id, tasks.map((task) => task.id));
  const lines = [T.tasksTitle, ""];
  for (const task of tasks.slice(0, 12)) {
    const done = points.has(task.id);
    const icon = done
      ? "✅"
      : task.kind === "self_study"
      ? "📖"
      : task.kind === "bot"
      ? "🤖"
      : "🔓";
    const value = done
      ? `+${fmtPoints(points.get(task.id))} ball`
      : task.kind === "self_study"
      ? `+${fmtPoints(ctx.settings.self_study_points)} ball`
      : task.kind === "bot"
      ? `+${fmtPoints(ctx.settings.bot_task_points)} ball`
      : "0.5–10 ball";
    lines.push(
      `${icon} <b>#${task.id}</b> · ${TASK_KIND_LABEL[task.kind]} — ${
        esc(truncate(task.title ?? task.prompt, 40))
      }`,
      `   ${value}`,
    );
  }
  lines.push("", "✍️ Javobni guruhdagi vazifa xabariga reply qilib yuboring.");
  return lines.join("\n");
}

export async function openPanel(ctx: AppContext): Promise<void> {
  if (!ctx.isTeacher && !ctx.isAdmin) {
    await reply(ctx, T.onlyStaff);
    return;
  }
  await clearState(ctx);
  await reply(ctx, ctx.isAdmin ? T.adminPanelTitle : T.panelTitle, {
    markup: panelKeyboard(ctx.isAdmin),
  });
}

export async function panelSection(
  ctx: AppContext,
  section: string,
): Promise<{ text: string; markup: TgReplyMarkup }> {
  if (section === "pending") {
    const users = await ctx.db.pendingUsers();
    if (users.length === 0) {
      return { text: T.panelPendingEmpty, markup: panelKeyboard(ctx.isAdmin) };
    }
    const rows = [];
    const lines = ["👥 <b>Yangi so'rovlar</b>", ""];
    for (const user of users.slice(0, 8)) {
      lines.push(
        `👤 <b>${esc(user.full_name ?? "—")}</b> · ${esc(user.group_name ?? "—")}`,
        `📞 ${esc(user.phone ?? "—")} · #${user.id}`,
      );
      rows.push([{
        text: `✅ ${truncate(user.full_name ?? "O'quvchi", 20)}`,
        callback_data: `ap:${user.id}`,
      }]);
    }
    return {
      text: lines.join("\n"),
      markup: { inline_keyboard: [...rows, [{ text: "⬅️ Panel", callback_data: "p:root" }]] },
    };
  }

  if (section === "queue") {
    const queue = await ctx.db.manualQueue(6);
    if (queue.length === 0) return { text: T.panelQueueEmpty, markup: panelKeyboard(ctx.isAdmin) };
    const lines = ["⏳ <b>Tekshirish navbati</b>", ""];
    const rows = [];
    for (const submission of queue) {
      const student = await ctx.db.userById(submission.user_id);
      const task = await ctx.db.taskById(submission.task_id);
      const file = submission.file_name
        ? `📎 ${esc(truncate(submission.file_name, 26))}`
        : submission.content_type;
      lines.push(
        `#${submission.id} · <b>${esc(student?.full_name ?? "O'quvchi")}</b>` +
          ` · ${esc(truncate(task?.title ?? "Vazifa", 30))}` +
          (submission.ai_score !== null ? ` · AI ${fmtPoints(submission.ai_score)}` : ""),
        `   ${file}`,
      );
      // Qo'lda tekshirish sababi (AI ishonchi past, format, transkripsiya va h.k.).
      if (submission.ai_feedback) {
        lines.push(`   📌 ${esc(truncate(submission.ai_feedback, 120))}`);
      }
      rows.push([{ text: `Baholash #${submission.id}`, callback_data: `g:${submission.id}:ask` }]);
    }
    return {
      text: lines.join("\n"),
      markup: { inline_keyboard: [...rows, [{ text: "⬅️ Panel", callback_data: "p:root" }]] },
    };
  }

  if (section === "students") {
    const currentChatId = ctx.isGroup ? ctx.chatId : ctx.settings.group_chat_id;
    const chats = ctx.isAdmin && !ctx.isGroup
      ? await ctx.db.linkedChats()
      : currentChatId
      ? [{ chat_id: Number(currentChatId), title: ctx.message?.chat.title ?? ctx.settings.group_title }]
      : [];
    const groupRows: { title: string; students: UserRow[] }[] = [];
    for (const chat of chats) {
      const members = await ctx.db.membersOfChat(Number(chat.chat_id));
      let students = members.filter((member) =>
        member.role === "student" && member.status === "active"
      );
      if (students.length === 0) {
        students = await ctx.db.activeStudents(chat.title ?? ctx.user?.group_name ?? null);
      }
      if (students.length > 0) {
        groupRows.push({
          title: chat.title ?? `Guruh ${chat.chat_id}`,
          students: students.sort((a, b) =>
            (a.full_name ?? "").localeCompare(b.full_name ?? "", "uz")
          ),
        });
      }
    }
    if (groupRows.length === 0) {
      const students = await ctx.db.activeStudents(ctx.settings.group_title ?? ctx.user?.group_name ?? null);
      if (students.length === 0) {
        return { text: T.panelStudentsEmpty, markup: panelKeyboard(ctx.isAdmin) };
      }
      groupRows.push({ title: ctx.settings.group_title ?? "Guruh", students });
    }

    const total = groupRows.reduce((sum, group) => sum + group.students.length, 0);
    const rows = await ctx.db.leaderboard(null, null);
    const byId = new Map(rows.map((row) => [Number(row.user_id), row]));
    const lines = [`🎓 <b>O'quvchilar</b> (${total})`, ""];
    let remaining = 45;
    for (const group of groupRows) {
      lines.push(`<b>${esc(group.title)}</b> · ${group.students.length} nafar`);
      const shown = group.students.slice(0, remaining);
      for (const student of shown) {
        const stat = byId.get(student.id);
        lines.push(`👤 ${esc(truncate(student.full_name ?? "—", 30))} · <b>${fmtPoints(stat?.points ?? 0)}</b> ball`);
      }
      remaining -= shown.length;
      if (shown.length < group.students.length) {
        lines.push(`… yana ${group.students.length - shown.length} o'quvchi`);
      }
      lines.push("");
      if (remaining <= 0) break;
    }
    return { text: lines.join("\n").trim(), markup: panelKeyboard(ctx.isAdmin) };
  }
  if (section === "tasks") {
    const tasks = await ctx.db.activeTasks(10);
    if (tasks.length === 0) return { text: T.panelTasksEmpty, markup: panelKeyboard(ctx.isAdmin) };
    const lines = [fill(T.panelTasks, {
      list: tasks.slice(0, 10).map((task) =>
        `#${task.id} · ${TASK_KIND_LABEL[task.kind]} · ${
          esc(truncate(task.title ?? task.prompt, 34))
        }`
      ).join("\n"),
    })];
    const rows = tasks.slice(0, 6).map((task) => [{
      text: `🔒 Yopish #${task.id}`,
      callback_data: `t:close:${task.id}`,
    }]);
    return {
      text: lines.join("\n"),
      markup: { inline_keyboard: [...rows, [{ text: "⬅️ Panel", callback_data: "p:root" }]] },
    };
  }

  if (section === "topics") {
    const chatId = ctx.settings.group_chat_id;
    const topics = chatId ? await ctx.db.topicsOfChat(Number(chatId)) : [];
    if (topics.length === 0) return { text: T.topicsEmpty, markup: panelKeyboard(ctx.isAdmin) };
    const base = topicsListKeyboard(topics);
    return {
      text: T.topicsListTitle,
      markup: {
        inline_keyboard: [...(base.inline_keyboard ?? []), [{
          text: "⬅️ Panel",
          callback_data: "p:root",
        }]],
      },
    };
  }

  if (section === "joint") {
    const since = new Date(Date.now() - 7 * 86_400_000);
    const [pending, stats, recent] = await Promise.all([
      ctx.db.pendingJointStudies(6),
      ctx.db.jointStudyStats(since),
      ctx.db.recentJointStudies(since, 8),
    ]);
    const statusIcon: Record<string, string> = {
      verified: "✅",
      rejected: "❌",
      manual: "⏳",
      pending: "⏳",
    };
    const list: string[] = [];
    for (const row of recent) {
      const student = await ctx.db.userById(row.user_id);
      list.push(fill(T.jointPanelLine, {
        icon: statusIcon[row.status] ?? "•",
        name: esc(truncate(student?.full_name ?? "O'quvchi", 28)),
        duration: row.duration_minutes ? formatDuration(Number(row.duration_minutes)) : "—",
        date: fmtDateTime(row.created_at, ctx.settings.tz),
        status: row.status === "verified"
          ? T.jointStatusVerified
          : row.status === "rejected"
          ? T.jointStatusRejected
          : T.jointStatusManual,
      }));
    }
    const text = fill(T.jointPanelTitle, {
      sessions: stats.sessions,
      hours: formatHours(stats.minutes),
      students: stats.students,
      pending: pending.length,
      list: list.length > 0 ? list.join("\n") : T.jointPanelEmpty,
    });
    const rows: { text: string; callback_data: string }[][] = [];
    for (const item of pending) {
      rows.push([
        { text: `✅ #${item.id} tasdiq`, callback_data: `jg:${item.id}:ok` },
        { text: `❌ #${item.id} rad`, callback_data: `jg:${item.id}:no` },
      ]);
    }
    rows.push([{ text: "⬅️ Panel", callback_data: "p:root" }]);
    return { text, markup: { inline_keyboard: rows } };
  }

  if (section === "feedback") {
    const items = await ctx.db.recentFeedback(8);
    if (items.length === 0) return { text: T.feedbackEmpty, markup: panelKeyboard(ctx.isAdmin) };
    const list = items.map((item) =>
      `• <b>${esc(item.author ?? "—")}</b> · ${fmtDateTime(item.created_at, ctx.settings.tz)}\n${
        esc(truncate(item.text, 300))
      }`
    ).join("\n\n");
    return {
      text: fill(T.feedbackListTitle, { list }),
      markup: { inline_keyboard: [[{ text: "⬅️ Panel", callback_data: "p:root" }]] },
    };
  }

  if (section === "stats") {
    const [students, pending, queue, tasks, todaySubmissions] = await Promise.all([
      ctx.db.activeStudents(ctx.settings.group_title ?? ctx.user?.group_name ?? null),
      ctx.db.pendingUsers(),
      ctx.db.manualQueue(50),
      ctx.db.activeTaskCount(),
      ctx.db.daySubmissions(new Date(Date.now() - 86_400_000), new Date()),
    ]);
    return {
      text: fill(T.panelStats, {
        students: students.length,
        pending: pending.length,
        queue: queue.length,
        tasks,
        today: todaySubmissions.length,
      }),
      markup: panelKeyboard(ctx.isAdmin),
    };
  }

  if (section === "health") {
    return { text: await renderHealth(ctx), markup: panelKeyboard(ctx.isAdmin) };
  }

  if (section === "settings") {
    const settings = ctx.settings;
    return {
      text: fill(T.panelSettings, {
        code: esc(settings.invite_code ?? "—"),
        self: fmtPoints(settings.self_study_points),
        bot: fmtPoints(settings.bot_task_points),
        penalty: fmtPoints(settings.daily_penalty),
        due: settings.default_due_hours,
        limit: settings.bot_tasks_per_day,
        minpct: settings.penalty_min_percent,
        remedial: settings.remedial_due_hours,
        aiLimit: settings.ai_tutor_per_day,
        aiState: settings.ai_enabled ? "✅ yoqilgan" : "⛔️ o'chirilgan",
        fallbackState: settings.fallback_ai_enabled ? "✅ yoqilgan" : "⛔️ o'chirilgan",
        aiConf: Math.round(Number(settings.ai_min_confidence ?? 0.55) * 100),
        legibility: Math.round(Number(settings.min_legibility ?? 0.55) * 100),
        audioConf: Math.round(Number(settings.min_audio_confidence ?? 0.5) * 100),
        jointState: settings.joint_study_enabled ? "✅ yoqilgan" : "⛔️ o'chirilgan",
        jointPoints: fmtPoints(settings.joint_study_points),
        jointMin: settings.joint_study_min_minutes,
        jointLimit: settings.joint_study_max_per_day,
        jointConf: Math.round(Number(settings.joint_study_min_confidence ?? 0.6) * 100),
        tz: esc(settings.tz),
      }),
      markup: settingsKeyboard(),
    };
  }

  return { text: T.panelTitle, markup: panelKeyboard(ctx.isAdmin) };
}

const SETTING_FIELDS: Record<
  string,
  { label: string; parse: (raw: string) => number | string | null }
> = {
  invite: {
    label: "O'quv kodi",
    parse: (raw) => (raw.length >= 3 && raw.length <= 40 ? raw.trim() : null),
  },
  self: {
    label: "Self study balli",
    parse: (raw) => {
      const value = Number(raw.replace(",", "."));
      return Number.isFinite(value) && value >= 0 && value <= 50 ? value : null;
    },
  },
  bot: {
    label: "Bot vazifa balli",
    parse: (raw) => {
      const value = Number(raw.replace(",", "."));
      return Number.isFinite(value) && value >= 0 && value <= 50 ? value : null;
    },
  },
  penalty: {
    label: "Kunlik jarima",
    parse: (raw) => {
      const value = Number(raw.replace(",", "."));
      return Number.isFinite(value) && value >= 0 && value <= 50 ? value : null;
    },
  },
  due: {
    label: "Standart vazifa muddati (soat)",
    parse: (raw) => {
      const value = Number(raw);
      return Number.isInteger(value) && value >= 1 && value <= 720 ? value : null;
    },
  },
  limit: {
    label: "Kunlik bot vazifalari",
    parse: (raw) => {
      const value = Number(raw);
      return Number.isInteger(value) && value >= 0 && value <= 20 ? value : null;
    },
  },
  minpct: {
    label: "Jarima chegarasi (%)",
    parse: (raw) => {
      const value = Number(raw);
      return Number.isInteger(value) && value >= 0 && value <= 100 ? value : null;
    },
  },
  remedial: {
    label: "Qo'shimcha vazifa muddati (soat)",
    parse: (raw) => {
      const value = Number(raw);
      return Number.isInteger(value) && value >= 1 && value <= 720 ? value : null;
    },
  },
  aiquota: {
    label: "AI ustoz kunlik limiti (1–1000)",
    parse: (raw) => {
      const value = Number(raw);
      return Number.isInteger(value) && value >= 1 && value <= 1000 ? value : null;
    },
  },
  aiconf: {
    label: "AI ishonch chegarasi (%)",
    parse: (raw) => {
      const value = Number(raw.replace("%", "").replace(",", "."));
      return Number.isFinite(value) && value >= 0 && value <= 100 ? value / 100 : null;
    },
  },
  legibility: {
    label: "Qo'lyozma ishonch chegarasi (%)",
    parse: (raw) => {
      const value = Number(raw.replace("%", "").replace(",", "."));
      return Number.isFinite(value) && value >= 0 && value <= 100 ? value / 100 : null;
    },
  },
  audioconf: {
    label: "Ovoz ishonch chegarasi (%)",
    parse: (raw) => {
      const value = Number(raw.replace("%", "").replace(",", "."));
      return Number.isFinite(value) && value >= 0 && value <= 100 ? value / 100 : null;
    },
  },
  jointpoints: {
    label: "Birgalikda o'qish balli",
    parse: (raw) => {
      const value = Number(raw.replace(",", "."));
      return Number.isFinite(value) && value >= 0 && value <= 50 ? value : null;
    },
  },
  jointmin: {
    label: "Birgalikda minimal davomiylik (daqiqa)",
    parse: (raw) => {
      const value = Number(raw);
      // Talab: birgalikda o'qish kamida 1 soat.
      return Number.isInteger(value) && value >= 60 && value <= 600 ? value : null;
    },
  },
  jointlimit: {
    label: "Birgalikda kunlik urinish",
    parse: (raw) => {
      const value = Number(raw);
      return Number.isInteger(value) && value >= 1 && value <= 20 ? value : null;
    },
  },
  jointconf: {
    label: "Birgalikda ishonch chegarasi (%)",
    parse: (raw) => {
      const value = Number(raw.replace("%", "").replace(",", "."));
      return Number.isFinite(value) && value >= 0 && value <= 100 ? value / 100 : null;
    },
  },
};

const SETTING_DB_KEY: Record<string, string> = {
  invite: "invite_code",
  self: "self_study_points",
  bot: "bot_task_points",
  penalty: "daily_penalty",
  due: "default_due_hours",
  limit: "bot_tasks_per_day",
  minpct: "penalty_min_percent",
  remedial: "remedial_due_hours",
  aiquota: "ai_tutor_per_day",
  aiconf: "ai_min_confidence",
  legibility: "min_legibility",
  audioconf: "min_audio_confidence",
  jointpoints: "joint_study_points",
  jointmin: "joint_study_min_minutes",
  jointlimit: "joint_study_max_per_day",
  jointconf: "joint_study_min_confidence",
};

/** Sozlama qiymatini foydalanuvchiga ko'rinadigan ko'rinishda. */
function displaySetting(field: string, value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (
    field === "aiconf" || field === "legibility" || field === "audioconf" ||
    field === "jointconf"
  ) {
    return `${Math.round(Number(value) * 100)}%`;
  }
  if (typeof value === "boolean") return value ? "yoqilgan" : "o'chirilgan";
  return String(value);
}

export async function startSettingEdit(ctx: AppContext, field: string): Promise<string | null> {
  // Yoqish/o'chirish — holat tugmasi: qiymat so'ramaydi, darhol almashtiriladi.
  if (field === "ai_toggle" || field === "fallback_toggle" || field === "joint_toggle") {
    const isAi = field === "ai_toggle";
    const isJoint = field === "joint_toggle";
    const next = isAi
      ? !ctx.settings.ai_enabled
      : isJoint
      ? !ctx.settings.joint_study_enabled
      : !ctx.settings.fallback_ai_enabled;
    const patch = isAi
      ? { ai_enabled: next }
      : isJoint
      ? { joint_study_enabled: next }
      : { fallback_ai_enabled: next };
    await ctx.db.updateSettings(patch);
    ctx.settings = { ...ctx.settings, ...patch };
    return fill(T.valueSavedDetail, {
      label: isAi ? "AI" : isJoint ? "Birgalikda o'qish" : "Zaxira AI",
      from: displaySetting(field, !next),
      to: displaySetting(field, next),
    });
  }
  const config = SETTING_FIELDS[field];
  if (!config) return null;
  await setState(ctx, "set_value", { field });
  return `${config.label} — ${T.askValue}`;
}

export async function saveSettingValue(ctx: AppContext, raw: string): Promise<void> {
  if (!ctx.isTeacher && !ctx.isAdmin) return;
  const field = String(stateData(ctx).field ?? "");
  const config = SETTING_FIELDS[field];
  if (!config) {
    await clearState(ctx);
    return;
  }
  const value = config.parse(raw);
  if (value === null) {
    await reply(ctx, T.valueBad);
    return;
  }
  const dbKey = SETTING_DB_KEY[field];
  const before = (ctx.settings as unknown as Record<string, unknown>)[dbKey];
  try {
    await ctx.db.updateSettings({ [dbKey]: value });
  } catch (error) {
    console.error("sozlama saqlanmadi", field, error);
    await reply(
      ctx,
      `⚠️ Saqlanmadi: ${esc(error instanceof Error ? error.message : String(error))}\n\n` +
        "Supabase `app_settings` jadvalini va migrationlarni tekshiring.",
    );
    return;
  }
  ctx.settings = { ...ctx.settings, [dbKey]: value } as typeof ctx.settings;
  await clearState(ctx);
  await reply(ctx, fill(T.valueSavedDetail, {
    label: config.label,
    from: displaySetting(field, before),
    to: displaySetting(field, value),
  }));
}

export async function startBroadcast(ctx: AppContext): Promise<void> {
  if (ctx.isGroup) {
    await reply(ctx, T.onlyPrivate);
    return;
  }
  await setState(ctx, "broadcast");
  await reply(ctx, T.broadcastAsk);
}

export async function sendBroadcast(ctx: AppContext, text: string): Promise<void> {
  if (!ctx.isTeacher) return;
  if (text.trim() === "/bekor") {
    await clearState(ctx);
    await reply(ctx, T.cancelled);
    return;
  }
  await clearState(ctx);
  const students = await ctx.db.activeStudents();
  let sent = 0;
  for (const student of students) {
    try {
      await ctx.tg.sendMessage(Number(student.tg_id), text);
      sent += 1;
    } catch (error) {
      console.error("broadcast yuborilmadi", student.id, error);
    }
  }
  await reply(ctx, fill(T.broadcastDone, { sent, total: students.length }));
}
