// Photo/video filters, applied inside the app before saving or scheduling
// (Instagram's API can't apply its own filters to posts sent from apps).
//
// - Your favourites (Fade, Fade Warm, Fade Cool, Graphite, Gritty, Tokyo): recreated in the style of
//   Instagram's newer filters; Instagram doesn't publish their exact settings.
// - Classic filters: exact values from CSSgram by Una Kravets (MIT licence, https://github.com/una/CSSgram),
//   an open-source recreation of Instagram's classic filters.
// Order follows CSS: colour overlays are blended onto the picture first, then the filter chain.

const cl = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// ---- CSS filter functions (W3C Filter Effects matrices)
function matrixOf(op, a) {
  const i = 1 - a;
  if (op === "grayscale") return [0.2126 + 0.7874 * i, 0.7152 - 0.7152 * i, 0.0722 - 0.0722 * i, 0.2126 - 0.2126 * i, 0.7152 + 0.2848 * i, 0.0722 - 0.0722 * i, 0.2126 - 0.2126 * i, 0.7152 - 0.7152 * i, 0.0722 + 0.9278 * i];
  if (op === "sepia") return [0.393 + 0.607 * i, 0.769 - 0.769 * i, 0.189 - 0.189 * i, 0.349 - 0.349 * i, 0.686 + 0.314 * i, 0.168 - 0.168 * i, 0.272 - 0.272 * i, 0.534 - 0.534 * i, 0.131 + 0.869 * i];
  if (op === "saturate") return [0.213 + 0.787 * a, 0.715 - 0.715 * a, 0.072 - 0.072 * a, 0.213 - 0.213 * a, 0.715 + 0.285 * a, 0.072 - 0.072 * a, 0.213 - 0.213 * a, 0.715 - 0.715 * a, 0.072 + 0.928 * a];
  if (op === "hue") {
    const t = (a * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
    return [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
      0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283,
      0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072];
  }
  return null;
}
function chain(ops) {           // [["contrast",1.2],["saturate",1.35]] -> (rgb) => rgb, in place
  const steps = ops.map(([op, a]) => ({ op, a, m: matrixOf(op, a) }));
  return (p) => {
    for (const s of steps) {
      if (s.m) { const m = s.m, r = p[0], g = p[1], b = p[2]; p[0] = cl(m[0] * r + m[1] * g + m[2] * b); p[1] = cl(m[3] * r + m[4] * g + m[5] * b); p[2] = cl(m[6] * r + m[7] * g + m[8] * b); }
      else if (s.op === "brightness") { p[0] = cl(p[0] * s.a); p[1] = cl(p[1] * s.a); p[2] = cl(p[2] * s.a); }
      else if (s.op === "contrast") { p[0] = cl((p[0] - 0.5) * s.a + 0.5); p[1] = cl((p[1] - 0.5) * s.a + 0.5); p[2] = cl((p[2] - 0.5) * s.a + 0.5); }
    }
  };
}

// ---- blend modes (W3C Compositing); b = backdrop (picture), s = overlay colour
const softD = (b) => (b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b));
const SEP = {
  multiply: (b, s) => b * s,
  screen: (b, s) => b + s - b * s,
  overlay: (b, s) => (b <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s)),
  darken: Math.min, lighten: Math.max,
  "color-dodge": (b, s) => (b === 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s))),
  "soft-light": (b, s) => (s <= 0.5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * (softD(b) - b)),
  exclusion: (b, s) => b + s - 2 * b * s,
};
function setLum(r, g, b, l) {     // non-separable "color" blend helper
  const d = l - lum(r, g, b); r += d; g += d; b += d;
  const L = lum(r, g, b), n = Math.min(r, g, b), x = Math.max(r, g, b);
  if (n < 0) { r = L + ((r - L) * L) / (L - n); g = L + ((g - L) * L) / (L - n); b = L + ((b - L) * L) / (L - n); }
  if (x > 1) { r = L + ((r - L) * (1 - L)) / (x - L); g = L + ((g - L) * (1 - L)) / (x - L); b = L + ((b - L) * (1 - L)) / (x - L); }
  return [r, g, b];
}
function blend(p, mode, s, alpha) {
  if (alpha <= 0) return;
  let o;
  if (mode === "color") o = setLum(s[0], s[1], s[2], lum(p[0], p[1], p[2]));
  else { const f = SEP[mode]; o = [f(p[0], s[0]), f(p[1], s[1]), f(p[2], s[2])]; }
  p[0] = cl(p[0] + (o[0] - p[0]) * alpha); p[1] = cl(p[1] + (o[1] - p[1]) * alpha); p[2] = cl(p[2] + (o[2] - p[2]) * alpha);
}
const hex = (h) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
const rgba = (r, g, b, a = 1) => ({ c: [r / 255, g / 255, b / 255], a });

