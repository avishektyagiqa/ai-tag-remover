// Video analysis + cleaning on the phone (WebCodecs via Mediabunny). Same steps as the laptop app.
import {
  Input, Output, Conversion, BlobSource, BufferTarget, Mp4OutputFormat, CanvasSink, EncodedPacketSink,
  EncodedVideoPacketSource, EncodedAudioPacketSource, EncodedPacket, ALL_FORMATS, QUALITY_VERY_HIGH, canEncodeVideo,
  CanvasSource, QUALITY_HIGH,
} from "./lib/mediabunny.min.mjs";
import { scanVideoFile } from "./meta.js";
import * as L from "./logo.js";
import { drawTag } from "./tag.js";
import { aiSupported, aiUpscale } from "./aiup.js";

// The muxer writes its own name into the file (encoder + track handler). Not AI-related, but a
// normal phone video doesn't carry it -> overwrite in place with neutral text (same length).
function neutralize(buf) {
  const u8 = new Uint8Array(buf), enc = new TextEncoder();
  const swaps = [["MediabunnyVideoHandler", "VideoHandler"], ["MediabunnySoundHandler", "SoundHandler"], ["Mediabunny", ""]];
  for (const [from, to] of swaps) {
    const f = enc.encode(from), t = enc.encode(to);
    for (let i = 0; i <= u8.length - f.length; i++) {
      let ok = true; for (let j = 0; j < f.length; j++) if (u8[i + j] !== f[j]) { ok = false; break; }
      if (!ok) continue;
      const pad = from.endsWith("Handler") ? 0 : 32;
      for (let j = 0; j < f.length; j++) u8[i + j] = j < t.length ? t[j] : pad;
      let k = i + f.length;                         // encoder: also blank the version " v1.2.3"
      if (pad === 32) while (k < u8.length && /[ v0-9.]/.test(String.fromCharCode(u8[k]))) u8[k++] = 32;
      i = k - 1;
    }
  }
  return u8;
}

const openInput = (file) => new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
const finish = (output) => new Blob([neutralize(output.target.buffer)], { type: "video/mp4" });
const newOutput = () => new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });

function grayOf(canvas) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const id = ctx.getImageData(0, 0, canvas.width, canvas.height), g = new Uint8Array(canvas.width * canvas.height);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (id.data[j] * 299 + id.data[j + 1] * 587 + id.data[j + 2] * 114) / 1000;
  return g;
}
async function sampleGray(track, duration, n, width) {
  const sink = new CanvasSink(track, { width, poolSize: 0 }), times = [];
  for (let i = 0; i < n; i++) times.push(duration * (i + 0.5) / n);
  const frames = []; let sw = 0, sh = 0;
  for await (const wc of sink.canvasesAtTimestamps(times)) if (wc) { sw = wc.canvas.width; sh = wc.canvas.height; frames.push(grayOf(wc.canvas)); }
  return { frames, sw, sh };
}

// readable list of the file's metadata (like the laptop app's list)
async function metadataLines(input, track) {
  const lines = [];
  try {
    const tags = await input.getMetadataTags();
    for (const [k, v] of Object.entries(tags || {})) {
      if (v == null || k === "images" || k === "raw") continue;
      lines.push(`${k}: ${v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v).slice(0, 120) : String(v).slice(0, 120)}`);
    }
    if (tags && tags.raw) for (const [k, v] of Object.entries(tags.raw)) if (typeof v === "string") lines.push(`${k}: ${v.slice(0, 120)}`);
  } catch (e) { /* ignore */ }
  try { const n = track.name; if (n) lines.push(`video track name: ${n}`); } catch (e) { /* ignore */ }
  return lines;
}

