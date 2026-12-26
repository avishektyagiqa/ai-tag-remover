// Phone app UI: pick photos/videos, show found tags & logos, clean, save, share.
import { aiSupported, aiUpscale } from "./aiup.js";
import * as M from "./meta.js";
import * as L from "./logo.js";
import { analyzeVideo, cleanVideo, videoMetadata, makeSlideshow } from "./video.js";
import { loadBrand, drawTag } from "./tag.js";
import { FILTERS, applyFilter, filterById, saveMyFilter, deleteMyFilter } from "./filters.js";
import { learnFilter, packLut } from "./learnfilter.js";
import { setupSchedule, setupComments, setupMessages, setupAuto, setupDashboard, setupFans, setupProfileMenu, info } from "./insta.js";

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

// ---------------------------------------------------------------- pull to refresh
function pullToRefresh(byPage) {
  const ptr = document.createElement("div"); ptr.className = "ptr"; ptr.innerHTML = `<span>↓</span>`; document.body.appendChild(ptr);
  const page = () => (document.querySelector(".tabs button.active") || {}).dataset?.page;
  let y0 = null, d = 0, busy = false;
  const hide = () => { ptr.className = "ptr"; ptr.style.transform = ""; ptr.style.opacity = ""; ptr.firstChild.textContent = "↓"; };
  addEventListener("touchstart", (e) => {
    y0 = null;
    if (busy || window.scrollY > 2 || e.touches.length !== 1 || !byPage[page()] || document.body.classList.contains("cmp-open")) return;
    if (e.target.closest("textarea, input, select, .swipe, .cmp-body, .sheet, .modal, dialog")) return;
    y0 = e.touches[0].clientY; d = 0;
  }, { passive: true });
  addEventListener("touchmove", (e) => {
    if (y0 == null) return;
    d = Math.min((e.touches[0].clientY - y0) * 0.5, 90);
    if (d <= 0 || window.scrollY > 2) { hide(); return; }
    ptr.style.transform = `translate(-50%, ${d}px) rotate(${d * 3}deg)`; ptr.style.opacity = Math.min(1, d / 50);
    ptr.classList.toggle("ready", d >= 55); ptr.firstChild.textContent = d >= 55 ? "↻" : "↓";
  }, { passive: true });
  addEventListener("touchend", async () => {
    if (y0 == null) return; y0 = null;
    if (!ptr.classList.contains("ready")) { hide(); return; }
    busy = true; ptr.className = "ptr ready spin"; ptr.style.transform = "translate(-50%, 56px)"; ptr.style.opacity = 1;
    if (navigator.vibrate) navigator.vibrate(10);
    try { await Promise.all([Promise.resolve(byPage[page()]()).catch(() => {}), sleep(700)]); } finally { hide(); busy = false; }
  });
}

