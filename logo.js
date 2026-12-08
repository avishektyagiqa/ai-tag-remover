// Logo detection + removal for the phone app. Port of cleaners.py (laptop version), using OpenCV.js.
// Images are plain objects {w, h, d} with d = Uint8Array RGB (3 bytes per pixel).
/* global cv */

// ------------------------------------------------------------------ small helpers
export const img = (w, h, d) => ({ w, h, d: d || new Uint8Array(w * h * 3) });
export function fromImageData(id) {
  const d = new Uint8Array(id.width * id.height * 3), s = id.data;
  for (let i = 0, j = 0; i < s.length; i += 4, j += 3) { d[j] = s[i]; d[j + 1] = s[i + 1]; d[j + 2] = s[i + 2]; }
  return img(id.width, id.height, d);
}
export function toImageData(im, into) {
  const id = into || new ImageData(im.w, im.h), t = id.data, d = im.d;
  for (let i = 0, j = 0; j < d.length; i += 4, j += 3) { t[i] = d[j]; t[i + 1] = d[j + 1]; t[i + 2] = d[j + 2]; t[i + 3] = 255; }
  return id;
}
export function crop(im, x0, y0, x1, y1) {
  const w = x1 - x0, h = y1 - y0, o = img(w, h);
  for (let y = 0; y < h; y++) o.d.set(im.d.subarray(((y0 + y) * im.w + x0) * 3, ((y0 + y) * im.w + x1) * 3), y * w * 3);
  return o;
}
export function paste(im, part, x0, y0) {
  for (let y = 0; y < part.h; y++) im.d.set(part.d.subarray(y * part.w * 3, (y + 1) * part.w * 3), ((y0 + y) * im.w + x0) * 3);
}
export function gray(im) {
  const g = new Uint8Array(im.w * im.h);
  for (let i = 0, j = 0; i < g.length; i++, j += 3) g[i] = (im.d[j] * 299 + im.d[j + 1] * 587 + im.d[j + 2] * 114) / 1000;
  return g;
}
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// Mat wrappers (always free what we create)
function mat(h, w, type, data) { const m = new cv.Mat(h, w, type); if (data) m.data.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)); return m; }
const u8c3 = (im) => mat(im.h, im.w, cv.CV_8UC3, im.d);
const u8c1 = (h, w, d) => mat(h, w, cv.CV_8UC1, d);
const f32 = (h, w, ch, d) => mat(h, w, ch === 3 ? cv.CV_32FC3 : cv.CV_32FC1, d);
const take8 = (m) => { const r = new Uint8Array(m.data); m.delete(); return r; };
const take32 = (m) => { const r = new Float32Array(m.data32F); m.delete(); return r; };

export function inpaint(im, mask, radius) {
  const s = u8c3(im), m = u8c1(im.h, im.w, mask), o = new cv.Mat();
  cv.inpaint(s, m, o, radius, cv.INPAINT_TELEA); s.delete(); m.delete();
  return img(im.w, im.h, take8(o));
}
export function blurF(d, h, w, ch, sigma) {
  const s = f32(h, w, ch, d), o = new cv.Mat();
  cv.GaussianBlur(s, o, new cv.Size(0, 0), sigma, sigma, cv.BORDER_REFLECT); s.delete();
  return take32(o);
}
function morph(mask, h, w, op, kw, kh, shape) {
  const s = u8c1(h, w, mask), o = new cv.Mat(), k = cv.getStructuringElement(shape ?? cv.MORPH_RECT, new cv.Size(kw, kh ?? kw));
  if (op === "dilate") cv.dilate(s, o, k); else if (op === "erode") cv.erode(s, o, k);
  else cv.morphologyEx(s, o, op, k);
  s.delete(); k.delete(); return take8(o);
}
export const dilate = (m, h, w, k) => morph(m, h, w, "dilate", k);
export const erode = (m, h, w, k) => morph(m, h, w, "erode", k);
function fillHoles(mask, h, w) {
  const s = u8c1(h, w, mask), cs = new cv.MatVector(), hi = new cv.Mat();
  cv.findContours(s, cs, hi, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
  const o = cv.Mat.zeros(h, w, cv.CV_8UC1);
  cv.drawContours(o, cs, -1, new cv.Scalar(255), cv.FILLED);
  s.delete(); cs.delete(); hi.delete(); return take8(o);
}
function sobel1(d, h, w, dx, dy) {
  const s = f32(h, w, 1, d), o = new cv.Mat();
  cv.Sobel(s, o, cv.CV_32F, dx, dy, 3); s.delete(); return take32(o);
}
function median8(d, h, w, k) { const s = u8c1(h, w, d), o = new cv.Mat(); cv.medianBlur(s, o, k); s.delete(); return take8(o); }
function rand() { let u = 0, v = 0; while (u === 0) u = Math.random(); while (v === 0) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

// ------------------------------------------------------------------ templates (learned logos)
export async function loadTemplates(url) {
  const list = await (await fetch(url)).json();
  return list.map((t) => {
    const raw = Uint8Array.from(atob(t.alpha), (c) => c.charCodeAt(0));
    const bgr = new Float32Array(raw.buffer), a = new Float32Array(bgr.length);
    for (let i = 0; i < bgr.length; i += 3) { a[i] = bgr[i + 2]; a[i + 1] = bgr[i + 1]; a[i + 2] = bgr[i]; } // BGR -> RGB
    return { name: t.name, w: t.w, h: t.h, L: [t.L[2], t.L[1], t.L[0]], alpha: a };
  });
}
// template transparency drawn at sub-pixel position/size into a (cw x ch) canvas, RGB float
export function placeAlpha(t, cw, ch, x, y, tw, th) {
  const out = new Float32Array(cw * ch * 3), sx = t.w / tw, sy = t.h / th;
  const y0 = Math.max(0, Math.floor(y)), y1 = Math.min(ch, Math.ceil(y + th)), x0 = Math.max(0, Math.floor(x)), x1 = Math.min(cw, Math.ceil(x + tw));
  for (let py = y0; py < y1; py++) {
    const v = (py + 0.5 - y) * sy - 0.5, vy = Math.floor(v), fy = v - vy;
    for (let px = x0; px < x1; px++) {
      const u = (px + 0.5 - x) * sx - 0.5, ux = Math.floor(u), fx = u - ux;
      for (let c = 0; c < 3; c++) {
        const g = (yy, xx) => (yy < 0 || xx < 0 || yy >= t.h || xx >= t.w ? 0 : t.alpha[(yy * t.w + xx) * 3 + c]);
        const val = (g(vy, ux) * (1 - fx) + g(vy, ux + 1) * fx) * (1 - fy) + (g(vy + 1, ux) * (1 - fx) + g(vy + 1, ux + 1) * fx) * fy;
        out[(py * cw + px) * 3 + c] = Math.min(0.97, val);
      }
    }
  }
  return out;
}
const meanCh = (a3) => { const m = new Float32Array(a3.length / 3); for (let i = 0; i < m.length; i++) m[i] = (a3[3 * i] + a3[3 * i + 1] + a3[3 * i + 2]) / 3; return m; };

// ------------------------------------------------------------------ masks + repaint (unknown logos)
// mask of just the logo's own pixels inside each box (falls back to the whole box)
export function buildLogoMask(g, w, h, boxes, persistent) {
  const mask = new Uint8Array(w * h);
  for (const b of boxes) {
    const x0 = clamp(Math.round(b.x), 0, w), y0 = clamp(Math.round(b.y), 0, h);
    const x1 = clamp(x0 + Math.round(b.w), 0, w), y1 = clamp(y0 + Math.round(b.h), 0, h);
    const bw = x1 - x0, bh = y1 - y0; if (bw < 4 || bh < 4) continue;
    let base = new Uint8Array(bw * bh);
    if (persistent) { for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) base[y * bw + x] = persistent[(y0 + y) * w + x0 + x]; }
    else {
      const c = new Uint8Array(bw * bh); for (let y = 0; y < bh; y++) c.set(g.subarray((y0 + y) * w + x0, (y0 + y) * w + x1), y * bw);
      const k = Math.max(15, (Math.floor(Math.min(bw, bh) / 2)) | 1);
      const th = morph(c, bh, bw, cv.MORPH_TOPHAT, k, k, cv.MORPH_ELLIPSE), bk = morph(c, bh, bw, cv.MORPH_BLACKHAT, k, k, cv.MORPH_ELLIPSE);
      const mx = new Uint8Array(bw * bh); for (let i = 0; i < mx.length; i++) mx[i] = Math.max(th[i], bk[i]);
      const s = u8c1(bh, bw, mx), o = new cv.Mat(); const t = cv.threshold(s, o, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU); s.delete(); o.delete();
      const thr = Math.max(t, 14); for (let i = 0; i < mx.length; i++) base[i] = mx[i] > thr ? 255 : 0;
    }
    base = morph(base, bh, bw, cv.MORPH_CLOSE, 5); base = fillHoles(base, bh, bw);
    base = dilate(base, bh, bw, persistent ? 7 : 5);
    let cover = 0; for (const v of base) if (v) cover++; cover /= base.length;
    if (cover < 0.01 || cover > 0.85) base.fill(255);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const i = (y0 + y) * w + x0 + x; mask[i] = Math.max(mask[i], base[y * bw + x]); }
  }
  return mask;
}
// repaint from surroundings + matching grain
export function repair(im, mask, radius) {
  const out = inpaint(im, mask, radius);
  const ring = dilate(mask, im.h, im.w, 15); for (let i = 0; i < ring.length; i++) ring[i] = ring[i] && !mask[i] ? 255 : 0;
  const f = Float32Array.from(im.d), bl = blurF(f, im.h, im.w, 3, 1.5);
  const std = [0, 0, 0], n = [0, 0, 0];
  for (let i = 0; i < ring.length; i++) if (ring[i]) for (let c = 0; c < 3; c++) { const r = f[3 * i + c] - bl[3 * i + c]; std[c] += r * r; n[c]++; }
  if (!n[0]) return out;
  for (let c = 0; c < 3; c++) std[c] = Math.sqrt(std[c] / n[c]);
  let noise = new Float32Array(f.length); for (let i = 0; i < noise.length; i++) noise[i] = rand() * std[i % 3];
  noise = blurF(noise, im.h, im.w, 3, 0.6);
  const mf = new Float32Array(mask.length); for (let i = 0; i < mask.length; i++) mf[i] = mask[i] / 255;
  const al = blurF(mf, im.h, im.w, 1, 1.0);
  for (let i = 0; i < mask.length; i++) if (al[i] > 0.002) for (let c = 0; c < 3; c++) out.d[3 * i + c] = clamp(out.d[3 * i + c] + noise[3 * i + c] * 1.4 * al[i], 0, 255);
  return out;
}

