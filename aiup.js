// AI upscaler (09/12/2026): Real-ESRGAN "general x4v3" (SRVGGNetCompact) running on the phone's GPU (WebGPU).
// 34 small 3x3 conv layers -> 4x picture; done in tiles, then scaled to the size asked for.
// No WebGPU (older phones) -> aiSupported() is false and the app uses the HD upscaler instead.
const TILE = 128, PAD = 12;
let ready = null;

export async function aiSupported() {
  try { return !!(navigator.gpu && (await navigator.gpu.requestAdapter())); } catch (e) { return false; }
}

function half(u16) {           // float16 -> float32
  const f = new Float32Array(u16.length);
  for (let i = 0; i < u16.length; i++) {
    const h = u16[i], s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
    f[i] = e === 0 ? s * m * 5.960464477539063e-8 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * Math.pow(2, e - 15);
  }
  return f;
}

const OC = 16;                 // output channels per workgroup
const SHADER = /* wgsl */ `
struct P { cin:u32, cout:u32, h:u32, w:u32, wo:u32, bo:u32, ao:u32, act:u32 };
@group(0) @binding(0) var<uniform> p:P;
@group(0) @binding(1) var<storage,read> wt: array<f32>;
@group(0) @binding(2) var<storage,read> src: array<f32>;
@group(0) @binding(3) var<storage,read_write> dst: array<f32>;
var<workgroup> tin: array<f32, 400>;      // 4 input channels x 10x10 pixels
var<workgroup> tw: array<f32, 576>;       // 4 input channels x 16 outputs x 9 taps
@compute @workgroup_size(8,8,1)
fn main(@builtin(global_invocation_id) g: vec3u, @builtin(local_invocation_id) l: vec3u, @builtin(workgroup_id) wg: vec3u) {
  let x = g.x; let y = g.y; let ob = wg.z * 16u; let li = l.y * 8u + l.x;
  let bx = i32(wg.x * 8u) - 1; let by = i32(wg.y * 8u) - 1;
  var acc: array<f32, 16>;
  for (var k = 0u; k < 16u; k++) { acc[k] = wt[p.bo + ob + k]; }
  let hw = p.h * p.w; let cs = p.cin * 9u;
  for (var ic0 = 0u; ic0 < p.cin; ic0 += 4u) {
    for (var i = li; i < 400u; i += 64u) {
      let c = ic0 + i / 100u; let r = i % 100u; let yy = by + i32(r / 10u); let xx = bx + i32(r % 10u);
      var v = 0.0;
      if (c < p.cin && yy >= 0 && yy < i32(p.h) && xx >= 0 && xx < i32(p.w)) { v = src[c * hw + u32(yy) * p.w + u32(xx)]; }
      tin[i] = v;
    }
    for (var i = li; i < 576u; i += 64u) {
      let c = ic0 + i / 144u; let r = i % 144u; let k = r / 9u; let t = r % 9u;
      var v = 0.0;
      if (c < p.cin) { v = wt[p.wo + (ob + k) * cs + c * 9u + t]; }
      tw[i] = v;
    }
    workgroupBarrier();
    for (var c = 0u; c < 4u; c++) {
      for (var t = 0u; t < 9u; t++) {
        let v = tin[c * 100u + (l.y + t / 3u) * 10u + l.x + t % 3u];
        let wb = c * 144u + t;
        for (var k = 0u; k < 16u; k++) { acc[k] = acc[k] + v * tw[wb + k * 9u]; }
      }
    }
    workgroupBarrier();
  }
  if (x >= p.w || y >= p.h) { return; }
  for (var k = 0u; k < 16u; k++) {
    var r = acc[k];
    if (p.act == 1u && r < 0.0) { r = r * wt[p.ao + ob + k]; }
    dst[(ob + k) * hw + y * p.w + x] = r;
  }
}`;

