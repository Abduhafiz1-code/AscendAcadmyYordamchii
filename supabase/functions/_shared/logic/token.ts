/** Ommaviy reyting havolasi uchun kriptografik tasodifiy token. */

export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\u0400-\u04ff]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "reyting";
}

/** Har bir belgi 6 bit: `bytes` bayt => kamida ceil(bytes*8/6) belgi. */
export function randomToken(bytes = 24): string {
  const safe = Math.max(20, Math.floor(bytes));
  const data = crypto.getRandomValues(new Uint8Array(safe));
  let binary = "";
  for (const byte of data) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