// ------------------------------------------------------------------ see-through logo removal (un-blending)
// seen = a*L + (1-a)*real  ->  real = (seen - a*L) / (1-a)
export function modelFromAlpha(alpha, w, h, L, radius, edgePx = 3, perFrame = true) {
  const am = meanCh(alpha);
  let mask = new Uint8Array(w * h); for (let i = 0; i < am.length; i++) mask[i] = am[i] > 0.02 ? 255 : 0;
  mask = dilate(mask, h, w, 5);
  const amax = dilate8f(am, h, w, 3, true), amin = dilate8f(am, h, w, 3, false);
  let edge = new Uint8Array(w * h); for (let i = 0; i < am.length; i++) edge[i] = amax[i] - amin[i] > 0.06 ? 255 : 0;
  edge = dilate(edge, h, w, edgePx);
  const opaque = new Uint8Array(w * h); let anyOpaque = false; for (let i = 0; i < am.length; i++) if (am[i] > 0.85) { opaque[i] = 255; anyOpaque = true; }
  let core = new Uint8Array(w * h); for (let i = 0; i < am.length; i++) core[i] = am[i] > 0.05 ? 255 : 0;
  core = erode(core, h, w, 5);
  return { alpha, w, h, L, radius, mask, edge, opaque: anyOpaque ? dilate(opaque, h, w, 3) : null, core, perFrame, shapeFix: perFrame };
}
function dilate8f(a, h, w, k, isMax) {  // max/min filter on float map
  const s = f32(h, w, 1, a), o = new cv.Mat(), kk = cv.Mat.ones(k, k, cv.CV_8U);
  if (isMax) cv.dilate(s, o, kk); else cv.erode(s, o, kk); s.delete(); kk.delete(); return take32(o);
}

export function unblend(im, M) {
  const n = im.w * im.h, f = Float32Array.from(im.d);
  let a = M.alpha, B = null;
  const coreCount = M.core.reduce((s, v) => s + (v ? 1 : 0), 0);
  if ((M.perFrame || M.shapeFix) && coreCount > 30) B = Float32Array.from(inpaint(im, M.mask, M.radius).d);
  if (M.perFrame && B && coreCount > 30) {       // logo strength can pulse a little: re-measure on this frame
    let num = 0, den = 0;
    for (let i = 0; i < n; i++) if (M.core[i]) for (let c = 0; c < 3; c++) { const p = a[3 * i + c] * (M.L[c] - B[3 * i + c]); num += (f[3 * i + c] - B[3 * i + c]) * p; den += p * p; }
    if (den > 0) { const g = clamp(num / den, 0.8, 1.2); a = a.map((v) => Math.min(0.97, v * g)); }
  }
  const out = new Float32Array(f.length);
  for (let i = 0; i < f.length; i++) out[i] = (f[i] - a[i] * M.L[i % 3]) / (1 - a[i]);
  if (M.shapeFix && B && coreCount > 30) {       // leftover that follows the logo's shape -> remove per channel
    const e = [0, 0, 0]; let den = 0;
    for (let i = 0; i < n; i++) if (M.mask[i]) { const w = (a[3 * i] + a[3 * i + 1] + a[3 * i + 2]) / 3; den += w * w; for (let c = 0; c < 3; c++) e[c] += (out[3 * i + c] - B[3 * i + c]) * w; }
    if (den > 0) for (let i = 0; i < n; i++) { const w = (a[3 * i] + a[3 * i + 1] + a[3 * i + 2]) / 3; for (let c = 0; c < 3; c++) out[3 * i + c] -= w * e[c] / den; }
  }
  let r = img(im.w, im.h); for (let i = 0; i < out.length; i++) r.d[i] = clamp(Math.round(out[i]), 0, 255);
  if (M.opaque) r = inpaint(r, M.opaque, M.radius);
  if (M.edge.some((v) => v)) r = inpaint(r, M.edge, 2);
  return r;
}

