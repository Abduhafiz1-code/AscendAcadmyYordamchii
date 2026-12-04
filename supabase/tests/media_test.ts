import { assert, assertEquals } from "jsr:@std/assert@1";
import { docxToText, readZipEntry } from "../functions/_shared/logic/docx.ts";
import {
  canSendInline,
  fileExtension,
  isDocxFile,
  isHeicImage,
  isPlainTextMime,
  resolveMime,
} from "../functions/_shared/logic/mime.ts";

const encoder = new TextEncoder();

/** Oddiy (siqilmagan) ZIP yasaydi — test uchun yetarli. */
function buildZip(files: Record<string, string>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(content);

    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true); // stored
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);

    chunks.push(local);
    central.push(cd);
    offset += local.length;
  }

  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + 22);
  let cursor = 0;
  for (const part of [...chunks, ...central, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

Deno.test("fayl kengaytmasidan MIME aniqlanadi (octet-stream holatlari)", () => {
  assertEquals(fileExtension("Javob.OPUS"), "opus");
  assertEquals(fileExtension("audio"), "");

  assertEquals(resolveMime("application/octet-stream", "voice.m4a"), "audio/mp4");
  assertEquals(resolveMime(undefined, "answer.opus"), "audio/opus");
  assertEquals(resolveMime("application/octet-stream", "photo.HEIC"), "image/heic");
  assertEquals(resolveMime("application/octet-stream", "javob.docx"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assertEquals(resolveMime("audio/ogg", null), "audio/ogg");
  assertEquals(resolveMime("", "rasm.jpg"), "image/jpeg");
  assertEquals(resolveMime("application/octet-stream", "nomalum.bin"), "application/octet-stream");
});

Deno.test("MIME yordamchilari turlarni to'g'ri ajratadi", () => {
  assertEquals(isHeicImage("image/heic"), true);
  assertEquals(isHeicImage("image/jpeg"), false);
  assertEquals(isDocxFile("application/vnd.openxmlformats-officedocument.wordprocessingml.document"), true);
  assertEquals(isPlainTextMime("text/plain"), true);
  assertEquals(canSendInline("audio/opus"), true);
  assertEquals(canSendInline("application/pdf"), true);
  assertEquals(canSendInline("application/zip"), false);
});

Deno.test(".docx ichidan matn ajratiladi", async () => {
  const document = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>Birinchi qator</w:t></w:r></w:p>
    <w:p><w:r><w:t>Ikkinchi &amp; qator</w:t></w:r></w:p>
  </w:body>
</w:document>`;
  const zip = buildZip({
    "[Content_Types].xml": "<Types/>",
    "word/document.xml": document,
  });

  const entry = await readZipEntry(zip, "word/document.xml");
  assert(entry, "word/document.xml topilishi kerak");

  const text = await docxToText(zip);
  assertEquals(text, "Birinchi qator\nIkkinchi & qator");
});

Deno.test(".docx bo'lmagan arxiv matn bermaydi", async () => {
  const zip = buildZip({ "readme.txt": "salom" });
  assertEquals(await docxToText(zip), null);
});
