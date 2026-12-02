/** "Javob: ..." qatorini matndan ajratib oladi (AI uchun kalit bo'lib qoladi). */
export function splitAnswerKey(text: string): { prompt: string; answerKey: string | null } {
  const lines = text.split("\n");
  const index = lines.findIndex((line) => /^\s*(?:javob|answer|kalit)\s*[:\-]/i.test(line));
  if (index < 0) return { prompt: text.trim(), answerKey: null };
  const answerKey = lines[index].replace(/^\s*(?:javob|answer|kalit)\s*[:\-]\s*/i, "").trim();
  const prompt = [...lines.slice(0, index), ...lines.slice(index + 1)].join("\n").trim();
  return { prompt, answerKey: answerKey || null };
}

const UNIT_MS: Record<string, number> = {
  soat: 3_600_000,
  hour: 3_600_000,
  hours: 3_600_000,
  kun: 86_400_000,
  day: 86_400_000,
  days: 86_400_000,
  hafta: 7 * 86_400_000,
  week: 7 * 86_400_000,
};

/** Muddat: "3", "3 kun", "6 soat", "1 hafta" yoki ISO sana ("2026-11-20", Toshkent 20:00). */
export function parseDue(raw: string, now = new Date()): Date | null {
  const value = raw.trim().toLowerCase();
  const relative = value.match(/^(\d{1,3})\s*(soat|kun|hafta|hour|hours|day|days|week)?$/);
  if (relative) {
    const amount = Number(relative[1]);
    const unit = relative[2] ?? "kun";
    const ms = (UNIT_MS[unit] ?? 86_400_000) * amount;
    if (amount < 1 || ms > 60 * 86_400_000) return null;
    return new Date(now.getTime() + ms);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T20:00:00+05:00`);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

function tidy(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " ").replace(/\s+([,.;:!?])/g, "$1").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function tashkentDateAt(dayOffset: number, hour = 23, minute = 59, now = new Date()): Date {
  const local = new Date(now.getTime() + 5 * 60 * 60_000);
  const day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + dayOffset));
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour - 5, minute));
}

/**
 * Vazifa matnidan muddatni topadi. Ustoz muddatni gap ichida yozsa ham tushunadi:
 * "Muddat: 3 kun", "3 kungacha", "2 soat ichida", "1 hafta", "2026-12-01".
 */
export function extractDue(text: string, now = new Date()): { text: string; due: Date | null } {
  const natural = text.match(/\b(bugun|ertaga|indin)(?:ga|gacha| kuni)?(?:\s+(?:soat\s*)?(\d{1,2}):(\d{2}))?/i);
  if (natural) {
    const offset = /^bugun/i.test(natural[1]) ? 0 : /^indin/i.test(natural[1]) ? 2 : 1;
    const hour = natural[2] === undefined ? 23 : Number(natural[2]);
    const minute = natural[3] === undefined ? 59 : Number(natural[3]);
    if (hour <= 23 && minute <= 59) {
      return {
        text: tidy(text.replace(natural[0], " ")),
        due: tashkentDateAt(offset, hour, minute, now),
      };
    }
  }

  const weekday = text.match(
    /\b(dushanba|seshanba|chorshanba|payshanba|juma|shanba|yakshanba|monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:ga|gacha| kuni)?\b/i,
  );
  if (weekday) {
    const weekdays: Record<string, number> = {
      yakshanba: 0, sunday: 0, dushanba: 1, monday: 1, seshanba: 2, tuesday: 2,
      chorshanba: 3, wednesday: 3, payshanba: 4, thursday: 4, juma: 5, friday: 5,
      shanba: 6, saturday: 6,
    };
    const local = new Date(now.getTime() + 5 * 60 * 60_000);
    const wanted = weekdays[weekday[1].toLowerCase()];
    let offset = (wanted - local.getUTCDay() + 7) % 7;
    if (offset === 0) offset = 7;
    return { text: tidy(text.replace(weekday[0], " ")), due: tashkentDateAt(offset, 23, 59, now) };
  }

  const localDate = text.match(/\b(\d{1,2})[./](\d{1,2})[./](\d{4})(?:\s+(?:soat\s*)?(\d{1,2}):(\d{2}))?\b/i);
  if (localDate) {
    const [, day, month, year, hourText, minuteText] = localDate;
    const hour = hourText === undefined ? 23 : Number(hourText);
    const minute = minuteText === undefined ? 59 : Number(minuteText);
    const due = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), hour - 5, minute));
    const localCheck = new Date(due.getTime() + 5 * 60 * 60_000);
    if (
      hour <= 23 && minute <= 59 && localCheck.getUTCDate() === Number(day) &&
      localCheck.getUTCMonth() === Number(month) - 1 &&
      localCheck.getUTCFullYear() === Number(year)
    ) {
      return { text: tidy(text.replace(localDate[0], " ")), due };
    }
  }

  const date = text.match(/\b(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}):(\d{2}))?\b/);
  if (date) {
    const due = parseDue(date[1], now);
    if (due) {
      if (date[2] !== undefined && Number(date[2]) <= 23 && Number(date[3]) <= 59) {
        const [year, month, day] = date[1].split("-").map(Number);
        const timed = new Date(Date.UTC(year, month - 1, day, Number(date[2]) - 5, Number(date[3])));
        const local = new Date(timed.getTime() + 5 * 60 * 60_000);
        if (local.getUTCDate() === day && local.getUTCMonth() === month - 1) {
          return { text: tidy(text.replace(date[0], " ")), due: timed };
        }
      }
      return { text: tidy(text.replace(date[0], " ")), due };
    }
  }

  const labeled = text.match(
    /\b(?:muddat[ai]?|deadline|due)\s*[:\-–—]?\s*(\d{1,3})\s*(soat|kun|hafta|hour|hours|day|days|week)?/i,
  );
  if (labeled) {
    const due = parseDue(`${labeled[1]}${labeled[2] ? ` ${labeled[2]}` : ""}`, now);
    if (due) return { text: tidy(text.replace(labeled[0], " ")), due };
  }

  const relative = text.match(/\b(\d{1,3})\s*(soat|kun|hafta)(?:dan|ga|gacha|kungacha|ichida)?\b/i);
  if (relative) {
    const due = parseDue(`${relative[1]} ${relative[2]}`, now);
    if (due) return { text: tidy(text.replace(relative[0], " ")), due };
  }

  const englishRelative = text.match(/\bin\s+(\d{1,3})\s*(hours?|days?|weeks?)\b/i);
  if (englishRelative) {
    const due = parseDue(`${englishRelative[1]} ${englishRelative[2].toLowerCase().replace(/s$/, "")}`, now);
    if (due) return { text: tidy(text.replace(englishRelative[0], " ")), due };
  }

  return { text: text.trim(), due: null };
}