// calm colour speckle (not brightness detail) where weight > 0
export function makeColourCalm(M, mask, w, h) {
  let wt = new Float32Array(w * h);
  if (M) { const am = meanCh(M.alpha); let mx = 1e-3; for (const v of am) mx = Math.max(mx, v); for (let i = 0; i < wt.length; i++) wt[i] = Math.min(1, am[i] / mx); }
  else for (let i = 0; i < wt.length; i++) wt[i] = mask[i] ? 1 : 0;
  wt = blurF(wt, h, w, 1, 2); for (let i = 0; i < wt.length; i++) wt[i] = Math.min(1, wt[i] * 1.5);
  return (im) => {
    const n = im.w * im.h, Y = new Float32Array(n), Cr = new Float32Array(n), Cb = new Float32Array(n);
    for (let i = 0; i < n; i++) { const R = im.d[3 * i], G = im.d[3 * i + 1], Bc = im.d[3 * i + 2]; const y = 0.299 * R + 0.587 * G + 0.114 * Bc; Y[i] = y; Cr[i] = (R - y) * 0.713 + 128; Cb[i] = (Bc - y) * 0.564 + 128; }
    const cr2 = blurF(Cr, im.h, im.w, 1, 2), cb2 = blurF(Cb, im.h, im.w, 1, 2), o = img(im.w, im.h);
    for (let i = 0; i < n; i++) {
      const k = wt[i], cr = Cr[i] * (1 - k) + cr2[i] * k - 128, cb = Cb[i] * (1 - k) + cb2[i] * k - 128, y = Y[i];
      o.d[3 * i] = clamp(Math.round(y + 1.403 * cr), 0, 255); o.d[3 * i + 1] = clamp(Math.round(y - 0.714 * cr - 0.344 * cb), 0, 255); o.d[3 * i + 2] = clamp(Math.round(y + 1.773 * cb), 0, 255);
    }
    return o;
  };
}

// final polish: grain and tint matched to the surroundings of this exact frame / photo
export function makeFinisher(mask, w, h, M, baseFix, corr) {
  const n = w * h, m01 = new Float32Array(n); for (let i = 0; i < n; i++) m01[i] = mask[i] ? 1 : 0;
  const wmap = blurF(m01, h, w, 1, 1.5), region8 = dilate(mask, h, w, 7);
  let ts = new Float32Array(n);
  if (M) { const am = meanCh(M.alpha); let mx = 1e-3; for (const v of am) mx = Math.max(mx, v); for (let i = 0; i < n; i++) ts[i] = am[i] / mx; } else ts = m01.slice();
  ts = blurF(ts, h, w, 1, 1.0);
  let tden = 0; for (let i = 0; i < n; i++) if (region8[i]) tden += ts[i] * ts[i]; tden = Math.max(tden, 1e-6);
  const inner = erode(mask, h, w, 5), big = dilate(mask, h, w, 25), ring = new Uint8Array(n);
  for (let i = 0; i < n; i++) ring[i] = big[i] && !region8[i] ? 1 : 0;
  return (im) => {
    const b = baseFix(im), y = Float32Array.from(b.d);
    if (corr) for (let i = 0; i < y.length; i++) y[i] += corr[i];
    // grain match
    const bl = blurF(y, h, w, 3, 2.0); let eIn = 0, nIn = 0, eR = 0, nR = 0;
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { const hp = y[3 * i + c] - bl[3 * i + c]; if (inner[i]) { eIn += hp * hp; nIn++; } if (ring[i]) { eR += hp * hp; nR++; } }
    if (nIn && nR && eIn > 0) {
      const s = clamp(Math.sqrt((eR / nR) / (eIn / nIn)), 0.25, 1);
      if (s < 0.98) for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) y[3 * i + c] -= (1 - s) * wmap[i] * (y[3 * i + c] - bl[3 * i + c]);
    }
    // tint match, only when the surroundings are fairly even in colour
    let ringStd = 99;
    if (nR) { const mu = [0, 0, 0], sq = [0, 0, 0]; let k = 0; for (let i = 0; i < n; i++) if (ring[i]) { k++; for (let c = 0; c < 3; c++) { mu[c] += y[3 * i + c]; sq[c] += y[3 * i + c] ** 2; } } ringStd = Math.max(...[0, 1, 2].map((c) => Math.sqrt(Math.max(0, sq[c] / k - (mu[c] / k) ** 2)))); }
    const trust = clamp((14 - ringStd) / 8, 0, 1);
    let o = img(w, h); for (let i = 0; i < y.length; i++) o.d[i] = clamp(Math.round(y[i]), 0, 255);
    if (trust > 0) {
      const Bt = inpaint(o, region8, 5).d, e = [0, 0, 0];
      for (let i = 0; i < n; i++) if (region8[i]) for (let c = 0; c < 3; c++) e[c] += (y[3 * i + c] - Bt[3 * i + c]) * ts[i];
      for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) o.d[3 * i + c] = clamp(Math.round(y[3 * i + c] - trust * ts[i] * e[c] / tden), 0, 255);
    }
    return o;
  };
}

// ------------------------------------------------------------------ known logos in photos
export function verifyLogo(im, x, y, tw, th, t) {
  if (x < 0 || y < 0 || x + tw > im.w || y + th > im.h) return [0, 0];
  const mg = 12, cx0 = Math.max(0, Math.floor(x - mg)), cy0 = Math.max(0, Math.floor(y - mg));
  const cx1 = Math.min(im.w, Math.ceil(x + tw + mg)), cy1 = Math.min(im.h, Math.ceil(y + th + mg));
  const c = crop(im, cx0, cy0, cx1, cy1), a = placeAlpha(t, c.w, c.h, x - cx0, y - cy0, tw, th), am = meanCh(a);
  let mask = new Uint8Array(c.w * c.h); for (let i = 0; i < am.length; i++) mask[i] = am[i] > 0.02 ? 255 : 0;
  mask = dilate(mask, c.h, c.w, 5);
  const B = inpaint(c, mask, 5).d; const D = [], P = [];
  for (let i = 0; i < am.length; i++) if (am[i] > 0.05) for (let k = 0; k < 3; k++) { D.push(c.d[3 * i + k] - B[3 * i + k]); P.push(a[3 * i + k] * (t.L[k] - B[3 * i + k])); }
  if (D.length < 90) return [0, 0];
  let num = 0, den = 0; for (let i = 0; i < D.length; i++) { num += D[i] * P[i]; den += P[i] * P[i]; }
  if (den <= 0) return [0, 0];
  const g = num / den; let dm = [0, 0, 0], cnt = D.length / 3;
  for (let i = 0; i < D.length; i++) dm[i % 3] += D[i] / cnt;
  let sr = 0, st = 0; for (let i = 0; i < D.length; i++) { sr += (D[i] - g * P[i]) ** 2; st += (D[i] - dm[i % 3]) ** 2; }
  const r2 = 1 - sr / Math.max(st, 1e-6);
  return [g > 0.6 && g < 1.6 ? r2 : 0, g];
}

