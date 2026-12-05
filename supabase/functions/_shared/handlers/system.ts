import type { Db } from "../db.ts";
import type { TelegramApi } from "../telegram.ts";
import type { TgUpdate } from "../types.ts";

/**
 * Telegram xizmat update'lari: guruh superguruhga aylanganda va bot chiqarilganda.
 * Bu holatlar xato bermasligi va bazadagi `chat_id` yangilanishi kerak.
 */
export async function handleSystemUpdate(
  update: TgUpdate,
  database: Db,
  tg: TelegramApi,
): Promise<boolean> {
  const migratedTo = update.message?.migrate_to_chat_id;
  if (update.message && migratedTo) {
    const oldId = update.message.chat.id;
    console.warn(`guruh superguruhga aylandi: ${oldId} → ${migratedTo}`);
    try {
      await database.migrateChat(oldId, migratedTo, update.message.chat.title ?? null);
      await tg.sendMessage(
        migratedTo,
        "✅ Guruh yangi turga o'tdi — bot vazifalar, bo'limlar va natijalarni saqlab qoldi.",
      ).catch(() => undefined);
    } catch (error) {
      console.error("chat migratsiyasi bajarilmadi", error);
    }
    return true;
  }

  const member = update.my_chat_member;
  if (member) {
    const status = member.new_chat_member.status;
    const isGroup = member.chat.type === "group" || member.chat.type === "supergroup";
    if (!isGroup) return true;
    try {
      if (status === "left" || status === "kicked") {
        console.warn(`bot guruhdan chiqarildi: ${member.chat.id}`);
        await database.deactivateChat(member.chat.id);
      } else {
        await database.linkChat(member.chat.id, member.chat.title ?? null);
      }
    } catch (error) {
      console.error("my_chat_member holati yozilmadi", error);
    }
    return true;
  }

  return false;
}
