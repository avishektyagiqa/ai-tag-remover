// "Copy my filter": learn an Instagram filter from ONE pair of pictures:
//   before = your original photo, after = the same photo with the filter (a screenshot of Instagram's
//   filter screen works: the app finds where the photo sits inside the screenshot).
// Result: a colour lookup table (17x17x17) + vignette strength, used like any other filter.

const N = 17;
const lumA = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

function toCanvas(src, maxW) {
  const w = src.width, h = src.height, k = Math.min(1, maxW / w);
  const c = new OffscreenCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
  const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(src, 0, 0, c.width, c.height);
  return { c, g, w: c.width, h: c.height, d: g.getImageData(0, 0, c.width, c.height).data };
}
// gradient magnitude of luminance: survives colour changes, so filtered and original still match
function edges(img) {
  const { w, h, d } = img, L = new Float32Array(w * h), E = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = lumA(d, i * 4);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x; E[i] = Math.abs(L[i + 1] - L[i - 1]) + Math.abs(L[i + w] - L[i - w]);
  }
  return E;
}
function ncc(A, aw, ah, T, tw, th, ox, oy) {          // normalised cross-correlation of T placed at (ox,oy) in A
  let sa = 0, st = 0, saa = 0, stt = 0, sat = 0, n = 0;
  for (let y = 0; y < th; y += 2) {
    const ay = oy + y; if (ay < 0 || ay >= ah) continue;
    for (let x = 0; x < tw; x += 2) {
      const ax = ox + x; if (ax < 0 || ax >= aw) continue;
      const a = A[ay * aw + ax], t = T[y * tw + x];
      sa += a; st += t; saa += a * a; stt += t * t; sat += a * t; n++;
    }
  }
  if (n < 50) return -1;
  const ca = saa - (sa * sa) / n, ct = stt - (st * st) / n;
  return ca <= 0 || ct <= 0 ? -1 : (sat - (sa * st) / n) / Math.sqrt(ca * ct);
}

// find where `before` appears inside `after` (same size, scaled, or inside a screenshot)
export async function align(beforeSrc, afterSrc) {
  const RA = 160;                                           // coarse search on small copies
  const a = toCanvas(afterSrc, RA), Ea = edges(a);
  let best = { score: -2 };
  for (let f = 0.55; f <= 1.0001; f += 0.025) {           // photo width as a share of the "after" width
    const tw = Math.round(a.w * f), th = Math.round(tw * beforeSrc.height / beforeSrc.width);
    if (th > a.h * 1.02 + 2 || tw < 30) continue;
    const t = toCanvas(beforeSrc, tw), Et = edges(t);
    for (let oy = -2; oy <= a.h - t.h + 2; oy += 1) for (let ox = -2; ox <= a.w - t.w + 2; ox += 2) {
      const s = ncc(Ea, a.w, a.h, Et, t.w, t.h, ox, oy);
      if (s > best.score) best = { score: s, f, ox, oy };
    }
  }
  if (best.score < 0.35) throw new Error("Couldn't find your photo inside the second picture. Use the same photo for both (a full-screen screenshot of Instagram's filter screen works).");
  // refine at higher resolution around the coarse match
  const RB = 480, k = RB / a.w, b2 = toCanvas(afterSrc, RB), Eb = edges(b2);
  let fine = { score: -2 };
  for (let df = -0.02; df <= 0.02001; df += 0.005) {
    const f = best.f + df, tw = Math.round(b2.w * f); if (tw > b2.w + 4) continue;
    const t = toCanvas(beforeSrc, tw), Et = edges(t);
    for (let oy = Math.round(best.oy * k) - 6; oy <= Math.round(best.oy * k) + 6; oy++) for (let ox = Math.round(best.ox * k) - 6; ox <= Math.round(best.ox * k) + 6; ox++) {
      const s = ncc(Eb, b2.w, b2.h, Et, t.w, t.h, ox, oy);
      if (s > fine.score) fine = { score: s, f, ox, oy, tw: t.w, th: t.h };
    }
  }
  // as fractions of the "after" picture, so it works at any resolution
  return { score: fine.score, x: fine.ox / b2.w, y: fine.oy / b2.h, w: fine.tw / b2.w, h: fine.th / b2.h };
}