export function findKnownLogo(im, g, region, templates, { minScore = 0.4, minFit = 0.3, minSize = 20, verify = true } = {}) {
  const [x0, y0, x1, y1] = region, aw = x1 - x0, ah = y1 - y0;
  const area = new Float32Array(aw * ah); for (let y = 0; y < ah; y++) for (let x = 0; x < aw; x++) area[y * aw + x] = g[(y0 + y) * im.w + x0 + x];
  const cands = [];
  for (const t of templates) {
    const tm = meanCh(t.alpha);
    for (let size = minSize; size <= Math.min(aw, ah) * 0.95; size *= 1.06) {
      const s = size / Math.max(t.w, t.h), tw = Math.max(6, Math.round(t.w * s)), th = Math.max(6, Math.round(t.h * s));
      if (th >= ah || tw >= aw) continue;
      const tmat = f32(t.h, t.w, 1, tm), small = new cv.Mat(); cv.resize(tmat, small, new cv.Size(tw, th), 0, 0, cv.INTER_AREA); tmat.delete();
      const bl = blurF(area, ah, aw, 1, Math.max(2, size * 0.5)), feat = new Float32Array(area.length);
      for (let i = 0; i < area.length; i++) feat[i] = area[i] - bl[i];
      const fm = f32(ah, aw, 1, feat), res = new cv.Mat(); cv.matchTemplate(fm, small, res, cv.TM_CCOEFF_NORMED);
      const mm = cv.minMaxLoc(res); fm.delete(); res.delete(); small.delete();
      cands.push({ score: mm.maxVal, x: x0 + mm.maxLoc.x, y: y0 + mm.maxLoc.y, w: tw, h: th, t });
    }
  }
  const ok = cands.filter((c) => c.score >= minScore).sort((a, b) => b.score - a.score).slice(0, 40);
  if (!verify) return ok[0] || null;
  let best = null, bq = 0;
  for (const c of ok) { const [fit, gg] = verifyLogo(im, c.x, c.y, c.w, c.h, c.t); if (fit >= minFit && gg > 0.7 && gg < 1.4 && fit * c.score > bq) { best = c; bq = fit * c.score; } }
  return best;
}

export function detectPhotoLogo(im, templates) {
  if (!templates.length) return [];
  const scale = Math.min(1, 1600 / Math.max(im.w, im.h));
  let small = im;
  if (scale < 1) { const s = u8c3(im), o = new cv.Mat(); cv.resize(s, o, new cv.Size(Math.round(im.w * scale), Math.round(im.h * scale)), 0, 0, cv.INTER_AREA); s.delete(); small = img(o.cols, o.rows, take8(o)); }
  const g = gray(small), w = small.w, h = small.h, cw = Math.floor(w * 0.3), ch = Math.floor(h * 0.3), boxes = [];
  for (const reg of [[w - cw, h - ch, w, h], [0, h - ch, cw, h], [w - cw, 0, w, ch], [0, 0, cw, ch]]) {
    const m = findKnownLogo(small, g, reg, templates, { minScore: 0.5 });
    if (m) { const p = 4; boxes.push({ x: Math.round((m.x - p) / scale), y: Math.round((m.y - p) / scale), w: Math.round((m.w + 2 * p) / scale), h: Math.round((m.h + 2 * p) / scale) }); }
  }
  return boxes;
}

function alignLogo(c, x, y, tw, th, t) {
  const g = Float32Array.from(gray(c)), gx = sobel1(g, c.h, c.w, 1, 0), gy = sobel1(g, c.h, c.w, 0, 1);
  let best = [-1e9, x, y, tw, th];
  for (const f of [0.98, 0.99, 1, 1.01, 1.02]) {
    const ntw = tw * f, nth = th * f;
    for (let dy = -1.5; dy <= 1.51; dy += 0.5) for (let dx = -1.5; dx <= 1.51; dx += 0.5) {
      const nx = x + dx + (tw - ntw) / 2, ny = y + dy + (th - nth) / 2;
      const am = meanCh(placeAlpha(t, c.w, c.h, nx, ny, ntw, nth)), ax = sobel1(am, c.h, c.w, 1, 0), ay = sobel1(am, c.h, c.w, 0, 1);
      let num = 0, nn = 0; for (let i = 0; i < am.length; i++) { num += gx[i] * ax[i] + gy[i] * ay[i]; nn += ax[i] * ax[i] + ay[i] * ay[i]; }
      if (nn > 0 && num / Math.sqrt(nn) > best[0]) best = [num / Math.sqrt(nn), nx, ny, ntw, nth];
    }
  }
  return best.slice(1);
}
function edgeStrength(c, alpha, L) {
  const am = meanCh(alpha); let mask = new Uint8Array(am.length); for (let i = 0; i < am.length; i++) mask[i] = am[i] > 0.02 ? 255 : 0;
  mask = dilate(mask, c.h, c.w, 5); const B = inpaint(c, mask, 5).d;
  let num = 0, den = 0;
  for (let ch = 0; ch < 3; ch++) {
    const fc = new Float32Array(am.length), ac = new Float32Array(am.length);
    for (let i = 0; i < am.length; i++) { fc[i] = c.d[3 * i + ch]; ac[i] = alpha[3 * i + ch]; }
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const gi = sobel1(fc, c.h, c.w, dx, dy), ga = sobel1(ac, c.h, c.w, dx, dy);
      for (let i = 0; i < am.length; i++) if (Math.abs(ga[i]) > 0.05) { const p = ga[i] * (L[ch] - B[3 * i + ch]); num += gi[i] * p; den += p * p; }
    }
  }
  return den > 0 ? clamp(num / den, 0.6, 1.4) : 1;
}

// remove logos inside the boxes of a photo (in place); returns the image
export function removeLogosFromPhoto(im, boxes, templates) {
  const radius = Math.max(3, Math.round(Math.min(im.w, im.h) * 0.004)), g = gray(im), leftover = [];
  for (const b of boxes) {
    const x0 = clamp(Math.round(b.x), 0, im.w), y0 = clamp(Math.round(b.y), 0, im.h), x1 = clamp(x0 + Math.round(b.w), 0, im.w), y1 = clamp(y0 + Math.round(b.h), 0, im.h);
    if (x1 - x0 < 6 || y1 - y0 < 6) continue;
    const pad = Math.max(8, Math.floor((x1 - x0) / 4));
    const reg = [Math.max(0, x0 - pad), Math.max(0, y0 - pad), Math.min(im.w, x1 + pad), Math.min(im.h, y1 + pad)];
    const m = templates.length ? findKnownLogo(im, g, reg, templates, { minSize: Math.max(12, Math.floor(0.6 * Math.min(x1 - x0, y1 - y0))) }) : null;
    if (!m) { leftover.push(b); continue; }
    const mg = 24, cx0 = Math.max(0, m.x - mg), cy0 = Math.max(0, m.y - mg), cx1 = Math.min(im.w, m.x + m.w + mg), cy1 = Math.min(im.h, m.y + m.h + mg);
    const c = crop(im, cx0, cy0, cx1, cy1);
    const [px, py, ptw, pth] = alignLogo(c, m.x - cx0, m.y - cy0, m.w, m.h, m.t);
    let alpha = placeAlpha(m.t, c.w, c.h, px, py, ptw, pth);
    const gstr = edgeStrength(c, alpha, m.t.L); alpha = alpha.map((v) => Math.min(0.97, v * gstr));
    const scale = ptw / m.t.w, M = modelFromAlpha(alpha, c.w, c.h, m.t.L, radius, Math.max(3, Math.round(3 * scale)) | 1, false);
    const calm = makeColourCalm(M, M.mask, c.w, c.h), fix = makeFinisher(M.mask, c.w, c.h, M, (x) => calm(unblend(x, M)));
    paste(im, fix(c), cx0, cy0);
  }
  if (leftover.length) { const mask = buildLogoMask(g, im.w, im.h, leftover); const r = repair(im, mask, radius); im.d.set(r.d); }
  return im;
}

