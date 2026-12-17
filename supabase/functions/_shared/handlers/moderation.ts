/**
 * Guruh moderatsiyasi: arzon filtr → (shubhali bo'lsa) AI → moderation_events.
 *
 * - O'quvchi xabarining TO'LIQ matni saqlanmaydi: maks 80 belgi tozalangan
 *   excerpt (havola/telefon/username olib tashlangan) yoki NULL (D15).
 * - Bot yumshoq ogohlantiradi (conflict shabloni, cooldown bilan) va faqat shu
 *   guruh ustozi(lar)iga mazmunsiz xabar yuboradi.
 * - Bot o'z xabarlariga, ustoz/admin xabarlariga javob bermaydi.
 * - Avtomatik mute/ban/o'chirish YO'Q. Qaror faqat inline tugma orqali, faqat
 *   guruh ustozi yoki admin tomonidan va faqat o'quvchiga nisbatan.
 */
import { type AppContext, reply } from "../context.ts";
import { classifyModeration } from "../ai.ts";
import { getAiRuntime } from "../logic/aiSettings.ts";
import { esc, fmtDateTime, truncate } from "../logic/format.ts";
import {
  analyzeModeration,
  buildExcerpt,
  canMuteTarget,
  isEligibleActor,
  isEventStale,
  moderationLink,
  moderationSettingsFromBot,
  moderationTeacherKey,
  moderationWarningKey,
  parseModerationSettings,
  shouldModerateSender,
} from "../logic/moderation.ts";
import {
  outboxDedupeKey,
  type OutboxInput,
} from "../logic/outbox.ts";
import { loadTemplateRows, templateText } from "../logic/templates.ts";
import { isCommand } from "../telegram.ts";

const recentByUser = new Map<string, { text: string; at: number }[]>();

function remember(key: string, text: string, at: number): void {
  const list = recentByUser.get(key) ?? [];
  list.push({ text, at });
  const kept = list.filter((item) => at - item.at <= 60_000).slice(-10);
  recentByUser.set(key, kept);
}

export function resetModerationMemory(): void {
  recentByUser.clear();
}

export interface ModerationOutcome {
  handled: boolean;
  flagged: boolean;
  usedAi: boolean;
  eventId?: number;
}