// ---------------------------------------------------------------- filter picker (before / after)
// One filter for the whole batch (saved on the phone). Preview = the first photo/video you added.
const FKEY = (kind) => `aitr.filter.${kind}`;
const getFilter = (kind) => { try { return { id: "none", strength: 1, ...JSON.parse(localStorage.getItem(FKEY(kind)) || "{}") }; } catch (e) { return { id: "none", strength: 1 }; } };
const filterLabel = (f) => f.id === "none" ? "Original (no filter)" : `${filterById(f.id).name}${f.strength < 1 ? ` ${Math.round(f.strength * 100)}%` : ""}`;
function scaled(src, max) {           // src: ImageBitmap | HTMLVideoElement | canvas -> small canvas
  const w = src.videoWidth || src.width, h = src.videoHeight || src.height, k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  c.getContext("2d").drawImage(src, 0, 0, c.width, c.height); return c;
}
function filtered(base, id, strength, seed = 3) {
  const c = document.createElement("canvas"); c.width = base.width; c.height = base.height;
  const g = c.getContext("2d"), d = base.getContext("2d").getImageData(0, 0, base.width, base.height);
  applyFilter(d, id, strength, seed); g.putImageData(d, 0, 0); return c;
}
async function openFilterSheet(kind, source, onDone) {
  let cur = getFilter(kind);
  const sh = document.createElement("div"); sh.className = "sheet";
  sh.innerHTML = `<div class="sheet-box fbox">
    <div class="fhead"><b>${kind === "item" ? "Filter for this photo" : kind === "plan" ? "Filter for this post" : `Filter for all ${kind === "images" ? "photos" : "videos"}`}</b><button class="btn small primary fdone">Done</button></div>
    <div class="fcmp">${source ? `<canvas class="fafter"></canvas><canvas class="fbefore"></canvas><div class="fline"><span></span></div><span class="flab l">Before</span><span class="flab r">After</span>` : `<p class="hint" style="padding:30px 10px;text-align:center">${kind === "plan" ? "Choose photos first" : `Add a ${kind === "images" ? "photo" : "video"} above`} to see the before / after preview.</p>`}</div>
    ${source ? `<div class="hint" style="text-align:center;margin:4px 0 8px">Drag the line to compare before / after</div>` : ""}
    <label class="hint" style="display:flex;align-items:center;gap:10px">Strength <input type="range" class="fstr" min="10" max="100" step="5" style="flex:1"> <span class="fpct"></span></label>
    <div class="fgroup">My filters <span class="hint">(copied from Instagram)</span></div><div class="fstrip mine"></div>
    <div class="fgroup">Your favourites</div><div class="fstrip fav"></div>
    <div class="fgroup">Classic</div><div class="fstrip classic"></div>
    <p class="hint" style="margin-top:8px">About these filters${info("Fade, Fade Warm, Fade Cool, Graphite, Gritty and Tokyo are recreations of Instagram's look (Instagram doesn't share its exact settings). Classic filters are based on CSSgram (MIT licence).")}</p>
  </div>`;
  document.body.appendChild(sh);
  const $ = (s) => sh.querySelector(s);
  const base = source ? scaled(source, 900) : null, thumbBase = source ? scaled(source, 110) : null;
  let split = 0.5;
  const draw = () => {
    if (!base) return;
    const after = $(".fafter"), before = $(".fbefore");
    for (const c of [after, before]) { c.width = base.width; c.height = base.height; }
    after.getContext("2d").drawImage(filtered(base, cur.id, cur.strength), 0, 0);
    before.getContext("2d").drawImage(base, 0, 0);
    place();
  };
  const place = () => { if (!base) return; $(".fbefore").style.clipPath = `inset(0 ${100 - split * 100}% 0 0)`; $(".fline").style.left = `${split * 100}%`; };
  if (base) {
    const box = $(".fcmp");
    const move = (e) => { const r = box.getBoundingClientRect(); split = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); place(); };
    box.onpointerdown = (e) => { box.setPointerCapture(e.pointerId); move(e); box.onpointermove = move; };
    box.onpointerup = box.onpointercancel = () => { box.onpointermove = null; };
  }
  const strip = (group) => FILTERS.filter((f) => f.group === group).map((f) => `<button class="fth${f.id === cur.id ? " on" : ""}" data-id="${f.id}">${thumbBase ? `<canvas></canvas>` : `<span class="fnone"></span>`}<span>${esc(f.name)}</span>${group === "mine" ? `<i class="fdel" title="Delete">✕</i>` : ""}</button>`).join("");
  const fill = () => {
    $(".mine").innerHTML = `<button class="fth fadd"><span class="fnone fplus">＋</span><span>Copy from Instagram</span></button>` + strip("mine");
    $(".fav").innerHTML = strip("fav"); $(".classic").innerHTML = strip("classic");
    sh.querySelectorAll(".fth[data-id]").forEach((b) => {
      if (thumbBase) { const c = b.querySelector("canvas"), t = filtered(thumbBase, b.dataset.id, 1); c.width = t.width; c.height = t.height; c.getContext("2d").drawImage(t, 0, 0); }
      b.onclick = (e) => {
        if (e.target.classList.contains("fdel")) { if (confirm(`Delete "${filterById(b.dataset.id).name}"?`)) { if (cur.id === b.dataset.id) cur.id = "none"; deleteMyFilter(b.dataset.id); fill(); draw(); } return; }
        cur.id = b.dataset.id; sh.querySelectorAll(".fth").forEach((x) => x.classList.toggle("on", x === b)); draw();
      };
    });
    $(".fadd").onclick = () => copyFilterSheet((id) => { cur.id = id; fill(); draw(); });
  };
  fill();
  const str = $(".fstr"); str.value = Math.round(cur.strength * 100); $(".fpct").textContent = str.value + "%";
  str.oninput = () => { cur.strength = str.value / 100; $(".fpct").textContent = str.value + "%"; };
  str.onchange = draw;
  const close = () => { localStorage.setItem(FKEY(kind), JSON.stringify(cur)); sh.remove(); onDone && onDone(cur); };
  $(".fdone").onclick = close; sh.onclick = (e) => { if (e.target === sh) close(); };
  draw();
}

