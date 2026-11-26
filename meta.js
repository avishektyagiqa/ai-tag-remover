// Metadata scanning + lossless removal for JPEG / PNG / WebP, and AI-marker scan for MP4/MOV.
// Port of cleaners.py (laptop version).

export const AI_MARKERS = {
  "c2pa": "C2PA Content Credentials (main thing Instagram/Meta reads)",
  "jumb": "JUMBF box (container used by C2PA)",
  "trainedAlgorithmicMedia": "IPTC: made by AI",
  "compositeSynthetic": "IPTC: composite synthetic (AI)",
  "algorithmicMedia": "IPTC: algorithmic media",
  "DigitalSourceType": "IPTC DigitalSourceType field",
  "contentauth": "Content Authenticity data",
  "Made with AI": "'Made with AI' tag",
  "AI generated": "'AI generated' tag",
  "OpenAI": "OpenAI signature", "DALL": "DALL-E signature", "Midjourney": "Midjourney signature",
  "Firefly": "Adobe Firefly signature", "Imagen": "Google Imagen signature", "Gemini": "Google Gemini signature",
  "Google AI": "Google AI signature", "Stable Diffusion": "Stable Diffusion signature", "ComfyUI": "ComfyUI workflow",
  "Negative prompt": "Stable Diffusion prompt", "Leonardo": "Leonardo.ai signature", "Runway": "Runway signature",
  "Kling": "Kling signature", "Pika": "Pika signature", "Grok": "Grok / xAI signature",
  "Ideogram": "Ideogram signature", "Flux": "Flux signature", "Sora": "Sora signature", "Veo": "Google Veo signature",
};

const lowerBytes = (u8) => { const o = new Uint8Array(u8.length); for (let i = 0; i < u8.length; i++) { const c = u8[i]; o[i] = c >= 65 && c <= 90 ? c + 32 : c; } return o; };
function indexOf(hay, needle) {
  outer: for (let i = 0; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}
export function scanBytes(u8) {
  const low = lowerBytes(u8), enc = new TextEncoder(), found = [];
  for (const [m, meaning] of Object.entries(AI_MARKERS)) {
    // short markers like "Veo"/"Pika" need word-ish boundaries to avoid random matches
    if (indexOf(low, lowerBytes(enc.encode(m))) !== -1) found.push({ marker: m, meaning });
  }
  return found;
}

export function detectFormat(u8) {
  if (u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return "jpeg";
  if (u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47) return "png";
  if (u8[0] === 0x52 && u8[1] === 0x49 && u8[8] === 0x57 && u8[9] === 0x45) return "webp";
  return null;
}
const cat = (parts) => { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; };
const ascii = (u8, a, b) => String.fromCharCode(...u8.subarray(a, b));

function jpegSegments(u8) {
  const segs = []; let i = 2;
  while (i < u8.length) {
    if (u8[i] !== 0xff) throw new Error("Corrupt JPEG");
    const m = u8[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xda) return { segs, rest: u8.subarray(i) };
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) { segs.push([m, u8.subarray(i, i + 2)]); i += 2; continue; }
    const len = (u8[i + 2] << 8) | u8[i + 3];
    segs.push([m, u8.subarray(i, i + 2 + len)]); i += 2 + len;
  }
  return { segs, rest: new Uint8Array(0) };
}
function findEOI(rest) { for (let i = 0; i < rest.length - 1; i++) if (rest[i] === 0xff && rest[i + 1] === 0xd9) return i; return -1; }

export function stripJpeg(u8) {
  const { segs, rest } = jpegSegments(u8), out = [new Uint8Array([0xff, 0xd8])];
  for (const [m, seg] of segs) {
    if (m === 0xe0 && ascii(seg, 4, 8) === "JFIF") out.push(seg);
    else if (m === 0xe2 && ascii(seg, 4, 15) === "ICC_PROFILE") { if (!scanBytes(seg).length) out.push(seg); }
    else if (m === 0xee && ascii(seg, 4, 9) === "Adobe") out.push(seg);
    else if ((m >= 0xe0 && m <= 0xef) || m === 0xfe) continue;      // EXIF, XMP, IPTC, C2PA, comments
    else out.push(seg);
  }
  const e = findEOI(rest);
  out.push(e !== -1 ? rest.subarray(0, e + 2) : rest);                // drop trailers / gain maps
  return cat(out);
}

const PNG_KEEP = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "pHYs", "bKGD", "acTL", "fcTL", "fdAT", "cICP"]);
function* pngChunks(u8) {
  let i = 8;
  while (i + 12 <= u8.length) {
    const len = ((u8[i] << 24) >>> 0) + (u8[i + 1] << 16) + (u8[i + 2] << 8) + u8[i + 3];
    const type = ascii(u8, i + 4, i + 8);
    yield [type, u8.subarray(i, i + 12 + len)];
    if (type === "IEND") return;
    i += 12 + len;
  }
}
export function stripPng(u8) {
  const keep = [u8.subarray(0, 8)];
  for (const [t, c] of pngChunks(u8)) if (PNG_KEEP.has(t)) keep.push(c);
  return cat(keep);
}
function* webpChunks(u8) {
  let i = 12;
  while (i + 8 <= u8.length) {
    const id = ascii(u8, i, i + 4), size = u8[i + 4] | (u8[i + 5] << 8) | (u8[i + 6] << 16) | (u8[i + 7] << 24);
    const full = 8 + size + (size & 1);
    yield [id, u8.subarray(i, i + full)]; i += full;
  }
}
export function stripWebp(u8) {
  const chunks = [];
  for (let [id, c] of webpChunks(u8)) {
    if (!["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"].includes(id)) continue;
    if (id === "VP8X") { c = c.slice(); c[8] &= ~0x0c; }
    chunks.push(c);
  }
  const body = cat([new TextEncoder().encode("WEBP"), ...chunks]);
  const head = new Uint8Array(8); head.set(new TextEncoder().encode("RIFF"));
  new DataView(head.buffer).setUint32(4, body.length, true);
  return cat([head, body]);
}
export function stripImage(u8) {
  const f = detectFormat(u8);
  if (f === "jpeg") return stripJpeg(u8);
  if (f === "png") return stripPng(u8);
  if (f === "webp") return stripWebp(u8);
  throw new Error("Unsupported image type. Use JPG, PNG or WebP.");
}