/** Guruhdagi o'quvchi xabarini tekshiradi. Xato tashqariga chiqmaydi. */
export async function handleModeration(ctx: AppContext): Promise<ModerationOutcome> {
  const message = ctx.message;
  if (!message || !ctx.isGroup) return { handled: false, flagged: false, usedAi: false };
  const text = (message.text ?? message.caption ?? "").trim();
  if (!shouldModerateSender({
    isBot: Boolean(ctx.sender.is_bot),
    isTeacher: ctx.isTeacher,
    isAdmin: ctx.isAdmin,
    role: ctx.user?.role ?? null,
    status: ctx.user?.status ?? null,
    text,
    isCommand: isCommand(message, "/"),
  })) {
    return { handled: false, flagged: false, usedAi: false };
  }
  const student = ctx.user;
  if (!student) return { handled: false, flagged: false, usedAi: false };

  const bot = await ctx.db.getBotSettings(["moderation", "group_guard"]).catch(() => ({}));
  const settings = moderationSettingsFromBot(bot);
  if (!settings.enabled) return { handled: false, flagged: false, usedAi: false };

  let groupId: number | null = null;
  try {
    groupId = (await ctx.db.groupByChat(ctx.chatId))?.id ?? null;
  } catch {
    groupId = null;
  }

  const now = new Date();
  const key = `${ctx.chatId}:${student.id}`;
  const recent = recentByUser.get(key) ?? [];
  const runtime = await getAiRuntime(ctx.db, ctx.settings).catch(() => null);
  const analysis = await analyzeModeration(
    { text, recent, nowMs: now.getTime(), groupId },
    settings,
    runtime
      ? {
        aiEnabled: () => Promise.resolve(runtime.enabled),
        consumeGroupQuota: (gid, limit) => ctx.db.consumeModerationAi(gid, limit),
        classify: (raw) =>
          classifyModeration({
            text: raw,
            settingsModel: runtime.model,
            providers: runtime.providers,
            pricing: runtime.pricing,
            meta: { purpose: "moderation", groupId, userId: student.id },
          }),
      }
      : undefined,
  );
  remember(key, text, now.getTime());

  if (!analysis.flagged) {
    return { handled: true, flagged: false, usedAi: analysis.usedAi };
  }

  const excerpt = buildExcerpt(text, settings);
  const severity = analysis.confidence >= 0.85 ? "high" : analysis.confidence >= 0.6 ? "medium" : "low";
  const detail = [
    analysis.usedAi ? "filtr+AI" : "filtr",
    analysis.quotaExhausted ? "AI limiti tugagan" : null,
    analysis.aiError ? "AI xatosi" : null,
  ].filter(Boolean).join(", ");
  let eventId: number | undefined;
  try {
    const event = await ctx.db.createModerationEvent({
      chat_id: ctx.chatId,
      message_id: message.message_id ?? null,
      user_id: student.id,
      group_id: groupId,
      kind: analysis.kind,
      severity,
      detail,
      excerpt,
      confidence: Number(analysis.confidence.toFixed(3)),
      signals: {
        words: analysis.signals.words,
        caps: analysis.signals.caps,
        repeat: analysis.signals.repeat,
        flood: analysis.signals.flood,
        lesson_context: analysis.signals.lessonContext,
        used_ai: analysis.usedAi,
      },
    });
    eventId = event.id;
    void event;
  } catch (error) {
    console.error("moderation_events yozilmadi", error);
    return { handled: true, flagged: true, usedAi: analysis.usedAi };
  }

  // 1) Yumshoq ogohlantirish (conflict shabloni), cooldown bilan, outbox orqali.
  if (settings.warningEnabled) {
    const cooldownSince = new Date(now.getTime() - settings.cooldownMinutes * 60_000).toISOString();
    const inCooldown = settings.cooldownMinutes > 0 &&
      await ctx.db.hasRecentModerationWarning(ctx.chatId, student.id, cooldownSince).catch(() => false);
    if (!inCooldown) {
      const rows = await loadTemplateRows(ctx.db, ctx.chatId);
      const rendered = templateText(rows, "conflict", ctx.chatId, {
        ism: student.full_name ?? "O'quvchi",
        name: student.full_name ?? "O'quvchi",
        guruh: ctx.settings.group_title ?? (await ctx.db.chatTitle(ctx.chatId).catch(() => null)) ?? "",
        vazifa: "",
        muddat: "",
        link: "",
      });
      if (rendered.enabled) {
        const input: OutboxInput = {
          chat_id: ctx.chatId,
          thread_id: ctx.threadId ?? null,
          kind: "conflict",
          text: rendered.text,
          dedupe_key: moderationWarningKey(ctx.chatId, message.message_id, student.id),
          reply_to_message_id: message.message_id ?? null,
          scheduled_at: now.toISOString(),
        };
        const queued = await ctx.db.enqueueOutbox(input).catch(() => false);
        if (queued) {
          await ctx.db.updateModerationEvent(eventId, {
            warning_sent_at: now.toISOString(),
            status: "warned",
          }).catch(() => undefined);
        }
      }
    }
  }

  // 2) Faqat shu guruh ustozi(lar)iga mazmunsiz xabar + qaror tugmalari.
  const teachers = await ctx.db.groupTeacherTgIds(ctx.chatId).catch(() => []);
  if (teachers.length > 0 && eventId) {
    const textForStaff = [
      "⚠️ <b>Ehtimoliy janjal</b>",
      "",
      `👤 O'quvchi: ${esc(truncate(student.full_name ?? "O'quvchi", 60))}`,
      `🕘 Vaqt: ${fmtDateTime(now.toISOString(), ctx.settings.tz)}`,
      `🏷 Tur: ${esc(analysis.kind)}`,
      message.message_id ? `🔗 Havola: ${moderationLink(ctx.chatId, message.message_id)}` : "",
      "",
      "Qaror sizniki: mute qilish yoki kechirish. Xabar matni saqlanmadi.",
    ].filter((line, index, all) => !(line === "" && all[index - 1] === "")).join("\n");
    const markup = {
      inline_keyboard: [[
        { text: "🔇 Mute 10 daq", callback_data: `mod:mute:${eventId}` },
        { text: "✅ Kechirish", callback_data: `mod:ok:${eventId}` },
      ]],
    };
    let notified = false;
    for (const tgId of teachers) {
      const queued = await ctx.db.enqueueOutbox({
        chat_id: Number(tgId),
        kind: "conflict_teacher",
        text: textForStaff,
        dedupe_key: moderationTeacherKey(Number(tgId), eventId),
        reply_markup: markup,
        scheduled_at: now.toISOString(),
      }).catch(() => false);
      if (queued) notified = true;
    }
    if (notified) {
      await ctx.db.updateModerationEvent(eventId, { teacher_notified_at: now.toISOString() })
        .catch(() => undefined);
    }
  }

  return { handled: true, flagged: true, usedAi: analysis.usedAi, eventId };
}

