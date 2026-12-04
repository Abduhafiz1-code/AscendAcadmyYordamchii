/**
 * `.docx` fayldan matn ajratish: bu ZIP arxiv, matn `word/document.xml` ichida.
 * Tashqi kutubxonasiz ishlaydi (Deno `DecompressionStream` bilan).
 */

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

function u16(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function u32(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>> 0
  );
}

function findEocd(bytes: Uint8Array): number {
  const stop = Math.max(0, bytes.length - 66_000);
  for (let index = bytes.length - 22; index >= stop; index--) {
    if (u32(bytes, index) === SIG_EOCD) return index;
  }
  return -1;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as unknown as BlobPart]).stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** ZIP arxividan bitta faylni o'qiydi (stored yoki deflate). */
export async function readZipEntry(
  bytes: Uint8Array,
  wanted: string,
): Promise<Uint8Array | null> {
  if (bytes.length < 22) return null;
  const eocd = findEocd(bytes);
  if (eocd < 0) return null;
  const count = u16(bytes, eocd + 10);
  let offset = u32(bytes, eocd + 16);

  const decoder = new TextDecoder();
  for (let index = 0; index < count; index++) {
    if (offset + 46 > bytes.length || u32(bytes, offset) !== SIG_CENTRAL) return null;
    const method = u16(bytes, offset + 10);
    const compressedSize = u32(bytes, offset + 20);
    const nameLength = u16(bytes, offset + 28);
    const extraLength = u16(bytes, offset + 30);
    const commentLength = u16(bytes, offset + 32);
    const localOffset = u32(bytes, offset + 42);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;
    if (name !== wanted) continue;

    if (localOffset + 30 > bytes.length || u32(bytes, localOffset) !== SIG_LOCAL) return null;
    const start = localOffset + 30 + u16(bytes, localOffset + 26) +
      u16(bytes, localOffset + 28);
    const end = start + compressedSize;
    if (end > bytes.length) return null;
    const data = bytes.subarray(start, end);
    if (method === 0) return data;
    if (method === 8) return await inflateRaw(data);
    return null;
  }
  return null;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, "&");
}

/** `.docx` baytlaridan oddiy matn. O'qib bo'lmasa `null`. */
export async function docxToText(bytes: Uint8Array): Promise<string | null> {
  const xml = await readZipEntry(bytes, "word/document.xml");
  if (!xml) return null;
  const text = decodeEntities(
    new TextDecoder().decode(xml)
      .replace(/<w:tab\b[^>]*\/?>/g, "\t")
      .replace(/<w:br\b[^>]*\/?>/g, "\n")
      .replace(/<\/w:p>/g, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    // Word XML dagi chekinish va bo'sh qatorlarni tozalaymiz: har paragraf — bir qator.
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return text.length > 0 ? text : null;
}
