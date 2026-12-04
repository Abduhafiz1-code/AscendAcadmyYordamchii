import { adminTgIds } from "../env.ts";
import { esc } from "./format.ts";
import { botApi } from "../telegram.ts";

/** Bir xil xato takrorlansa, faqat shu oraliqda bir marta xabar yuboriladi. */
const WINDOW_MS = 10 * 60_000;
const recent = new Map<string, number>();

/** Xabar ichidan bot tokeni va API kalitlarini olib tashlaydi. */
export function scrubSecrets(text: string): string {
  return text
    .replace(/\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g, "***")
    .replace(/\b(?:AIza|sk-|sb_secret_)[A-Za-z0-9_-]{10,}\b/g, "***")
    .replace(/(?:service_role|anon)[^\s]*/gi, "***");
}

function fingerprint(label: string, message: string): string {
  const head = message.split("\n")[0].slice(0, 120);
  return `${label}::${head}`;
}

/**
 * Muhim xato haqida administratorlarga qisqa xabar yuboradi.
 * Jim yiqilish o'rniga admin nima bo'lganini va nima qilishni biladi.
 * Xabarda hech qanday kalit, token yoki maxfiy ma'lumot bo'lmaydi.
 */
export async function reportCriticalError(error: unknown, label: string): Promise<void> {
  const raw = error instanceof Error ? error.message : String(error ?? "noma'lum xato");
  const message = scrubSecrets(raw).trim().slice(0, 700);
  if (!message) return;

  const key = fingerprint(label, message);
  const last = recent.get(key) ?? 0;
  if (Date.now() - last < WINDOW_MS) return;
  recent.set(key, Date.now());
  if (recent.size > 200) {
    for (const [oldKey, at] of recent) {
      if (Date.now() - at > WINDOW_MS) recent.delete(oldKey);
    }
  }

  const ids = adminTgIds();
  if (ids.length === 0) return;

  const text = `⚠️ <b>Botda xato</b> · <code>${esc(label)}</code>\n\n` +
    `<code>${esc(message)}</code>\n\n` +
    "Supabase Edge Function loglarini va sozlamalarni tekshiring. " +
    "Bir xil xato 10 daqiqada bir martadan ko'p xabar qilmaydi.";

  const tg = botApi();
  for (const id of ids) {
    try {
      await tg.sendMessage(id, text);
    } catch (sendError) {
      console.error("xato haqida adminga xabar yuborilmadi", id, sendError);
    }
  }
}
