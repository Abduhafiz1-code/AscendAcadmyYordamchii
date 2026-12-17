import { reactive } from "vue";

/** Ikonkalar (chiziqli SVG). */
export const ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
  trophy: '<path d="M6 4h12v4a6 6 0 0 1-12 0V4Z"/><path d="M6 6H3v2a3 3 0 0 0 3 3"/><path d="M18 6h3v2a3 3 0 0 1-3 3"/><path d="M12 14v4"/><path d="M8 22h8"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  clipboard: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M9 12h6M9 16h4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2 2 2 0 1 1-4 0 1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15a2 2 0 1 1 0-4 1.7 1.7 0 0 0 1.5-2.6l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 4.6 2 2 0 1 1 14 4.6a1.7 1.7 0 0 0 2.6 1.5l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 11a2 2 0 1 1 0 4Z"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  check: '<path d="m20 6-11 11-5-5"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/>',
  external: '<path d="M15 3h6v6"/><path d="m10 14 11-11"/><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4"/><path d="m5.6 5.6 2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8"/>',
  bell: '<path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
  trend: '<path d="m3 17 6-6 4 4 8-8"/><path d="M17 7h4v4"/>',
  layers: '<path d="m12 2 9 5-9 5-9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>',
  link: '<path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1"/>',
};

export const num = (value) => new Intl.NumberFormat("uz-UZ").format(Math.round(Number(value) || 0));
export const one = (value) => (Math.round(Number(value) * 10) / 10).toString();
export const initials = (name) =>
  String(name || "?").trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase();

const MONTHS = ["yanv", "fev", "mart", "apr", "may", "iyun", "iyul", "avg", "sen", "okt", "noy", "dek"];

export function fmtDate(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const day = String(date.getDate()).padStart(2, "0");
  const time = String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
  return `${day} ${MONTHS[date.getMonth()]} · ${time}`;
}

export function relTime(iso) {
  if (!iso) return "—";
  const diff = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diff) || diff < 0) return fmtDate(iso);
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return "hozir";
  if (minutes < 60) return minutes + " daqiqa oldin";
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours + " soat oldin";
  return Math.round(hours / 24) + " kun oldin";
}

export const PERIOD_LABEL = { week: "Haftalik", month: "Oylik", all: "Umumiy" };

/** ISO sana bo'lsa "2 daqiqa oldin", tayyor matn bo'lsa o'zini qaytaradi. */
export function when(value) {
  if (!value) return "—";
  return /^\d{4}-\d{2}-\d{2}T/.test(String(value)) ? relTime(value) : String(value);
}

/* ------------------------------------------------------------------- toast */
export const toasts = reactive([]);
let toastId = 0;

export function toast(message, kind = "ok") {
  const id = ++toastId;
  toasts.push({ id, message: String(message), kind });
  setTimeout(() => {
    const index = toasts.findIndex((item) => item.id === id);
    if (index >= 0) toasts.splice(index, 1);
  }, 4200);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Havola nusxalandi");
  } catch {
    toast("Nusxalab bo'lmadi — havolani qo'lda oling", "error");
  }
}

/* ------------------------------------------------------------------ charts */
export function lineChartSvg(points, options = {}) {
  const width = 720, height = 240, padL = 34, padR = 12, padT = 14, padB = 26;
  const innerW = width - padL - padR, innerH = height - padT - padB;
  const keys = options.keys || ["inbound", "graded"];
  const colors = options.colors || ["#2ee6a8", "#a78bfa"];
  const max = Math.max(1, ...points.flatMap((p) => keys.map((k) => Number(p[k]) || 0)));
  const stepX = points.length > 1 ? innerW / (points.length - 1) : innerW;
  const x = (i) => padL + i * stepX;
  const y = (v) => padT + innerH - ((Number(v) || 0) / max) * innerH;

  const grid = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
    const gy = padT + innerH * ratio;
    return `<line class="chart-grid-line" x1="${padL}" y1="${gy}" x2="${width - padR}" y2="${gy}"/>` +
      `<text class="chart-axis" x="${padL - 8}" y="${gy + 3}" text-anchor="end">${Math.round(max * (1 - ratio))}</text>`;
  }).join("");

  const series = keys.map((key, index) => {
    const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)} ${y(p[key]).toFixed(1)}`).join(" ");
    const area = `${line} L${x(points.length - 1)} ${padT + innerH} L${padL} ${padT + innerH} Z`;
    return `<path d="${area}" fill="url(#grad${index})" opacity="${index === 0 ? 0.22 : 0.1}"/>` +
      `<path d="${line}" fill="none" stroke="${colors[index]}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`;
  }).join("");

  const labels = points.map((p, i) =>
    i % 3 === 0 || i === points.length - 1
      ? `<text class="chart-axis" x="${x(i)}" y="${height - 8}" text-anchor="middle">${p.label}</text>`
      : ""
  ).join("");

  const defs = keys.map((_, index) =>
    `<linearGradient id="grad${index}" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0%" stop-color="${colors[index]}"/>` +
    `<stop offset="100%" stop-color="${colors[index]}" stop-opacity="0"/></linearGradient>`
  ).join("");

  return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img"><defs>${defs}</defs>${grid}${series}${labels}</svg>`;
}

export function donutSvg(items) {
  const total = items.reduce((sum, item) => sum + Number(item.value), 0) || 1;
  const palette = ["#2ee6a8", "#38bdf8", "#a78bfa", "#fbbf24", "#fb7185", "#60a5fa", "#34d399"];
  const radius = 66, stroke = 20, cx = 90, cy = 90, size = 180;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const arcs = items.map((item, index) => {
    const dash = (Number(item.value) / total) * circumference;
    const arc = `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="${palette[index % palette.length]}" ` +
      `stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${dash - 3} ${circumference - dash + 3}" ` +
      `stroke-dashoffset="${-offset}" transform="rotate(-90 90 90)" opacity="0.95"/>`;
    offset += dash;
    return arc;
  }).join("");
  const legend = items.map((item, index) =>
    `<div class="donut-row"><span class="swatch" style="background:${palette[index % palette.length]}"></span>` +
    `${item.name}<b>${Math.round((Number(item.value) / total) * 100)}%</b></div>`
  ).join("");
  return `<div class="donut-wrap"><svg width="180" height="180" viewBox="0 0 ${size} ${size}">` +
    `<circle cx="90" cy="90" r="${radius}" fill="none" stroke="rgba(148,163,184,.08)" stroke-width="${stroke}"/>` +
    arcs +
    `<text x="90" y="86" text-anchor="middle" fill="#e9eef7" font-size="21" font-weight="700" font-family="Manrope, sans-serif">${num(total)}</text>` +
    `<text x="90" y="104" text-anchor="middle" fill="#5d6a7c" font-size="9.5" letter-spacing="1">JAMI</text>` +
    `</svg><div class="donut-legend">${legend}</div></div>`;
}
