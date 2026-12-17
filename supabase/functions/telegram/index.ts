// Telegram webhook: Supabase Edge Function. Server yo'q — hamma ish shu yerda.
import { buildContext } from "../_shared/context.ts";
import { db } from "../_shared/db.ts";
import { env } from "../_shared/env.ts";
import {
  isSchemaError,
  logError,
  reportCriticalError,
  reportSchemaError,
} from "../_shared/logic/alerts.ts";
import { background, jsonResponse } from "../_shared/runtime.ts";
import { botApi } from "../_shared/telegram.ts";
import { setAiTelemetrySink } from "../_shared/logic/aiTelemetry.ts";
import { handleCallback } from "../_shared/handlers/callbacks.ts";
import { handleGroup } from "../_shared/handlers/group.ts";
import { handleModeration } from "../_shared/handlers/moderation.ts";
import { handlePrivate } from "../_shared/handlers/private.ts";
import { handleSystemUpdate } from "../_shared/handlers/system.ts";
import type { TgUpdate } from "../_shared/types.ts";

function wireAiTelemetry(database: ReturnType<typeof db>): void {
  setAiTelemetrySink({
    insertAiCheck: (record) => database.insertAiCheck(record as unknown as Record<string, unknown>),
    insertAiUsage: (record) => database.insertAiUsage(record as unknown as Record<string, unknown>),
    insertErrorLog: (record) => database.insertErrorLog(record as unknown as Record<string, unknown>),
  });
}

async function handleUpdate(update: TgUpdate): Promise<void> {
  const database = db();
  wireAiTelemetry(database);
  const tg = botApi();
  if (update.message?.new_chat_members) {
    for (const member of update.message.new_chat_members) {
      if (member.is_bot) continue;
      const nickname = member.username
        ? `@${member.username}`
        : [member.first_name, member.last_name].filter(Boolean).join(" ").trim();
      const existing = await database.userByTg(member.id);
      if (existing) {
        await database.updateUser(existing.id, {
          full_name: nickname || "O'quvchi",
          username: member.username ?? existing.username,
          role: existing.role === "admin" || existing.role === "teacher" ? existing.role : "student",
          status: "active",
          group_name: update.message.chat.title ?? existing.group_name,
        });
      } else {
        await database.createUser({
          tg_id: member.id,
          full_name: nickname || "O'quvchi",
          username: member.username ?? null,
          group_name: update.message.chat.title ?? null,
          role: "student",
          status: "active",
          approved_at: new Date().toISOString(),
        });
      }
    }
  }
  const ctx = await buildContext(update, database, tg);
  if (!ctx) return;

  if (ctx.callback) {
    await handleCallback(ctx);
    return;
  }
  if (ctx.isChannel) return;
  if (ctx.isGroup) {
    // Janjal/spam filtri xabarni qayta ishlashni to'xtatmaydi.
    try {
      await handleModeration(ctx);
    } catch (error) {
      console.error("moderatsiya xatosi", error);
    }
    await handleGroup(ctx);
    return;
  }
  await handlePrivate(ctx);
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "GET") {
    return jsonResponse({ ok: true, service: "ascend-academy-bot", mode: "webhook" });
  }
  if (req.method !== "POST") {
    return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
  }

  const secret = env("TELEGRAM_WEBHOOK_SECRET");
  if (secret && req.headers.get("x-telegram-bot-api-secret-token") !== secret) {
    return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  }

  let update: TgUpdate;
  try {
    update = await req.json() as TgUpdate;
  } catch {
    return jsonResponse({ ok: false, error: "invalid_json" }, 400);
  }
  if (!update || typeof update.update_id !== "number") {
    return jsonResponse({ ok: false, error: "invalid_update" }, 400);
  }

  const database = db();
  const tg = botApi();
  const context = {
    updateId: update.update_id,
    chatId: (update.message ?? update.edited_message)?.chat.id,
    userId: (update.message ?? update.edited_message)?.from?.id ?? update.callback_query?.from.id,
  };

  // Xizmat update'lari (migratsiya, bot chiqarilishi) oddiy oqimdan oldin.
  try {
    if (await handleSystemUpdate(update, database, tg)) {
      return jsonResponse({ ok: true, system: true });
    }
  } catch (error) {
    logError("system update", error, context);
  }

  try {
    const claim = await database.claimUpdate(update.update_id);
    if (claim === "duplicate") return jsonResponse({ ok: true, duplicate: true });
    if (claim === "failed") {
      // 3 urinishdan keyin ham bajarilmadi — cheksiz takrorlanmaydi, admin xabardor.
      await reportCriticalError(
        new Error("Update 3 urinishdan keyin ham bajarilmadi"),
        `update ${update.update_id}`,
        context,
      );
      return jsonResponse({ ok: true, failed: true });
    }
  } catch (error) {
    // Dedup jadvali ishlamasa ham update'ni yo'qotmaymiz.
    logError("update dedup", error, context);
    if (isSchemaError(error)) {
      await reportSchemaError(
        "processed_updates jadvali bilan aloqa xatosi (dedup ishlamayapti).",
        context,
      );
    }
  }

  // Ikki bosqichli himoya: faqat muvaffaqiyatli tugagach "bajarildi" bo'ladi.
  // Asosiy ish tugagan bo'lsa, `finishUpdate` xatosi foydalanuvchiga ta'sir qilmaydi
  // (faqat log + adminga xabar). Xato bo'lsa update qayta urinish uchun qoldiriladi.
  background(
    handleUpdate(update)
      .then(async () => {
        try {
          await database.finishUpdate(update.update_id);
        } catch (error) {
          logError("finish update", error, context);
          if (isSchemaError(error)) {
            await reportSchemaError(
              "processed_updates.status yozilmadi — `supabase db push` kerak.",
              context,
            );
          } else {
            await reportCriticalError(error, `finish update ${update.update_id}`, context);
          }
        }
      })
      .catch(async (error) => {
        await database.releaseUpdate(update.update_id);
        if (isSchemaError(error)) await reportSchemaError("Update bajarilmadi.", context);
        else await reportCriticalError(error, `update ${update.update_id}`, context);
        throw error;
      }),
    `update ${update.update_id}`,
  );
  return jsonResponse({ ok: true });
});
