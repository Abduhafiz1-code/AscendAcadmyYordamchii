import { type AppContext, notifyStaff, reply } from "../context.ts";
import { onboardingSlide } from "../assets/onboarding.ts";
import { adminTgIds } from "../env.ts";
import {
  classifyTopicName,
  isStaffTopic,
  routeThread,
  topicTypeLabel,
  trackLabel,
} from "../logic/routing.ts";
import { sendLeaderboardCard } from "../logic/leaderboardCard.ts";
import { localMidnight, startOfWeek } from "../logic/period.ts";
import { mentionList, splitSubmitters } from "../logic/deadlineReport.ts";
import { extractDue, parseDue, splitAnswerKey } from "../logic/taskParse.ts";
import { esc, fmtDateTime, fmtPoints, truncate } from "../logic/format.ts";
import { fill, T, TASK_KIND_LABEL } from "../texts.ts";
import { templateText } from "../logic/templates.ts";
import { outboxDedupeKey } from "../logic/outbox.ts";
import { startBotKeyboard, taskKeyboard, topicTypeKeyboard } from "../ui.ts";
import {
  commandArgs,
  extractContent,
  type ExtractedContent,
  isCommand,
  REACTION,
  toBase64,
} from "../telegram.ts";
import { transcribeAudio } from "../ai.ts";
import { ensureUser } from "./onboarding.ts";
import { renderMyTasks } from "./panel.ts";
import type { SettingsRow, TaskKind, TaskRow, TopicRow, UserRow } from "../types.ts";
import { applyTeacherGrade, dmStudent, handleSubmission } from "./submissions.ts";
import { handleExcuseCommand } from "./excuse.ts";
import { answerQuestion } from "./aiTutor.ts";
import { effectiveState, isMissed, isScored, isWaiting } from "../logic/workflow.ts";

const TOPIC_TYPE_LABEL: Record<string, string> = {
  task: "📝 Vazifa",
  questions: "❓ Savollar",
  announce: "🏆 Reyting / e'lon",
  ignore: "🚫 E'tiborsiz",
};

/**
 * O'tkazib yuborilgan xabar sababi logga yoziladi (`skipped: reason=...`).
 * Shu bilan qaysi xabar nima uchun o'tib ketayotganini logdan ko'rish mumkin.
 */
function logSkip(ctx: AppContext, reason: string, extra: string = ""): void {
  console.log(
    `skipped: reason=${reason} update=${ctx.update.update_id} chat=${ctx.chatId} ` +
      `thread=${ctx.threadId ?? "-"} user=${ctx.sender.id}${extra ? ` ${extra}` : ""}`,
  );
}

function topicNameOf(ctx: AppContext): string | null {
  const message = ctx.message;
  return message?.forum_topic_created?.name ??
    message?.forum_topic_edited?.name ??
    message?.reply_to_message?.forum_topic_created?.name ??
    null;
}

function trackSuffix(track: string | null): string {
  return track ? ` · ${esc(trackLabel(track))}` : "";
}

/** Ustozlarga "yangi bo'lim" xabarini (turni o'zgartirish tugmalari bilan) yuboradi. */
async function announceTopic(ctx: AppContext, topic: TopicRow, text: string): Promise<void> {
  try {
    await notifyStaff(ctx, text, topicTypeKeyboard(topic.id));
  } catch (error) {
    console.error("bo'lim xabari yuborilmadi", error);
  }
}

/**
 * Joriy bo'limni bazada yozib qo'yadi va (yangi bo'lsa) turini nomidan taxmin qiladi.
 * Kodda hech qanday thread ID qotirilmagan: bo'limlar qo'shilsa, nomi o'zgarsa yoki
 * qayta tuzilsa ham bot moslashadi. Taxmin noto'g'ri bo'lsa, ustoz /bolim bilan to'g'rilaydi.
 */
async function trackTopic(ctx: AppContext): Promise<TopicRow> {
  const threadId = ctx.threadId ?? 0;
  let topic = await ctx.db.upsertTopic(ctx.chatId, threadId, topicNameOf(ctx));
  if (topic.announced) return topic;

  // 1) General / oddiy guruh: bo'limsiz guruhda xabarlar vazifa sifatida qabul qilinadi.
  if (threadId === 0) {
    const plain = !ctx.message?.chat.is_forum;
    await ctx.db.updateTopic(topic.id, { type: plain ? "task" : "ignore", announced: true });
    return { ...topic, type: plain ? "task" : "ignore", announced: true };
  }

  // 2) Eski sozlamalar orqali ulangan bo'limlar (/mavzu) — jimgina o'tkaziladi.
  // Thread ID lar har bir guruhda boshqacha, shuning uchun faqat asosiy guruhga qo'llanadi.
  const settings = ctx.settings;
  const legacy: { id: number | null; type: TopicRow["type"]; track: string | null }[] = Number(
      settings.group_chat_id,
    ) !== ctx.chatId
    ? []
    : [
      { id: settings.tasks_thread_id, type: "task", track: null },
      { id: settings.self_study_thread_id, type: "task", track: "self_study" },
      { id: settings.questions_thread_id, type: "questions", track: null },
    ];
  const match = legacy.find((row) => row.id && Number(row.id) === threadId);
  if (match) {
    await ctx.db.updateTopic(topic.id, { type: match.type, track: match.track, announced: true });
    return { ...topic, type: match.type, track: match.track, announced: true };
  }

  // 3) Nomdan taxmin. Aniq bo'lsa — qo'llaymiz va ustozlarga bir marta xabar beramiz.
  const guess = classifyTopicName(topic.name);
  if (guess.confident && topic.name) {
    if (await ctx.db.claimTopicAnnounce(topic.id)) {
      await ctx.db.updateTopic(topic.id, { type: guess.type, track: guess.track });
      topic = { ...topic, type: guess.type, track: guess.track, announced: true };
      await announceTopic(
        ctx,
        topic,
        fill(T.topicNewAuto, {
          name: esc(topic.name ?? "—"),
          type: topicTypeLabel(guess.type),
          track: trackSuffix(guess.track),
        }),
      );
    }
  }
  // Aniq bo'lmasa (masalan o'quvchi ismi) — jim turadi; o'quvchi topshiriq tashlasa ustozdan so'raladi.
  return topic;
}

/** O'quvchi turi noma'lum bo'limga topshiriq tashlasa, ustozdan bir marta so'raydi. */
async function askTopicTypeOnce(ctx: AppContext, topic: TopicRow): Promise<void> {
  if (topic.announced || topic.type !== "ignore") return;
  if (!(await ctx.db.claimTopicAnnounce(topic.id))) return;
  await announceTopic(
    ctx,
    topic,
    fill(T.topicNewAsk, { name: esc(topic.name ?? `#${topic.thread_id}`) }),
  );
}

/**
 * Nomidan turi aniq bo'lgan, lekin "e'tiborsiz" bo'lib qolgan bo'limni tiklaydi.
 * Aks holda ustoz tashlagan vazifa jimgina yo'qolib qoladi.
 */
async function repairIgnoredTopic(ctx: AppContext, topic: TopicRow): Promise<TopicRow> {
  if (topic.type !== "ignore") return topic;
  const guess = classifyTopicName(topic.name);
  if (!guess.confident || guess.type === "ignore") return topic;
  await ctx.db.updateTopic(topic.id, { type: guess.type, track: guess.track, announced: true });
  const updated: TopicRow = { ...topic, type: guess.type, track: guess.track, announced: true };
  await announceTopic(
    ctx,
    updated,
    fill(T.topicNewAuto, {
      name: esc(topic.name ?? `#${topic.thread_id}`),
      type: topicTypeLabel(guess.type),
      track: trackSuffix(guess.track),
    }),
  );
  return updated;
}

/**
 * /settopic homework|chat|announcement|questions — bo'lim rolini tez belgilash.
 * `/bolim` dagi tugmalar bilan bir xil natija beradi.
 */
const SETTOPIC_ROLES: Record<string, { type: TopicRow["type"]; role: string }> = {
  homework: { type: "task", role: "📝 Vazifa (homework)" },
  vazifa: { type: "task", role: "📝 Vazifa (homework)" },
  task: { type: "task", role: "📝 Vazifa (homework)" },
  chat: { type: "ignore", role: "💬 Suhbat (chat)" },
  suhbat: { type: "ignore", role: "💬 Suhbat (chat)" },
  announcement: { type: "announce", role: "📣 E'lon (announcement)" },
  elon: { type: "announce", role: "📣 E'lon (announcement)" },
  "e'lon": { type: "announce", role: "📣 E'lon (announcement)" },
  questions: { type: "questions", role: "❓ Savollar (questions)" },
  savollar: { type: "questions", role: "❓ Savollar (questions)" },
};