/** Inline tugma: mod:mute:<eventId> | mod:ok:<eventId>. */
export async function handleModerationCallback(
  ctx: AppContext,
  parts: string[],
): Promise<{ message?: string; toast: string }> {
  const decision = parts[1] === "mute" ? "mute" : parts[1] === "ok" ? "dismiss" : "";
  const eventId = Number(parts[2]);
  if (!decision || !Number.isFinite(eventId)) return { toast: "Noto'g'ri tugma" };

  const event = await ctx.db.moderationEventById(eventId);
  if (!event || event.chat_id == null) return { toast: "Hodisa topilmadi" };

  // Callback guruhdan kelsa — aynan shu guruh hodisasi bo'lishi shart.
  const callbackChatType = ctx.callback?.message?.chat.type ?? "private";
  if (callbackChatType !== "private" && Number(ctx.callback?.message?.chat.id) !== Number(event.chat_id)) {
    return { toast: "Bu hodisa boshqa guruhga tegishli" };
  }

  // Bosuvchining huquqi bazadan tekshiriladi (callback_data ga ishonilmaydi).
  const actor = await ctx.db.userByTg(ctx.sender.id);
  if (!actor || actor.status !== "active") return { toast: "Ruxsat yo'q" };
  const isTeacherOfGroup = await ctx.db.isGroupTeacher(Number(event.chat_id), actor.id)
    .catch(() => false);
  if (!isEligibleActor(actor.role, isTeacherOfGroup)) {
    return { toast: "Faqat shu guruh ustozi yoki admin bosa oladi" };
  }

  const now = new Date();
  const bot = await ctx.db.getBotSettings(["moderation"]).catch(() => ({}));
  const settings = parseModerationSettings(
    (bot as Record<string, Record<string, unknown> | null>).moderation ?? null,
    null,
  );
  if (isEventStale(event.created_at, now, settings.eventMaxAgeMs)) {
    return { toast: "Hodisa eskirgan — qaror qabul qilib bo'lmaydi" };
  }
  if (event.status !== "new" && event.status !== "warned") {
    return { toast: "Bu hodisa allaqachon ko'rilgan" };
  }

  const editCard = async (text: string): Promise<void> => {
    const message = ctx.callback?.message;
    if (!message) return;
    try {
      await ctx.tg.editMessage(message.chat.id, message.message_id, text);
    } catch {
      // tahrirlab bo'lmasa — jim o'tamiz (asosiy qaror bajarilgan).
    }
  };

  if (decision === "dismiss") {
    const claimed = await ctx.db.claimModerationDecision(
      eventId,
      Number(event.chat_id),
      "dismissed",
      actor.id,
      now.toISOString(),
    );
    if (!claimed) return { toast: "Bu hodisa allaqachon ko'rilgan" };
    await ctx.db.writeAudit({
      action: "moderation.dismiss",
      entity: "moderation_events",
      entity_id: String(eventId),
      detail: {
        chat_id: Number(event.chat_id),
        target_user_id: event.user_id,
        decision: "dismiss",
        actor_user_id: actor.id,
      },
    }).catch(() => undefined);
    await editCard("✅ Hodisa kechirildi. Jazo qo'llanmadi.");
    return { toast: "Kechirildi", message: "✅ Hodisa kechirildi. Jazo qo'llanmadi." };
  }

  // Mute: faqat o'quvchiga va faqat bir marta.
  const target = event.user_id ? await ctx.db.userById(Number(event.user_id)) : null;
  if (!canMuteTarget(target) || !target) {
    return { toast: "Mute faqat o'quvchiga qo'llanadi" };
  }
  const claimed = await ctx.db.claimModerationDecision(
    eventId,
    Number(event.chat_id),
    "muted",
    actor.id,
    now.toISOString(),
  );
  if (!claimed) return { toast: "Bu hodisa allaqachon ko'rilgan" };

  const until = Math.floor((now.getTime() + 10 * 60_000) / 1000);
  try {
    await ctx.tg.restrictChatMember(Number(event.chat_id), Number(target.tg_id), until, {
      can_send_messages: false,
    });
  } catch (error) {
    // Mute bajarilmadi — hodisani qayta qaror kutayotgan holatga qaytaramiz.
    await ctx.db.updateModerationEvent(eventId, {
      status: "new",
      acted_by: null,
      acted_at: null,
    }).catch(() => undefined);
    const message = error instanceof Error ? error.message : "";
    if (/not enough rights|administrator|admin required|chat_admin_required|can't restrict/i.test(message)) {
      return { toast: "Botda mute qilish huquqi yetarli emas. Botni admin qilib, «Ban users» huquqini bering." };
    }
    return { toast: "Mute qilinmadi. Birozdan so'ng qayta urinib ko'ring." };
  }

  await ctx.db.writeAudit({
    action: "moderation.mute",
    entity: "moderation_events",
    entity_id: String(eventId),
    detail: {
      chat_id: Number(event.chat_id),
      target_user_id: Number(target.id),
      decision: "mute",
      duration_minutes: 10,
      actor_user_id: actor.id,
    },
  }).catch(() => undefined);
  await editCard(
    `🔇 O'quvchi 10 daqiqaga cheklandi: ${esc(truncate(target.full_name ?? "O'quvchi", 60))}`,
  );
  return { toast: "Mute 10 daq", message: "Mute qo'llandi" };
}

export { reply };
