/** Telegram ba'zi fayllarni `application/octet-stream` deb yuboradi — turni kengaytmadan aniqlaymiz. */

const EXT_MIME: Record<string, string> = {
  // audio
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/opus",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  amr: "audio/amr",
  aac: "audio/aac",
  flac: "audio/flac",
  weba: "audio/webm",
  // rasm
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  bmp: "image/bmp",
  // video
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  // hujjat
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  xml: "application/xml",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export const OCTET_STREAM = "application/octet-stream";

/** Fayl nomidan kengaytma (kichik harflarda). */
export function fileExtension(name: string | null | undefined): string {
  const match = (name ?? "").trim().toLowerCase().match(/\.([a-z0-9]{1,8})$/);
  return match ? match[1] : "";
}

/**
 * MIME turini aniqlaydi: mavjud tur ishonchli bo'lsa o'sha qoladi,
 * `application/octet-stream` yoki bo'sh bo'lsa kengaytmadan topiladi.
 */
export function resolveMime(
  mimeType: string | null | undefined,
  fileName: string | null | undefined,
): string {
  const base = (mimeType ?? "").toLowerCase().split(";")[0].trim();
  const usable = base && base !== OCTET_STREAM && base !== "binary/octet-stream";
  if (usable) {
    // `.heic` ba'zan `image/jpg` bilan keladi — kengaytma aniqroq.
    const ext = fileExtension(fileName);
    if (ext === "heic" || ext === "heif") return EXT_MIME[ext];
    return base;
  }
  return EXT_MIME[fileExtension(fileName)] ?? OCTET_STREAM;
}

export function isHeicImage(mime: string): boolean {
  return mime === "image/heic" || mime === "image/heif";
}

export function isDocxFile(mime: string): boolean {
  return mime === DOCX_MIME;
}

export function isPlainTextMime(mime: string): boolean {
  return mime.startsWith("text/") || mime === "application/json" || mime === "application/xml";
}

/** Gemini inline_data bilan bevosita qabul qiladigan turlar. */
export function canSendInline(mime: string): boolean {
  return mime.startsWith("image/") ||
    mime.startsWith("audio/") ||
    mime.startsWith("video/") ||
    mime === "application/pdf";
}