// ------------------------------------------------------------------ videos
// frames: array of grayscale Uint8Array (sw x sh). Logo = edges present in almost every frame, top/bottom bands.
export function detectVideoLogo(frames, sw, sh, fullW) {
  if (frames.length < 6) return { boxes: [], note: "Video too short to auto-detect a logo - draw a box instead." };
  const n = sw * sh, mean = new Float32Array(n), sq = new Float32Array(n), freq = new Float32Array(n);
  for (const f of frames) {
    for (let i = 0; i < n; i++) { mean[i] += f[i]; sq[i] += f[i] * f[i]; }
    const s = u8c1(sh, sw, f), b = new cv.Mat(), e = new cv.Mat(); cv.GaussianBlur(s, b, new cv.Size(3, 3), 0); cv.Canny(b, e, 40, 120);
    const ed = e.data; for (let i = 0; i < n; i++) if (ed[i]) freq[i] += 1; s.delete(); b.delete(); e.delete();
  }
  const k = frames.length, stds = new Float32Array(n);
  for (let i = 0; i < n; i++) { const m = mean[i] / k; stds[i] = Math.sqrt(Math.max(0, sq[i] / k - m * m)); freq[i] /= k; }
  const motion = Float32Array.from(stds).sort()[n >> 1];
  if (motion < 6) return { boxes: [], note: "Video is almost static, so a logo can't be told apart automatically - draw a box over it.", freq, motion };
  let cand = new Uint8Array(n);
  for (let y = 0; y < sh; y++) if (y < sh * 0.22 || y >= sh * 0.78) for (let x = 0; x < sw; x++) cand[y * sw + x] = freq[y * sw + x] > 0.5 ? 255 : 0;
  { const s = u8c1(sh, sw, cand), o = new cv.Mat(), kk = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(25, 9)); cv.morphologyEx(s, o, cv.MORPH_CLOSE, kk); s.delete(); kk.delete(); cand = take8(o); }
  const s = u8c1(sh, sw, cand), lab = new cv.Mat(), st = new cv.Mat(), ce = new cv.Mat();
  const count = cv.connectedComponentsWithStats(s, lab, st, ce); const boxes = [], sc = fullW / sw;
  for (let i = 1; i < count; i++) {
    const x = st.intAt(i, 0), y = st.intAt(i, 1), bw = st.intAt(i, 2), bh = st.intAt(i, 3), area = st.intAt(i, 4);
    if (area < n * 0.0003 || bw > sw * 0.6 || bh > sh * 0.2) continue;
    const p = 12, xa = Math.max(0, x - p), ya = Math.max(0, y - p), xb = Math.min(sw, x + bw + p), yb = Math.min(sh, y + bh + p);
    boxes.push({ x: Math.round(xa * sc), y: Math.round(ya * sc), w: Math.round((xb - xa) * sc), h: Math.round((yb - ya) * sc) });
  }
  s.delete(); lab.delete(); st.delete(); ce.delete();
  return { boxes, note: boxes.length ? `Found ${boxes.length} logo area(s) (red) - will be removed.` : "No fixed logo found. If you can see one, draw a box over it.", freq, motion };
}

// learn a see-through logo's transparency from sample crops (same area, many moments)
export function estimateOverlay(samples, mask, w, h, radius) {
  const n = w * h, k = samples.length; if (!k) return null;
  const I = samples.map((s) => Float32Array.from(s.d)), B = samples.map((s) => Float32Array.from(inpaint(s, mask, radius).d));
  let sumD = 0, cnt = 0; for (let j = 0; j < k; j++) for (let i = 0; i < n; i++) if (mask[i]) for (let c = 0; c < 3; c++) { sumD += I[j][3 * i + c] - B[j][3 * i + c]; cnt++; }
  const L = [0, 1, 2].map(() => (sumD >= 0 ? 255 : 0));
  if (k >= 8) {
    for (let c = 0; c < 3; c++) {
      const vals = [];
      for (let i = 0; i < n; i++) {
        if (!mask[i]) continue;
        let mi = 0, mb = 0, vi = 0, vb = 0;
        for (let j = 0; j < k; j++) { mi += I[j][3 * i + c]; mb += B[j][3 * i + c]; }
        mi /= k; mb /= k;
        for (let j = 0; j < k; j++) { vi += (I[j][3 * i + c] - mi) ** 2; vb += (B[j][3 * i + c] - mb) ** 2; }
        vi /= k; vb /= k; if (vb <= 40) continue;
        const kk = clamp(Math.sqrt(vi / vb), 0.05, 1), a = 1 - kk; if (a > 0.15) vals.push((mi - kk * mb) / a);
      }
      if (vals.length > 20) { vals.sort((p, q) => p - q); L[c] = clamp(vals[vals.length >> 1], 0, 255); }
    }
  }
  let alpha = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) if (mask[i]) for (let c = 0; c < 3; c++) {
    let num = 0, den = 0; for (let j = 0; j < k; j++) { const lb = L[c] - B[j][3 * i + c]; num += (I[j][3 * i + c] - B[j][3 * i + c]) * lb; den += lb * lb; }
    alpha[3 * i + c] = den > 1 ? clamp(num / den, 0, 0.97) : 0;
  }
  // smooth: median 3 per channel + averaging inside the shape
  const am0 = meanCh(alpha); let core = new Uint8Array(n); for (let i = 0; i < n; i++) core[i] = am0[i] > 0.03 && mask[i] ? 255 : 0; core = erode(core, h, w, 5);
  const cf = new Float32Array(n); for (let i = 0; i < n; i++) cf[i] = core[i] ? 1 : 0; const norm = blurF(cf, h, w, 1, 4);
  for (let c = 0; c < 3; c++) {
    const a8 = new Uint8Array(n); for (let i = 0; i < n; i++) a8[i] = Math.round(alpha[3 * i + c] * 255);
    const md = median8(a8, h, w, 3), af = new Float32Array(n); for (let i = 0; i < n; i++) af[i] = md[i] / 255;
    const sm = blurF(af.map((v, i) => v * cf[i]), h, w, 1, 4);
    for (let i = 0; i < n; i++) alpha[3 * i + c] = core[i] ? sm[i] / Math.max(norm[i], 1e-3) : af[i];
  }
  const am = meanCh(alpha); for (let i = 0; i < n; i++) if (!mask[i] || am[i] < 0.03) alpha[3 * i] = alpha[3 * i + 1] = alpha[3 * i + 2] = 0;
  const M = modelFromAlpha(alpha, w, h, L, radius, 3, true);
  M.mask = mask; return M;
}