async function init() {
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error("This phone has no GPU access for the AI upscaler.");
  const dev = await adapter.requestDevice({ requiredLimits: { maxStorageBufferBindingSize: Math.min(adapter.limits.maxStorageBufferBindingSize, 128 << 20) } });
  const base = new URL("./ai/", import.meta.url);
  const [meta, bin] = await Promise.all([fetch(new URL("esrgan-x4v3.json", base)).then((r) => r.json()), fetch(new URL("esrgan-x4v3.bin", base)).then((r) => { if (!r.ok) throw new Error("AI model missing"); return r.arrayBuffer(); })]);
  const W = half(new Uint16Array(bin)), off = Object.fromEntries(meta.map((l) => [l.name, l.offset]));
  const wbuf = dev.createBuffer({ size: W.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  dev.queue.writeBuffer(wbuf, 0, W);
  const layers = [];                       // conv(3->64)+prelu, 32 x conv(64->64)+prelu, conv(64->48)
  for (let i = 0; i <= 66; i += 2) layers.push({ cin: i ? 64 : 3, cout: i === 66 ? 48 : 64, wo: off[`body.${i}.weight`], bo: off[`body.${i}.bias`], ao: i === 66 ? 0 : off[`body.${i + 1}.weight`], act: i === 66 ? 0 : 1 });
  const module = dev.createShaderModule({ code: SHADER });
  const pipe = dev.createComputePipeline({ layout: "auto", compute: { module, entryPoint: "main" } });
  const S = TILE + 2 * PAD, big = 64 * S * S * 4;
  const A = dev.createBuffer({ size: big, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  const B = dev.createBuffer({ size: big, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  const RB = dev.createBuffer({ size: 48 * S * S * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const U = layers.map(() => dev.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
  const groups = new Map();
  const group = (li, src, dst) => {
    const k = `${li}${src === A ? "a" : "b"}`;
    if (!groups.has(k)) groups.set(k, dev.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: U[li] } }, { binding: 1, resource: { buffer: wbuf } }, { binding: 2, resource: { buffer: src } }, { binding: 3, resource: { buffer: dst } }] }));
    return groups.get(k);
  };
  return { dev, pipe, layers, A, B, RB, U, group };
}

// one tile: rgb Float32 (3, h, w) in 0..1 -> 48-channel output (before pixel shuffle)
async function runTile(G, x, h, w) {
  const { dev, pipe, layers, A, B, RB, U, group } = G;
  dev.queue.writeBuffer(A, 0, x);
  const enc = dev.createCommandEncoder();
  let src = A, dst = B;
  layers.forEach((l, li) => {
    dev.queue.writeBuffer(U[li], 0, new Uint32Array([l.cin, l.cout, h, w, l.wo, l.bo, l.ao, l.act]));
    const pass = enc.beginComputePass(); pass.setPipeline(pipe); pass.setBindGroup(0, group(li, src, dst));
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8), l.cout / OC); pass.end();
    [src, dst] = [dst, src];
  });
  enc.copyBufferToBuffer(src, 0, RB, 0, 48 * h * w * 4);
  dev.queue.submit([enc.finish()]);
  await RB.mapAsync(GPUMapMode.READ, 0, 48 * h * w * 4);
  const out = new Float32Array(RB.getMappedRange(0, 48 * h * w * 4).slice(0)); RB.unmap();
  return out;
}

// im: {w, h, d: RGB Uint8Array}; factor: final size (any, e.g. 2 or 1080/w). Returns an OffscreenCanvas.
export async function aiUpscale(im, factor, onProgress = () => {}, maxSide = 4096) {
  ready ||= init().catch((e) => { ready = null; throw e; });
  const G = await ready;
  const f = Math.min(factor, maxSide / Math.max(im.w, im.h));
  const ow = Math.round(im.w * f), oh = Math.round(im.h * f);
  const out = new OffscreenCanvas(ow, oh), octx = out.getContext("2d");
  octx.imageSmoothingEnabled = true; octx.imageSmoothingQuality = "high";
  const rows = Math.ceil(im.h / TILE), cols = Math.ceil(im.w / TILE); let done = 0;
  for (let r = 0; r < rows; r++) {
    const y0 = r * TILE, th = Math.min(TILE, im.h - y0);
    const strip = new ImageData(im.w * 4, th * 4), sd = strip.data;
    for (let c = 0; c < cols; c++) {
      const x0 = c * TILE, tw = Math.min(TILE, im.w - x0);
      const px0 = Math.max(0, x0 - PAD), py0 = Math.max(0, y0 - PAD), px1 = Math.min(im.w, x0 + tw + PAD), py1 = Math.min(im.h, y0 + th + PAD);
      const w = px1 - px0, h = py1 - py0, hw = w * h, inp = new Float32Array(3 * hw);
      for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
        const s = 3 * ((py0 + yy) * im.w + px0 + xx), t = yy * w + xx;
        inp[t] = im.d[s] / 255; inp[hw + t] = im.d[s + 1] / 255; inp[2 * hw + t] = im.d[s + 2] / 255;
      }
      const o = await runTile(G, inp, h, w);
      // pixel shuffle (48 = 3 colours x 4 x 4) + the input itself, keep only the tile (not its border)
      for (let yy = y0 - py0; yy < y0 - py0 + th; yy++) for (let xx = x0 - px0; xx < x0 - px0 + tw; xx++) {
        const t = yy * w + xx;
        for (let ch = 0; ch < 3; ch++) {
          const base = inp[ch * hw + t];
          for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
            const v = o[(ch * 16 + i * 4 + j) * hw + t] + base;
            const X = (px0 + xx) * 4 + j, Y = (py0 + yy - y0) * 4 + i;
            sd[4 * (Y * im.w * 4 + X) + ch] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
          }
        }
        for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) sd[4 * (((py0 + yy - y0) * 4 + i) * im.w * 4 + (px0 + xx) * 4 + j) + 3] = 255;
      }
      onProgress(++done / (rows * cols));
    }
    const sc = new OffscreenCanvas(im.w * 4, th * 4); sc.getContext("2d").putImageData(strip, 0, 0);
    octx.drawImage(sc, 0, (y0 * oh) / im.h, ow, (th * oh) / im.h);
  }
  return out;
}