// one-tap cleaning for the hands-off posting pipeline (Schedule tab): hidden tags out, known logos out
// (+ @avikaslife tag), your Tag Remover filter applied. Photos come back as JPEG, videos as MP4.
async function autoClean(file, onStep = () => {}, chosen = null) {   // chosen = filter picked for the post (null = Original)
  // returns the cleaned File with file.report = what was found and what is left (shown in New post as the "cleaning check")
  const names = (ms) => [...new Set((ms || []).map((m) => m.marker))];
  const isVideo = file.type.startsWith("video/") || /\.(mp4|mov|m4v)$/i.test(file.name);
  const f = chosen || { id: "none" }, filt = f.id !== "none" ? f : null;
  if (isVideo) {
    onStep("looking for tags & logos");
    const r = await analyzeVideo(file);
    const out = await cleanVideo(file, r.boxes, true, 1, (p, w) => onStep(`${w}${p != null ? ` ${Math.round(p * 100)}%` : ""}`), templates, filt);
    const res = new File([out.blob], `VID_${stamp()}.mp4`, { type: "video/mp4" });
    onStep("checking the result");
    res.report = { found: names(r.markers), logos: r.boxes.length, brand: r.boxes.length > 0, left: names(await M.scanVideoFile(res)), filter: filt ? filterLabel(filt) : null, metaBefore: (r.metadata || []).length, metaLeft: 0, note: r.note || "" };
    return res;
  }
  const bytes = new Uint8Array(await file.arrayBuffer()), { format, blocks } = M.listImageMetadata(bytes);
  if (!format) throw new Error("Not a JPG, PNG or WebP photo.");
  const found = names(M.scanImage(bytes));
  const bmp = await createImageBitmap(file), c = new OffscreenCanvas(bmp.width, bmp.height), ctx = c.getContext("2d");
  ctx.drawImage(bmp, 0, 0);
  let im = L.fromImageData(ctx.getImageData(0, 0, bmp.width, bmp.height));
  onStep("looking for logos");
  const boxes = L.detectPhotoLogo(im, templates);
  let res;
  if (!boxes.length && !filt && format === "jpeg") res = new File([M.stripImage(bytes)], `IMG_${stamp()}.jpg`, { type: "image/jpeg" });
  else {
    if (boxes.length) { onStep("removing logo"); im = L.removeLogosFromPhoto(im, boxes, templates); }
    ctx.putImageData(L.toImageData(im), 0, 0);
    if (filt) { onStep(`filter ${filterById(filt.id).name}`); const fd = ctx.getImageData(0, 0, c.width, c.height); applyFilter(fd, filt.id, filt.strength); ctx.putImageData(fd, 0, 0); }
    for (const b of boxes) drawTag(ctx, b);            // @avikaslife tag where a logo was removed
    const enc = await c.convertToBlob({ type: "image/jpeg", quality: 0.97 });
    res = new File([M.stripImage(new Uint8Array(await enc.arrayBuffer()))], `IMG_${stamp()}.jpg`, { type: "image/jpeg" });
  }
  onStep("checking the result");
  const outBytes = new Uint8Array(await res.arrayBuffer());
  res.report = { found, logos: boxes.length, brand: boxes.length > 0, left: names(M.scanImage(outBytes)), filter: filt ? filterLabel(filt) : null,
    metaBefore: blocks.length, metaLeft: M.listImageMetadata(outBytes).blocks.filter((b) => !/ICC/.test(b)).length, note: "" };   // the colour profile (ICC) is kept on purpose: it has no AI info
  return res;
}