// learn the colour change from aligned pixel pairs
export async function learnFilter(beforeSrc, afterSrc, onStep = () => {}) {
  onStep("Finding your photo in the filtered picture...");
  const box = await align(beforeSrc, afterSrc);
  onStep("Learning the colours...");
  const B = toCanvas(beforeSrc, 420), A = toCanvas(afterSrc, Math.round(420 / box.w));
  const ax = box.x * A.w, ay = box.y * A.h, sx = (box.w * A.w) / B.w, sy = (box.h * A.h) / B.h;
  const pairs = [];                                        // [r,g,b (0..1), r',g',b', radius]
  const m = 0.04;                                          // skip the very edges (resampling, UI borders)
  for (let y = Math.floor(B.h * m); y < B.h * (1 - m); y++) for (let x = Math.floor(B.w * m); x < B.w * (1 - m); x++) {
    const X = Math.round(ax + (x + 0.5) * sx - 0.5), Y = Math.round(ay + (y + 0.5) * sy - 0.5);
    if (X < 0 || Y < 0 || X >= A.w || Y >= A.h) continue;
    const i = (y * B.w + x) * 4, j = (Y * A.w + X) * 4;
    pairs.push([B.d[i] / 255, B.d[i + 1] / 255, B.d[i + 2] / 255, A.d[j] / 255, A.d[j + 1] / 255, A.d[j + 2] / 255, Math.hypot(x / B.w - 0.5, y / B.h - 0.5) / Math.SQRT1_2]);
  }
  if (pairs.length < 2000) throw new Error("The pictures overlap too little - use the same photo for both.");

  // vignette first: brightness ratio near the corners vs the centre (same colours, different place)
  const ratio = (lo, hi) => { let s = 0, n = 0; for (const p of pairs) if (p[6] >= lo && p[6] < hi) { const a = p[3] + p[4] + p[5], b = p[0] + p[1] + p[2]; if (b > 0.3) { s += a / b; n++; } } return n > 200 ? s / n : null; };
  const rc = ratio(0, 0.35), re = ratio(0.75, 1.01);
  const vignette = rc && re ? Math.max(0, Math.min(0.6, 1 - re / rc)) : 0;
  const unV = (p) => { const v = 1 - vignette * p[6] * p[6]; return v > 0.2 ? [p[3] / v, p[4] / v, p[5] / v] : [p[3], p[4], p[5]]; };

  // global affine colour model (fallback for colours the photo doesn't contain)
  const fitAffine = (P) => {                                 // least squares out = M * [r g b 1]
    const XtX = Array.from({ length: 4 }, () => new Float64Array(4)), XtY = Array.from({ length: 4 }, () => new Float64Array(3));
    for (const p of P) { const x = [p[0], p[1], p[2], 1], y = unV(p); for (let a = 0; a < 4; a++) { for (let b = 0; b < 4; b++) XtX[a][b] += x[a] * x[b]; for (let c = 0; c < 3; c++) XtY[a][c] += x[a] * y[c]; } }
    for (let a = 0; a < 4; a++) XtX[a][a] += 1e-3;
    const M = solve4(XtX, XtY); return (r, g, b) => [0, 1, 2].map((c) => M[0][c] * r + M[1][c] * g + M[2][c] * b + M[3][c]);
  };
  const fit = (P) => {
    const aff = fitAffine(P), sum = new Float64Array(N * N * N * 3), cnt = new Float64Array(N * N * N);
    for (const p of P) {
      const y = unV(p), fr = p[0] * (N - 1), fg = p[1] * (N - 1), fb = p[2] * (N - 1);
      const ir = Math.min(N - 2, fr | 0), ig = Math.min(N - 2, fg | 0), ib = Math.min(N - 2, fb | 0), dr = fr - ir, dg = fg - ig, db = fb - ib;
      for (let c = 0; c < 8; c++) {                         // spread each sample over the 8 surrounding grid points
        const cr = c & 1, cg = (c >> 1) & 1, cb = (c >> 2) & 1, w = (cr ? dr : 1 - dr) * (cg ? dg : 1 - dg) * (cb ? db : 1 - db);
        if (w <= 0) continue;
        const k = ((ir + cr) * N + (ig + cg)) * N + (ib + cb);
        cnt[k] += w; sum[k * 3] += w * y[0]; sum[k * 3 + 1] += w * y[1]; sum[k * 3 + 2] += w * y[2];
      }
    }
    const lut = new Float32Array(N * N * N * 3);
    for (let r = 0; r < N; r++) for (let g = 0; g < N; g++) for (let b = 0; b < N; b++) {
      const k = (r * N + g) * N + b, a = aff(r / (N - 1), g / (N - 1), b / (N - 1)), w = cnt[k], t = w / (w + 2);   // little data -> lean on the global model
      for (let c = 0; c < 3; c++) lut[k * 3 + c] = Math.min(1, Math.max(0, (w ? sum[k * 3 + c] / w : 0) * t + a[c] * (1 - t)));
    }
    return lut;
  };
  let lut = fit(pairs);
  // drop outliers (text/icons over the photo, motion) and fit again
  const predict = (L, r, g, b) => { const k = (Math.round(r * (N - 1)) * N + Math.round(g * (N - 1))) * N + Math.round(b * (N - 1)); return [L[k * 3], L[k * 3 + 1], L[k * 3 + 2]]; };
  const good = pairs.filter((p) => { const q = predict(lut, p[0], p[1], p[2]), y = unV(p); return Math.abs(q[0] - y[0]) + Math.abs(q[1] - y[1]) + Math.abs(q[2] - y[2]) < 0.25; });
  if (good.length > pairs.length * 0.5) lut = fit(good);
  let err = 0; for (const p of good) { const q = predict(lut, p[0], p[1], p[2]), y = unV(p); err += Math.abs(q[0] - y[0]) + Math.abs(q[1] - y[1]) + Math.abs(q[2] - y[2]); }
  const sat = pairs.reduce((s, p) => s + Math.max(p[3], p[4], p[5]) - Math.min(p[3], p[4], p[5]), 0) / pairs.length;
  return { N, lut, vignette: +vignette.toFixed(3), bw: sat < 0.02, match: box.score, error: err / good.length / 3 };
}

function solve4(A, Y) {                                     // Gauss-Jordan for a 4x4 system with 3 right-hand sides
  const M = A.map((r, i) => [...r, ...Y[i]]);
  for (let c = 0; c < 4; c++) {
    let p = c; for (let r = c + 1; r < 4; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-9; for (let k = c; k < 7; k++) M[c][k] /= d;
    for (let r = 0; r < 4; r++) if (r !== c) { const f = M[r][c]; for (let k = c; k < 7; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r) => r.slice(4));
}

// compact storage: 17^3*3 values as bytes (base64), ~20 KB per filter
export const packLut = (lut) => btoa(String.fromCharCode(...Uint8Array.from(lut, (v) => Math.round(v * 255))));
export const unpackLut = (s) => Float32Array.from(atob(s), (ch) => ch.charCodeAt(0) / 255);
