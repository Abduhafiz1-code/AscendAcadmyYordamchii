/**
 * /health va panel → «🩺 Sog'liq tekshiruvi».
 * Bitta xabarda: baza sxemasi, secret'lar, webhook, AI provayderlar, update statistikasi,
 * guruhlarda bot adminligi. Qiymatlar (token, kalit) hech qachon ko'rsatilmaydi.
 */
import { pingProviders } from "../ai.ts";
import { type AppContext, reply } from "../context.ts";
import { getAiRuntime } from "../logic/aiSettings.ts";
import { secretStatus } from "../env.ts";
import { esc, fmtDateTime } from "../logic/format.ts";
import { checkSchema, schemaMessage } from "../schemaCheck.ts";
import { fill, T } from "../texts.ts";

const MEMBER_STATUS: Record<string, string> = {
  creator: "egasi",
  administrator: "admin",
  member: "a'zo",
  restricted: "cheklangan",
  left: "chiqqan",
  kicked: "chiqarilgan",
};

function errorText(error: unknown): string {
  return esc(error instanceof Error ? error.message : String(error));
}

export async function renderHealth(ctx: AppContext): Promise<string> {
  const lines: string[] = [T.healthTitle, ""];

  // 1) Baza sxemasi: kod ishlatadigan jadval/ustunlar bazada bormi.
  try {
    const missing = await checkSchema(ctx.db.client, { force: true });
    const message = schemaMessage(missing);
    lines.push(message ? fill(T.healthSchemaBad, { detail: esc(message) }) : T.healthSchemaOk);
  } catch (error) {
    lines.push(fill(T.healthSchemaBad, { detail: errorText(error) }));
  }

  // 2) Secret'lar: faqat bor/yo'q.
  lines.push("", fill(T.healthSecrets, {
    list: secretStatus()
      .map((secret) => `${secret.present ? "✅" : "❌"} <code>${esc(secret.name)}</code>`)
      .join("\n"),
  }));

  // 3) Webhook holati.
  try {
    const info = await ctx.tg.getWebhookInfo();
    const url = info.url
      ? `✅ <code>${esc(info.url)}</code>`
      : "❌ URL belgilanmagan — <code>scripts/setup_bot.sh</code> ni ishga tushiring";
    const lastError = info.last_error_message
      ? `⚠️ ${esc(info.last_error_message)}${
        info.last_error_date
          ? ` (${fmtDateTime(new Date(info.last_error_date * 1000).toISOString(), ctx.settings.tz)})`
          : ""
      }`
      : "yo'q";
    lines.push("", fill(T.healthWebhook, {
      url,
      error: lastError,
      pending: Number(info.pending_update_count ?? 0),
    }));
  } catch (error) {
    lines.push("", fill(T.healthWebhook, {
      url: `❌ ${errorText(error)}`,
      error: "aniqlanmadi",
      pending: 0,
    }));
  }

  // 4) AI provayderlar: kalit + model nomi (generatsiyasiz tekshiruv).
  try {
    const runtime = await getAiRuntime(ctx.db, ctx.settings);
    const pings = await pingProviders(runtime.model ?? ctx.settings.ai_model);
    lines.push("", fill(T.healthAi, {
      list: pings
        .map((ping) =>
          `${ping.ok ? "✅" : "❌"} ${esc(ping.name)} · ${ping.ms} ms${
            ping.detail ? ` — ${esc(ping.detail)}` : ""
          }`
        )
        .join("\n"),
    }));
  } catch (error) {
    lines.push("", fill(T.healthAi, { list: `❌ ${errorText(error)}` }));
  }

  // 5) Oxirgi 24 soatdagi update'lar.
  try {
    const stats = await ctx.db.processedUpdateStats(new Date(Date.now() - 86_400_000));
    lines.push("", fill(T.healthUpdates, stats));
  } catch (error) {
    lines.push("", fill(T.healthUpdates, { total: "?", failed: errorText(error) }));
  }

  // 6) Bog'langan guruhlarda bot adminmi (mavzu yaratish uchun shart).
  try {
    const chats = await ctx.db.linkedChats();
    const me = await ctx.tg.getMe().catch(() => null);
    const groupLines: string[] = [];
    for (const chat of chats.slice(0, 10)) {
      const member = me ? await ctx.tg.getChatMember(Number(chat.chat_id), me.id) : null;
      const status = member?.status ?? "";
      const isAdmin = status === "administrator" || status === "creator";
      groupLines.push(
        `${isAdmin ? "✅" : "⚠️"} ${esc(chat.title ?? `Guruh ${chat.chat_id}`)} — bot: ${
          MEMBER_STATUS[status] ?? "aniqlanmadi"
        }`,
      );
    }
    lines.push("", fill(T.healthGroups, {
      list: groupLines.length > 0 ? groupLines.join("\n") : "ulanmagan guruh yo'q",
    }));
  } catch (error) {
    lines.push("", fill(T.healthGroups, { list: `❌ ${errorText(error)}` }));
  }

  lines.push("", T.healthHint);
  return lines.join("\n");
}

/** Ustoz uchun oddiy sog'liq ko'rinishi: texnik tafsilot va kalitlar yo'q. */
async function renderTeacherHealth(ctx: AppContext): Promise<string> {
  const lines: string[] = [T.healthTitle, ""];
  try {
    const missing = await checkSchema(ctx.db.client, { force: true });
    lines.push(
      missing.length === 0 ? T.healthSchemaOk : "⚠️ Sozlamalarni tekshirish kerak.",
    );
  } catch {
    lines.push("⚠️ Sozlamalarni tekshirish kerak.");
  }
  let aiLine = "🤖 AI holati: aniqlanmadi";
  try {
    const row = typeof ctx.db.aiStatus === "function" ? await ctx.db.aiStatus() : null;
    if (row) {
      aiLine = `🤖 AI holati: <b>${esc(row.status)}</b>` +
        (row.last_checked_at ? ` · ${esc(fmtDateTime(row.last_checked_at, ctx.settings.tz))}` : "");
    }
  } catch {
    // Oddiy ko'rinish: texnik xato tafsiloti ko'rsatilmaydi.
  }
  lines.push("", aiLine);
  lines.push("", T.healthHint);
  return lines.join("\n");
}

/** /health — admin to'liq, ustoz oddiy ko'rinishni oladi. */
export async function sendHealth(ctx: AppContext): Promise<void> {
  if (!ctx.isAdmin && !ctx.isTeacher) {
    await reply(ctx, T.onlyAdmin);
    return;
  }
  if (!ctx.isAdmin) {
    await reply(ctx, await renderTeacherHealth(ctx));
    return;
  }
  await reply(ctx, await renderHealth(ctx));
}
