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

/** Muddat: "3", "3 kun", "6 soat", "1 hafta" yoki ISO sana (Toshkent 20:00). */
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

/** Toshkent (UTC+5) bo'yicha "bugundan N kun keyin, HH:MM". */
function tashkentDateAt(dayOffset: number, hour = 23, minute = 59, now = new Date()): Date {
  const local = new Date(now.getTime() + 5 * 60 * 60_000);
  const day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + dayOffset));
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour - 5, minute));
}

/** Aniq kalendar sana (Toshkent). */
function tashkentDate(year: number, month: number, day: number, hour = 23, minute = 59): Date | null {
  const due = new Date(Date.UTC(year, month - 1, day, hour - 5, minute));
  const local = new Date(due.getTime() + 5 * 60 * 60_000);
  if (
    local.getUTCDate() !== day || local.getUTCMonth() !== month - 1 || local.getUTCFullYear() !== year
  ) return null;
  return due;
}

function tashkentYear(now: Date): number {
  return new Date(now.getTime() + 5 * 60 * 60_000).getUTCFullYear();
}

const MONTHS: Record<string, number> = {
  yanvar: 1,
  yanvargacha: 1,
  fevral: 2,
  mart: 3,
  aprel: 4,
  may: 5,
  iyun: 6,
  iyul: 7,
  avgust: 8,
  sentabr: 9,
  sentyabr: 9,
  oktabr: 10,
  oktyabr: 10,
  noyabr: 11,
  dekabr: 12,
};