// "Copy from Instagram": original photo + the same photo with Instagram's filter -> your own filter
function copyFilterSheet(onSaved) {
  const sh = document.createElement("div"); sh.className = "sheet";
  sh.innerHTML = `<div class="sheet-box">
    <b>Copy a filter from Instagram</b>
    <ol class="hint" style="padding-left:18px;margin:8px 0">
      <li>In Instagram, start a new post with a colourful photo, choose the filter (e.g. Fade) and leave it at full strength.</li>
      <li>Take a <b>screenshot</b> of that filter screen (the photo must be fully visible). Don't post anything.</li>
      <li>Choose the original photo and the screenshot below.</li>
    </ol>
    <div class="row"><button class="btn small p1">1. Original photo</button><button class="btn small p2">2. Screenshot with filter</button></div>
    <div class="row" style="gap:8px"><img class="cp1 cpt" alt=""><img class="cp2 cpt" alt=""></div>
    <input class="inp cname" placeholder="Name, e.g. Fade (Instagram)" maxlength="30">
    <div class="row"><button class="btn primary learnb" disabled>Learn this filter</button><button class="btn small cancel">Cancel</button></div>
    <div class="hint cmsg"></div>
    <canvas class="cprev" style="width:100%;border-radius:12px;display:none;margin-top:8px"></canvas>
    <div class="row"><button class="btn primary savef" hidden>Save to My filters</button></div>
    <input type="file" accept="image/*" class="f1" hidden><input type="file" accept="image/*" class="f2" hidden>
  </div>`;
  document.body.appendChild(sh);
  const $ = (q) => sh.querySelector(q); let b1 = null, b2 = null, learned = null;
  const ready = () => { $(".learnb").disabled = !(b1 && b2); };
  const pick = (inp, img, set) => { inp.onchange = async () => { const f = inp.files[0]; if (!f) return; img.src = URL.createObjectURL(f); set(await createImageBitmap(f)); ready(); }; };
  pick($(".f1"), $(".cp1"), (b) => (b1 = b)); pick($(".f2"), $(".cp2"), (b) => (b2 = b));
  $(".p1").onclick = () => $(".f1").click(); $(".p2").onclick = () => $(".f2").click();
  $(".cancel").onclick = () => sh.remove();
  $(".learnb").onclick = async () => {
    $(".learnb").disabled = true; $(".savef").hidden = true;
    try {
      learned = await learnFilter(b1, b2, (t) => ($(".cmsg").textContent = t));
      const id = "my_" + Date.now().toString(36);
      learned.pack = { id, N: learned.N, lut: packLut(learned.lut), vignette: learned.vignette, bw: learned.bw };
      saveMyFilter({ ...learned.pack, name: "preview" });          // temporarily, to draw the preview
      const base = scaled(b1, 700), after = filtered(base, id, 1), cv = $(".cprev");
      cv.width = base.width; cv.height = base.height; const g = cv.getContext("2d");
      g.drawImage(after, 0, 0); g.drawImage(base, 0, 0, base.width / 2, base.height, 0, 0, base.width / 2, base.height);
      g.fillStyle = "#fff"; g.fillRect(base.width / 2 - 1, 0, 2, base.height); cv.style.display = "block";
      deleteMyFilter(id);
      const q = learned.match > 0.75 ? "very good" : learned.match > 0.55 ? "good" : "rough";
      $(".cmsg").textContent = `Learned ✓ (photo match: ${q}${learned.bw ? ", black & white" : ""}${learned.vignette > 0.03 ? ", dark corners" : ""}). Left = original, right = your copied filter.`;
      $(".savef").hidden = false;
    } catch (e) { $(".cmsg").textContent = e.message; }
    $(".learnb").disabled = false;
  };
  $(".savef").onclick = () => {
    const name = ($(".cname").value || "My filter").trim().slice(0, 30);
    saveMyFilter({ ...learned.pack, name, created: Date.now() });
    sh.remove(); onSaved(learned.pack.id);
  };
}

