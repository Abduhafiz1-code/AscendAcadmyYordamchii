import { answerQuestion as askAi, AiError } from "../ai.ts";
import { aiConfig } from "../env.ts";
import { bumpAiCounter, freshCounters, reply, type AppContext } from "../context.ts";
import { getAiRuntime } from "../logic/aiSettings.ts";
import { esc } from "../logic/format.ts";
import { fill, T } from "../texts.ts";
import type { UserRow } from "../types.ts";

/** AI ustoz: savol-javob, kunlik limit bilan. */
export async function answerQuestion(ctx: AppContext, rawQuestion: string): Promise<void> {
  const question = rawQuestion.trim();
  if (!question) {
    await reply(ctx, T.askQuestion);
    return;
  }
  // AI repetitor o'z limitida (users.ai_count / ai_tutor_per_day) qoladi.
  // Topshiriq tekshiruvi limiti (bot_settings.ai.daily_limit_per_student) bunga ta'sir qilmaydi.
  const runtime = await getAiRuntime(ctx.db, ctx.settings);
  const model = runtime.model ?? ctx.settings.ai_model;
  if (!runtime.enabled || !aiConfig(model)) {
    await reply(ctx, T.aiOff);
    return;
  }

  const isStudent = ctx.user?.role === "student" && ctx.user.status === "active";
  let fresh: UserRow | null = null;
  if (isStudent && ctx.user) {
    fresh = await freshCounters(ctx, ctx.user);
    if (fresh.ai_count >= ctx.settings.ai_tutor_per_day) {
      await reply(ctx, fill(T.aiLimit, { limit: ctx.settings.ai_tutor_per_day }));
      return;
    }
  }

  let placeholder: number;
  try {
    placeholder = await reply(ctx, T.aiThinking);
  } catch {
    return;
  }

  try {
    const answer = await askAi({
      question,
      studentName: ctx.user?.full_name ?? "O'quvchi",
      settingsModel: model,
      providers: runtime.providers,
      pricing: runtime.pricing,
      meta: {
        purpose: "tutor",
        userId: ctx.user?.id ?? null,
      },
    });
    await ctx.tg.editMessage(ctx.chatId, placeholder, esc(answer));
    // Kunlik limit faqat muvaffaqiyatli javobdan keyin sanaladi — xato javob kvotani yeb qo'ymaydi.
    if (fresh) await bumpAiCounter(ctx, fresh);
  } catch (error) {
    const reason = error instanceof AiError ? error.reason : "AI xatosi";
    console.error("AI ustoz xatosi", reason);
    await ctx.tg.editMessage(
      ctx.chatId,
      placeholder,
      ctx.isAdmin ? `${T.aiFailed}\n\n<code>${esc(reason.slice(0, 300))}</code>` : T.aiFailed,
    );
  }
}