// ------------------------------------------------------------------ upscaling (same as the laptop app)
// Photos: Lanczos + very gentle sharpening (like PIL UnsharpMask radius 1.2, 35%, threshold 3)
export function upscaleImage(im, factor) {
  const nw = Math.round(im.w * factor), nh = Math.round(im.h * factor);
  const s = u8c3(im), r = new cv.Mat(), b = new cv.Mat();
  cv.resize(s, r, new cv.Size(nw, nh), 0, 0, cv.INTER_LANCZOS4); s.delete();
  cv.GaussianBlur(r, b, new cv.Size(0, 0), 1.2, 1.2, cv.BORDER_REFLECT);
  const o = img(nw, nh), rd = r.data, bd = b.data;
  for (let i = 0; i < rd.length; i++) { const d = rd[i] - bd[i]; o.d[i] = Math.abs(d) >= 3 ? clamp(Math.round(rd[i] + 0.35 * d), 0, 255) : rd[i]; }
  r.delete(); b.delete();
  return o;
}
// Video frames (RGBA ImageData in, RGBA ImageData out): Lanczos + light unsharp (ffmpeg unsharp=5:5:0.3)
export function upscaleFrame(id, nw, nh) {
  const s = cv.matFromImageData(id), r = new cv.Mat(), b = new cv.Mat(), o = new cv.Mat();
  cv.resize(s, r, new cv.Size(nw, nh), 0, 0, cv.INTER_LANCZOS4); s.delete();
  cv.GaussianBlur(r, b, new cv.Size(5, 5), 0, 0, cv.BORDER_REFLECT);
  cv.addWeighted(r, 1.3, b, -0.3, 0, o); r.delete(); b.delete();
  const out = new ImageData(new Uint8ClampedArray(o.data), nw, nh); o.delete();
  for (let i = 3; i < out.data.length; i += 4) out.data[i] = 255;
  return out;
}

// ------------------------------------------------------------------ smooth fill (for the averaging pass)
// fill `region` of a float RGB image with the smoothest surface that meets its border (no seams)
export function smoothFill(f, w, h, region, iters = 400) {
  const u = img(w, h); for (let i = 0; i < f.length; i++) u.d[i] = clamp(Math.round(f[i]), 0, 255);
  const init = inpaint(u, region, 5).d, out = Float32Array.from(f), n = w * h;
  for (let i = 0; i < n; i++) if (region[i]) for (let c = 0; c < 3; c++) out[3 * i + c] = init[3 * i + c];
  const m = f32(h, w, 3, out), t = new cv.Mat(), ksz = new cv.Size(3, 3), anc = new cv.Point(-1, -1);
  for (let k = 0; k < iters; k++) {
    cv.blur(m, t, ksz, anc, cv.BORDER_REFLECT);
    const md = m.data32F, td = t.data32F;
    for (let i = 0; i < n; i++) if (region[i]) { md[3 * i] = td[3 * i]; md[3 * i + 1] = td[3 * i + 1]; md[3 * i + 2] = td[3 * i + 2]; }
  }
  const res = new Float32Array(m.data32F); m.delete(); t.delete();
  return res;
}

