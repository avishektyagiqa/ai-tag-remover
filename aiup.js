// AI upscaler: Real-ESRGAN "general x4v3" (SRVGGNetCompact) running on the phone's GPU (WebGPU).
// 34 small 3x3 conv layers -> 4x picture; done in tiles, then scaled to the size asked for.
// 09/12/2026: half-precision maths where the GPU has it (Snapdragon / Apple: about twice as fast), bigger tiles,
// and the final 4x picture is put together on the GPU too - fast enough for video frames.
// No WebGPU (older phones) -> aiSupported() is false and the app uses the HD upscaler instead.
const PAD = 12, OC = 16;
let ready = null;

export async function aiSupported() {
  try { return !!(navigator.gpu && (await navigator.gpu.requestAdapter())); } catch (e) { return false; }
}

function half2f(u16) {
  const f = new Float32Array(u16.length);
  for (let i = 0; i < u16.length; i++) {
    const h = u16[i], s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
    f[i] = e === 0 ? s * m * 5.960464477539063e-8 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * Math.pow(2, e - 15);
  }
  return f;
}
const f2h = (() => {           // float32 -> float16 bits (inputs are 0..1, so no overflow worries)
  const fb = new Float32Array(1), ib = new Uint32Array(fb.buffer);
  return (v) => {
    fb[0] = v; const x = ib[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 112, m = x & 0x7fffff;
    if (e <= 0) return e < -10 ? s : s | ((m | 0x800000) >> (14 - e));
    return s | ((e << 10) + ((m + 0x1000) >> 13));
  };
})();

const convShader = (T) => /* wgsl */ `
${T === "f16" ? "enable f16;" : ""}
struct P { cin:u32, cout:u32, h:u32, w:u32, wo:u32, bo:u32, ao:u32, act:u32 };
@group(0) @binding(0) var<uniform> p:P;
@group(0) @binding(1) var<storage,read> wt: array<${T}>;
@group(0) @binding(2) var<storage,read> src: array<${T}>;
@group(0) @binding(3) var<storage,read_write> dst: array<${T}>;
var<workgroup> tin: array<${T}, 400>;     // 4 input channels x 10x10 pixels
var<workgroup> tw: array<${T}, 576>;      // 4 input channels x 16 outputs x 9 taps
@compute @workgroup_size(8,8,1)
fn main(@builtin(global_invocation_id) g: vec3u, @builtin(local_invocation_id) l: vec3u, @builtin(workgroup_id) wg: vec3u) {
  let x = g.x; let y = g.y; let ob = wg.z * 16u; let li = l.y * 8u + l.x;
  let bx = i32(wg.x * 8u) - 1; let by = i32(wg.y * 8u) - 1;
  var acc: array<f32, 16>;
  for (var k = 0u; k < 16u; k++) { acc[k] = f32(wt[p.bo + ob + k]); }
  let hw = p.h * p.w; let cs = p.cin * 9u;
  for (var ic0 = 0u; ic0 < p.cin; ic0 += 4u) {
    for (var i = li; i < 400u; i += 64u) {
      let c = ic0 + i / 100u; let r = i % 100u; let yy = by + i32(r / 10u); let xx = bx + i32(r % 10u);
      var v = ${T}(0.0);
      if (c < p.cin && yy >= 0 && yy < i32(p.h) && xx >= 0 && xx < i32(p.w)) { v = src[c * hw + u32(yy) * p.w + u32(xx)]; }
      tin[i] = v;
    }
    for (var i = li; i < 576u; i += 64u) {
      let c = ic0 + i / 144u; let r = i % 144u; let k = r / 9u; let t = r % 9u;
      var v = ${T}(0.0);
      if (c < p.cin) { v = wt[p.wo + (ob + k) * cs + c * 9u + t]; }
      tw[i] = v;
    }
    workgroupBarrier();
    for (var c = 0u; c < 4u; c++) {
      var part: array<${T}, 16>;
      for (var t = 0u; t < 9u; t++) {
        let v = tin[c * 100u + (l.y + t / 3u) * 10u + l.x + t % 3u];
        let wb = c * 144u + t;
        for (var k = 0u; k < 16u; k++) { part[k] = part[k] + v * tw[wb + k * 9u]; }
      }
      for (var k = 0u; k < 16u; k++) { acc[k] = acc[k] + f32(part[k]); }
    }
    workgroupBarrier();
  }
  if (x >= p.w || y >= p.h) { return; }
  for (var k = 0u; k < 16u; k++) {
    var r = acc[k];
    if (p.act == 1u && r < 0.0) { r = r * f32(wt[p.ao + ob + k]); }
    dst[(ob + k) * hw + y * p.w + x] = ${T}(r);
  }
}`;
// 48 channels -> 4x RGBA pixels (pixel shuffle) + the input itself, only the inner part of the tile
const shuffleShader = (T) => /* wgsl */ `
${T === "f16" ? "enable f16;" : ""}
struct Q { h:u32, w:u32, ix:u32, iy:u32, iw:u32, ih:u32, a:u32, b:u32 };
@group(0) @binding(0) var<uniform> q:Q;
@group(0) @binding(1) var<storage,read> o: array<${T}>;
@group(0) @binding(2) var<storage,read> inp: array<${T}>;
@group(0) @binding(3) var<storage,read_write> px: array<u32>;
@compute @workgroup_size(8,8,1)
fn main(@builtin(global_invocation_id) g: vec3u) {
  let X = g.x; let Y = g.y; let OW = q.iw * 4u;
  if (X >= OW || Y >= q.ih * 4u) { return; }
  let sx = q.ix + X / 4u; let sy = q.iy + Y / 4u; let t = sy * q.w + sx; let hw = q.h * q.w; let s = (Y % 4u) * 4u + X % 4u;
  var c: array<u32, 3>;
  for (var ch = 0u; ch < 3u; ch++) {
    let v = f32(o[(ch * 16u + s) * hw + t]) + f32(inp[ch * hw + t]);
    c[ch] = u32(round(clamp(v, 0.0, 1.0) * 255.0));
  }
  px[Y * OW + X] = c[0] | (c[1] << 8u) | (c[2] << 16u) | (255u << 24u);
}`;

async function init(tile, want16) {
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new Error("This phone has no GPU access for the AI upscaler.");
  const f16 = want16 && adapter.features.has("shader-f16");
  const T = f16 ? "f16" : "f32", BYTES = f16 ? 2 : 4;
  const S = tile + 2 * PAD, big = 64 * S * S * BYTES;
  const dev = await adapter.requestDevice({ requiredFeatures: f16 ? ["shader-f16"] : [], requiredLimits: { maxStorageBufferBindingSize: Math.min(adapter.limits.maxStorageBufferBindingSize, Math.max(big, 128 << 20)), maxBufferSize: Math.min(adapter.limits.maxBufferSize, Math.max(big, 256 << 20)) } });
  const base = new URL("./ai/", import.meta.url);
  const [meta, bin] = await Promise.all([fetch(new URL("esrgan-x4v3.json", base)).then((r) => r.json()), fetch(new URL("esrgan-x4v3.bin", base)).then((r) => { if (!r.ok) throw new Error("AI model missing"); return r.arrayBuffer(); })]);
  const W = f16 ? new Uint16Array(bin) : half2f(new Uint16Array(bin)), off = Object.fromEntries(meta.map((l) => [l.name, l.offset]));
  const Wp = W.byteLength % 4 ? (() => { const t = new Uint16Array(W.length + 1); t.set(W); return t; })() : W;   // buffers need whole 4-byte words
  const wbuf = dev.createBuffer({ size: Wp.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  dev.queue.writeBuffer(wbuf, 0, Wp);
  const layers = [];                       // conv(3->64)+prelu, 32 x conv(64->64)+prelu, conv(64->48)
  for (let i = 0; i <= 66; i += 2) layers.push({ cin: i ? 64 : 3, cout: i === 66 ? 48 : 64, wo: off[`body.${i}.weight`], bo: off[`body.${i}.bias`], ao: i === 66 ? 0 : off[`body.${i + 1}.weight`], act: i === 66 ? 0 : 1 });
  const pipe = dev.createComputePipeline({ layout: "auto", compute: { module: dev.createShaderModule({ code: convShader(T) }), entryPoint: "main" } });
  const spipe = dev.createComputePipeline({ layout: "auto", compute: { module: dev.createShaderModule({ code: shuffleShader(T) }), entryPoint: "main" } });
  const SU = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const A = dev.createBuffer({ size: big, usage: SU }), B = dev.createBuffer({ size: big, usage: SU });
  const X = dev.createBuffer({ size: Math.ceil(3 * S * S * BYTES / 4) * 4, usage: SU });
  const PX = dev.createBuffer({ size: 16 * tile * tile * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const RB = dev.createBuffer({ size: 16 * tile * tile * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const U = layers.map(() => dev.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
  const SQ = dev.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const bg = (p, entries) => dev.createBindGroup({ layout: p.getBindGroupLayout(0), entries: entries.map((b, i) => ({ binding: i, resource: { buffer: b } })) });
  const groups = layers.map((l, li) => (li === 0 ? bg(pipe, [U[0], wbuf, X, A]) : li % 2 ? bg(pipe, [U[li], wbuf, A, B]) : bg(pipe, [U[li], wbuf, B, A])));
  const last = layers.length % 2 ? A : B;        // 34 layers: layer 0 X->A, then A->B, B->A ... the last writes B
  const sg2 = dev.createBindGroup({ layout: spipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: SQ } }, { binding: 1, resource: { buffer: last } }, { binding: 2, resource: { buffer: X } }, { binding: 3, resource: { buffer: PX } }] });
  return { dev, pipe, spipe, layers, groups, sg2, X, PX, RB, U, SQ, f16, tile, BYTES };
}

// Half precision is ~2x faster on most phone GPUs but 9x SLOWER on some laptop GPUs (measured 09/12/2026),
// so the first time, try both on a small tile and remember the faster one on this device.
const MODE_KEY = "aitr.aiF16";
async function pickF16() {
  const saved = localStorage.getItem(MODE_KEY);
  if (saved === "1" || saved === "0") return saved === "1";
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter || !adapter.features.has("shader-f16")) { localStorage.setItem(MODE_KEY, "0"); return false; }
  const n = 96, x = new Float32Array(3 * n * n).map((_, i) => (i * 7919 % 255) / 255), time = async (want) => {
    const G = await init(n, want); await runTile(G, x, n, n, 0, 0, n, n);
    const t = performance.now(); await runTile(G, x, n, n, 0, 0, n, n); await runTile(G, x, n, n, 0, 0, n, n);
    const ms = performance.now() - t; G.dev.destroy(); return ms;
  };
  let use = false;
  try { const a = await time(true), b = await time(false); use = a < b * 0.9; } catch (e) { use = false; }
  localStorage.setItem(MODE_KEY, use ? "1" : "0");
  return use;
}

// one tile -> RGBA bytes of its inner part at 4x
async function runTile(G, x, h, w, ix, iy, iw, ih) {
  const { dev, pipe, spipe, layers, groups, sg2, X, PX, RB, U, SQ, f16 } = G;
  if (f16) { const hb = new Uint16Array(x.length + (x.length & 1)); for (let i = 0; i < x.length; i++) hb[i] = f2h(x[i]); dev.queue.writeBuffer(X, 0, hb); }
  else dev.queue.writeBuffer(X, 0, x);
  const enc = dev.createCommandEncoder();
  layers.forEach((l, li) => {
    dev.queue.writeBuffer(U[li], 0, new Uint32Array([l.cin, l.cout, h, w, l.wo, l.bo, l.ao, l.act]));
    const pass = enc.beginComputePass(); pass.setPipeline(pipe); pass.setBindGroup(0, groups[li]);
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8), l.cout / OC); pass.end();
  });
  dev.queue.writeBuffer(SQ, 0, new Uint32Array([h, w, ix, iy, iw, ih, 0, 0]));
  const pass = enc.beginComputePass(); pass.setPipeline(spipe); pass.setBindGroup(0, sg2);
  pass.dispatchWorkgroups(Math.ceil(iw * 4 / 8), Math.ceil(ih * 4 / 8)); pass.end();
  const n = 16 * iw * ih * 4;
  enc.copyBufferToBuffer(PX, 0, RB, 0, n);
  dev.queue.submit([enc.finish()]);
  await RB.mapAsync(GPUMapMode.READ, 0, n);
  const out = new Uint8ClampedArray(RB.getMappedRange(0, n).slice(0)); RB.unmap();
  return out;
}

// im: {w, h, d: RGB Uint8Array}; factor: final size (any, e.g. 1, 1.5, 2 or 4). Returns an OffscreenCanvas.
// opts.into: reuse this canvas (video frames); opts.tile: tile size (bigger = faster, more GPU memory)
export async function aiUpscale(im, factor, onProgress = () => {}, maxSide = 4096, opts = {}) {
  const tile = opts.tile || 192;
  if (!ready || ready.tile !== tile) { ready = { tile, p: pickF16().then((h) => init(tile, h)) }; ready.p.catch(() => { ready = null; }); }
  const G = await ready.p;
  const f = Math.min(factor, maxSide / Math.max(im.w, im.h));
  const ow = opts.w || Math.round(im.w * f), oh = opts.h || Math.round(im.h * f);
  const out = opts.into && opts.into.width === ow && opts.into.height === oh ? opts.into : new OffscreenCanvas(ow, oh), octx = out.getContext("2d");
  octx.imageSmoothingEnabled = true; octx.imageSmoothingQuality = "high";
  const rows = Math.ceil(im.h / tile), cols = Math.ceil(im.w / tile); let done = 0;
  const sc = new OffscreenCanvas(im.w * 4, tile * 4), scx = sc.getContext("2d");
  for (let r = 0; r < rows; r++) {
    const y0 = r * tile, th = Math.min(tile, im.h - y0);
    for (let c = 0; c < cols; c++) {
      const x0 = c * tile, tw = Math.min(tile, im.w - x0);
      const px0 = Math.max(0, x0 - PAD), py0 = Math.max(0, y0 - PAD), px1 = Math.min(im.w, x0 + tw + PAD), py1 = Math.min(im.h, y0 + th + PAD);
      const w = px1 - px0, h = py1 - py0, hw = w * h, inp = new Float32Array(3 * hw);
      for (let yy = 0; yy < h; yy++) for (let xx = 0, s = 3 * ((py0 + yy) * im.w + px0), t = yy * w; xx < w; xx++, s += 3, t++) {
        inp[t] = im.d[s] / 255; inp[hw + t] = im.d[s + 1] / 255; inp[2 * hw + t] = im.d[s + 2] / 255;
      }
      const px = await runTile(G, inp, h, w, x0 - px0, y0 - py0, tw, th);
      scx.putImageData(new ImageData(px, tw * 4, th * 4), x0 * 4, 0);
      onProgress(++done / (rows * cols));
    }
    octx.drawImage(sc, 0, 0, im.w * 4, th * 4, 0, (y0 * oh) / im.h, ow, (th * oh) / im.h);
  }
  return out;
}
export const aiInfo = async () => { if (!ready) return null; const G = await ready.p; return { f16: G.f16, tile: G.tile }; };