// ---- tone helpers for the recreated filters
const smooth = (v, k) => { const s = v * v * (3 - 2 * v); return v + (s - v) * k; };        // gentle S-curve, k 0..1+
const grainAt = (x, y, seed) => {                                                           // -1..1, film-like (sum of 2 hashes)
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  let k = (h * 1103515245 + 12345) | 0; k = Math.imul(k ^ (k >>> 15), 2246822519); k ^= k >>> 13;
  return ((h & 0xffff) / 65535 + (k & 0xffff) / 65535) - 1;
};

// fade family: matte blacks, softer contrast, calmer colours
function fadeBase(p) {
  const L = lum(p[0], p[1], p[2]);
  for (let i = 0; i < 3; i++) {
    let v = L + (p[i] - L) * 0.8;               // calmer colours
    v = (v - 0.5) * 0.9 + 0.5;                    // softer contrast
    v = 0.085 + v * (0.94 - 0.085);               // lifted (matte) blacks, softened whites
    p[i] = cl(v * 1.02);
  }
}

export const FILTERS = [
  { id: "none", name: "Original", group: "fav" },
  // ---- your favourites (recreations)
  { id: "fade", name: "Fade", group: "fav", fn: (p) => fadeBase(p) },
  { id: "fade_warm", name: "Fade Warm", group: "fav", fn: (p) => { fadeBase(p); p[0] = cl(p[0] * 1.035 + 0.018); p[1] = cl(p[1] * 1.005 + 0.006); p[2] = cl(p[2] * 0.92); } },
  { id: "fade_cool", name: "Fade Cool", group: "fav", fn: (p) => { fadeBase(p); p[0] = cl(p[0] * 0.94); p[1] = cl(p[1] * 0.995 + 0.006); p[2] = cl(p[2] * 1.04 + 0.025); } },
  { id: "graphite", name: "Graphite", group: "fav", bw: true, fn: (p) => {          // soft, silvery black & white
    let v = lum(p[0], p[1], p[2]); v = smooth(v, 0.25); v = 0.06 + v * (0.95 - 0.06);
    p[0] = cl(v - 0.004); p[1] = cl(v); p[2] = cl(v + 0.014);
  } },
  { id: "gritty", name: "Gritty", group: "fav", bw: true, grain: 0.085, vignette: 0.22, fn: (p) => {   // punchy black & white + heavy grain
    let v = lum(p[0], p[1], p[2]); v = cl((v - 0.5) * 1.35 + 0.48); v = smooth(v, 0.35);
    p[0] = p[1] = p[2] = v;
  } },
  { id: "tokyo", name: "Tokyo", group: "fav", bw: true, fn: (p) => {                // high-contrast black & white, bright whites, deep shadows
    let v = lum(p[0], p[1], p[2]); v = cl((v - 0.5) * 1.32 + 0.53); v = Math.pow(v, 0.92); v = smooth(v, 0.3);
    p[0] = p[1] = p[2] = cl(v);
  } },
  // ---- classic (CSSgram values)
  { id: "clarendon", name: "Clarendon", group: "classic", css: [["contrast", 1.2], ["saturate", 1.35]], layers: [{ ...rgba(127, 187, 227, 0.2), mode: "overlay" }] },
  { id: "gingham", name: "Gingham", group: "classic", css: [["brightness", 1.05], ["hue", -10]], layers: [{ c: hex("#e6e6fa"), a: 1, mode: "soft-light" }] },
  { id: "lark", name: "Lark", group: "classic", css: [["contrast", 0.9]], layers: [{ c: hex("#22253f"), a: 1, mode: "color-dodge" }, { ...rgba(242, 242, 242, 0.8), mode: "darken" }] },
  { id: "valencia", name: "Valencia", group: "classic", css: [["contrast", 1.08], ["brightness", 1.08], ["sepia", 0.08]], layers: [{ c: hex("#3a0339"), a: 0.5, mode: "exclusion" }] },
  { id: "aden", name: "Aden", group: "classic", css: [["hue", -20], ["contrast", 0.9], ["saturate", 0.85], ["brightness", 1.2]], layers: [{ c: [66 / 255, 10 / 255, 14 / 255], grad: "toRight", a: 0.2, mode: "darken" }] },
  { id: "reyes", name: "Reyes", group: "classic", css: [["sepia", 0.22], ["brightness", 1.1], ["contrast", 0.85], ["saturate", 0.75]], layers: [{ c: hex("#efcdad"), a: 0.5, mode: "soft-light" }] },
  { id: "slumber", name: "Slumber", group: "classic", css: [["saturate", 0.66], ["brightness", 1.05]], layers: [{ ...rgba(69, 41, 12, 0.4), mode: "lighten" }, { ...rgba(125, 105, 24, 0.5), mode: "soft-light" }] },
  { id: "hudson", name: "Hudson", group: "classic", css: [["brightness", 1.2], ["contrast", 0.9], ["saturate", 1.1]], layers: [{ grad: "hudson", a: 0.5, mode: "multiply" }] },
  { id: "lofi", name: "Lo-Fi", group: "classic", css: [["saturate", 1.1], ["contrast", 1.5]], layers: [{ grad: "lofi", a: 1, mode: "multiply" }] },
  { id: "moon", name: "Moon", group: "classic", bw: true, css: [["grayscale", 1], ["contrast", 1.1], ["brightness", 1.1]], layers: [{ c: hex("#a0a0a0"), a: 1, mode: "soft-light" }, { c: hex("#383838"), a: 1, mode: "lighten" }] },
  { id: "inkwell", name: "Inkwell", group: "classic", bw: true, css: [["sepia", 0.3], ["contrast", 1.1], ["brightness", 1.1], ["grayscale", 1]] },
  { id: "willow", name: "Willow", group: "classic", css: [["grayscale", 0.5], ["contrast", 0.95], ["brightness", 0.9]], layers: [{ c: hex("#d8cdcb"), a: 1, mode: "color" }] },
];
let BY = Object.fromEntries(FILTERS.map((f) => [f.id, f]));
export const filterById = (id) => BY[id] || BY.none;
const prepared = {};