export async function analyzeVideo(file) {
  const input = openInput(file), track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error("No video track found.");
  const w = track.displayWidth, h = track.displayHeight, duration = await input.computeDuration();
  const { frames, sw, sh } = await sampleGray(track, duration, 40, Math.min(960, w));
  const det = L.detectVideoLogo(frames, sw, sh, w);
  return { width: w, height: h, duration, codec: track.codec, boxes: det.boxes, note: det.note,
    markers: await scanVideoFile(file), metadata: await metadataLines(input, track) };
}
export async function videoMetadata(blob) {
  const input = openInput(blob), track = await input.getPrimaryVideoTrack();
  return metadataLines(input, track);
}

// mask of the logo's own pixels at full resolution (edges that stay put while content moves)
async function logoMask(track, duration, w, h, boxes) {
  const { frames, sw, sh } = await sampleGray(track, duration, 40, Math.min(960, w));
  const det = L.detectVideoLogo(frames, sw, sh, w);
  const n = sw * sh, med = new Uint8Array(n), tmp = new Uint8Array(frames.length);
  for (let i = 0; i < n; i++) { for (let k = 0; k < frames.length; k++) tmp[k] = frames[k][i]; tmp.sort(); med[i] = tmp[tmp.length >> 1]; }
  const sx = sw / w, sy = sh / h, gFull = new Uint8Array(w * h);
  const persistent = det.freq && det.motion >= 6 ? new Uint8Array(w * h) : null;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const j = Math.min(sh - 1, Math.floor(y * sy)) * sw + Math.min(sw - 1, Math.floor(x * sx));
    gFull[y * w + x] = med[j]; if (persistent) persistent[y * w + x] = det.freq[j] > 0.5 ? 255 : 0;
  }
  return L.buildLogoMask(gFull, w, h, boxes, persistent);
}

// ------------------------------------------------------------------ copy without re-encoding
// SEI = hidden "notes" inside the video stream (encoder name/settings, user data). Removing them
// is lossless: the picture data is untouched. Same as the laptop's filter_units step.
function stripSei(data, codec, lenSize) {
  if (!(codec === "avc" || codec === "hevc") || !lenSize) return data;
  const out = new Uint8Array(data.length); let o = 0, i = 0;
  while (i + lenSize <= data.length) {
    let n = 0; for (let k = 0; k < lenSize; k++) n = n * 256 + data[i + k];
    const end = i + lenSize + n; if (end > data.length || n === 0) return data;   // unexpected layout: keep as is
    const hdr = data[i + lenSize];
    const sei = codec === "avc" ? (hdr & 0x1f) === 6 : [39, 40].includes((hdr >> 1) & 0x3f);
    if (!sei) { out.set(data.subarray(i, end), o); o += end - i; }
    i = end;
  }
  return o ? out.slice(0, o) : data;
}
async function copyWithoutReencode(input, onProgress) {
  const output = newOutput();
  const vt = await input.getPrimaryVideoTrack(), at = await input.getPrimaryAudioTrack();
  const vcfg = await vt.getDecoderConfig(), vcodec = vt.codec;
  const desc = vcfg && vcfg.description ? new Uint8Array(vcfg.description.buffer || vcfg.description, vcfg.description.byteOffset || 0, vcfg.description.byteLength) : null;
  const lenSize = desc ? (vcodec === "avc" ? (desc[4] & 3) + 1 : vcodec === "hevc" && desc.length > 21 ? (desc[21] & 3) + 1 : 0) : 0;
  const vsrc = new EncodedVideoPacketSource(vcodec);
  output.addVideoTrack(vsrc, { rotation: vt.rotation });
  let asrc = null, acfg = null;
  if (at) { acfg = await at.getDecoderConfig(); if (acfg) { asrc = new EncodedAudioPacketSource(at.codec); output.addAudioTrack(asrc); } }
  await output.start();
  const vp = [], ap = [];
  for await (const p of new EncodedPacketSink(vt).packets()) vp.push(p);
  if (asrc) for await (const p of new EncodedPacketSink(at).packets()) ap.push(p);
  // interleave by time
  let i = 0, j = 0, firstV = true, firstA = true, total = vp.length + ap.length, done = 0;
  while (i < vp.length || j < ap.length) {
    if (j >= ap.length || (i < vp.length && vp[i].timestamp <= ap[j].timestamp)) {
      const p = vp[i++], d = stripSei(p.data, vcodec, lenSize);
      await vsrc.add(new EncodedPacket(d, p.type, p.timestamp, p.duration, p.sequenceNumber), firstV ? { decoderConfig: vcfg } : undefined); firstV = false;
    } else {
      const p = ap[j++];
      await asrc.add(p, firstA ? { decoderConfig: acfg } : undefined); firstA = false;
    }
    if (onProgress && ++done % 50 === 0) onProgress(done / total, "Copying (no re-encode)");
  }
  await output.finalize();
  return finish(output);
}