/** "soat 9", "soat 18:30", "18:30" — vaqt qismini o'qiydi. */
function clockOf(
  hourText: string | undefined,
  minuteText: string | undefined,
  defaultMinute = 0,
): { hour: number; minute: number } | null {
  if (hourText === undefined) return null;
  const hour = Number(hourText);
  const minute = minuteText === undefined ? defaultMinute : Number(minuteText);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

/** Vaqt qismi: "soat HH[:MM]" yoki "HH:MM" (ikkita qo'shimcha guruh). */
const TIME_PART = String.raw`(?:\s+(?:soat\s*(\d{1,2})(?::(\d{2}))?|(\d{1,2}):(\d{2})))?`;

function timeFromMatch(match: RegExpMatchArray, offset: number): { hour: number; minute: number } {
  const clockHour = match[offset];
  const clockMinute = match[offset + 1];
  const plainHour = match[offset + 2];
  const plainMinute = match[offset + 3];
  return clockOf(clockHour ?? plainHour, clockHour !== undefined ? clockMinute : plainMinute) ??
    { hour: 23, minute: 59 };
}

/**
 * Vazifa matnidan muddatni topadi. Ustoz muddatni gap ichida yozsa ham tushunadi:
 * "Muddat: 3 kun", "3 kungacha", "2 soat ichida", "soat 20:00 gacha", "20:00 ga qadar",
 * "juma kuni soat 18:00", "ertaga soat 9 gacha", "2 kunda", "kechgacha", "5-dekabrgacha",
 * "5.12.2026", "2026-12-01".
 */
export function extractDue(text: string, now = new Date()): { text: string; due: Date | null } {
  const deadlineSuffix = String.raw`(?:\s*(?:gacha|ga qadar|qadar))?`;

  // 1) bugun / ertaga / indin (+ ixtiyoriy vaqt). "Bugungi vazifa" — muddat emas.
  const natural = text.match(
    new RegExp(
      String.raw`\b(bugun|ertaga|indin)(?:ga|gacha| kuni)?(?![\p{L}\p{N}])${TIME_PART}${deadlineSuffix}`,
      "iu",
    ),
  );
  if (natural) {
    const offset = /^bugun/i.test(natural[1]) ? 0 : /^indin/i.test(natural[1]) ? 2 : 1;
    const { hour, minute } = timeFromMatch(natural, 2);
    return { text: tidy(text.replace(natural[0], " ")), due: tashkentDateAt(offset, hour, minute, now) };
  }

  // 2) "kechgacha" (kechga qadar) — shu kun 23:59.
  const tonight = text.match(/\bkech(?:gacha|ga qadar|ga)\b/i);
  if (tonight) {
    return { text: tidy(text.replace(tonight[0], " ")), due: tashkentDateAt(0, 23, 59, now) };
  }

  // 3) Faqat soat: "soat 20:00 gacha", "20:00 ga qadar" (bugun; o'tgan bo'lsa ertaga).
  const clockOnly = text.match(
    new RegExp(
      String.raw`\b(?:soat\s*(\d{1,2})(?::(\d{2}))?|(\d{1,2}):(\d{2}))\s*(?:gacha|ga qadar|qadar)\b`,
      "i",
    ),
  );
  if (clockOnly && clockOnly.index !== undefined) {
    // "juma kuni soat 18:00 gacha" — hafta kuni bor, shuning uchun faqat vaqt
    // o'zi muddat hisoblanmaydi (quyidagi hafta kuni qoidasi ishlaydi).
    const beforeClock = text.slice(0, clockOnly.index);
    const hasWeekday = /\b(dushanba|seshanba|chorshanba|payshanba|juma|shanba|yakshanba|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i
      .test(beforeClock);
    const { hour, minute } = timeFromMatch(clockOnly, 1);
    if (!hasWeekday && hour <= 23 && minute <= 59) {
      let due = tashkentDateAt(0, hour, minute, now);
      if (due.getTime() <= now.getTime()) due = tashkentDateAt(1, hour, minute, now);
      return { text: tidy(text.replace(clockOnly[0], " ")), due };
    }
  }

  // 4) Hafta kuni (+ ixtiyoriy vaqt).
  const weekday = text.match(
    new RegExp(
      String.raw`\b(dushanba|seshanba|chorshanba|payshanba|juma|shanba|yakshanba|monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:ga|gacha| kuni)?\b${TIME_PART}`,
      "i",
    ),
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
    const { hour, minute } = timeFromMatch(weekday, 2);
    return { text: tidy(text.replace(weekday[0], " ")), due: tashkentDateAt(offset, hour, minute, now) };
  }

  // 5) "5.12.2026" (+ ixtiyoriy vaqt).
  const localDate = text.match(/\b(\d{1,2})[./](\d{1,2})[./](\d{4})(?:\s+(?:soat\s*)?(\d{1,2}):(\d{2}))?\b/i);
  if (localDate) {
    const [, day, month, year, hourText, minuteText] = localDate;
    const hour = hourText === undefined ? 23 : Number(hourText);
    const minute = minuteText === undefined ? 59 : Number(minuteText);
    if (hour <= 23 && minute <= 59) {
      const due = tashkentDate(Number(year), Number(month), Number(day), hour, minute);
      if (due) return { text: tidy(text.replace(localDate[0], " ")), due };
    }
  }

  // 6) ISO sana: "2026-12-01" (+ ixtiyoriy vaqt).
  const date = text.match(/\b(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?\b/);
  if (date) {
    const due = date[4] !== undefined
      ? tashkentDate(Number(date[1]), Number(date[2]), Number(date[3]), Number(date[4]), Number(date[5]))
      : parseDue(date[0].split("T")[0].split(" ")[0], now);
    if (due) return { text: tidy(text.replace(date[0], " ")), due };
  }

  // 7) "5-dekabrgacha" (yil yozilmasa — shu yil; o'tgan bo'lsa keyingi yil).
  const monthDate = text.match(
    /\b(\d{1,2})[- ](yanvar|fevral|mart|aprel|may|iyun|iyul|avgust|sentabr|sentyabr|oktabr|oktyabr|noyabr|dekabr)(?:\s*(\d{4}))?(?:gacha|ga)?\b/i,
  );
  if (monthDate) {
    const day = Number(monthDate[1]);
    const month = MONTHS[monthDate[2].toLowerCase()];
    let year = monthDate[3] ? Number(monthDate[3]) : tashkentYear(now);
    let due = month ? tashkentDate(year, month, day) : null;
    if (due && !monthDate[3] && due.getTime() <= now.getTime()) {
      year += 1;
      due = tashkentDate(year, month, day);
    }
    if (due) return { text: tidy(text.replace(monthDate[0], " ")), due };
  }

  // 8) "Muddat: 3 kun".
  const labeled = text.match(
    /\b(?:muddat[ai]?|deadline|due)\s*[:\-–—]?\s*(\d{1,3})\s*(soat|kun|hafta|hour|hours|day|days|week)?/i,
  );
  if (labeled) {
    const due = parseDue(`${labeled[1]}${labeled[2] ? ` ${labeled[2]}` : ""}`, now);
    if (due) return { text: tidy(text.replace(labeled[0], " ")), due };
  }

  // 9) "3 kun", "2 kunda", "6 soat ichida".
  //    "kuniga 2 soat mashq qiling" — takrorlanish, muddat emas.
  const relative = text.match(/\b(\d{1,3})\s*(soat|kun|hafta)(?:dan|da|ga|gacha|kungacha|ichida)?\b/i);
  if (relative && relative.index !== undefined) {
    const before = text.slice(0, relative.index);
    if (!/kuniga\s*$/i.test(before)) {
      const due = parseDue(`${relative[1]} ${relative[2]}`, now);
      if (due) return { text: tidy(text.replace(relative[0], " ")), due };
    }
  }

  const englishRelative = text.match(/\bin\s+(\d{1,3})\s*(hours?|days?|weeks?)\b/i);
  if (englishRelative) {
    const due = parseDue(
      `${englishRelative[1]} ${englishRelative[2].toLowerCase().replace(/s$/, "")}`,
      now,
    );
    if (due) return { text: tidy(text.replace(englishRelative[0], " ")), due };
  }

  return { text: text.trim(), due: null };
}