async function setTopicRole(ctx: AppContext, raw: string): Promise<void> {
  if (!ctx.isTeacher && !ctx.isAdmin) {
    await reply(ctx, T.onlyStaff);
    return;
  }
  if (!ctx.isGroup) {
    await reply(ctx, T.needGroup);
    return;
  }
  const role = SETTOPIC_ROLES[raw.trim().toLowerCase()];
  if (!role) {
    await reply(ctx, T.settopicBad);
    return;
  }
  const topic = await trackTopic(ctx);
  await ctx.db.updateTopic(topic.id, { type: role.type, announced: true });
  await reply(
    ctx,
    fill(T.settopicSet, {
      name: esc(topic.name ?? `#${topic.thread_id}`),
      role: role.role,
    }),
  );
}

/** /bolim — bo'lim turini belgilash (kodga ID qotirilmagan). */
async function showTopicType(ctx: AppContext): Promise<void> {
  if (!ctx.isTeacher && !ctx.isAdmin) {
    await reply(ctx, T.onlyStaff);
    return;
  }
  if (!ctx.isGroup) {
    await reply(ctx, T.needGroup);
    return;
  }
  const topic = await trackTopic(ctx);
  await reply(
    ctx,
    fill(T.topicTypeAsk, {
      name: esc(topic.name ?? "—"),
      type: TOPIC_TYPE_LABEL[topic.type] ?? topic.type,
    }),
    { markup: topicTypeKeyboard(topic.id) },
  );
}

const DEFAULT_DUE_HOURS: Record<TaskKind, number> = {
  personal: 48,
  class: 48,
  self_study: 72,
  bot: 24,
  optional: 24,
};

const telegramStaffCache = new Map<string, { isStaff: boolean; expiresAt: number }>();

/** Telegram guruh admini botda alohida ro'yxatdan o'tmagan bo'lsa ham ustoz amallarini bajara oladi. */
async function recognizeTelegramStaff(ctx: AppContext): Promise<void> {
  if (!ctx.isGroup || ctx.anonymousGroupAdmin || ctx.isTeacher || ctx.isAdmin) return;
  const key = `${ctx.chatId}:${ctx.sender.id}`;
  const cached = telegramStaffCache.get(key);
  let isStaff = cached && cached.expiresAt > Date.now() ? cached.isStaff : false;
  if (!cached || cached.expiresAt <= Date.now()) {
    const member = await ctx.tg.getChatMember(ctx.chatId, ctx.sender.id);
    isStaff = member?.status === "creator" || member?.status === "administrator";
    telegramStaffCache.set(key, { isStaff, expiresAt: Date.now() + 5 * 60_000 });
  }
  if (isStaff) ctx.isTeacher = true;
}

/** Rasm/ovoz/video/fayl bormi (matn emas). */
function hasMedia(content: ExtractedContent | null): boolean {
  return Boolean(content?.fileId);
}

/**
 * Forum guruhining General bo'limi: u yerda vazifa ham, o'quvchi javobi ham qabul qilinmaydi.
 * Aks holda General dagi suhbat tasodifiy ochiq vazifaga baholanadi.
 * Oddiy (bo'limsiz) guruhda thread ID null bo'ladi — u ishlashda davom etadi.
 */
function isForumGeneral(ctx: AppContext): boolean {
  const chat = ctx.message?.chat;
  if (!chat?.is_forum) return false;
  if (ctx.threadId !== null && ctx.threadId !== 0) return false;
  return !ctx.message?.reply_to_message?.forum_topic_created;
}

/** Vazifa yaratgan ustozga shaxsiy chatga qisqa tasdiq; DM yopiq bo'lsa ustozlar bo'limiga. */
async function notifyTaskCreator(ctx: AppContext, text: string): Promise<void> {
  if (ctx.sender.id > 0) {
    try {
      await ctx.tg.sendMessage(ctx.sender.id, text);
      return;
    } catch (error) {
      console.error("ustozga vazifa tasdiqi yuborilmadi", error);
    }
  }
  await notifyStaff(ctx, text);
}

export async function createTaskFromContent(
  ctx: AppContext,
  kind: TaskKind,
  content: ExtractedContent,
  options: { assignedUserId?: number | null; dueHours?: number } = {},
): Promise<void> {
  const message = ctx.message;
  if (!message) return;

  const raw = content.text.trim();
  if (!raw && !content.fileId) return;
  if (raw.startsWith("/")) return;
  // Ustoz o'quvchiga javob yozyapti yoki izoh qoldiryapti — bu yangi vazifa emas.
  // Qisqa suhbat xabarlari ("ok", "yaxshi") vazifa emas.
  // Vazifa deb belgilangan bo'limda ustoz yuborgan har qanday matn/media topshiriq hisoblanadi.

  // Javob kaliti ("Javob: ...") muddat qidiruviga qo'shilmaydi — kalit ichidagi
  // hafta kuni ("Sunday") muddat deb o'chirilib ketmasin.
  const { prompt: promptBody, answerKey } = splitAnswerKey(raw);
  const parsedDue = extractDue(promptBody);
  const prompt = parsedDue.text ||
    (parsedDue.due ? content.fileName ?? "" : promptBody) ||
    content.fileName || "Fayl topshirig'i";
  const dueHours = options.dueHours ?? ctx.settings.default_due_hours ?? DEFAULT_DUE_HOURS[kind];
  const title = truncate(prompt || content.fileName || "Fayl topshirig'i", 60);
  const dueAt = parsedDue.due ?? new Date(Date.now() + dueHours * 3_600_000);

  let createdTask: { id: number };
  try {
    createdTask = await ctx.db.createTask({
      kind,
      prompt: prompt || "(fayl topshirig'i)",
      title,
      answer_key: answerKey,
      chat_id: ctx.chatId,
      thread_id: ctx.threadId,
      message_id: message.message_id,
      assigned_user_id: options.assignedUserId ?? null,
      points_mode: kind === "self_study" || kind === "bot" ? "fixed" : "graded",
      fixed_points: kind === "self_study"
        ? ctx.settings.self_study_points
        : kind === "bot"
        ? ctx.settings.bot_task_points
        : null,
      attachment_file_id: content.fileId,
      attachment_type: content.mimeType,
      due_at: dueAt.toISOString(),
      created_by: ctx.user?.id ?? null,
    });
  } catch (error) {
    console.error("vazifa saqlanmadi", error);
    await ctx.tg.reactSafe(ctx.chatId, message.message_id, REACTION.think);
    const detail = error instanceof Error ? error.message : String(error);
    try {
      await ctx.tg.sendMessage(
        ctx.chatId,
        "⚠️ Vazifa bazaga saqlanmadi, o'quvchilar uni topshira olmaydi. Admin Supabase migrationlarini tekshirsin.",
        { threadId: ctx.threadId, replyTo: message.message_id },
      );
    } catch (sendError) {
      console.error("vazifa saqlanmagani haqida guruhga xabar berilmadi", sendError);
    }
    try {
      await notifyStaff(
        ctx,
        `⚠️ Vazifa bazaga saqlanmadi. O'quvchilar uni topshira olmaydi.\n` +
          `Ustoz, Supabase migrationlari qo'llanganini tekshiring.\n\n` +
          `<code>${esc(detail.slice(0, 700))}</code>`,
      );
    } catch (notifyError) {
      console.error("vazifa xatosi ustozlarga yetkazilmadi", notifyError);
    }
    return;
  }
  // Ustozga qisqa tasdiq: vazifa raqami, matni va aniqlangan muddat (yoki standart muddat).
  await notifyTaskCreator(
    ctx,
    parsedDue.due
      ? fill(T.taskConfirmed, {
        id: createdTask.id,
        prompt: esc(truncate(prompt, 160)),
        due: fmtDateTime(dueAt.toISOString(), ctx.settings.tz),
      })
      : fill(T.taskConfirmedNoDue, {
        id: createdTask.id,
        prompt: esc(truncate(prompt, 160)),
        hours: dueHours,
      }),
  );
  // Yangi vazifa xabari — shablondan (new_task), outbox navbati orqali.
  // Ustoz o'zi belgilagan vaqtda yuboriladi: quiet hours'ga bog'liq emas.
  if ((kind === "class" || kind === "self_study") && typeof ctx.db.enqueueOutbox === "function") {
    try {
      const rows = typeof ctx.db.templateRows === "function"
        ? await ctx.db.templateRows(ctx.chatId).catch(() => [])
        : [];
      const groupTitle = (typeof ctx.db.chatTitle === "function"
        ? await ctx.db.chatTitle(ctx.chatId).catch(() => null)
        : null) ?? ctx.settings.group_title ?? "";
      const rendered = templateText(rows, "new_task", ctx.chatId, {
        vazifa: truncate(prompt, 160),
        muddat: fmtDateTime(dueAt.toISOString(), ctx.settings.tz),
        guruh: groupTitle,
      });
      if (rendered.enabled) {
        await ctx.db.enqueueOutbox({
          chat_id: ctx.chatId,
          thread_id: ctx.threadId ?? null,
          kind: "new_task",
          text: rendered.text,
          dedupe_key: outboxDedupeKey("new_task", ctx.chatId, createdTask.id, "all", "create"),
          reply_to_message_id: message.message_id ?? null,
        });
      }
    } catch (error) {
      console.error("new_task outbox ga qo'yilmadi", error);
    }
  }
  // Guruhga faqat 👌 reaksiya: bot vazifani qabul qildi.
  await ctx.tg.reactSafe(ctx.chatId, message.message_id, REACTION.taskPosted);
}