// everything except the compressed pixels, so random pixel bytes can't cause false alarms
export function imageMetaBytes(u8) {
  try {
    const f = detectFormat(u8);
    if (f === "jpeg") { const { segs, rest } = jpegSegments(u8); const e = findEOI(rest); return cat([...segs.map((s) => s[1]), e !== -1 ? rest.subarray(e + 2) : new Uint8Array(0)]); }
    if (f === "png") return cat([...pngChunks(u8)].filter(([t]) => t !== "IDAT" && t !== "fdAT").map((x) => x[1]));
    if (f === "webp") return cat([...webpChunks(u8)].filter(([id]) => !["VP8 ", "VP8L", "ALPH", "ANMF"].includes(id)).map((x) => x[1]));
  } catch (e) { /* fall through */ }
  return u8;
}
export const scanImage = (u8) => scanBytes(imageMetaBytes(u8));

export function listImageMetadata(u8) {
  const f = detectFormat(u8), blocks = [];
  try {
    if (f === "jpeg") {
      const names = { 0xe1: "APP1 (EXIF / XMP)", 0xe2: "APP2 (ICC / other)", 0xeb: "APP11 (C2PA)", 0xed: "APP13 (IPTC)", 0xfe: "Comment" };
      for (const [m, s] of jpegSegments(u8).segs) if (names[m] || (m >= 0xe3 && m <= 0xef)) blocks.push(`${names[m] || "APP" + (m - 0xe0)} - ${s.length} bytes`);
    } else if (f === "png") {
      for (const [t, c] of pngChunks(u8)) if (!PNG_KEEP.has(t)) blocks.push(`${t} chunk - ${c.length} bytes`);
    } else if (f === "webp") {
      for (const [id, c] of webpChunks(u8)) if (id === "EXIF" || id === "XMP ") blocks.push(`${id.trim()} - ${c.length} bytes`);
    }
  } catch (e) { blocks.push("Could not read: " + e.message); }
  return { format: f, blocks };
}

// MP4 / MOV: scan every top-level box except the picture/sound data ('mdat')
export async function scanVideoFile(file) {
  const parts = []; let pos = 0, isMp4 = false;
  const size = file.size;
  while (pos + 8 <= size) {
    const hdr = new Uint8Array(await file.slice(pos, pos + 16).arrayBuffer());
    const dv = new DataView(hdr.buffer);
    let boxSize = dv.getUint32(0), type = ascii(hdr, 4, 8);
    if (boxSize === 1) boxSize = Number(dv.getBigUint64(8));
    else if (boxSize === 0) boxSize = size - pos;
    if (boxSize < 8 || !/^[\w ©]{4}$/.test(type)) break;
    if (type === "ftyp") isMp4 = true;
    if (type !== "mdat") parts.push(new Uint8Array(await file.slice(pos, pos + Math.min(boxSize, 64 * 1024 * 1024)).arrayBuffer()));
    pos += boxSize;
  }
  if (isMp4) return scanBytes(cat(parts));
  const head = new Uint8Array(await file.slice(0, 16 * 1024 * 1024).arrayBuffer());
  return scanBytes(head).filter((m) => m.marker.length >= 6);
}