function setupPage(kind) {
  const root = document.getElementById("page-" + kind);
  root.appendChild(document.getElementById("tpl").content.cloneNode(true));
  const $ = (s) => root.querySelector(s), max = LIMIT[kind];
  // 19/12/2026: one short line here; the full explanation is in "How it works" (ⓘ)
  const about = kind === "images"
    ? "Removes hidden AI tags (C2PA, EXIF, XMP, IPTC, generator names). JPG, PNG, WebP - up to 20."
    : "Removes hidden AI tags and metadata. Without a logo the video is copied with no quality loss. Up to 5.";
  $(".sub").textContent = kind === "images" ? "JPG · PNG · WebP · up to 20" : "Up to 5 videos";
  setTimeout(() => { const pop = root.querySelector(".howto .ipop"); if (pop) pop.insertAdjacentHTML("afterbegin", `<p><b>${about}</b></p>`); });
  $(".pick").textContent = kind === "images" ? "Choose photos" : "Choose videos";
  if (kind === "images") {           // 08/12/2026: HD upscaler for photos
    $(".upscale").innerHTML = `<option value="1">Off (original)</option><option value="ig">Instagram HD (1080 px wide)</option><option value="1.5">1.5x HD</option><option value="2">2x HD</option><option value="4">4x HD (small photos)</option><option value="aiig">✨ AI Instagram HD (1080 px)</option><option value="ai2">✨ AI 2x (sharpest, slower)</option><option value="ai4">✨ AI 4x (small photos)</option>`;
    $(".howto").innerHTML = `How it works${info("Known logos are found automatically (red box). Drag a box over any other logo, or tap 🖌️ Erase and paint over anything you want gone - text, a person in the back, a mark. Preview shows the result before saving. Nothing marked = picture untouched, only hidden tags removed.")}`;
  } else {                           // 09/12/2026: video quality options
    root.querySelectorAll(".ponly").forEach((e) => e.remove());
    $(".upscale").closest("label").firstChild.textContent = "Quality ";
    $(".upscale").innerHTML = `<option value="1">Off (original)</option><option value="enh">✨ Enhance (sharper, same size · fast)</option><option value="hd1080">HD 1080p (medium speed)</option><option value="1.5">1.5x natural</option><option value="2">2x natural</option><option value="ai1080">✨ AI 1080p (best · slow)</option><option value="aienh">✨ AI enhance, same size (best · slow)</option>`;
    $(".howto").innerHTML = `How it works${info(`<p>Known logos are found automatically (red box). Drag a box with your finger over any other logo. No box = video untouched, only hidden tags removed.</p><p>✨ AI options rebuild detail on every frame with the phone's graphics chip - the best result, but slow: roughly a few seconds per frame (a 10-second clip can take 5-20 minutes). The time left shows while it works; keep the app open.</p><p>Tip: in Instagram turn on <b>Settings → Data usage and media quality → Upload at highest quality</b>, or Instagram squeezes your HD video.</p>`)}`;
  }
  $(".opts").addEventListener("change", () => root.querySelectorAll(".pview").forEach((p) => { p.closest(".card").querySelector(".prev").textContent = "👁 Preview"; p.remove(); }));
  const input = $("input"); input.accept = kind === "images" ? "image/jpeg,image/png,image/webp" : "video/*";
  let items = [];
  const fbtn = $(".fpick"), showF = () => { fbtn.textContent = filterLabel(getFilter(kind)); };
  showF();
  fbtn.onclick = async (e) => {
    e.preventDefault();
    let src = null;
    try {
      if (items[0]) src = kind === "images" ? await createImageBitmap(items[0].file) : items[0].card.querySelector("video");
      if (src && kind === "videos" && !src.videoWidth) src = null;
    } catch (x) { src = null; }
    openFilterSheet(kind, src, showF);
  };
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
    const it = { file, boxes: [], strokes: [] }, card = document.createElement("div"); card.className = "card"; it.card = card;
    const url = URL.createObjectURL(file);
    card.innerHTML = `<div class="stage">${kind === "images" ? `<img src="${url}">` : `<video src="${url}" muted playsinline preload="metadata"></video>`}<canvas></canvas></div>
      <div class="name"></div><div class="info hint">Checking...</div><div class="logo"></div>
      <div class="row"><button class="btn small markb">✏️ Mark a logo</button><button class="btn small corner">+ Bottom-right box</button><button class="btn small clr">Clear marks</button><button class="btn small rm">Remove</button>${kind === "videos" ? '<button class="btn small play">Play video</button>' : ""}</div>
      ${kind === "images" ? `<div class="ebar"><button class="btn small erb">🖌️ Erase</button><select class="bsz" aria-label="Brush size"><option value="0.015">Small brush</option><option value="0.03" selected>Medium brush</option><option value="0.06">Big brush</option></select><button class="btn small undo">Undo</button><button class="btn small prev">👁 Preview</button></div>` : ""}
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
      [...it.boxes, ...(tmp && !tmp.pts ? [tmp] : [])].forEach((b) => { g.fillRect(b.x * s, b.y * s, b.w * s, b.h * s); g.strokeRect(b.x * s, b.y * s, b.w * s, b.h * s); });
      g.strokeStyle = "rgba(255,170,60,.6)"; g.lineCap = g.lineJoin = "round";
      for (const st of it.strokes) { g.lineWidth = st.r * 2 * s; g.beginPath(); st.pts.forEach(([x, y], i) => (i ? g.lineTo(x * s, y * s) : g.moveTo(x * s, y * s))); if (st.pts.length === 1) g.lineTo(st.pts[0][0] * s + 0.1, st.pts[0][1] * s); g.stroke(); }
    };
    it.redraw = redraw;
    el.addEventListener(kind === "images" ? "load" : "loadeddata", () => redraw());
    const pt = (e) => { const r = cv.getBoundingClientRect(), [nw, nh] = it.size || it.natural(), s = nw / r.width; return [Math.min(nw, Math.max(0, (e.clientX - r.left) * s)), Math.min(nh, Math.max(0, (e.clientY - r.top) * s))]; };
    const box = (a, b) => ({ x: Math.round(Math.min(a[0], b[0])), y: Math.round(Math.min(a[1], b[1])), w: Math.round(Math.abs(a[0] - b[0])), h: Math.round(Math.abs(a[1] - b[1])) });
    // Drawing a box: with a finger only after tapping "Mark a logo" (otherwise the thumb scrolls the page); a mouse can always draw
    let start = null; const stage = card.querySelector(".stage"), markb = card.querySelector(".markb");
    const setDraw = (on) => { if (on && erb) setErase(false); stage.classList.toggle("drawing", on); markb.classList.toggle("primary", on); markb.textContent = on ? "Drag on the photo… (tap to cancel)" : "✏️ Mark a logo"; };
    markb.onclick = () => setDraw(!stage.classList.contains("drawing"));
    let stroke = null; const erb = card.querySelector(".erb");
    const erasing = () => stage.classList.contains("erasing");
    const setErase = (on) => { stage.classList.toggle("erasing", on); if (erb) { erb.classList.toggle("primary", on); erb.textContent = on ? "🖌️ Painting… (tap to stop)" : "🖌️ Erase"; } if (on) setDraw(false); };
    cv.onpointerdown = (e) => {
      if (erasing()) { const [nw, nh] = it.size || it.natural(); stroke = { r: Math.max(3, Math.round(Math.min(nw, nh) * parseFloat(card.querySelector(".bsz").value))), pts: [pt(e)] }; it.strokes.push(stroke); clearPreview(); cv.setPointerCapture(e.pointerId); redraw(); return; }
      if (e.pointerType !== "mouse" && !stage.classList.contains("drawing")) return; start = pt(e); cv.setPointerCapture(e.pointerId);
    };
    cv.onpointermove = (e) => { if (stroke) { stroke.pts.push(pt(e)); redraw(); } else if (start) redraw(box(start, pt(e))); };
    const endDraw = (e) => { if (stroke) { stroke = null; return; } if (!start) return; const b = box(start, pt(e)); start = null; if (b.w > 6 && b.h > 6) { it.boxes.push(b); setDraw(false); clearPreview(); } redraw(); };
    cv.onpointerup = endDraw; cv.onpointercancel = () => { stroke = null; start = null; redraw(); };
    const clearPreview = () => { const p = stage.querySelector(".pview"); if (p) { p.remove(); const b = card.querySelector(".prev"); if (b) b.textContent = "👁 Preview"; } };
    if (erb) {
      erb.onclick = () => setErase(!erasing());
      card.querySelector(".undo").onclick = () => { if (it.strokes.length) it.strokes.pop(); else it.boxes.pop(); clearPreview(); redraw(); };
      card.querySelector(".prev").onclick = async (e) => {
        const b = e.currentTarget;
        if (stage.querySelector(".pview")) { clearPreview(); return; }
        b.disabled = true; b.textContent = "Working…"; await sleep(30);
        try {
          const c = await editPhoto(it, readOpts(), () => {}, true), url = URL.createObjectURL(await c.convertToBlob({ type: "image/jpeg", quality: 0.9 }));
          const pv = document.createElement("img"); pv.className = "pview"; pv.src = url; stage.insertBefore(pv, cv); b.textContent = "Show original";
        } catch (x) { alert("Preview failed: " + x.message); b.textContent = "👁 Preview"; }
        b.disabled = false;
      };
    }
    card.querySelector(".clr").onclick = () => { it.boxes = []; it.strokes = []; it.logo.textContent = ""; clearPreview(); redraw(); };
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

  function readOpts() {
    const up = $(".upscale").value;
    return { brand: $(".brand").checked, up, upscale: /ig|ai/.test(up) ? 1 : parseFloat(up), shape: kind === "images" ? $(".shape").value : "", skin: kind === "images" ? parseFloat($(".skin").value) : 0,
      filt: getFilter(kind).id !== "none" ? getFilter(kind) : null };
  }
  // photo edits in order: known logos -> erased spots -> skin -> filter -> @tag -> shape -> HD upscale
  async function editPhoto(it, o, step, preview = false) {
    let im = { ...it.image, d: it.image.d.slice() };
    if (it.boxes.length) { step("removing logo..."); await sleep(20); im = L.removeLogosFromPhoto(im, it.boxes, templates); }
    if (it.strokes.length) {
      step("erasing..."); await sleep(20);
      const mc = new OffscreenCanvas(im.w, im.h), g = mc.getContext("2d"); g.strokeStyle = "#000"; g.lineCap = g.lineJoin = "round";
      for (const st of it.strokes) { g.lineWidth = st.r * 2; g.beginPath(); st.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); if (st.pts.length === 1) g.lineTo(st.pts[0][0] + 0.1, st.pts[0][1]); g.stroke(); }
      const a = g.getImageData(0, 0, im.w, im.h).data, mask = new Uint8Array(im.w * im.h);
      for (let i = 0; i < mask.length; i++) mask[i] = a[4 * i + 3] > 40 ? 255 : 0;
      im = L.patchFill(im, mask);
    }
    if (o.skin > 0) { step("smoothing skin..."); await sleep(20); im = L.smoothSkin(im, o.skin); }
    let c = new OffscreenCanvas(im.w, im.h), ctx = c.getContext("2d");
    ctx.putImageData(L.toImageData(im), 0, 0);
    if (o.filt) { step(`filter ${filterById(o.filt.id).name}...`); await sleep(20); const fd = ctx.getImageData(0, 0, im.w, im.h); applyFilter(fd, o.filt.id, o.filt.strength); ctx.putImageData(fd, 0, 0); }
    if (o.brand && it.boxes.length) for (const b of it.boxes) drawTag(ctx, b);
    let cur = null;
    if (o.shape) { cur = L.cropTo(L.fromImageData(ctx.getImageData(0, 0, c.width, c.height)), o.shape); }
    const wNow = (cur || im).w, ai = o.up.startsWith("ai");
    const factor = o.up === "ig" || o.up === "aiig" ? (wNow < 1080 ? 1080 / wNow : 1) : o.up === "ai2" ? 2 : o.up === "ai4" ? 4 : o.upscale;
    let aiDone = false;
    if (!preview && factor > 1.01 && ai && await aiSupported()) {
      step("AI upscaling... 0%"); await sleep(20);
      try {
        c = await aiUpscale(cur || L.fromImageData(ctx.getImageData(0, 0, c.width, c.height)), factor, (p) => step(`AI upscaling... ${Math.round(p * 100)}%`), L.UPSCALE_MAX);
        cur = null; aiDone = true;
      } catch (e) { console.warn("AI upscale failed, using HD", e); }
    }
    if (!preview && factor > 1.01 && !aiDone) {
      step("upscaling (HD)..."); await sleep(20);
      cur = L.upscaleHD(cur || L.fromImageData(ctx.getImageData(0, 0, c.width, c.height)), factor);
    }
    if (cur) { c = new OffscreenCanvas(cur.w, cur.h); c.getContext("2d").putImageData(L.toImageData(cur), 0, 0); }
    c.hd = !preview && factor > 1.01 ? (aiDone ? "AI" : ai ? "HD (AI not supported on this phone)" : "HD") : "";
    return c;
  }

  async function clean() {           // keep the screen on while working (long AI jobs stop if the phone sleeps)
    let lock = null; try { lock = await navigator.wakeLock?.request("screen"); } catch (e) { lock = null; }
    try { await cleanAll(); } finally { lock?.release().catch(() => {}); }
  }
  async function cleanAll() {
    $(".go").disabled = true; $(".results").innerHTML = ""; const savedAll = [];
    const o = readOpts(), { brand, upscale, filt } = o;
    for (let i = 0; i < items.length; i++) {
      const it = items[i], pre = `${i + 1}/${items.length}: `;
      try {
        let blob, name, note;
        if (kind === "images") {
          status(pre + "cleaning..."); await sleep(30);
          const ext = { jpeg: "jpg", png: "png", webp: "webp" }[it.format];
          const edited = it.boxes.length || it.strokes.length || o.skin > 0 || o.shape || filt || upscale > 1 || /^ai[24]$/.test(o.up) || (/ig$/.test(o.up) && it.size[0] < 1080);
          if (!edited) { blob = new Blob([M.stripImage(it.bytes)]); note = "Picture untouched - identical quality"; name = `IMG_${stamp()}.${ext}`; }
          else {
            const outCanvas = await editPhoto(it, o, (w) => status(pre + w));
            const type = it.format === "png" ? "image/png" : it.format === "webp" ? "image/webp" : "image/jpeg";
            const enc = await outCanvas.convertToBlob({ type, quality: type === "image/webp" ? 1 : 0.98 });
            const got = enc.type || type, out = new Uint8Array(await enc.arrayBuffer());
            blob = new Blob([M.stripImage(out)], { type: got });
            const grew = outCanvas.hd;
            note = [it.boxes.length ? "Logo removed" + (brand ? " + @avikaslife tag" : "") : "", it.strokes.length ? "marked spots erased" : "", o.skin > 0 ? "skin smoothed" : "", filt ? `filter ${filterLabel(filt)}` : "",
              o.shape ? `cropped to ${o.shape}` : "", grew ? `${outCanvas.hd} upscaled to ${outCanvas.width}x${outCanvas.height}` : ""].filter(Boolean).join(", ") + " - saved at max quality";
            name = `IMG_${stamp()}.${{ "image/png": "png", "image/webp": "webp" }[got] || "jpg"}`;
          }
        } else {
          const r = await cleanVideo(it.file, it.boxes, brand, o.up, (p, what) => status(pre + what, p), templates, filt);
          blob = r.blob; name = `VID_${stamp()}.mp4`;
          note = r.reencoded
            ? [it.boxes.length ? `Logo removed${brand ? " + @avikaslife tag" : ""}` : "", filt ? `filter ${filterLabel(filt)}` : "", { enh: "enhanced", hd1080: "HD upscaled", ai1080: "AI upscaled", aienh: "AI enhanced", "1.5": "upscaled 1.5x", "2": "upscaled 2x" }[o.up] || "", r.aiNote || "", `re-encoded at very high quality, ${r.w}x${r.h}`].filter(Boolean).join(", ")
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
          <div class="row">${kind === "images" && filt ? `<button class="btn small cmp">Hold: before</button>` : ""}<button class="btn small share">${saved.where ? "Share / Save to gallery" : "Save to Photos / Share"}</button></div></div>`;
        div.querySelector(".share").onclick = () => shareFile(saved).catch((e) => alert(e.message));
        const cmp = div.querySelector(".cmp");
        if (cmp) {                       // press and hold to see the original
          const th = div.querySelector(".thumb"), orig = URL.createObjectURL(it.file);
          const on = (e) => { e.preventDefault(); th.src = orig; cmp.textContent = "Before"; }, off = () => { th.src = src; cmp.textContent = "Hold: before"; };
          cmp.onpointerdown = on; cmp.onpointerup = off; cmp.onpointerleave = off; cmp.oncontextmenu = (e) => e.preventDefault();
        }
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
export const APP_VERSION = "89";
window.AITR_VERSION = APP_VERSION;
document.querySelectorAll(".appver").forEach((e) => (e.textContent = `App version ${APP_VERSION}`));
// Android app (APK 2+): its screens load from the same website as the iPhone app, so it updates by itself too.
// Only the APK's own phone-level parts need a new APK; APK_NEEDED says which APK the current screens expect.
const APK_NEEDED = 2;
const apkVer = native() ? +((navigator.userAgent.match(/AITR-APK\/(\d+)/) || [])[1] || 1) : 0;
if (apkVer && apkVer < APK_NEEDED) {
  const n = document.createElement("div"); n.className = "updbar apkbar";
  n.textContent = "A new Android app (APK) is ready on your laptop: AI-Tag-Remover.apk - install it to keep everything working.";
  n.onclick = () => n.remove(); document.body.appendChild(n);
}
if ((!native() || location.hostname !== "localhost") && "serviceWorker" in navigator) {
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
  const sch = setupSchedule(document.getElementById("page-schedule"), () => cleaned.slice(), menu, { autoClean, filterName: (k) => filterLabel(getFilter(k)),
    resetPlanFilter: () => localStorage.removeItem(FKEY("plan")),
    filterLabel, makeSlideshow,
    filterImage: async (file, f) => {               // a filter on an already-cleaned photo (New post / Edit)
      const bmp = await createImageBitmap(file), c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext("2d");
      g.drawImage(bmp, 0, 0); const d = g.getImageData(0, 0, c.width, c.height); applyFilter(d, f.id, f.strength); g.putImageData(d, 0, 0);
      const out = new File([await c.convertToBlob({ type: "image/jpeg", quality: 0.97 })], file.name || "IMG.jpg", { type: "image/jpeg" }); out.report = file.report; return out;
    },
    pickFilter: async (file, current, done) => {     // the before/after picker for ONE photo (New post / Edit); starts at its own filter
      localStorage.setItem(FKEY("item"), JSON.stringify(current || { id: "none", strength: 0.5 }));   // new filters start at 50% strength
      let src = null; try { if (file && file.type.startsWith("image/")) src = await createImageBitmap(file); } catch (e) {}
      openFilterSheet("item", src, (cur) => { localStorage.removeItem(FKEY("item")); done(cur.id === "none" ? null : { id: cur.id, strength: cur.strength }); });
    },
    planFilter: () => (getFilter("plan").id !== "none" ? getFilter("plan") : null), planFilterName: () => filterLabel(getFilter("plan")),
    pickPlanFilter: async (file, done) => {          // the same before/after filter picker, saved separately for New post
      let src = null; try { if (file && file.type.startsWith("image/")) src = await createImageBitmap(file); } catch (e) {}
      openFilterSheet("plan", src, done);
    } });
  const com = setupComments(document.getElementById("comments-part"), menu);
  const msg = setupMessages(document.getElementById("page-messages"), menu);
  const auto = setupAuto(document.getElementById("auto-part"), menu);
  const goTab = (t) => { const b = document.querySelector(`.tabs button[data-page="${t}"]`); if (b) b.click(); };
  const dash = setupDashboard(document.getElementById("page-dash"), menu, goTab);
  tabHooks.dash = dash.show;
  const fans = setupFans(document.getElementById("page-fans"), menu);
  tabHooks.fans = fans.show;
  // Comments tab: your comments first, the auto-reply section below
  tabHooks.schedule = sch.show; tabHooks.comments = () => { com.show(); auto.show(); }; tabHooks.messages = msg.show;
  // 11/12/2026: pull down at the top of a screen to refresh it (iPhone app and Android app - both load this page)
  pullToRefresh({ schedule: sch.refresh, comments: () => Promise.all([com.refresh(), auto.refresh()]), messages: msg.refresh, dash: dash.refresh, fans: fans.refresh });
  // opened from a notification: go straight to that tab
  const wantTab = new URLSearchParams(location.search).get("tab");
  if (wantTab) {
    const b = document.querySelector(`.tabs button[data-page="${wantTab === "auto" ? "comments" : wantTab}"]`);
    if (b) setTimeout(() => { b.click(); if (wantTab === "auto") setTimeout(() => document.getElementById("auto-reply").scrollIntoView({ behavior: "smooth" }), 600); }, 50);
  }
}).catch((e) => { document.getElementById("loading").textContent = "Failed to load: " + e.message; });