/** Ustoz vazifa xabarini tahrirlasa, vazifa matni ham yangilanadi. */
async function updateTaskFromEdit(ctx: AppContext): Promise<void> {
  const message = ctx.message;
  if (!message || (!ctx.isTeacher && !ctx.isAdmin)) return;
  const task = await ctx.db.taskByMessage(ctx.chatId, message.message_id);
  if (!task) return;
  const content = extractContent(message);
  if (!content) return;
  const parsedDue = extractDue(content.text || "");
  const { prompt, answerKey } = splitAnswerKey(parsedDue.text || content.fileName || task.prompt);
  await ctx.db.updateTask(task.id, {
    prompt: prompt || task.prompt,
    title: truncate(prompt || task.prompt, 60),
    answer_key: answerKey ?? task.answer_key,
    ...(parsedDue.due ? { due_at: parsedDue.due.toISOString(), status: "active" as const } : {}),
  });
}

/**
 * /ulash — guruhni botga ulaydi. Bo'limlar YARATILMAYDI: bot mavjud bo'limlarni o'zi taniydi.
 * Bo'limsiz oddiy guruhda ham ishlaydi.
 */
async function linkGroup(ctx: AppContext): Promise<void> {
  if (!ctx.isGroup) {
    await reply(ctx, T.needGroup);
    return;
  }
  if (!ctx.isTeacher && !ctx.isAdmin) {
    await reply(ctx, T.onlyStaff);
    return;
  }
  const title = ctx.message?.chat.title ?? null;
  const alreadyLinked = Number(ctx.settings.group_chat_id) === ctx.chatId ||
    (await ctx.db.isLinkedChat(ctx.chatId));
  if (alreadyLinked) {
    try {
      await ctx.db.linkChat(ctx.chatId, title);
    } catch (error) {
      console.error("guruh yozilmadi", error);
    }
    await reply(ctx, T.groupLinkedOnce);
    return;
  }
  try {
    await ctx.db.linkChat(ctx.chatId, title);
  } catch (error) {
    console.error("guruh yozilmadi (bot_chats jadvali bo'lmasligi mumkin)", error);
  }
  // Birinchi guruh asosiy bo'lib qoladi: keyingi guruhlar uni bosib ketmaydi.
  if (!ctx.settings.group_chat_id || Number(ctx.settings.group_chat_id) === ctx.chatId) {
    await ctx.db.updateSettings({ group_chat_id: ctx.chatId, group_title: title });
    ctx.settings = { ...ctx.settings, group_chat_id: ctx.chatId, group_title: title };
  }
  await trackTopic(ctx);
  await reply(ctx, fill(T.linked, { title: esc(title ?? "guruh") }));
}

/** /yonalish speaking — bo'limga yo'nalish nomini beradi ("-" bilan tozalanadi). */
async function setTrack(ctx: AppContext, raw: string): Promise<void> {
  if (!ctx.isTeacher && !ctx.isAdmin) {
    await reply(ctx, T.onlyStaff);
    return;
  }
  if (!ctx.threadId) {
    await reply(ctx, T.onlyGroup);
    return;
  }
  const value = raw.trim().toLowerCase();
  if (!value) {
    await reply(ctx, T.trackAsk);
    return;
  }
  const track = value === "-"
    ? null
    : value.replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "").slice(0, 30);
  const topic = await trackTopic(ctx);
  await ctx.db.updateTopic(topic.id, { track, announced: true });
  await reply(
    ctx,
    fill(T.trackSet, {
      name: esc(topic.name ?? `#${topic.thread_id}`),
      track: track ? esc(trackLabel(track)) : "—",
    }),
  );
}

/** /qoidalar — qoidalarni guruhga rasm bilan yuboradi va qadab qo'yadi (faqat ustoz/admin). */
async function postGroupRules(ctx: AppContext): Promise<void> {
  if (!ctx.isTeacher && !ctx.isAdmin) return;
  const me = await ctx.tg.getMe();
  const text = fill(T.groupRules, { penalty: ctx.settings.daily_penalty });
  const markup = me.username ? startBotKeyboard(me.username, T.dmNudgeButton) : undefined;

  let messageId: number;
  try {
    const image = onboardingSlide(1); // "Vazifani guruhga tashlang" slaydi
    if (!image) throw new Error("slayd yo'q");
    const sent = await ctx.tg.sendPhoto(ctx.chatId, image, {
      caption: text,
      threadId: ctx.threadId,
      markup,
    });
    messageId = sent.messageId;
  } catch (error) {
    console.error("qoidalar rasmi yuborilmadi, matn yuboriladi", error);
    messageId = await ctx.tg.sendMessage(ctx.chatId, text, { threadId: ctx.threadId, markup });
  }

  try {
    await ctx.tg.call("pinChatMessage", {
      chat_id: ctx.chatId,
      message_id: messageId,
      disable_notification: true,
    });
  } catch (error) {
    console.error("qoidalar qadalmadi (botda 'xabarni qadash' huquqi yo'q bo'lishi mumkin)", error);
  }
}

async function bindTopic(ctx: AppContext, raw: string): Promise<void> {
  if (!ctx.isTeacher) {
    await reply(ctx, T.onlyStaff);
    return;
  }
  if (!ctx.threadId) {
    await reply(ctx, T.needForum);
    return;
  }
  const map: Record<string, string> = {
    vazifalar: "tasks_thread_id",
    tasks: "tasks_thread_id",
    selfstudy: "self_study_thread_id",
    "self-study": "self_study_thread_id",
    self: "self_study_thread_id",
    ustozlar: "staff_thread_id",
    staff: "staff_thread_id",
    savollar: "questions_thread_id",
    questions: "questions_thread_id",
  };
  const key = map[raw.trim().toLowerCase()];
  if (!key) {
    await reply(ctx, T.topicBad);
    return;
  }
  const patch: Record<string, unknown> = {};
  patch[key] = ctx.threadId;
  await ctx.db.updateSettings(patch);
  await reply(ctx, fill(T.topicBound, { kind: raw.trim() }));
}

async function bindStudent(ctx: AppContext, query: string): Promise<void> {
  if (!ctx.isTeacher) {
    await reply(ctx, T.onlyStaff);
    return;
  }
  if (!ctx.threadId) {
    await reply(ctx, T.needForum);
    return;
  }
  const target = ctx.message?.reply_to_message?.from;
  let student: UserRow | null = null;
  if (target) student = await ctx.db.userByTg(target.id);
  else if (query) student = await ctx.db.findStudent(query);

  if (!student || student.role !== "student") {
    await reply(ctx, T.studentNotFound);
    return;
  }
  await ctx.db.updateUser(student.id, { topic_thread_id: ctx.threadId });
  await reply(ctx, fill(T.studentBound, { name: esc(student.full_name ?? "O'quvchi") }));
}