// ------------------------------------------------------------------ the full clean
import { applyFilter, filterById } from "./filters.js";

// quality (09/12/2026): a number = the old natural upscale (1 = off); "enh" = sharper, same size; "hd1080" = HD up to
// 1080p; "ai1080" = AI up to 1080p; "aienh" = AI detail at the same size. AI needs WebGPU - otherwise HD is used.
const even = (v) => Math.max(2, Math.round(v / 2) * 2);
export function videoOutSize(w, h, q) {
  if (typeof q === "number") return q > 1 ? [Math.floor(w * q / 2) * 2, Math.floor(h * q / 2) * 2] : [w, h];
  if (q === "hd1080" || q === "ai1080") { const k = Math.max(1, 1080 / Math.min(w, h)); return [even(w * k), even(h * k)]; }
  return [w, h];
}
export async function cleanVideo(file, boxes, brand, upscale, onProgress, templates, filt = null) {
  const input = openInput(file), track = await input.getPrimaryVideoTrack();
  const w = track.displayWidth, h = track.displayHeight, duration = await input.computeDuration();
  const progress = (p, what) => onProgress && onProgress(p, what);
  let q = typeof upscale === "number" ? upscale : String(upscale || "1");
  if (/^[\d.]+$/.test(q)) q = parseFloat(q);
  let aiNote = "";
  if (typeof q === "string" && q.startsWith("ai") && !(await aiSupported())) { q = q === "ai1080" ? "hd1080" : "enh"; aiNote = "AI not supported on this phone - used HD"; }

  if (!boxes.length && q === 1 && !filt) {          // metadata only: no quality loss
    return { blob: await copyWithoutReencode(input, progress), reencoded: false, w, h, learned: false };
  }

  let fix = null, cx0 = 0, cy0 = 0, cw = 0, ch = 0, learned = false;
  if (boxes.length) {
    progress(0, "Finding the logo's exact shape");
    const mask = await logoMask(track, duration, w, h, boxes);
    let any = false; for (const v of mask) if (v) { any = true; break; }
    if (any) {
      let minx = w, miny = h, maxx = 0, maxy = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) { if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y; }
      const m = 24; cx0 = Math.max(0, minx - m) & ~1; cy0 = Math.max(0, miny - m) & ~1;
      cw = (Math.min(w, maxx + m + 1) - cx0) & ~1; ch = (Math.min(h, maxy + m + 1) - cy0) & ~1;
      const cmask = new Uint8Array(cw * ch); for (let y = 0; y < ch; y++) cmask.set(mask.subarray((cy0 + y) * w + cx0, (cy0 + y) * w + cx0 + cw), y * cw);
      const radius = Math.max(3, Math.round(Math.min(w, h) * 0.004)), crop = { left: cx0, top: cy0, width: cw, height: ch };

      // learn the logo's transparency from ~60 moments spread across the whole clip
      progress(0, "Learning the logo's transparency");
      const sink = new CanvasSink(track, { crop, poolSize: 0 }), times = [];
      for (let i = 0; i < 60; i++) times.push(duration * (i + 0.5) / 60);
      const samples = [];
      for await (const wc of sink.canvasesAtTimestamps(times)) if (wc) samples.push(L.fromImageData(wc.canvas.getContext("2d").getImageData(0, 0, cw, ch)));
      const M = samples.length >= 3 ? L.estimateOverlay(samples, cmask, cw, ch, radius) : null;
      if (M && templates) learned = L.saveLogoTemplate(M, templates);
      const baseFix = M ? (c) => L.unblend(c, M) : (c) => L.repair(c, cmask, radius);
      const calm = L.makeColourCalm(M, cmask, cw, ch), baseCalm = (c) => calm(baseFix(c));

      // pass 1 - "ghost" check: remove the logo on every frame of this area and average the results.
      // Moving content averages out; a faint leftover print stays put, shows up, and gets cancelled.
      progress(0, "Checking for any leftover print (pass 1 of 2)");
      const all = new CanvasSink(track, { crop, poolSize: 0 }), sum = new Float64Array(cw * ch * 3); let n = 0;
      for await (const wc of all.canvases()) {
        const y = baseCalm(L.fromImageData(wc.canvas.getContext("2d").getImageData(0, 0, cw, ch)));
        for (let i = 0; i < sum.length; i++) sum[i] += y.d[i];
        if (++n % 10 === 0) progress(Math.min(0.99, wc.timestamp / duration), "Checking for any leftover print (pass 1 of 2)");
      }
      let corr = null;
      if (n >= 12) {
        const mean = new Float32Array(sum.length); for (let i = 0; i < sum.length; i++) mean[i] = sum[i] / n;
        const region = L.dilate(cmask, ch, cw, 7), target = L.smoothFill(mean, cw, ch, region);
        corr = new Float32Array(mean.length);
        for (let i = 0; i < cw * ch; i++) if (region[i]) for (let c = 0; c < 3; c++) corr[3 * i + c] = target[3 * i + c] - mean[3 * i + c];
        corr = L.blurF(corr, ch, cw, 3, 0.8);
      }
      fix = L.makeFinisher(cmask, cw, ch, M, baseCalm, corr);
    }
  }

  const [ow, oh] = videoOutSize(w, h, q), grow = ow !== w || oh !== h;
  if (grow && !(await canEncodeVideo("avc", { width: ow, height: oh }))) {
    throw new Error(`This phone can't encode ${ow}x${oh} video. Try a smaller quality option.`);
  }
  const output = newOutput();
  const canvas = new OffscreenCanvas(w, h), ctx = canvas.getContext("2d", { willReadFrequently: true });
  const isAI = typeof q === "string" && q.startsWith("ai");
  const big = grow || isAI ? new OffscreenCanvas(ow, oh) : null, bctx = big ? big.getContext("2d") : null;
  let frameNo = 0;                                     // grain changes every frame, like real film
  const conv = await Conversion.init({
    input, output, tags: () => ({}), showWarnings: false,
    video: {
      codec: "avc", quality: QUALITY_VERY_HIGH, allowTransformationMetadata: false, forceTranscode: true,
      processedWidth: ow, processedHeight: oh,
      process: async (sample) => {
        if (canvas.width !== sample.displayWidth || canvas.height !== sample.displayHeight) { canvas.width = sample.displayWidth; canvas.height = sample.displayHeight; }
        sample.draw(ctx, 0, 0, canvas.width, canvas.height);
        if (fix) {
          const id = ctx.getImageData(cx0, cy0, cw, ch);
          ctx.putImageData(L.toImageData(fix(L.fromImageData(id)), id), cx0, cy0);
        }
        if (filt) { const fd = ctx.getImageData(0, 0, canvas.width, canvas.height); applyFilter(fd, filt.id, filt.strength, ++frameNo); ctx.putImageData(fd, 0, 0); }
        if (brand && boxes.length) for (const b of boxes) drawTag(ctx, b);
        if (q === 1) return canvas;
        const id = ctx.getImageData(0, 0, canvas.width, canvas.height);
        if (isAI) return aiUpscale(L.fromImageData(id), ow / canvas.width, () => {}, 4096, { into: big, w: ow, h: oh });
        if (q === "enh" || (q === "hd1080" && !grow)) { ctx.putImageData(L.enhanceFrame(id), 0, 0); return canvas; }
        bctx.putImageData(q === "hd1080" ? L.upscaleFrameHD(id, ow, oh) : L.upscaleFrame(id, ow, oh), 0, 0);
        return big;
      },
    },
  });
  if (!conv.isValid) throw new Error("This phone can't re-encode this video (" + conv.discardedTracks.map((t) => t.reason).join(", ") + ").");
  const qName = q === 1 ? "" : isAI ? "AI upscaling" : q === "enh" ? "Enhancing" : "Upscaling";
  const label = boxes.length ? `Removing logo${qName ? ", " + qName.toLowerCase() : ""} & re-encoding` + (fix ? " (pass 2 of 2)" : "") : qName ? `${qName} & re-encoding` : `Applying filter ${filterById(filt.id).name} & re-encoding`;
  const t0 = Date.now();
  conv.onProgress = (p) => {           // time left, from the speed so far
    const el = (Date.now() - t0) / 1000, left = p > 0.01 && el > 5 ? (el * (1 - p)) / p : null;
    progress(p, label + (left == null ? "" : left > 90 ? ` · about ${Math.round(left / 60)} min left` : ` · about ${Math.max(5, Math.round(left / 5) * 5)} s left`));
  };
  await conv.execute();
  return { blob: finish(output), reencoded: true, w: ow, h: oh, learned, aiNote };
}