// ------------------------------------------------------------------ learning new logos from videos
const LS_KEY = "learnedLogoTemplates";
export function loadLearnedTemplates() {
  try {
    return (JSON.parse(localStorage.getItem(LS_KEY) || "[]")).map((t) => ({ ...t, alpha: new Float32Array(Uint8Array.from(atob(t.alpha), (c) => c.charCodeAt(0)).buffer) }));
  } catch (e) { return []; }
}
// remember a see-through logo learned from a video, so photos with it get the exact removal too
export function saveLogoTemplate(M, templates) {
  const am = meanCh(M.alpha); let x0 = M.w, y0 = M.h, x1 = -1, y1 = -1, cnt = 0, mx = 0;
  for (let y = 0; y < M.h; y++) for (let x = 0; x < M.w; x++) { const v = am[y * M.w + x]; if (v > mx) mx = v; if (v > 0.03) { cnt++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
  if (cnt < 50 || mx > 0.9) return false;                 // nothing useful / solid logo
  const w = x1 - x0 + 1, h = y1 - y0 + 1, a = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) a.set(M.alpha.subarray(((y0 + y) * M.w + x0) * 3, ((y0 + y) * M.w + x0 + w) * 3), y * w * 3);
  const am2 = meanCh(a);
  for (const t of templates) {                             // already known? (same shape)
    if (Math.abs(t.h / t.w - h / w) > 0.1) continue;
    const tm = f32(t.h, t.w, 1, meanCh(t.alpha)), r = new cv.Mat(); cv.resize(tm, r, new cv.Size(w, h)); tm.delete();
    const rv = take32(r); let sa = 0, sb = 0, sab = 0, saa = 0, sbb = 0; const n = rv.length;
    for (let i = 0; i < n; i++) { sa += rv[i]; sb += am2[i]; }
    const ma = sa / n, mb = sb / n;
    for (let i = 0; i < n; i++) { const p = rv[i] - ma, q = am2[i] - mb; sab += p * q; saa += p * p; sbb += q * q; }
    if (sab / Math.sqrt(saa * sbb + 1e-12) > 0.9) return false;
  }
  const t = { name: `learned_${w}x${h}_${Date.now()}`, w, h, L: [...M.L], alpha: a };
  templates.push(t);
  const stored = JSON.parse(localStorage.getItem(LS_KEY) || "[]");
  const u8 = new Uint8Array(a.buffer); let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  stored.push({ name: t.name, w, h, L: t.L, alpha: btoa(s) });
  localStorage.setItem(LS_KEY, JSON.stringify(stored));
  return true;
}

// ================================================================== cleaner editor (08/12/2026)
// ------------------------------------------------------------------ object eraser: PatchMatch fill
// Fills a painted area with real texture copied from around it (coarse to fine), instead of smearing the
// edges inwards - looks natural for bigger objects, text and logos on grass, sky, walls, skin, fabric.
function lcg(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function resizeF(d, w, h, ch, nw, nh, interp) {
  const s = f32(h, w, ch, d), o = new cv.Mat(); cv.resize(s, o, new cv.Size(nw, nh), 0, 0, interp); s.delete(); return take32(o);
}
function fillLevel(I, hole, w, h, init, rnd, iters, sharp = false) {
  const P = 3, n = w * h;                                   // 7x7 patches
  // known-only source centres and the targets (patches touching the hole)
  const near = dilate(hole, h, w, 2 * P + 1), src = [];
  const okS = new Uint8Array(n), isT = new Uint8Array(n);
  for (let y = P; y < h - P; y++) for (let x = P; x < w - P; x++) { const i = y * w + x; if (!near[i]) { okS[i] = 1; src.push(i); } else isT[i] = 1; }
  if (src.length < 20) return false;
  const T = []; for (let i = 0; i < n; i++) if (isT[i]) T.push(i);
  const nn = new Int32Array(n).fill(-1), nd = new Float64Array(n);
  for (const t of T) { const g = init && init[t]; nn[t] = g >= 0 && okS[g] ? g : src[(rnd() * src.length) | 0]; }
  let known = false;                                       // coarsest level, first round: compare only the known pixels
  const distK = (t, s, best) => {
    let d = 0;
    for (let dy = -P; dy <= P; dy++) for (let dx = -P; dx <= P; dx++) {
      const p = t + dy * w + dx; if (hole[p]) continue;
      const a = 3 * p, b = 3 * (s + dy * w + dx);
      for (let k = 0; k < 3; k++) { const e = I[a + k] - I[b + k]; d += e * e; }
      if (d >= best) return d;
    }
    return d;
  };
  const distF = (t, s, best) => {
    let d = 0;
    for (let dy = -P; dy <= P; dy++) {
      let a = 3 * (t + dy * w - P), b = 3 * (s + dy * w - P);
      for (let k = 0; k < 3 * (2 * P + 1); k++) { const e = I[a + k] - I[b + k]; d += e * e; }
      if (d >= best) return d;
    }
    return d;
  };
  const dist = (t, s, best) => (known ? distK(t, s, best) : distF(t, s, best));
  const acc = new Float64Array(3 * n), ws = new Float64Array(n);
  for (let it = 0; it < iters; it++) {
    known = !init && it === 0;
    for (const t of T) nd[t] = dist(t, nn[t], Infinity);
    for (let pass = 0; pass < 2; pass++) {                  // PatchMatch: propagate + random search
      const dir = pass ? -1 : 1;
      for (let k = 0; k < T.length; k++) {
        const t = T[pass ? T.length - 1 - k : k];
        let best = nn[t], bd = nd[t];
        for (const nb of [t - dir, t - dir * w]) {
          if (nb < 0 || nb >= n || !isT[nb]) continue;
          const c = nn[nb] + (t - nb);
          if (c >= 0 && c < n && okS[c] && c !== best) { const d = dist(t, c, bd); if (d < bd) { bd = d; best = c; } }
        }
        const bx = best % w, by = (best / w) | 0;
        for (let R = Math.max(w, h); R >= 1; R >>= 1) {
          const cx = Math.min(w - 1 - P, Math.max(P, bx + Math.round((rnd() * 2 - 1) * R))), cy = Math.min(h - 1 - P, Math.max(P, by + Math.round((rnd() * 2 - 1) * R)));
          const c = cy * w + cx; if (!okS[c] || c === best) continue;
          const d = dist(t, c, bd); if (d < bd) { bd = d; best = c; }
        }
        nn[t] = best; nd[t] = bd;
      }
    }
    // vote: every hole pixel = weighted average of the patches that cover it
    const ds = T.map((t) => nd[t]).sort((a, b) => a - b), sig = Math.max(1, ds[Math.floor(ds.length * 0.25)] || 1);
    acc.fill(0); ws.fill(0);
    for (const t of T) {
      const wgt = Math.exp(-nd[t] / (2 * sig)) + 1e-6, s = nn[t];
      for (let dy = -P; dy <= P; dy++) for (let dx = -P; dx <= P; dx++) {
        const p = t + dy * w + dx; if (!hole[p]) continue;
        const q = 3 * (s + dy * w + dx);
        acc[3 * p] += wgt * I[q]; acc[3 * p + 1] += wgt * I[q + 1]; acc[3 * p + 2] += wgt * I[q + 2]; ws[p] += wgt;
      }
    }
    for (let p = 0; p < n; p++) if (hole[p] && ws[p] > 0) { I[3 * p] = acc[3 * p] / ws[p]; I[3 * p + 1] = acc[3 * p + 1] / ws[p]; I[3 * p + 2] = acc[3 * p + 2] / ws[p]; }
  }
  if (sharp) {                                              // finest level: each pixel from its single best patch (no blur)
    for (const t of T) nd[t] = dist(t, nn[t], Infinity);
    const bd = new Float64Array(n).fill(Infinity), O = Float32Array.from(I);
    for (const t of T) for (let dy = -P; dy <= P; dy++) for (let dx = -P; dx <= P; dx++) {
      const p = t + dy * w + dx; if (!hole[p]) continue;
      const dd = nd[t] * (1 + 0.08 * (dx * dx + dy * dy));          // prefer the patch centred nearest
      if (dd < bd[p]) { bd[p] = dd; const q = 3 * (nn[t] + dy * w + dx); O[3 * p] = I[q]; O[3 * p + 1] = I[q + 1]; O[3 * p + 2] = I[q + 2]; }
    }
    I.set(O);
  }
  return nn;
}
function fillWindow(c, mask, rnd) {
  const levels = [{ w: c.w, h: c.h, I: Float32Array.from(c.d), m: mask }];
  for (;;) {
    const L0 = levels[levels.length - 1]; let x0 = L0.w, y0 = L0.h, x1 = 0, y1 = 0;
    for (let i = 0; i < L0.m.length; i++) if (L0.m[i]) { const x = i % L0.w, y = (i / L0.w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (Math.max(x1 - x0, y1 - y0) <= 12 || Math.min(L0.w, L0.h) < 40) break;
    const w = L0.w >> 1, h = L0.h >> 1;
    const mf = resizeF(Float32Array.from(L0.m, (v) => (v ? 1 : 0)), L0.w, L0.h, 1, w, h, cv.INTER_AREA);
    levels.push({ w, h, I: resizeF(L0.I, L0.w, L0.h, 3, w, h, cv.INTER_AREA), m: Uint8Array.from(mf, (v) => (v > 0.01 ? 255 : 0)) });
  }
  let prev = null, prevNN = null;
  for (let li = levels.length - 1; li >= 0; li--) {
    const { w, h, I, m } = levels[li];
    if (!prev) {                                            // coarsest: start from the smooth edge fill
      const u = img(w, h, Uint8Array.from(I, (v) => clamp(Math.round(v), 0, 255))), t = inpaint(u, m, 3).d;
      for (let i = 0; i < m.length; i++) if (m[i]) for (let k = 0; k < 3; k++) I[3 * i + k] = t[3 * i + k];
    } else {
      const up = resizeF(prev.I, prev.w, prev.h, 3, w, h, cv.INTER_LINEAR);
      for (let i = 0; i < m.length; i++) if (m[i]) for (let k = 0; k < 3; k++) I[3 * i + k] = up[3 * i + k];
    }
    let init = null;
    if (prevNN) {                                           // carry the matches up one level
      init = new Int32Array(w * h).fill(-1);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const px = Math.min(prev.w - 1, x >> 1), py = Math.min(prev.h - 1, y >> 1), s = prevNN[py * prev.w + px];
        if (s >= 0) { const sx = Math.min(w - 1, 2 * (s % prev.w) + (x & 1)), sy = Math.min(h - 1, 2 * ((s / prev.w) | 0) + (y & 1)); init[y * w + x] = sy * w + sx; }
      }
    }
    const nn = fillLevel(I, m, w, h, init, rnd, li === levels.length - 1 ? 16 : li === 0 ? 4 : 8, li === 0);
    if (!nn) return null;
    prev = levels[li]; prevNN = nn;
  }
  return img(c.w, c.h, Uint8Array.from(levels[0].I, (v) => clamp(Math.round(v), 0, 255)));
}
// mask: Uint8Array (w*h), non-zero = erase. Each painted blob is filled from a window around it.
export function patchFill(im, mask, seed = 7) {
  const rnd = lcg(seed), m8 = u8c1(im.h, im.w, Uint8Array.from(mask, (v) => (v ? 255 : 0)));
  const lab = new cv.Mat(), stats = new cv.Mat(), cen = new cv.Mat();
  const nl = cv.connectedComponentsWithStats(m8, lab, stats, cen, 8, cv.CV_32S);
  const st = Int32Array.from(stats.data32S); m8.delete(); lab.delete(); stats.delete(); cen.delete();
  const out = { ...im, d: im.d.slice() };
  for (let k = 1; k < nl; k++) {
    const bx = st[k * 5], by = st[k * 5 + 1], bw = st[k * 5 + 2], bh = st[k * 5 + 3];
    const mg = Math.max(40, Math.round(Math.max(bw, bh) * 1.2));
    const x0 = Math.max(0, bx - mg), y0 = Math.max(0, by - mg), x1 = Math.min(im.w, bx + bw + mg), y1 = Math.min(im.h, by + bh + mg);
    const c = crop(out, x0, y0, x1, y1), cw = x1 - x0, cm = new Uint8Array(cw * (y1 - y0));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (mask[y * im.w + x]) cm[(y - y0) * cw + x - x0] = 255;
    const grown = dilate(cm, y1 - y0, cw, 5);                // a little extra so no outline of the object is left
    const r = fillWindow(c, grown, rnd) || inpaint(c, grown, 5);
    paste(out, r, x0, y0);
  }
  return out;
}

// ------------------------------------------------------------------ smooth skin (keeps eyes, hair, edges sharp)
export function smoothSkin(im, amount) {        // amount 0..1
  if (!(amount > 0)) return im;
  const s = u8c3(im), b = new cv.Mat(), y = new cv.Mat();
  const k = Math.max(5, Math.round(Math.min(im.w, im.h) / 150)) | 1;
  cv.bilateralFilter(s, b, k, 30 + 30 * amount, k * 1.5, cv.BORDER_REFLECT);
  cv.cvtColor(s, y, cv.COLOR_RGB2YCrCb); s.delete();
  const yd = y.data, n = im.w * im.h, sk = new Float32Array(n);
  for (let i = 0; i < n; i++) { const cr = yd[3 * i + 1], cb = yd[3 * i + 2]; sk[i] = cr >= 135 && cr <= 178 && cb >= 80 && cb <= 130 && yd[3 * i] > 45 ? 1 : 0; }
  y.delete();
  const sm = blurF(sk, im.h, im.w, 1, Math.max(2, k / 2)), bd = b.data, o = img(im.w, im.h);
  for (let i = 0; i < n; i++) { const a = Math.min(1, sm[i]) * (0.45 + 0.4 * amount); for (let c = 0; c < 3; c++) o.d[3 * i + c] = Math.round(im.d[3 * i + c] * (1 - a) + bd[3 * i + c] * a); }
  b.delete();
  return o;
}

// ------------------------------------------------------------------ crop to an Instagram shape (centred)
export const SHAPES = { "4:5": 4 / 5, "1:1": 1, "9:16": 9 / 16, "1.91:1": 1.91 };
export function cropTo(im, shape) {
  const r = SHAPES[shape]; if (!r) return im;
  let w = im.w, h = Math.round(im.w / r); if (h > im.h) { h = im.h; w = Math.round(im.h * r); }
  const x0 = (im.w - w) >> 1, y0 = (im.h - h) >> 1;
  return w === im.w && h === im.h ? im : crop(im, x0, y0, x0 + w, y0 + h);
}

// ------------------------------------------------------------------ HD upscaler
// Lanczos, then back-projection (the big picture is corrected until shrinking it gives back the original
// exactly - recovers real sharpness), then edge sharpening clamped to the local light/dark range (no halos).
export const UPSCALE_MAX = 4096;
function hdCore(src, nw, nh, w, h, calmed = false) {     // src: CV_32FC3 (w x h) -> CV_8UC3 (nw x nh)
  const big = new cv.Size(nw, nh), small = new cv.Size(w, h);
  const pre = new cv.Mat(); if (calmed) src.copyTo(pre); else cv.bilateralFilter(src, pre, 5, 12, 2, cv.BORDER_REFLECT);   // calm JPEG / video blocks first
  const up = new cv.Mat(); cv.resize(pre, up, big, 0, 0, cv.INTER_LANCZOS4);
  const dn = new cv.Mat(), err = new cv.Mat(), eu = new cv.Mat();
  for (let it = 0; it < 3; it++) {
    cv.resize(up, dn, small, 0, 0, cv.INTER_AREA); cv.subtract(pre, dn, err);
    cv.resize(err, eu, big, 0, 0, cv.INTER_CUBIC); cv.add(up, eu, up);
  }
  pre.delete(); dn.delete(); err.delete(); eu.delete();
  const o8 = sharpClamp(up, Math.max(0.8, (nw / w) * 0.45), 0.6); up.delete();
  return o8;
}
// sharpen without halos: unsharp mask, then keep every pixel inside its neighbours' light/dark range
function sharpClamp(m, sigma, amount) {
  const bl = new cv.Mat(), sh = new cv.Mat(), mx = new cv.Mat(), mn = new cv.Mat(), ker = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
  cv.GaussianBlur(m, bl, new cv.Size(0, 0), sigma, 0, cv.BORDER_REFLECT);
  cv.addWeighted(m, 1 + amount, bl, -amount, 0, sh);
  cv.dilate(m, mx, ker); cv.erode(m, mn, ker); cv.min(sh, mx, sh); cv.max(sh, mn, sh);
  const o8 = new cv.Mat(); sh.convertTo(o8, cv.CV_8UC3);
  bl.delete(); sh.delete(); mx.delete(); mn.delete(); ker.delete();
  return o8;
}
export function upscaleHD(im, factor) {
  const k = Math.min(factor, UPSCALE_MAX / Math.max(im.w, im.h));
  if (k <= 1.01) return im;
  const nw = Math.round(im.w * k), nh = Math.round(im.h * k);
  const s8 = u8c3(im), src = new cv.Mat(); s8.convertTo(src, cv.CV_32FC3); s8.delete();
  const o8 = hdCore(src, nw, nh, im.w, im.h); src.delete();
  return img(nw, nh, take8(o8));
}
// ---- video frames (RGBA ImageData in / out), 09/12/2026
// frames: the noise calming runs on 8-bit pixels (several times faster than on floats)
const rgbaToF32 = (id, sc = 12, ss = 2) => { const s = cv.matFromImageData(id), r = new cv.Mat(), b = new cv.Mat(), f = new cv.Mat(); cv.cvtColor(s, r, cv.COLOR_RGBA2RGB); cv.bilateralFilter(r, b, 5, sc, ss, cv.BORDER_REFLECT); b.convertTo(f, cv.CV_32FC3); s.delete(); r.delete(); b.delete(); return f; };
const u8ToImageData = (o8, w, h) => { const o = new cv.Mat(); cv.cvtColor(o8, o, cv.COLOR_RGB2RGBA); o8.delete(); const out = new ImageData(new Uint8ClampedArray(o.data), w, h); o.delete(); return out; };
export function upscaleFrameHD(id, nw, nh) {           // HD 1080p: same method as the photo HD upscaler
  const f = rgbaToF32(id), o8 = hdCore(f, nw, nh, id.width, id.height, true); f.delete();
  return u8ToImageData(o8, nw, nh);
}
export function enhanceFrame(id) {                     // same size: calm compression noise, crisper detail, a touch of clarity
  const den = rgbaToF32(id, 14, 3);
  const wide = new cv.Mat(), sm = new cv.Mat();          // wide blur done small (20x faster than a radius-10 blur)
  cv.resize(den, sm, new cv.Size(Math.max(1, id.width >> 3), Math.max(1, id.height >> 3)), 0, 0, cv.INTER_AREA);
  cv.GaussianBlur(sm, sm, new cv.Size(0, 0), 1.25, 0, cv.BORDER_REFLECT); cv.resize(sm, wide, new cv.Size(id.width, id.height), 0, 0, cv.INTER_LINEAR); sm.delete();
  cv.addWeighted(den, 1.12, wide, -0.12, 0, den); wide.delete();         // clarity (local contrast)
  const o8 = sharpClamp(den, 1.1, 0.8); den.delete();
  return u8ToImageData(o8, id.width, id.height);
}