async function setDueDate(ctx: AppContext, raw: string): Promise<void> {
  if (!ctx.isTeacher) {
    await reply(ctx, T.onlyStaff);
    return;
  }
  const replyTo = ctx.message?.reply_to_message;
  const task = replyTo ? await ctx.db.taskByMessage(ctx.chatId, replyTo.message_id) : null;
  if (!task) {
    await reply(ctx, T.notTaskReply);
    return;
  }
  const due = parseDue(raw);
  if (!due) {
    await reply(ctx, T.dueBad);
    return;
  }
  await ctx.db.updateTask(task.id, { due_at: due.toISOString(), status: "active" });
  await reply(ctx, fill(T.dueSet, { date: fmtDateTime(due.toISOString(), ctx.settings.tz) }));
}

async function closeTask(ctx: AppContext, remove = false): Promise<void> {
  if (!ctx.isTeacher) {
    await reply(ctx, T.onlyStaff);
    return;
  }
  const replyTo = ctx.message?.reply_to_message;
  const task = replyTo ? await ctx.db.taskByMessage(ctx.chatId, replyTo.message_id) : null;
  if (!task) {
    await reply(ctx, T.notTaskReply);
    return;
  }
  await ctx.db.updateTask(task.id, { status: remove ? "deleted" : "closed" });
  await reply(ctx, fill(remove ? T.taskDeleted : T.taskClosedByStaff, { id: task.id }));
}

/** /bahola 8 — javobga reply qilib; yoki /bahola 12345 8. */
async function gradeByReply(ctx: AppContext, raw: string): Promise<void> {
  if (!ctx.isTeacher) {
    await reply(ctx, T.onlyStaff);
    return;
  }
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  let scoreText = parts[0] ?? "";
  const replyTo = ctx.message?.reply_to_message;
  let target = replyTo ? await ctx.db.submissionByMessage(ctx.chatId, replyTo.message_id) : null;

  if (!target && parts.length >= 2 && /^\d+$/.test(parts[0])) {
    target = await ctx.db.submissionById(Number(parts[0]));
    scoreText = parts[1];
  }
  const value = Number(scoreText.replace(",", "."));
  if (!target) {
    await reply(ctx, T.gradeNoSubmission);
    return;
  }
  if (!Number.isFinite(value) || value < 0.5 || value > 10) {
    await reply(ctx, T.badGrade);
    return;
  }
  try {
    const { points } = await applyTeacherGrade(ctx, target, value, ctx.sender.id);
    await reply(ctx, `✅ ${fill(T.gradeSaved, { score: value })} (+${points} ball)`);
  } catch (error) {
    console.error("baholashda xato", error);
    await reply(ctx, T.gradeNoSubmission);
  }
}

/** Ovozli savolni matnga ko'chirib, AI ustozga yuboradi. */
async function answerVoiceQuestion(
  ctx: AppContext,
  content: ExtractedContent,
): Promise<void> {
  if (!content.fileId) return;
  let question = "";
  try {
    const bytes = await ctx.tg.downloadFile(content.fileId);
    const transcript = await transcribeAudio({
      mimeType: content.mimeType ?? "audio/ogg",
      base64: toBase64(bytes),
      settingsModel: ctx.settings.ai_model,
      meta: { purpose: "transcribe", userId: ctx.user?.id ?? null },
    });
    question = transcript.text.trim();
  } catch (error) {
    console.error("ovozli savol o'qilmadi", error);
  }
  if (!question) {
    await reply(ctx, T.voiceUnclear);
    return;
  }
  await answerQuestion(ctx, question);
}

/**
 * Savollar bo'limida o'quvchi savolini AI ustoz javoblaydi (/savol, @bot yoki oddiy savol).
 * Salomlashuv va minnatdorchilikka javob berilmaydi.
 */
async function maybeAnswerInQuestions(ctx: AppContext): Promise<void> {
  if (ctx.isTeacher) return; // ustozlar o'zaro / o'quvchiga yozadi — bot aralashmaydi
  const message = ctx.message;
  if (!message) return;
  const content = extractContent(message);
  const text = (content?.text ?? "").trim();
  if (!text) {
    // Ovozli savol: avval transkripsiya modeli bilan matnga ko'chiramiz, keyin javob beramiz.
    if (content?.contentType === "voice" || content?.contentType === "audio") {
      await answerVoiceQuestion(ctx, content);
    }
    return; // rasm va boshqa fayllar: savol matni yo'q — jim turamiz
  }
  if (isCommand(text, "/savol")) {
    await answerQuestion(ctx, commandArgs(text, "/savol"));
    return;
  }
  if (text.startsWith("/")) return; // boshqa buyruqlar o'z joyida ishlanadi

  let question = text;
  try {
    const me = await ctx.tg.getMe();
    if (me.username) {
      const mention = new RegExp(`@${me.username}`, "ig");
      const asked = mention.test(text);
      question = text.replace(new RegExp(`@${me.username}`, "ig"), "").trim();
      if (!asked && isChatterNotSubmission(content, false)) return;
    } else if (isChatterNotSubmission(content, false)) {
      return;
    }
  } catch (error) {
    console.error("getMe xatosi", error);
  }
  if (!question) return;
  await answerQuestion(ctx, question);
}

/**
 * Oddiy salomlashuv va tasdiqlarni vazifa javobi deb olmaydi; boshqa matn/media ochiq vazifaga bog'lanadi.
 */
function isChatterNotSubmission(content: ExtractedContent | null, repliedTask: boolean): boolean {
  if (!content) return true;
  if (repliedTask) return false;
  if (hasMedia(content)) return false;
  const text = content.text.trim().toLowerCase().replace(/[!.?]+$/g, "");
  if (!text) return false;
  if (
    /^(?:ok(?:ay)?|rahmat|tashakkur|thanks?|salom|assalomu alaykum|yaxshi|mayli|tushunarli|👍|✅)$/
      .test(text)
  ) {
    return true;
  }
  // "rahmat ustoz", "xo'p bo'ladi aka" kabi qisqa minnatdorchilik — topshiriq emas.
  const stripped = text
    .replace(
      /\b(?:ok(?:ay)?|rahmat|tashakkur|thanks?|salom|assalomu alaykum|yaxshi|mayli|tushunarli|zo'r|xop|xo'p|qabul|ustoz|aka|opa)\b/g,
      "",
    )
    .replace(/[\s,!.;:?👍✅🙏]+/gu, "");
  return stripped.length === 0 && text.length <= 40;
}

/**
 * M1: bo'limda ustoz vazifasi yo'q bo'lsa ham o'quvchi o'zi boshlagan mashqi
 * baholanadi. Kunlik limit va ball sozlamadan olinadi; limit tugasa sabab aytiladi.
 */
async function submitOptionalTask(
  ctx: AppContext,
  sender: UserRow,
  content: ExtractedContent,
): Promise<void> {
  const message = ctx.message;
  if (!message) return;
  const limit = Number(ctx.settings.optional_tasks_per_day ?? 2);
  if (limit > 0) {
    const since = localMidnight(new Date(), ctx.settings.tz);
    const used = await ctx.db.optionalTasksSince(sender.id, ctx.chatId, since);
    if (used >= limit) {
      await ctx.tg.reactSafe(ctx.chatId, message.message_id, REACTION.think);
      await dmStudent(ctx, sender, fill(T.optionalLimit, { limit }), {
        nudgeIn: { chatId: ctx.chatId, threadId: ctx.threadId, replyTo: message.message_id },
      });
      logSkip(ctx, "optional_limit", `used=${used}`);
      return;
    }
  }

  let task: TaskRow;
  try {
    task = await ctx.db.createTask({
      kind: "optional",
      prompt: "O'quvchi o'zi qo'shimcha mashq sifatida yuborgan ish. Sifat, mazmun va " +
        "to'g'rilikni baholang.",
      title: truncate(content.text.trim() || content.fileName || "Ixtiyoriy mashq", 60),
      chat_id: ctx.chatId,
      thread_id: ctx.threadId,
      assigned_user_id: sender.id,
      points_mode: "fixed",
      fixed_points: Number(ctx.settings.optional_task_points ?? 1),
      due_at: new Date(Date.now() + 3_600_000).toISOString(),
      created_by: ctx.user?.id ?? null,
    });
  } catch (error) {
    console.error("ixtiyoriy vazifa saqlanmadi", error);
    await reply(ctx, T.optionalFailed);
    return;
  }
  console.log(`optional: task=${task.id} chat=${ctx.chatId} user=${sender.id}`);
  await handleSubmission(ctx, task, sender);
}