// Photos -> a vertical Reel (1080x1920, 30 fps): each photo shown `secs` seconds with a slow zoom and a short
// cross-fade, on a blurred copy of itself (like Instagram's photo reels). The song is added by Instagram.
export async function makeSlideshow(files, secs = 3, onProgress = () => {}) {
  const W = 1080, H = 1920, FPS = 30, FADE = 0.4;
  const bmps = []; for (const f of files) bmps.push(await createImageBitmap(f));
  const frames = (b) => {                     // one finished frame per photo (blurred backdrop + photo fitted)
    const c = new OffscreenCanvas(W, H), g = c.getContext("2d");
    const cover = Math.max(W / b.width, H / b.height), fit = Math.min(W / b.width, H / b.height);
    g.filter = "blur(40px) brightness(0.7)"; g.drawImage(b, (W - b.width * cover) / 2 - 40, (H - b.height * cover) / 2 - 40, b.width * cover + 80, b.height * cover + 80);
    g.filter = "none"; return { c, fit };
  };
  const pre = bmps.map(frames);
  const canvas = new OffscreenCanvas(W, H), ctx = canvas.getContext("2d");
  const output = newOutput(), src = new CanvasSource(canvas, { codec: "avc", bitrate: QUALITY_HIGH });
  output.addVideoTrack(src, { frameRate: FPS });
  await output.start();
  const total = Math.round(bmps.length * secs * FPS);
  const draw = (i, t) => {                    // t = 0..1 inside photo i
    const b = bmps[i], { c, fit } = pre[i], z = 1 + 0.06 * t, w = b.width * fit * z, h = b.height * fit * z;
    ctx.drawImage(c, 0, 0); ctx.drawImage(b, (W - w) / 2, (H - h) / 2, w, h);
  };
  for (let f = 0; f < total; f++) {
    const time = f / FPS, i = Math.min(bmps.length - 1, Math.floor(time / secs)), t = (time - i * secs) / secs;
    ctx.globalAlpha = 1; draw(i, t);
    const left = secs - (time - i * secs);
    if (i < bmps.length - 1 && left < FADE) { ctx.globalAlpha = 1 - left / FADE; draw(i + 1, 0); ctx.globalAlpha = 1; }
    await src.add(time, 1 / FPS);
    if (f % 15 === 0) onProgress(f / total);
  }
  src.close(); await output.finalize();
  onProgress(1);
  return new File([finish(output)], `REEL_${Date.now()}.mp4`, { type: "video/mp4" });
}