// ---- "My filters": copied from Instagram with learnfilter.js, kept on this phone
const MYKEY = "aitr.myfilters";
const b64ToLut = (s) => Float32Array.from(atob(s), (ch) => ch.charCodeAt(0) / 255);
export function myFilters() { try { return JSON.parse(localStorage.getItem(MYKEY) || "[]"); } catch (e) { return []; } }
function register() {
  for (let i = FILTERS.length - 1; i >= 0; i--) if (FILTERS[i].group === "mine") FILTERS.splice(i, 1);
  const mine = typeof localStorage === "undefined" ? [] : myFilters();
  FILTERS.splice(1, 0, ...mine.map((m) => ({ id: m.id, name: m.name, group: "mine", bw: !!m.bw, learned: { N: m.N, lut: b64ToLut(m.lut), vignette: m.vignette || 0 } })));
  BY = Object.fromEntries(FILTERS.map((f) => [f.id, f]));
  for (const k of Object.keys(prepared)) if (k.startsWith("my_")) delete prepared[k];
}
export function saveMyFilter(m) { const all = myFilters().filter((x) => x.id !== m.id); all.unshift(m); localStorage.setItem(MYKEY, JSON.stringify(all)); register(); }
export function deleteMyFilter(id) { localStorage.setItem(MYKEY, JSON.stringify(myFilters().filter((x) => x.id !== id))); register(); }
register();