/**
 * Ustozning qisqa suhbati vazifa emas: "yaxshi", "ok" yoki bo'lim nomini takrorlash ("Writing").
 * Media, raqam yoki uzun topshiriq matni har doim vazifa bo'lib qoladi.
 */
function isTeacherChatter(content: ExtractedContent | null, topicName: string | null): boolean {
  if (!content) return true;
  if (hasMedia(content)) return false;
  if (isChatterNotSubmission(content, false)) return true;
  const text = content.text.trim().toLowerCase();
  if (!text || /\d/.test(text)) return false;
  const name = (topicName ?? "").toLowerCase();
  if (!name) return false;
  const clean = text.replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim();
  if (!clean) return false;
  // Faqat bo'lim nomini takrorlagan qisqa matn — suhbat, vazifa emas.
  return clean.length <= 20 && name.includes(clean);
}

function mentionedTrack(text: string): string | null {
  const value = text.toLowerCase();
  const tracks: [RegExp, string][] = [
    [/\bspeaking\b|\bspeak\b|gapirish/, "speaking"],
    [/\blistening\b|\blisten\b|tinglash/, "listening"],
    [/\bwriting\b|\bwrite\b|yozish/, "writing"],
    [/\breading\b|\bread\b|o'qish/, "reading"],
    [/\bgrammar\b|grammatika/, "grammar"],
    [/\bvocabulary\b|\bvocab\b|lug'at/, "vocabulary"],
  ];
  return tracks.find(([pattern]) => pattern.test(value))?.[1] ?? null;
}

async function chooseAnswerTask(
  ctx: AppContext,
  candidates: TaskRow[],
  route: ReturnType<typeof routeThread>,
  content: ExtractedContent,
): Promise<TaskRow | null> {
  if (route.type === "student") {
    const personal = candidates.find((task) =>
      task.kind === "personal" && task.assigned_user_id === route.userId
    );
    if (personal) return personal;
  }
  const wantedTrack = mentionedTrack(content.text) ??
    (route.type === "tasks" ? route.track : route.type === "self_study" ? "self_study" : null);
  if (wantedTrack) {
    const topics = await ctx.db.topicsOfChat(ctx.chatId);
    const topicsByThread = new Map(topics.map((topic) => [Number(topic.thread_id), topic]));
    const withTopic = candidates.map((task) => ({
      task,
      topic: task.thread_id === null ? null : topicsByThread.get(Number(task.thread_id)) ?? null,
    }));
    const match = withTopic.find(({ task, topic }) =>
      task.kind === wantedTrack || topic?.track === wantedTrack ||
      (topic?.name ? mentionedTrack(topic.name) === wantedTrack : false)
    );
    if (match) return match.task;
  }
  // Bo'limsiz oddiy guruhda vazifa `thread_id = null`, xabar esa thread 0 bilan keladi.
  const currentThread = Number(ctx.threadId ?? 0);
  const inThread = candidates.find((task) => Number(task.thread_id ?? 0) === currentThread);
  if (inThread) return inThread;
  // Boshqa bo'limdagi vazifani taxmin qilib olmaymiz: javob noto'g'ri vazifaga
  // baholanib ketmasin. Eski vazifaga javob berish uchun o'quvchi unga reply qiladi.
  return null;
}

async function routeGroupMessage(
  ctx: AppContext,
  route: ReturnType<typeof routeThread>,
  topic: TopicRow | null,
): Promise<void> {
  const message = ctx.message;
  if (!message) return;
  // Forum General: suhbat, vazifa ham, javob ham emas.
  if (isForumGeneral(ctx)) {
    logSkip(ctx, "forum_general");
    return;
  }
  const student = route.type === "student" ? await ctx.db.userById(route.userId) : null;
  const content = extractContent(message);
  const replyTo = message.reply_to_message;
  const repliedTask = replyTo && !replyTo.forum_topic_created
    ? await ctx.db.taskByMessage(ctx.chatId, replyTo.message_id)
    : null;

  if (route.type === "questions" && !repliedTask) {
    await maybeAnswerInQuestions(ctx);
    return;
  }
  // Boshqa bo'limlarda (General, ustozlar, noma'lum) bot jim turadi — spam yo'q.
  if (route.type === "staff" && !repliedTask) {
    logSkip(ctx, "staff_topic");
    return;
  }
  if (route.type === "ignored" && !repliedTask) {
    // «Ustozlar» bo'limi: bot aralashmaydi (u yerda vazifa ham berilmaydi).
    if (isStaffTopic(topic?.name)) {
      logSkip(ctx, "staff_topic");
      return;
    }
    // «Reyting / e'lon» bo'limi: vazifa va o'quvchi javobi qabul qilinmaydi.
    if (topic?.type === "announce" || classifyTopicName(topic?.name).type === "announce") {
      // O'quvchi noto'g'ri bo'limga javob tashlasa — jimgina yo'qolmasin, yo'naltiramiz.
      if (!ctx.isTeacher && content && !isChatterNotSubmission(content, false)) {
        await reply(ctx, T.wrongTopic);
      }
      logSkip(ctx, "announce_topic");
      return;
    }
    if (!ctx.isTeacher) {
      if (!content || isChatterNotSubmission(content, false)) {
        logSkip(ctx, "chatter", `type=${content?.contentType ?? "none"}`);
        return;
      }
      // Bo'lim turi belgilanmagan bo'lsa ham, unda faol vazifa bo'lsa javobni qabul qilamiz.
      const open = await ctx.db.latestTaskInThread(ctx.chatId, ctx.threadId);
      if (!open) {
        if (topic) await askTopicTypeOnce(ctx, topic);
        logSkip(ctx, "unknown_topic_no_task");
        return;
      }
    }
  }

  const kind: TaskKind = route.type === "self_study"
    ? "self_study"
    : route.type === "student"
    ? "personal"
    : "class";

  // Telegram guruh adminlari, bot adminlari va ustozlar vazifani oddiy xabar bilan bera oladi.
  const isAssigner = ctx.isTeacher;
  if (isAssigner) {
    if (
      route.type === "group_root" || route.type === "unknown_topic" || route.type === "questions"
    ) return;
    if (!content) return;
    // Ustoz ham suhbatlashadi: mavjud xabarga izoh yoki qisqa "yaxshi/ok" — yangi vazifa emas.
    if (replyTo && !replyTo.forum_topic_created && !hasMedia(content)) {
      logSkip(ctx, "teacher_reply");
      return;
    }
    if (isTeacherChatter(content, topic?.name ?? null)) {
      logSkip(ctx, "teacher_chatter");
      return;
    }
    await createTaskFromContent(ctx, kind, content, { assignedUserId: student?.id ?? null });
    // Turi belgilanmagan bo'limda vazifa saqlanib qoldi — ustozga bir marta eslatamiz.
    if (route.type === "ignored" && topic) await announceAutoTaskTopic(ctx, topic);
    return;
  }

  // --- O'quvchi yoki admin: vazifa javobini topshiradi ---
  const isTaskSection = route.type === "tasks" || route.type === "self_study" || route.type === "student";
  if (!isTaskSection && isChatterNotSubmission(content, Boolean(repliedTask))) return;
  const sender = await ensureUser(ctx);
  const canSubmit = sender.status === "active" &&
    (sender.role === "student" || sender.role === "admin");
  if (!canSubmit) {
    // Bloklangan / rad etilgan / ustoz. Ustoz javobi vazifa sifatida saqlanmaydi.
    logSkip(ctx, "not_active_student", `role=${sender.role} status=${sender.status}`);
    return;
  }

  if (route.type === "student" && student && student.id !== sender.id) return;

  const candidates = await ctx.db.answerableTasksInChat(sender.id, ctx.chatId);
  const task = repliedTask ??
    (content ? await chooseAnswerTask(ctx, candidates, route, content) : null);
  const realSubmission = content !== null && !isChatterNotSubmission(content, Boolean(repliedTask));
  const canStartOwnTask = route.type === "tasks" || route.type === "self_study" ||
    route.type === "student";
  if (!task) {
    if (route.type === "ignored" && topic && !topic.announced && !ctx.isTeacher) {
      await askTopicTypeOnce(ctx, topic);
    }
    const previous = await ctx.db.lastTaskInThreadAnyStatus(ctx.chatId, ctx.threadId);
    // Faol vazifa bor, lekin bu o'quvchi uni allaqachon baholagan — jim qolmaymiz.
    if (previous && previous.status === "active") {
      await ctx.tg.reactSafe(ctx.chatId, message.message_id, REACTION.nothing);
      await dmStudent(ctx, sender, T.alreadyGraded, {
        nudgeIn: { chatId: ctx.chatId, threadId: ctx.threadId, replyTo: message.message_id },
      });
      return;
    }
    // Bo'limda faol vazifa yo'q: o'quvchi o'zi boshlagan mashq baholanadi.
    // Eski yopilgan vazifa yangi ishni to'smaydi — "muddat o'tgan" faqat o'sha
    // vazifaga reply qilinganda aytiladi.
    if (realSubmission && canStartOwnTask) {
      await submitOptionalTask(ctx, sender, content);
      return;
    }
    // Bo'limda umuman vazifa yo'q: reaksiya va qisqa tushuntirish (jim qolmaydi).
    await ctx.tg.reactSafe(ctx.chatId, message.message_id, REACTION.nothing);
    if (canStartOwnTask) await reply(ctx, T.noTaskInTopic);
    logSkip(ctx, "no_open_task", `route=${route.type}`);
    return;
  }
  if (task.status === "deleted") return;
  // Yopilgan vazifaga kech javob: yo'qotmaymiz, ustoz qo'lda baholaydi.
  if (task.status !== "active") {
    if (!realSubmission) {
      await ctx.tg.reactSafe(ctx.chatId, message.message_id, REACTION.think);
      return;
    }
    await handleSubmission(ctx, task, sender, {
      forceManual: true,
      forceManualReason: "Yopilgan vazifaga kech javob",
    });
    return;
  }
  if ((task.kind === "personal" || task.kind === "bot") && task.assigned_user_id !== sender.id) {
    return;
  }
  await handleSubmission(ctx, task, sender);
}

/** Telegram albomidagi suratlar alohida update bo'lib keladi; ularni bitta javob sifatida yig'adi. */
async function collectPhotoAlbum(ctx: AppContext): Promise<boolean> {
  const message = ctx.message;
  if (!message?.media_group_id || !message.photo?.length) return false;
  await ctx.db.addMediaGroupMessage(message);
  // Albom bo'laklari odatda 1–2 soniyada keladi; funksiya taym-autidan oldin ulgurish uchun 1800 ms.
  await new Promise((resolve) => setTimeout(resolve, 1_800));
  const members = await ctx.db.claimMediaGroup(ctx.chatId, message.media_group_id);
  if (members.length === 0) return true;

  const photos = members.flatMap((item) => {
    const photo = item.photo?.[item.photo.length - 1];
    return photo ? [photo] : [];
  });
  if (photos.length === 0) return true;
  const primary = members[0];
  const caption = members.find((item) => item.caption)?.caption;
  const merged = {
    ...primary,
    photo: photos,
    media_group_file_ids: photos.map((photo) => photo.file_id),
    media_group_message_ids: members.map((item) => item.message_id),
    ...(caption ? { caption } : {}),
  };
  ctx.message = merged;
  ctx.update.message = merged;
  ctx.threadId = merged.message_thread_id ?? ctx.threadId;
  return false;
}

/** Guruh reytingi: faqat shu guruh a'zolari (boshqa guruh o'quvchilari aralashmaydi). */
async function groupLeaderboard(ctx: AppContext, since: Date | null) {
  const rows = await ctx.db.leaderboard(since, null);
  const members = await ctx.db.membersOfChat(ctx.chatId);
  if (members.length === 0) {
    const title = ctx.message?.chat.title ?? ctx.settings.group_title;
    return title ? rows.filter((row) => row.group_name === title) : rows;
  }
  const ids = new Set(members.map((member) => member.id));
  return rows.filter((row) => ids.has(Number(row.user_id)));
}

const ROLE_LABEL: Record<string, string> = {
  admin: "👑 Admin",
  teacher: "👨‍🏫 Ustoz",
  student: "🎓 O'quvchi",
};

function roleLabelOf(ctx: AppContext): string {
  if (ctx.isAdmin) return ROLE_LABEL.admin;
  if (ctx.isTeacher) return ROLE_LABEL.teacher;
  return ROLE_LABEL.student;
}

/**
 * Turi belgilanmagan bo'limda ustoz vazifasi qabul qilinganini aytadi va bo'limni
 * "vazifa" deb belgilaydi — keyingi o'quvchi javoblari jim tashlab yuborilmaydi.
 * Nomi aniq "e'tiborsiz" bo'limlar (Darslar, Chat, Ustozlar) o'z turida qoladi:
 * ularda vazifa baribir saqlanadi, lekin tur avtomatik o'zgartirilmaydi.
 */
async function announceAutoTaskTopic(ctx: AppContext, topic: TopicRow): Promise<void> {
  if (isStaffTopic(topic.name)) return;
  const guess = classifyTopicName(topic.name);
  const unknown = !topic.name || !guess.confident;
  const firstTime = await ctx.db.claimTopicAnnounce(topic.id);
  if (unknown && topic.type !== "task") {
    await ctx.db.updateTopic(topic.id, { type: "task" });
    topic = { ...topic, type: "task" };
  }
  if (!firstTime) return;
  await announceTopic(
    ctx,
    topic,
    fill(T.topicNewAutoTask, { name: esc(topic.name ?? `#${topic.thread_id}`) }),
  );
}

/** /bolimlar — guruh bo'limlari sog'ligi: nomi, turi, yo'nalishi va oxirgi vazifasi. */
async function showTopicsHealth(ctx: AppContext): Promise<void> {
  if (!ctx.isTeacher && !ctx.isAdmin) {
    await reply(ctx, T.onlyStaff);
    return;
  }
  const topics = await ctx.db.topicsOfChat(ctx.chatId);
  if (topics.length === 0) {
    await reply(ctx, T.topicsHealthEmpty);
    return;
  }
  const lines = [fill(T.topicsHealthTitle, { count: topics.length }), ""];
  for (const topic of topics.slice(0, 20)) {
    const guess = classifyTopicName(topic.name);
    const unsure = !topic.name || !guess.confident;
    const last = await ctx.db.lastTaskInThreadAnyStatus(ctx.chatId, topic.thread_id);
    lines.push(
      `• <b>${esc(topic.name ?? `#${topic.thread_id}`)}</b> — ${topicTypeLabel(topic.type)}` +
        (topic.track ? ` · ${esc(trackLabel(topic.track))}` : "") +
        (unsure ? " ⚠️ turi noma'lum" : ""),
    );
    lines.push(
      last
        ? `   📝 Oxirgi vazifa: #${last.id} · ${last.status}`
        : "   📝 Hali vazifa yo'q",
    );
  }
  await reply(ctx, lines.join("\n"));
}

/** /vazifalar — joriy guruhdagi faol vazifalar (yopish tugmalari bilan). */
async function listChatTasks(ctx: AppContext): Promise<void> {
  if (!ctx.isTeacher && !ctx.isAdmin) {
    await reply(ctx, T.onlyStaff);
    return;
  }
  const tasks = await ctx.db.activeTasksInChat(ctx.chatId, 10);
  if (tasks.length === 0) {
    await reply(ctx, T.tasksChatEmpty);
    return;
  }
  const lines = [fill(T.tasksChatTitle, { count: tasks.length }), ""];
  for (const task of tasks) {
    const due = task.due_at ? fmtDateTime(task.due_at, ctx.settings.tz) : "muddat belgilanmagan";
    lines.push(
      `#${task.id} · ${TASK_KIND_LABEL[task.kind]} · ${
        esc(truncate(task.title ?? task.prompt, 45))
      }`,
      `   ⏰ ${due}`,
    );
  }
  const rows = tasks.slice(0, 6).map((task) => [{
    text: `🔒 Yopish #${task.id}`,
    callback_data: `t:close:${task.id}`,
  }]);
  await reply(ctx, lines.join("\n"), { markup: { inline_keyboard: rows } });
}

/** /navbat — ustoz tekshirishini kutayotgan javoblar. */
async function showGradeQueue(ctx: AppContext): Promise<void> {
  if (!ctx.isTeacher && !ctx.isAdmin) {
    await reply(ctx, T.onlyStaff);
    return;
  }
  const queue = await ctx.db.manualQueueInChat(ctx.chatId, 6);
  if (queue.length === 0) {
    await reply(ctx, T.queueEmpty);
    return;
  }
  const lines = [fill(T.queueTitle, { count: queue.length }), ""];
  for (const submission of queue) {
    const student = await ctx.db.userById(submission.user_id);
    const task = await ctx.db.taskById(submission.task_id);
    lines.push(
      `#${submission.id} · <b>${esc(student?.full_name ?? "O'quvchi")}</b> · ${
        esc(truncate(task?.title ?? "Vazifa", 35))
      }`,
      `   ${submission.file_name ? `📎 ${esc(truncate(submission.file_name, 26))}` : submission.content_type}` +
        (submission.ai_score !== null ? ` · AI ${fmtPoints(submission.ai_score)}` : ""),
    );
    if (submission.ai_feedback) {
      lines.push(`   📌 ${esc(truncate(submission.ai_feedback, 110))}`);
    }
  }
  const rows = queue.map((submission) => [{
    text: `Baholash #${submission.id}`,
    callback_data: `g:${submission.id}:ask`,
  }]);
  await reply(ctx, lines.join("\n"), { markup: { inline_keyboard: rows } });
}

/**
 * /hisobot — vazifa bo'yicha topshirganlar va topshirmaganlar ro'yxati.
 * Vazifa xabariga reply qilib yoki /hisobot <vazifa raqami> bilan ishlaydi.
 */
async function sendDeadlineReport(ctx: AppContext, raw: string): Promise<void> {
  if (!ctx.isTeacher && !ctx.isAdmin) {
    await reply(ctx, T.onlyStaff);
    return;
  }
  const replyTo = ctx.message?.reply_to_message;
  let task: TaskRow | null = null;
  if (replyTo) task = await ctx.db.taskByMessage(ctx.chatId, replyTo.message_id);
  else if (/^\d+$/.test(raw.trim())) task = await ctx.db.taskById(Number(raw.trim()));
  if (!task || (task.chat_id && Number(task.chat_id) !== ctx.chatId)) {
    await reply(ctx, T.hisobotNoTask);
    return;
  }

  const adminIds = typeof ctx.db.adminStudentIds === "function"
    ? await ctx.db.adminStudentIds(ctx.chatId)
    : new Set<number>();
  const members = (await ctx.db.membersOfChat(ctx.chatId))
    .filter((row) =>
      row.status === "active" && (row.role === "student" || adminIds.has(Number(row.id)))
    );
  const submitted = await ctx.db.submittedUserIds(task.id);
  const { done, missing } = splitSubmitters(members, submitted);
  const group = ctx.message?.chat.title ?? ctx.settings.group_title ?? "guruh";
  const title = esc(truncate(task.title ?? task.prompt, 70));
  await reply(
    ctx,
    missing.length === 0
      ? fill(T.deadlineReportAll, {
        title,
        group: esc(group),
        submitted: done.length,
        total: members.length,
      })
      : fill(T.deadlineReport, {
        title,
        group: esc(group),
        submitted: done.length,
        total: members.length,
        missing: missing.length,
        names: mentionList(missing),
      }),
  );
}

/** /stat — guruh bo'yicha qisqa statistika. */
async function showChatStats(ctx: AppContext): Promise<void> {
  if (!ctx.isTeacher && !ctx.isAdmin) {
    await reply(ctx, T.onlyStaff);
    return;
  }
  const since = new Date(Date.now() - 86_400_000);
  const stats = await ctx.db.chatStats(ctx.chatId, since);
  const members = await ctx.db.membersOfChat(ctx.chatId);
  await reply(ctx, fill(T.statTitle, {
    tasks: stats.activeTasks,
    today: stats.todaySubmissions,
    queue: stats.queue,
    members: members.length,
  }));
}

/** /profil — o'quvchi haqida qisqa ma'lumot (xabariga reply yoki ism bilan). */
async function showStudentProfile(ctx: AppContext, query: string): Promise<void> {
  if (!ctx.isTeacher && !ctx.isAdmin) {
    await reply(ctx, T.onlyStaff);
    return;
  }
  const replyFrom = ctx.message?.reply_to_message?.from;
  const student = replyFrom
    ? await ctx.db.userByTg(replyFrom.id)
    : query
    ? await ctx.db.findStudent(query)
    : null;
  if (!student) {
    await reply(ctx, T.studentNotFound);
    return;
  }
  const rows = await ctx.db.leaderboard(null, null);
  const stat = rows.find((row) => Number(row.user_id) === student.id);
  const submissions = await ctx.db.userSubmissions(student.id, 30);
  // Uzrli javoblar "bajarilgan" ham, "kutilmoqda" ham, "bajarilmadi" ham emas.
  const done = submissions.filter((item) => isScored(item)).length;
  const waiting = submissions.filter((item) => isWaiting(item)).length;
  const missed = submissions.filter((item) => isMissed(item)).length;
  const active = await ctx.db.activeTasksForStudent(student);
  await reply(ctx, fill(T.profileTitle, {
    name: esc(student.full_name ?? "O'quvchi"),
    role: ` · ${ROLE_LABEL[student.role] ?? student.role}`,
    points: fmtPoints(stat?.points ?? 0),
    place: stat?.place ? `${stat.place}/${rows.length}` : "—",
    tasks: active.length,
    done,
    pending: waiting,
    missed,
    id: student.tg_id,
  }));
}

/** /ball — faqat admin: o'quvchiga qo'lda ball yozish. */
async function adjustStudentPoints(ctx: AppContext, raw: string): Promise<void> {
  if (!ctx.isAdmin) {
    await reply(ctx, T.onlyAdmin);
    return;
  }
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  const replyFrom = ctx.message?.reply_to_message?.from;
  const first = (parts[0] ?? "").replace(",", ".");
  let target: UserRow | null = null;
  let valueText = "";
  if (replyFrom && first !== "" && Number.isFinite(Number(first))) {
    target = await ctx.db.userByTg(replyFrom.id);
    valueText = first;
  } else if (parts.length >= 2) {
    const who = parts[0].replace(/^@/, "");
    target = /^\d{5,}$/.test(who)
      ? await ctx.db.userByTg(Number(who))
      : await ctx.db.userByUsername(who);
    valueText = parts[1];
  }
  if (!target) {
    await reply(ctx, T.pointsNeedUser);
    return;
  }
  if (target.role !== "student") {
    await reply(ctx, "Ball faqat o'quvchiga yoziladi.");
    return;
  }
  const value = Number(valueText.replace(",", "."));
  if (!Number.isFinite(value) || value === 0 || value < -100 || value > 100) {
    await reply(ctx, T.pointsBad);
    return;
  }
  await ctx.db.upsertPointEvent({
    user_id: target.id,
    kind: "adjustment",
    points: value,
    note: `Qo'lda: ${ctx.sender.id}`,
  });
  await reply(ctx, fill(T.pointsAdjusted, {
    name: esc(target.full_name ?? "O'quvchi"),
    points: `${value > 0 ? "+" : ""}${fmtPoints(value)}`,
  }));
}

/** /vazifalarim — o'quvchi o'zining faol vazifalarini guruhda ko'radi. */
async function showMyTasksInGroup(ctx: AppContext): Promise<void> {
  const sender = await ensureUser(ctx);
  if (sender.role !== "student" || sender.status !== "active") {
    await reply(ctx, T.onlyStudent);
    return;
  }
  await reply(ctx, await renderMyTasks(ctx, sender));
}

export async function handleGroup(ctx: AppContext): Promise<void> {
  const settings = ctx.settings;
  const text = ctx.message?.text ?? "";

  // Guruh admini ham /bolim va vazifa berish huquqiga ega; bot adminlari alohida taniladi.
  await recognizeTelegramStaff(ctx);
  // ADMIN_TELEGRAM_IDS faqat birinchi adminni belgilaydi; keyingi manba — bazadagi rol.
  if (!ctx.user && (ctx.isAdmin || adminTgIds().includes(ctx.sender.id))) await ensureUser(ctx);

  if (isCommand(text, "/ulash")) {
    await linkGroup(ctx);
    return;
  }
  // Har bir guruh alohida ulanadi: bot bir nechta guruhda bir vaqtda ishlaydi.
  const linked = Number(settings.group_chat_id) === ctx.chatId ||
    (await ctx.db.isLinkedChat(ctx.chatId));
  if (!linked) {
    logSkip(ctx, "group_not_linked");
    if (isCommand(text, "/start")) await reply(ctx, T.groupNotLinked);
    return;
  }

  if (!ctx.user && ctx.isTeacher && !ctx.anonymousGroupAdmin) await ensureUser(ctx);

  // A'zolik va guruh nomi: ro'yxatlar faqat shu guruh o'quvchilarini ko'rsatadi.
  if (ctx.user) {
    await ctx.db.touchMember(ctx.chatId, ctx.user.id);
    const chatTitle = ctx.message?.chat.title ?? ctx.settings.group_title ?? null;
    if (ctx.user.role === "admin" && ctx.user.status === "active") {
      // Admin-o'quvchi: group_members(admin_student) + users.group_name sinxronligi.
      if (typeof ctx.db.ensureAdminStudent === "function") {
        await ctx.db.ensureAdminStudent(ctx.chatId, ctx.user.id, chatTitle);
      }
      if (chatTitle && ctx.user.group_name !== chatTitle) {
        ctx.user = { ...ctx.user, group_name: chatTitle };
      }
    } else if (chatTitle && !ctx.user.group_name) {
      ctx.user = await ctx.db.updateUser(ctx.user.id, { group_name: chatTitle });
    }
  }

  if (await collectPhotoAlbum(ctx)) return;

  if (ctx.message?.forum_topic_created || ctx.message?.forum_topic_edited) {
    await trackTopic(ctx);
    return;
  }

  // Tahrirlangan xabar yangi topshiriq emas (faqat ustoz vazifa matnini to'g'rilashi mumkin).
  if (ctx.update.edited_message) {
    await updateTaskFromEdit(ctx);
    return;
  }

  if (isCommand(text, "/bolim")) {
    await showTopicType(ctx);
    return;
  }
  if (isCommand(text, "/settopic")) {
    await setTopicRole(ctx, commandArgs(text, "/settopic"));
    return;
  }
  if (isCommand(text, "/yonalish")) {
    await setTrack(ctx, commandArgs(text, "/yonalish"));
    return;
  }
  if (isCommand(text, "/id")) {
    await reply(ctx, fill(T.idText, { id: ctx.sender.id }));
    return;
  }
  if (isCommand(text, "/qoidalar")) {
    await postGroupRules(ctx);
    return;
  }
  if (isCommand(text, "/reyting") || isCommand(text, "/leaderboard") || isCommand(text, "/hafta")) {
    const weekly = isCommand(text, "/hafta");
    const since = weekly ? startOfWeek(new Date(), ctx.settings.tz) : null;
    const rows = await groupLeaderboard(ctx, since);
    await sendLeaderboardCard(ctx.tg, ctx.chatId, rows, {
      period: weekly ? "week" : "all",
      threadId: ctx.threadId,
      replyTo: ctx.message?.message_id,
      meTgId: ctx.sender.id,
    });
    return;
  }
  if (isCommand(text, "/oquvchilar")) {
    if (!ctx.isTeacher && !ctx.isAdmin) {
      await reply(ctx, T.onlyStaff);
      return;
    }
    const rows = await groupLeaderboard(ctx, null);
    await sendLeaderboardCard(ctx.tg, ctx.chatId, rows, {
      period: "all",
      threadId: ctx.threadId,
      replyTo: ctx.message?.message_id,
    });
    return;
  }
  if (isCommand(text, "/yordam") || isCommand(text, "/help")) {
    const help = ctx.isAdmin ? T.helpAdmin : ctx.isTeacher ? T.helpStaff : T.helpStudent;
    await reply(ctx, `${fill(T.roleHeader, { role: roleLabelOf(ctx) })}\n\n${help}`);
    return;
  }
  if (isCommand(text, "/mavzu")) {
    await bindTopic(ctx, commandArgs(text, "/mavzu"));
    return;
  }
  if (isCommand(text, "/bogla")) {
    await bindStudent(ctx, commandArgs(text, "/bogla"));
    return;
  }
  if (isCommand(text, "/muddat")) {
    await setDueDate(ctx, commandArgs(text, "/muddat"));
    return;
  }
  if (isCommand(text, "/vazifa")) {
    if (!ctx.isTeacher && !ctx.isAdmin) {
      await reply(ctx, T.onlyStaff);
      return;
    }
    const content = extractContent(ctx.message!);
    const prompt = commandArgs(text, "/vazifa");
    if (!content || prompt.trim().length < 3) {
      await reply(
        ctx,
        "Vazifa matnini buyruqdan keyin yozing. Masalan: /vazifa 5 ta gap yozing, muddat: 3 kun",
      );
      return;
    }
    await createTaskFromContent(ctx, "class", { ...content, text: prompt });
    return;
  }
  if (isCommand(text, "/yopish")) {
    await closeTask(ctx);
    return;
  }
  if (isCommand(text, "/ochirish")) {
    await closeTask(ctx, true);
    return;
  }
  if (isCommand(text, "/bahola")) {
    await gradeByReply(ctx, commandArgs(text, "/bahola"));
    return;
  }
  if (isCommand(text, "/uzrli")) {
    await handleExcuseCommand(ctx, commandArgs(text, "/uzrli"));
    return;
  }
  if (isCommand(text, "/vazifalar") || isCommand(text, "/vazifalar_royxati")) {
    await listChatTasks(ctx);
    return;
  }
  if (isCommand(text, "/navbat") || isCommand(text, "/tekshir")) {
    await showGradeQueue(ctx);
    return;
  }
  if (isCommand(text, "/hisobot")) {
    await sendDeadlineReport(ctx, commandArgs(text, "/hisobot"));
    return;
  }
  if (isCommand(text, "/stat") || isCommand(text, "/statistika")) {
    await showChatStats(ctx);
    return;
  }
  if (isCommand(text, "/bolimlar")) {
    await showTopicsHealth(ctx);
    return;
  }
  if (isCommand(text, "/profil") || isCommand(text, "/kim")) {
    const command = isCommand(text, "/profil") ? "/profil" : "/kim";
    await showStudentProfile(ctx, commandArgs(text, command));
    return;
  }
  if (isCommand(text, "/ball")) {
    await adjustStudentPoints(ctx, commandArgs(text, "/ball"));
    return;
  }
  if (isCommand(text, "/vazifalarim") || isCommand(text, "/mening_vazifalarim")) {
    await showMyTasksInGroup(ctx);
    return;
  }
  if (isCommand(text, "/topshiraolmadim")) {
    const sender = await ensureUser(ctx);
    if (sender.role !== "student" || sender.status !== "active") return;
    const task = await ctx.db.latestTaskInThread(ctx.chatId, ctx.threadId);
    if (!task) {
      await ctx.tg.reactSafe(ctx.chatId, ctx.message?.message_id, REACTION.nothing);
      return;
    }
    await handleSubmission(ctx, task, sender, {
      forceManual: true,
      forceManualReason: "O'quvchi topshira olmadi deb yozdi",
    });
    return;
  }
  if (isCommand(text, "/panel") || isCommand(text, "/fikr")) {
    await reply(ctx, T.onlyPrivate);
    return;
  }
  if (text.startsWith("/")) return; // boshqa buyruqlar (boshqa botlarniki ham bo'lishi mumkin)

  const topicOwner = ctx.threadId ? await ctx.db.userByThread(ctx.threadId) : null;
  let topic = topicOwner ? null : await trackTopic(ctx);
  // "E'tiborsiz" qolib ketgan vazifa bo'limini nomidan tiklaymiz — ustoz xabari yo'qolmasin.
  if (topic && (ctx.isTeacher || ctx.isAdmin)) topic = await repairIgnoredTopic(ctx, topic);
  const route = routeThread({
    chatId: ctx.chatId,
    threadId: ctx.threadId,
    settings: { ...settings, group_chat_id: ctx.chatId },
    student: topicOwner ? { userId: topicOwner.id, tgId: Number(topicOwner.tg_id) } : null,
    topic: topic ? { type: topic.type, track: topic.track } : null,
  });

  if (route.type === "not_group") return;
  await routeGroupMessage(ctx, route, topic);
}
