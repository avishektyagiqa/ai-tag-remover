// Phone app UI: pick photos/videos, show found tags & logos, clean, save, share.
import * as M from "./meta.js";
import * as L from "./logo.js";
import { analyzeVideo, cleanVideo, videoMetadata } from "./video.js";
import { loadBrand, drawTag } from "./tag.js";
import { setupSchedule, setupComments, setupMessages, setupAuto, setupProfileMenu } from "./insta.js";

const cleaned = [];          // cleaned files from this session -> "From cleaned results" in the Schedule tab
const tabHooks = {};

const LIMIT = { images: 20, videos: 5 };
let templates = [];
const native = () => window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmt = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : (n / 1024).toFixed(0) + " KB");
const stamp = () => { const d = new Date(), p = (v) => String(v).padStart(2, "0"); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}_${Math.random().toString(16).slice(2, 8)}`; };

async function ready() {
  let c = window.cv;
  if (c instanceof Promise) c = await c;
  else if (!c.Mat) await new Promise((r) => (c.onRuntimeInitialized = r));
  window.cv = c;
  templates = [...(await L.loadTemplates("assets/templates.json")), ...L.loadLearnedTemplates()];
  await loadBrand("assets/brand.png");
  document.getElementById("loading").remove();
}

// ---------------------------------------------------------------- saving
function toB64(u8) {
  let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
const mimeOf = (name) => (name.endsWith(".mp4") ? "video/mp4" : name.endsWith(".png") ? "image/png" : name.endsWith(".webp") ? "image/webp" : "image/jpeg");
async function saveFile(blob, name) {
  if (!native()) {
    // home-screen app (iPhone): keep the file in memory; the user saves it with the Share menu
    // (Save Image / Save Video puts it straight into Photos)
    return { where: null, uri: null, file: new File([blob], name, { type: mimeOf(name) }) };
  }
  const { Filesystem } = window.Capacitor.Plugins, path = `AI-Tag-Remover/${name}`;
  const u8 = new Uint8Array(await blob.arrayBuffer()), CH = 3 * 1024 * 1024;   // multiple of 3 -> clean base64 chunks
  await Filesystem.writeFile({ path, data: toB64(u8.subarray(0, CH)), directory: "DOCUMENTS", recursive: true });
  for (let i = CH; i < u8.length; i += CH) await Filesystem.appendFile({ path, data: toB64(u8.subarray(i, i + CH)), directory: "DOCUMENTS" });
  const { uri } = await Filesystem.getUri({ path, directory: "DOCUMENTS" });
  return { where: "Documents/AI-Tag-Remover", uri, file: new File([blob], name, { type: mimeOf(name) }) };
}
async function shareFile(saved) {
  if (saved.uri && native()) return window.Capacitor.Plugins.Share.share({ files: [saved.uri], dialogTitle: "Share or save" });
  return shareFiles([saved.file]);
}
// iPhone / browser: share sheet with the files (Save to Photos, Instagram...). Falls back to download.
async function shareFiles(files) {
  if (navigator.canShare && navigator.canShare({ files })) {
    try { await navigator.share({ files }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  for (const f of files) { const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); await sleep(300); }
}

// ---------------------------------------------------------------- pages
document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => {
  document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("active", x === b));
  document.querySelectorAll(".page").forEach((p) => p.classList.toggle("active", p.id === "page-" + b.dataset.page));
  const sn = document.getElementById("screenName"); if (sn) sn.textContent = b.textContent.trim();
  window.scrollTo(0, 0);
  if (tabHooks[b.dataset.page]) tabHooks[b.dataset.page]();
}));

function setupPage(kind) {
  const root = document.getElementById("page-" + kind);
  root.appendChild(document.getElementById("tpl").content.cloneNode(true));
  const $ = (s) => root.querySelector(s), max = LIMIT[kind];
  $(".sub").textContent = kind === "images"
    ? "Removes hidden AI tags (C2PA, EXIF, XMP, IPTC, generator names). JPG, PNG, WebP - up to 20."
    : "Removes hidden AI tags and metadata. Without a logo the video is copied with no quality loss. Up to 5.";
  $(".pick").textContent = kind === "images" ? "Choose photos" : "Choose videos";
  const input = $("input"); input.accept = kind === "images" ? "image/jpeg,image/png,image/webp" : "video/*";
  let items = [];
  $(".pick").onclick = () => input.click();
  input.onchange = () => { add([...input.files]); input.value = ""; };
  $(".go").onclick = () => clean().catch((e) => status("Error: " + e.message));
  $(".reset").onclick = () => { items = []; $(".cards").innerHTML = ""; $(".results").innerHTML = ""; status(""); refresh(); };
  const status = (t, p) => { $(".status").textContent = t || ""; const bar = $(".bar"); bar.style.display = p == null ? "none" : "block"; if (p != null) bar.firstElementChild.style.width = Math.round(p * 100) + "%"; };
  const refresh = () => { $(".go").disabled = !items.length; $(".count").textContent = items.length ? `${items.length}/${max} selected` : ""; };

  async function add(picked) {
    const room = max - items.length;
    if (picked.length > room) alert(`Maximum ${max}. Only the first ${Math.max(0, room)} will be added.`);
    status("Reading files...");
    // Android only lets the app read picked files for a short time -> copy them all in right away
    const files = await Promise.all(picked.slice(0, Math.max(0, room)).map(async (f) =>
      new File([await f.arrayBuffer()], f.name, { type: f.type })));
    for (const file of files) {
      const it = makeCard(file); items.push(it); refresh();
      status(`Checking ${file.name}...`); await sleep(20);
      try { await analyze(it); } catch (e) { it.info.textContent = "Could not read: " + e.message; }
    }
    status("");
  }

  function makeCard(file) {
    const it = { file, boxes: [] }, card = document.createElement("div"); card.className = "card"; it.card = card;
    const url = URL.createObjectURL(file);
    card.innerHTML = `<div class="stage">${kind === "images" ? `<img src="${url}">` : `<video src="${url}" muted playsinline preload="metadata"></video>`}<canvas></canvas></div>
      <div class="name"></div><div class="info hint">Checking...</div><div class="logo"></div>
      <div class="row"><button class="btn small corner">+ Bottom-right box</button><button class="btn small clr">Clear boxes</button><button class="btn small rm">Remove</button>${kind === "videos" ? '<button class="btn small play">Play video</button>' : ""}</div>
      <ul class="meta hint"></ul>`;
    card.querySelector(".name").textContent = file.name;
    $(".cards").appendChild(card);
    it.info = card.querySelector(".info"); it.logo = card.querySelector(".logo");
    const el = card.querySelector("img,video"), cv = card.querySelector("canvas");
    if (kind === "videos") el.addEventListener("loadedmetadata", () => { el.currentTime = Math.min(0.5, el.duration / 2); });
    it.natural = () => (kind === "images" ? [el.naturalWidth, el.naturalHeight] : [el.videoWidth, el.videoHeight]);
    const redraw = (tmp) => {
      const r = cv.getBoundingClientRect(); cv.width = r.width; cv.height = r.height;
      const nw = it.size ? it.size[0] : it.natural()[0]; const s = r.width / (nw || 1), g = cv.getContext("2d");
      g.strokeStyle = "#ff4d4d"; g.lineWidth = 2; g.fillStyle = "rgba(255,77,77,.25)";
      [...it.boxes, ...(tmp ? [tmp] : [])].forEach((b) => { g.fillRect(b.x * s, b.y * s, b.w * s, b.h * s); g.strokeRect(b.x * s, b.y * s, b.w * s, b.h * s); });
    };
    it.redraw = redraw;
    el.addEventListener(kind === "images" ? "load" : "loadeddata", () => redraw());
    const pt = (e) => { const r = cv.getBoundingClientRect(), [nw, nh] = it.size || it.natural(), s = nw / r.width; return [Math.min(nw, Math.max(0, (e.clientX - r.left) * s)), Math.min(nh, Math.max(0, (e.clientY - r.top) * s))]; };
    const box = (a, b) => ({ x: Math.round(Math.min(a[0], b[0])), y: Math.round(Math.min(a[1], b[1])), w: Math.round(Math.abs(a[0] - b[0])), h: Math.round(Math.abs(a[1] - b[1])) });
    let start = null;
    cv.onpointerdown = (e) => { start = pt(e); cv.setPointerCapture(e.pointerId); };
    cv.onpointermove = (e) => { if (start) redraw(box(start, pt(e))); };
    cv.onpointerup = (e) => { if (!start) return; const b = box(start, pt(e)); start = null; if (b.w > 6 && b.h > 6) it.boxes.push(b); redraw(); };
    card.querySelector(".clr").onclick = () => { it.boxes = []; it.logo.textContent = ""; redraw(); };
    card.querySelector(".corner").onclick = () => { const [nw, nh] = it.size || it.natural(); if (!nw) return; const w = Math.round(nw * 0.18), h = Math.max(40, Math.round(nh * 0.08)); it.boxes.push({ x: nw - w, y: nh - h, w, h }); redraw(); };
    card.querySelector(".rm").onclick = () => { items = items.filter((x) => x !== it); card.remove(); refresh(); };
    const pb = card.querySelector(".play");
    if (pb) pb.onclick = () => {      // drawing is on by default; switch it off to use the video controls
      const on = !el.controls; el.controls = on; cv.style.pointerEvents = on ? "none" : "auto";
      pb.textContent = on ? "Draw boxes" : "Play video"; if (!on) el.pause();
    };
    return it;
  }

  function showTags(it, markers, blocks) {
    it.info.innerHTML = (markers.length ? markers.map((m) => `<span class="tag bad">${esc(m.marker)}</span>`).join("") : `<span class="tag ok">No AI tags in metadata</span>`)
      + (blocks && blocks.length ? `<div class="hint">${blocks.length} metadata block(s): ${esc(blocks.slice(0, 4).join("; "))}</div>` : "");
  }

  function showMeta(it, lines) {
    const ul = it.card.querySelector(".meta");
    ul.innerHTML = lines && lines.length ? lines.slice(0, 30).map((l) => `<li>${esc(l)}</li>`).join("") : "<li>No metadata.</li>";
  }

  async function analyze(it) {
    if (kind === "images") {
      it.bytes = new Uint8Array(await it.file.arrayBuffer());
      const { format, blocks } = M.listImageMetadata(it.bytes);
      if (!format) throw new Error("Not a JPG, PNG or WebP photo.");
      it.format = format; showTags(it, M.scanImage(it.bytes), blocks); showMeta(it, blocks);
      const bmp = await createImageBitmap(it.file), c = new OffscreenCanvas(bmp.width, bmp.height);
      c.getContext("2d").drawImage(bmp, 0, 0); it.size = [bmp.width, bmp.height];
      it.image = L.fromImageData(c.getContext("2d").getImageData(0, 0, bmp.width, bmp.height));
      const boxes = L.detectPhotoLogo(it.image, templates);
      if (boxes.length) { it.boxes.push(...boxes); it.logo.textContent = "Found a known logo (red) - it will be removed."; }
    } else {
      const r = await analyzeVideo(it.file);
      it.size = [r.width, r.height]; showTags(it, r.markers); showMeta(it, r.metadata);
      it.logo.textContent = r.note || "";
      if (r.boxes.length) it.boxes.push(...r.boxes);
    }
    it.redraw();
  }

  async function clean() {
    $(".go").disabled = true; $(".results").innerHTML = ""; const savedAll = [];
    const brand = $(".brand").checked, upscale = parseFloat($(".upscale").value);
    for (let i = 0; i < items.length; i++) {
      const it = items[i], pre = `${i + 1}/${items.length}: `;
      try {
        let blob, name, note;
        if (kind === "images") {
          status(pre + "cleaning..."); await sleep(30);
          const ext = { jpeg: "jpg", png: "png", webp: "webp" }[it.format];
          if (!it.boxes.length && upscale <= 1) { blob = new Blob([M.stripImage(it.bytes)]); note = "Picture untouched - identical quality"; name = `IMG_${stamp()}.${ext}`; }
          else {
            let im = { ...it.image, d: it.image.d.slice() };
            if (it.boxes.length) im = L.removeLogosFromPhoto(im, it.boxes, templates);
            const c = new OffscreenCanvas(im.w, im.h), ctx = c.getContext("2d");
            ctx.putImageData(L.toImageData(im), 0, 0);
            if (brand) for (const b of it.boxes) drawTag(ctx, b);
            let outCanvas = c;
            if (upscale > 1) {                // natural Lanczos + very gentle sharpening (same as the laptop)
              status(pre + "upscaling..."); await sleep(20);
              const up = L.upscaleImage(L.fromImageData(ctx.getImageData(0, 0, im.w, im.h)), upscale);
              outCanvas = new OffscreenCanvas(up.w, up.h); outCanvas.getContext("2d").putImageData(L.toImageData(up), 0, 0);
            }
            const type = it.format === "png" ? "image/png" : it.format === "webp" ? "image/webp" : "image/jpeg";
            const enc = await outCanvas.convertToBlob({ type, quality: type === "image/webp" ? 1 : 0.98 });
            const got = enc.type || type, out = new Uint8Array(await enc.arrayBuffer());
            blob = new Blob([M.stripImage(out)], { type: got });
            note = [it.boxes.length ? "Logo removed" + (brand ? " + @avikaslife tag" : "") : "", upscale > 1 ? `upscaled ${upscale}x to ${outCanvas.width}x${outCanvas.height}` : ""].filter(Boolean).join(", ") + " - saved at max quality";
            name = `IMG_${stamp()}.${{ "image/png": "png", "image/webp": "webp" }[got] || "jpg"}`;
          }
        } else {
          const r = await cleanVideo(it.file, it.boxes, brand, upscale, (p, what) => status(pre + what, p), templates);
          blob = r.blob; name = `VID_${stamp()}.mp4`;
          note = r.reencoded
            ? [it.boxes.length ? `Logo removed${brand ? " + @avikaslife tag" : ""}` : "", upscale > 1 ? `upscaled ${upscale}x` : "", `re-encoded at very high quality, ${r.w}x${r.h}`].filter(Boolean).join(", ")
            : `Streams copied - identical quality, ${r.w}x${r.h}`;
          if (r.learned) note += ". Learned this logo - photos with it now get the exact removal too";
        }
        const outBytes = kind === "images" ? new Uint8Array(await blob.arrayBuffer()) : null;
        const left = kind === "images" ? M.scanImage(outBytes) : await M.scanVideoFile(blob);
        const leftMeta = kind === "images" ? M.listImageMetadata(outBytes).blocks : await videoMetadata(blob);
        status(pre + "saving..."); const saved = await saveFile(blob, name);
        const div = document.createElement("div"); div.className = "card result";
        const src = URL.createObjectURL(blob);
        div.innerHTML = `${kind === "images" ? `<img class="thumb" src="${src}">` : `<video class="thumb" src="${src}#t=0.5" muted playsinline controls preload="metadata"></video>`}
          <div class="body"><b>${esc(it.file.name)}</b><br><span class="tag ${left.length ? "bad" : "ok"}">${left.length ? "Still has: " + left.map((m) => m.marker).join(", ") : "Clean: no AI tags left"}</span>
          <div class="hint">${esc(note)} - ${fmt(it.file.size)} &rarr; ${fmt(blob.size)}<br>${saved.where ? `Saved to ${esc(saved.where)}/${esc(name)}` : `Ready: ${esc(name)}`}</div>
          ${leftMeta.length ? `<div class="hint">Remaining: ${esc(leftMeta.join("; "))}</div>` : `<div class="hint">No metadata left.</div>`}
          <div class="row"><button class="btn small share">${saved.where ? "Share / Save to gallery" : "Save to Photos / Share"}</button></div></div>`;
        div.querySelector(".share").onclick = () => shareFile(saved).catch((e) => alert(e.message));
        savedAll.push(saved); if (saved.file) cleaned.push(saved.file);
        $(".results").appendChild(div);
      } catch (e) {
        const div = document.createElement("div"); div.className = "card"; div.style.color = "var(--bad)";
        div.textContent = `${it.file.name}: ${e.message}`; $(".results").appendChild(div);
      }
    }
    const onPhoneStorage = savedAll.some((x) => x.where);
    status(onPhoneStorage ? "Done. Files are in Documents/AI-Tag-Remover." : "Done. Tap \"Save all to Photos\" (or each file's button).");
    if (!onPhoneStorage && savedAll.length) {
      const btn = document.createElement("button"); btn.className = "btn primary"; btn.style.width = "100%";
      btn.textContent = `Save all ${savedAll.length} to Photos / Share`;
      btn.onclick = () => shareFiles(savedAll.map((x) => x.file)).catch((e) => alert(e.message));
      $(".results").prepend(btn);
    }
    $(".go").disabled = false;
  }
}

// ---------------------------------------------------------------- version + automatic updates (home-screen app)
export const APP_VERSION = "12";
window.AITR_VERSION = APP_VERSION;
document.querySelectorAll(".appver").forEach((e) => (e.textContent = `App version ${APP_VERSION}`));
if (!native() && "serviceWorker" in navigator) {
  // when a newer version has been downloaded and takes over, reload once so it shows immediately
  let reloaded = false;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloaded) return;
    reloaded = true;
    const n = document.createElement("div"); n.className = "updbar"; n.textContent = "Updating to the new version...";
    document.body.appendChild(n); setTimeout(() => location.reload(), 600);
  });
  navigator.serviceWorker.register("sw.js").then((reg) => {
    // check for a new version every time the app is opened or brought back to the front
    const check = () => reg.update().catch(() => {});
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
    setInterval(check, 30 * 60e3);
  }).catch(() => {});
}
ready().then(() => {
  setupPage("images"); setupPage("videos");
  const menu = setupProfileMenu(document.getElementById("profileBtn"));
  const sch = setupSchedule(document.getElementById("page-schedule"), () => cleaned.slice(), menu);
  const com = setupComments(document.getElementById("page-comments"), menu);
  const msg = setupMessages(document.getElementById("page-messages"), menu);
  tabHooks.schedule = sch.show; tabHooks.comments = com.show; tabHooks.messages = msg.show;
  const auto = setupAuto(document.getElementById("page-auto"), menu);
  tabHooks.auto = auto.show;
}).catch((e) => { document.getElementById("loading").textContent = "Failed to load: " + e.message; });