function prep(f) {
  if (prepared[f.id]) return prepared[f.id];
  if (f.learned) return (prepared[f.id] = { lut: f.learned.lut, N: f.learned.N, positional: true, grain: 0, vignette: f.learned.vignette, bw: !!f.bw });
  const css = f.css ? chain(f.css) : null, layers = f.layers || [];
  const positional = layers.some((l) => l.grad) || f.grain || f.vignette;
  // colour-only filters -> 33x33x33 lookup table (fast enough for every video frame)
  let lut = null;
  const colour = (p, x, y) => {
    for (const l of layers) {
      let c = l.c, a = l.a;
      if (l.grad === "toRight") a = l.a * (1 - x);
      else if (l.grad === "hudson") { const t = Math.min(1, Math.hypot(x - 0.5, y - 0.5) / Math.SQRT1_2); const A = hex("#a6b1ff"), B = hex("#342134"), k = t <= 0.5 ? 0 : (t - 0.5) / 0.5; c = [A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k, A[2] + (B[2] - A[2]) * k]; }
      else if (l.grad === "lofi") { const t = Math.hypot(x - 0.5, y - 0.5) / Math.SQRT1_2; c = hex("#222222"); a = t <= 0.7 ? 0 : Math.min(1, (t - 0.7) / 0.8); }
      blend(p, l.mode, c, a);
    }
    if (css) css(p);
    if (f.fn) f.fn(p);
  };
  if (!layers.some((l) => l.grad)) {
    const N = 33; lut = new Float32Array(N * N * N * 3); const p = [0, 0, 0];
    for (let r = 0; r < N; r++) for (let g = 0; g < N; g++) for (let b = 0; b < N; b++) {
      p[0] = r / (N - 1); p[1] = g / (N - 1); p[2] = b / (N - 1); colour(p, 0.5, 0.5);
      const o = ((r * N + g) * N + b) * 3; lut[o] = p[0]; lut[o + 1] = p[1]; lut[o + 2] = p[2];
    }
  }
  return (prepared[f.id] = { colour, lut, N: 33, positional, grain: f.grain || 0, vignette: f.vignette || 0, bw: !!f.bw, grad: layers.some((l) => l.grad) });
}

// apply a filter to ImageData in place. strength 0..1, seed changes the grain per video frame.
export function applyFilter(img, id, strength = 1, seed = 1) {
  const f = filterById(id);
  if (f.id === "none" || strength <= 0) return img;
  const P = prep(f), d = img.data, W = img.width, H = img.height, N = P.N || 33, S = N - 1, p = [0, 0, 0], k = Math.min(1, strength);
  const gscale = Math.max(1, Math.round(Math.min(W, H) / 1100));       // grain size follows picture size
  for (let y = 0; y < H; y++) {
    const ny = y / (H - 1 || 1);
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, r0 = d[i] / 255, g0 = d[i + 1] / 255, b0 = d[i + 2] / 255;
      let r, g, b;
      if (P.lut) {                                  // trilinear lookup
        const fr = r0 * S, fg = g0 * S, fb = b0 * S, ir = Math.min(S - 1, fr | 0), ig = Math.min(S - 1, fg | 0), ib = Math.min(S - 1, fb | 0);
        const dr = fr - ir, dg = fg - ig, db = fb - ib, L = P.lut;
        const at = (a, bq, c, ch) => L[((a * N + bq) * N + c) * 3 + ch];
        const tri = (ch) => {
          const c00 = at(ir, ig, ib, ch) * (1 - dr) + at(ir + 1, ig, ib, ch) * dr, c01 = at(ir, ig, ib + 1, ch) * (1 - dr) + at(ir + 1, ig, ib + 1, ch) * dr;
          const c10 = at(ir, ig + 1, ib, ch) * (1 - dr) + at(ir + 1, ig + 1, ib, ch) * dr, c11 = at(ir, ig + 1, ib + 1, ch) * (1 - dr) + at(ir + 1, ig + 1, ib + 1, ch) * dr;
          return (c00 * (1 - dg) + c10 * dg) * (1 - db) + (c01 * (1 - dg) + c11 * dg) * db;
        };
        r = tri(0); g = tri(1); b = tri(2);
      } else { p[0] = r0; p[1] = g0; p[2] = b0; P.colour(p, x / (W - 1 || 1), ny); r = p[0]; g = p[1]; b = p[2]; }
      if (P.vignette) { const t = Math.hypot(x / W - 0.5, ny - 0.5) / Math.SQRT1_2, v = 1 - P.vignette * t * t; r *= v; g *= v; b *= v; }
      if (P.grain) { const n = grainAt((x / gscale) | 0, (y / gscale) | 0, seed) * P.grain; r += n; g += n; b += n; }
      d[i] = Math.round(cl(r0 + (r - r0) * k) * 255); d[i + 1] = Math.round(cl(g0 + (g - g0) * k) * 255); d[i + 2] = Math.round(cl(b0 + (b - b0) * k) * 255);
    }
  }
  return img;
}
