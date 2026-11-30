// ＋ New post - the Instagram way, step by step:  1 Choose  →  2 Edit (crop, filter)  →  3 Music  →  4 Details  →  5 Schedule
// Everything is added by you. Automatic: hidden AI tags + known logos removed (@avikaslife tag where a logo was).
// What Instagram lets an app do (Meta docs, 29/11/2026): songs only on Reels, tags, collaborators (3), poll OR comment
// prompt, alt text per photo, reel cover / show in feed / trial reel. Photos + a song = a photo Reel (slideshow).
// The same screens are used to edit a post that is still waiting (open with `existing`).

const STEPS = ["Choose", "Edit", "Music", "Details", "Schedule"];
const CROPS = { orig: "Original", "1:1": "Square 1:1", "4:5": "Portrait 4:5", "9:16": "Full 9:16" };
const MOODS = [["Suggested", ""], ["Trending", "*"], ["Romantic", "love"], ["Travel", "travel"], ["Happy", "happy"], ["Chill", "chill"], ["Bollywood", "bollywood"], ["Party", "party"]];

export function openComposer(D, { existing = null, day = null, onDone = () => {} } = {}) {
  const { api, profiles, esc, checkPost, LIMITS, prepare, fmtDT, captions, mediaUrl, tools } = D;
  const who = profiles.current();
  if (!who) return alert("Add your Instagram profile first.");
  // ---------------------------------------------------------------- state
  const S = {
    step: 0, mode: "post", items: [], slideshow: false, secs: 3, audio: null, audioVol: 100, videoVol: 100,
    caption: "", first: "", alsoStory: true, collabs: [], addon: "none", poll: ["", "", "", ""], pollExt: false,
    shareToFeed: true, trial: false, cover: null, coverFrom: "first", when: null, busy: false, reel: null,
  };
  const next730 = () => { const d = new Date(); d.setHours(7, 30, 0, 0); if (d < Date.now() + 10 * 6e4) d.setDate(d.getDate() + 1); return d; };
  S.when = next730();
  if (day) { const d = new Date(day); d.setHours(7, 30, 0, 0); if (d > Date.now() + 5 * 6e4) S.when = d; }
  if (existing) {
    const p = existing;
    S.mode = p.type === "story" ? "story" : p.type === "reel" ? "reel" : "post";
    S.caption = p.caption || ""; S.first = p.firstComment || ""; S.alsoStory = !!p.alsoStory; S.collabs = [...(p.collaborators || [])];
    S.addon = p.poll ? "poll" : p.prompt ? "prompt" : "none"; if (p.poll) { S.poll = [...p.poll.options, "", "", "", ""].slice(0, 4); S.pollExt = !!p.poll.extended; }
    S.audio = p.audio || null; if (p.audio) { S.audioVol = p.audio.audioVolume || 100; S.videoVol = p.audio.videoVolume || 100; }
    S.shareToFeed = p.shareToFeed !== false; S.trial = !!p.trial; S.when = new Date(p.publishAt);
    if (p.cover) S.coverServer = p.cover;
    S.items = p.media.map((m, i) => { const look = m.look || { filter: null, crop: "orig" };
      return { server: m, kind: m.kind, url: mediaUrl(m), alt: (p.altTexts ? p.altTexts[i] : i === 0 ? p.altText : "") || "", tags: (p.tags && p.tags[i]) || [],
        filter: look.filter || null, crop: look.crop || "orig", look0: JSON.stringify({ f: look.filter || null, c: look.crop || "orig" }), loading: true }; });
  }

  // ---------------------------------------------------------------- layout
  const el = document.createElement("div"); el.className = "composer";
  el.innerHTML = `<div class="cmp-top"><button class="cmp-back" aria-label="Back">✕</button><b class="cmp-title"></b><button class="cmp-next">Next</button></div>
    <div class="cmp-steps">${STEPS.map((s, i) => `<span data-i="${i}">${s}</span>`).join("")}</div>
    <div class="cmp-body"></div><div class="cmp-status"></div>
    <input type="file" class="cmp-pick" multiple accept="image/*,video/*" hidden><input type="file" class="cmp-cover" accept="image/*" hidden>`;
  document.body.appendChild(el); document.body.classList.add("cmp-open");
  const $ = (q) => el.querySelector(q), body = $(".cmp-body");
  const st = (t) => ($(".cmp-status").textContent = t || "");
  const audioEl = new Audio(); audioEl.preload = "none";
  const close = () => { audioEl.pause(); el.remove(); document.body.classList.remove("cmp-open"); for (const it of S.items) { if (it.url && !it.server) URL.revokeObjectURL(it.url); } };

  // ---------------------------------------------------------------- what kind of post this becomes
  const photos = () => S.items.filter((it) => it.kind === "image"), videos = () => S.items.filter((it) => it.kind === "video");
  const usesSlideshow = () => (S.mode === "reel" && S.items.length && !videos().length) || (S.mode === "post" && S.slideshow && S.items.length && !videos().length);
  const type = () => {
    if (S.mode === "story") return "story";
    if (usesSlideshow()) return "reel";
    if (S.mode === "reel") return "reel";
    if (S.items.length > 1) return "carousel";
    return S.items[0] && S.items[0].kind === "video" ? "reel" : "image";
  };
  const typeName = (t = type()) => ({ image: "Photo post", carousel: `Carousel (${S.items.length})`, reel: usesSlideshow() ? "Photo Reel with music" : "Reel", story: "Story" }[t]);
  const shapeErrors = () => {
    const n = S.items.length, e = [];
    if (!n) return ["Choose at least one photo or video."];
    if (S.items.some((it) => it.loading)) e.push("Wait for the photos to finish cleaning.");
    if (S.items.some((it) => it.report && it.report.left.length)) e.push("A photo still has AI tags - remove it and add it again.");
    if (S.mode === "story" && n > 1) e.push("A story has 1 photo or video.");
    if (S.mode === "reel" && videos().length && n > 1) e.push("A reel has 1 video (or only photos for a photo Reel).");
    if (S.mode === "post" && n > 10) e.push("A carousel can have up to 10 photos/videos.");
    if (usesSlideshow() && n * S.secs < 3) e.push("A reel must be at least 3 seconds - add photos or show each longer.");
    if (usesSlideshow() && n > 20) e.push("A photo Reel can have up to 20 photos.");
    return e;
  };
  const needAlt = (it) => it.kind === "image" && (type() === "image" || type() === "carousel");
  const fullCheck = () => {
    const t = type(), car = t === "carousel", e = [...shapeErrors()];
    const r = checkPost({ type: t, caption: S.caption, firstComment: S.first, altText: S.items[0] ? S.items[0].alt : "", hasPhoto: S.items.some((it) => it.kind === "image") && t !== "reel",
      kinds: car ? S.items.map((it) => it.kind) : null, altTexts: car ? S.items.map((it) => it.alt || "") : null });
    e.push(...r.errors);
    if (S.addon === "poll") { const o = S.poll.map((x) => x.trim()).filter(Boolean); if (o.length < 2) e.push("A poll needs at least 2 options."); if (o.some((x) => [...x].length > 25)) e.push("Poll options can be at most 25 characters."); }
    if (S.addon !== "none" && !S.caption.trim()) e.push(`A ${S.addon === "poll" ? "poll" : "comment prompt"} needs a caption (it becomes the question).`);
    if (isNaN(S.when) || S.when < Date.now() - 60e3) e.push("Pick a schedule time in the future.");
    return { errors: [...new Set(e)], counts: r.counts };
  };

  // ---------------------------------------------------------------- photos: clean + filter, then crop
  async function process(it, label) {
    it.loading = true; draw();
    try {
      if (!it.src && it.server) { const b = await (await fetch(it.url)).blob(); it.src = new File([b], `x.${it.server.ext}`, { type: it.kind === "video" ? "video/mp4" : "image/jpeg" }); }
      let out;
      const same = it.server && JSON.stringify({ f: it.filter || null, c: it.crop }) === it.look0;
      if (same) out = it.src;                                                           // unchanged since it was scheduled
      else if (it.kind === "image") {
        if (!it.base) {
          if (it.server && it.server.source) { const b = await (await fetch(mediaUrl(it.server.source))).blob(); it.base = new File([b], "base.jpg", { type: "image/jpeg" }); it.baseServer = it.server.source; }
          else if (it.server) { it.base = it.src; it.baseServer = null; }              // older post: the scheduled photo is the starting point
          else { it.base = await tools.autoClean(it.src, (w) => st(`${label}: ${w}`), null); it.report = it.base.report || null; }
        }
        st(`${label}: applying`);
        out = it.filter ? await tools.filterImage(it.base, it.filter) : it.base;
        if (it.crop !== "orig") out = await crop(out, it.crop);
      } else {
        out = await tools.autoClean(it.src, (w) => st(`${label}: ${w}`), it.filter);
        it.report = out.report || null;
      }
      if (it.url && !it.server) URL.revokeObjectURL(it.url);
      it.out = out; it.prep = await prepare(out); it.url = URL.createObjectURL(out); it.dirty = !(it.server && out === it.src);
      if (!it.srcUrl) it.srcUrl = URL.createObjectURL(it.src);
    } catch (e) { alert(`${label}: ${e.message}`); }
    it.loading = false; st(""); S.reel = null; draw();
  }
  async function crop(file, ratio) {
    const [a, b] = ratio.split(":").map(Number), bmp = await createImageBitmap(file);
    let w = bmp.width, h = Math.round(w * b / a); if (h > bmp.height) { h = bmp.height; w = Math.round(h * a / b); }
    const c = new OffscreenCanvas(w, h); c.getContext("2d").drawImage(bmp, (bmp.width - w) / 2, (bmp.height - h) / 2, w, h, 0, 0, w, h);
    const out = new File([await c.convertToBlob({ type: "image/jpeg", quality: 0.96 })], file.name, { type: "image/jpeg" }); out.report = file.report; return out;
  }
  async function addFiles(files) {
    const room = (S.mode === "story" ? 1 : usesSlideshow() || S.mode === "reel" ? 20 : 10) - S.items.length;
    if (files.length > room) alert(`Only ${Math.max(0, room)} more can be added here.`);
    // Android only lets the app read picked files for a short time -> copy them right away
    const copies = await Promise.all(files.slice(0, Math.max(0, room)).map(async (f) => new File([await f.arrayBuffer()], f.name, { type: f.type })));
    const add = copies.map((f) => ({ src: f, kind: f.type.startsWith("video/") || /\.(mp4|mov|m4v)$/i.test(f.name) ? "video" : "image", alt: "", tags: [], filter: null, crop: S.mode === "story" ? "orig" : "orig", loading: true }));
    S.items.push(...add); draw();
    for (let i = 0; i < add.length; i++) await process(add[i], `Cleaning ${i + 1}/${add.length}`);
  }
  $(".cmp-pick").onchange = () => { const f = [...$(".cmp-pick").files]; $(".cmp-pick").value = ""; addFiles(f); };
  $(".cmp-cover").onchange = async () => {
    const f = $(".cmp-cover").files[0]; $(".cmp-cover").value = ""; if (!f) return;
    const c = await tools.autoClean(new File([await f.arrayBuffer()], f.name, { type: f.type }), () => {}, null);
    S.cover = { prep: await prepare(c), url: URL.createObjectURL(c) }; S.coverFrom = "own"; draw();
  };

  // ---------------------------------------------------------------- photo Reel (slideshow) is made when needed
  async function ensureReel() {
    if (!usesSlideshow()) return null;
    const key = S.items.map((it) => it.url).join("|") + "|" + S.secs;
    if (S.reel && S.reel.key === key) return S.reel;
    S.busy = true; draw();
    try {
      const f = await tools.makeSlideshow(S.items.map((it) => it.prep.blob), S.secs, (p) => st(`Making your photo Reel... ${Math.round(p * 100)}%`));
      S.reel = { key, prep: await prepare(f), url: URL.createObjectURL(f) };
    } catch (e) { S.busy = false; st("Could not make the photo Reel: " + e.message); draw(); throw e; }
    S.busy = false; st("");
    return S.reel;
  }

  // ---------------------------------------------------------------- songs
  let songs = { tab: 0, list: [], q: "", loading: false, err: "" };
  async function loadSongs(q) {
    songs.loading = true; songs.err = ""; drawBody();
    try {
      if (q === "") {                         // Suggested: songs that match the look of your first photo + trending
        const mood = await photoMood();
        const [a, b] = await Promise.all([api("GET", `/api/audio?q=${encodeURIComponent(mood)}&${profiles.q()}`).catch(() => ({ data: [] })), api("GET", `/api/audio?${profiles.q()}`)]);
        const seen = new Set(); songs.list = [...a.data, ...b.data].filter((x) => !seen.has(x.id) && seen.add(x.id)); songs.mood = mood;
      } else songs.list = (await api("GET", `/api/audio?${q === "*" ? "" : `q=${encodeURIComponent(q)}&`}${profiles.q()}`)).data;
    } catch (e) { songs.err = e.message; songs.list = []; }
    songs.loading = false; drawBody();
  }
  async function photoMood() {               // simple on-phone look check: warm / cool / dark / green
    const it = S.items.find((x) => x.kind === "image" && x.prep); if (!it) return "happy";
    const b = await createImageBitmap(it.prep.blob), c = new OffscreenCanvas(24, 24), g = c.getContext("2d"); g.drawImage(b, 0, 0, 24, 24);
    const d = g.getImageData(0, 0, 24, 24).data; let r = 0, gr = 0, bl = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i + 1]; bl += d[i + 2]; }
    const n = d.length / 4, R = r / n, G = gr / n, B = bl / n, L = (R + G + B) / 3;
    return L < 70 ? "night" : G > R && G > B ? "nature" : B > R + 10 ? "travel" : R > B + 25 ? "summer" : "chill";
  }
  const playSong = (s) => {
    if (!s.preview) return alert("No preview for this song.");
    if (songs.playing === s.id) { audioEl.pause(); songs.playing = null; return drawBody(); }
    audioEl.src = s.preview; audioEl.volume = 1; audioEl.play().catch(() => {}); songs.playing = s.id; audioEl.onended = () => { songs.playing = null; drawBody(); }; drawBody();
  };

  // ---------------------------------------------------------------- drawing
  let editSel = 0, tagSel = 0;
  function draw() {
    $(".cmp-title").textContent = existing ? `Edit ${typeName().toLowerCase()}` : S.step === 3 ? `New ${type() === "story" ? "story" : type() === "reel" ? "reel" : "post"}` : STEPS[S.step];
    el.querySelectorAll(".cmp-steps span").forEach((s, i) => { s.classList.toggle("on", i === S.step); s.classList.toggle("done", i < S.step); });
    $(".cmp-back").textContent = S.step === 0 ? "✕" : "←";
    $(".cmp-next").textContent = S.step === 4 ? (existing ? "Save" : "Schedule") : "Next";
    $(".cmp-next").disabled = S.busy || (S.step === 0 && (!S.items.length || shapeErrors().length > 0)) || (S.step === 4 && fullCheck().errors.length > 0);
    drawBody();
  }
  function drawBody() {
    const t = type();
    if (S.step === 0) {                       // ---- 1. choose
      body.innerHTML = `<div class="hint cmp-msg">You add everything yourself. Hidden AI tags & logos are removed automatically.</div>
        <div class="cmp-grid">${S.items.map((it, i) => `<div class="cmp-cell" data-i="${i}">${thumb(it)}<span class="cmp-n">${i + 1}</span>${i === 0 && S.items.length > 1 && t === "carousel" ? `<span class="cover">COVER</span>` : ""}
            ${it.loading ? `<span class="cmp-busy">cleaning…</span>` : ""}<button class="cmp-x" data-i="${i}">×</button>
            ${S.items.length > 1 ? `<div class="cmp-mv"><button class="mvl" data-i="${i}"${i ? "" : " disabled"}>‹</button><button class="mvr" data-i="${i}"${i < S.items.length - 1 ? "" : " disabled"}>›</button></div>` : ""}</div>`).join("")}
          <button class="cmp-add">＋<small>${S.items.length ? "Add more" : "Choose photos / videos"}</small></button></div>
        ${D.getCleaned && D.getCleaned().length ? `<button class="btn small fromclean" style="margin-top:8px">+ From Tag Remover results (${D.getCleaned().length})</button>` : ""}
        ${S.items.length ? `<div class="hint" style="margin:6px 2px">This will be a <b>${esc(typeName())}</b>.${t === "carousel" ? " The first one is the cover - use ‹ › to change the order." : ""}</div>` : ""}
        ${S.items.length ? `<div class="cmp-checks">${S.items.map((it, i) => checkLine(it, i)).join("")}</div>` : ""}
        <div class="verr">${S.items.length ? shapeErrors().map((e) => `<li>${esc(e)}</li>`).join("") : ""}</div>
        <div class="cmp-modes">${["post", "reel", "story"].map((m) => `<button data-m="${m}" class="${S.mode === m ? "on" : ""}">${m.toUpperCase()}</button>`).join("")}</div>`;
      body.querySelector(".cmp-add").onclick = () => $(".cmp-pick").click();
      const fcl = body.querySelector(".fromclean"); if (fcl) fcl.onclick = () => addFiles(D.getCleaned());
      body.querySelectorAll(".cmp-x").forEach((b) => (b.onclick = () => { S.items.splice(+b.dataset.i, 1); S.reel = null; draw(); }));
      body.querySelectorAll(".mvl").forEach((b) => (b.onclick = () => { const i = +b.dataset.i; [S.items[i - 1], S.items[i]] = [S.items[i], S.items[i - 1]]; S.reel = null; draw(); }));
      body.querySelectorAll(".mvr").forEach((b) => (b.onclick = () => { const i = +b.dataset.i; [S.items[i + 1], S.items[i]] = [S.items[i], S.items[i + 1]]; S.reel = null; draw(); }));
      body.querySelectorAll(".cmp-modes button").forEach((b) => (b.onclick = () => { S.mode = b.dataset.m; S.reel = null; draw(); }));
      return;
    }
    if (S.step === 1) {                       // ---- 2. edit: crop + filter per photo
      editSel = Math.min(editSel, S.items.length - 1);
      const it = S.items[editSel];
      body.innerHTML = `<div class="cmp-stage">${it.kind === "video" ? `<video src="${it.url}" controls playsinline muted></video>` : `<img src="${it.url}" alt="">`}${it.loading ? `<span class="cmp-busy big">working…</span>` : ""}</div>
        <div class="row" style="justify-content:center;margin:6px 0">${it.srcUrl && it.kind === "image" ? `<button class="btn small hold">Hold: original</button>` : ""}</div>
        ${S.items.length > 1 ? `<div class="cmp-strip">${S.items.map((x, i) => `<button class="cmp-sth${i === editSel ? " on" : ""}" data-i="${i}">${thumb(x)}</button>`).join("")}</div>` : ""}
        <div class="cmp-sec"><b>Filter</b><div class="row"><button class="btn fbtn">🎨 ${esc(it.filter ? tools.filterLabel(it.filter) : "Original (no filter)")}</button>
          ${S.items.length > 1 ? `<button class="btn small fall">Use for all</button>` : ""}</div></div>
        ${it.kind === "image" ? `<div class="cmp-sec"><b>Crop</b><div class="cmp-chips">${Object.entries(CROPS).filter(([k]) => S.mode === "story" || usesSlideshow() || S.mode === "reel" ? k !== "4:5" : k !== "9:16").map(([k, v]) => `<button data-c="${k}" class="${it.crop === k ? "on" : ""}">${v}</button>`).join("")}</div>
          ${it.prep && it.prep.warn && t !== "story" && t !== "reel" && it.crop === "orig" ? `<div class="hint" style="color:var(--warn)">${esc(it.prep.warn)} Try 4:5 or 1:1.</div>` : ""}</div>` : `<div class="hint">Videos can't be cropped here.</div>`}
        ${checkLine(it, editSel)}`;
      body.querySelectorAll(".cmp-sth").forEach((b) => (b.onclick = () => { editSel = +b.dataset.i; drawBody(); }));
      body.querySelector(".fbtn").onclick = () => tools.pickFilter(it.src || it.prep.blob, it.filter, async (f) => { if (JSON.stringify(f) === JSON.stringify(it.filter)) return; it.filter = f; await process(it, "Filter"); });
      const fa = body.querySelector(".fall"); if (fa) fa.onclick = async () => { for (const [i, x] of S.items.entries()) if (x !== it && JSON.stringify(x.filter) !== JSON.stringify(it.filter)) { x.filter = it.filter ? { ...it.filter } : null; await process(x, `Filter ${i + 1}/${S.items.length}`); } };
      body.querySelectorAll(".cmp-chips button").forEach((b) => (b.onclick = async () => { if (it.crop === b.dataset.c) return; it.crop = b.dataset.c; await process(it, "Crop"); }));
      const h = body.querySelector(".hold");
      if (h) { const img = body.querySelector(".cmp-stage img"); const on = (e) => { e.preventDefault(); img.src = it.srcUrl; h.textContent = "Original"; }, off = () => { img.src = it.url; h.textContent = "Hold: original"; };
        h.onpointerdown = on; h.onpointerup = off; h.onpointerleave = off; h.oncontextmenu = (e) => e.preventDefault(); }
      return;
    }
    if (S.step === 2) {                       // ---- 3. music
      const canSong = t === "reel" || (S.mode === "post" && !videos().length);
      body.innerHTML = `${S.mode === "post" && !videos().length ? `<label class="cmp-toggle"><span><b>Turn into a Reel with music</b><br><small class="hint">Instagram only lets apps add songs to Reels. Your photos become a short photo Reel with the song.</small></span><input type="checkbox" class="ss"${S.slideshow ? " checked" : ""}></label>` : ""}
        ${t === "story" ? `<div class="hint cmp-msg">Instagram doesn't let apps add music to Stories. Tap Next to continue.</div>` : ""}
        ${S.mode === "post" && videos().length ? `<div class="hint cmp-msg">${t === "reel" ? "" : "Instagram doesn't let apps add music to carousels. "}${t === "reel" ? "" : "Tap Next to continue."}</div>` : ""}
        ${(t === "reel") ? `
          ${usesSlideshow() ? `<div class="cmp-sec"><b>Each photo shows for</b><div class="cmp-chips secs">${[2, 3, 4, 5].map((n) => `<button data-s="${n}" class="${S.secs === n ? "on" : ""}">${n} s</button>`).join("")}</div><div class="hint">Reel length: ${S.items.length * S.secs} seconds</div></div>` : ""}
          ${S.audio ? `<div class="cmp-song on"><span class="cmp-note">♪</span><span style="flex:1;min-width:0"><b>${esc(S.audio.title)}</b><br><small class="hint">${esc(S.audio.artist)}</small></span><button class="btn small sx">Remove</button></div>
            <div class="cmp-sec"><label class="hint">Song volume ${S.audioVol}%<input type="range" min="1" max="100" value="${S.audioVol}" class="vol-a"></label>
            ${usesSlideshow() ? "" : `<label class="hint">Video's own sound ${S.videoVol}%<input type="range" min="1" max="100" value="${S.videoVol}" class="vol-v"></label>`}</div>` : ""}
          <div class="cmp-tabs">${MOODS.map(([n], i) => `<button data-t="${i}" class="${songs.tab === i ? "on" : ""}">${n}</button>`).join("")}</div>
          <div class="row"><input class="inp sq" placeholder="Search songs or artists" value="${esc(songs.q)}" style="flex:1;margin:0"><button class="btn small sgo">Search</button></div>
          ${songs.tab === 0 && songs.mood ? `<div class="hint">Picked for the look of your photo (“${esc(songs.mood)}”) + trending now</div>` : ""}
          <div class="cmp-songs">${songs.loading ? `<div class="hint">Loading songs…</div>` : songs.err ? `<div class="hint" style="color:var(--bad)">${esc(songs.err)}</div>` : songs.list.length ? songs.list.map((s, i) => `<div class="cmp-song${S.audio && S.audio.id === s.id ? " on" : ""}" data-i="${i}">
              <button class="cmp-play">${songs.playing === s.id ? "❚❚" : "▶"}</button><span style="flex:1;min-width:0"><b>${esc(s.title)}</b><br><small class="hint">${esc(s.artist)}${s.duration ? ` · ${Math.floor(s.duration / 60000)}:${String(Math.round(s.duration / 1000) % 60).padStart(2, "0")}` : ""}</small></span>
              <button class="btn small ${S.audio && S.audio.id === s.id ? "primary" : ""} cmp-use">${S.audio && S.audio.id === s.id ? "✓ Added" : "Use"}</button></div>`).join("") : `<div class="hint">No songs found.</div>`}</div>
          <div class="hint">Only songs Instagram allows for apps are shown - the list can be a bit shorter than in the Instagram app.</div>` : canSong ? `<div class="hint cmp-msg">No music: this stays a ${esc(typeName().toLowerCase())}. Switch on “Turn into a Reel with music” to add a song.</div>` : ""}`;
      const ss = body.querySelector(".ss"); if (ss) ss.onchange = () => { S.slideshow = ss.checked; S.reel = null; if (S.slideshow && !songs.list.length) loadSongs(MOODS[songs.tab][1]); draw(); };
      body.querySelectorAll(".secs button").forEach((b) => (b.onclick = () => { S.secs = +b.dataset.s; S.reel = null; drawBody(); }));
      const sx = body.querySelector(".sx"); if (sx) sx.onclick = () => { S.audio = null; drawBody(); };
      const va = body.querySelector(".vol-a"); if (va) va.onchange = () => { S.audioVol = +va.value; drawBody(); };
      const vv = body.querySelector(".vol-v"); if (vv) vv.onchange = () => { S.videoVol = +vv.value; drawBody(); };
      body.querySelectorAll(".cmp-tabs button").forEach((b) => (b.onclick = () => { songs.tab = +b.dataset.t; songs.q = ""; loadSongs(MOODS[songs.tab][1]); }));
      const go = () => { songs.q = body.querySelector(".sq").value.trim(); if (songs.q) { songs.tab = -1; loadSongs(songs.q); } };
      const sg = body.querySelector(".sgo"); if (sg) { sg.onclick = go; body.querySelector(".sq").onkeydown = (e) => { if (e.key === "Enter") go(); }; }
      body.querySelectorAll(".cmp-songs .cmp-song").forEach((row) => {
        const s = songs.list[+row.dataset.i];
        row.querySelector(".cmp-play").onclick = () => playSong(s);
        row.querySelector(".cmp-use").onclick = () => { S.audio = S.audio && S.audio.id === s.id ? null : { id: s.id, title: s.title, artist: s.artist }; drawBody(); };
      });
      return;
    }
    if (S.step === 3) {                       // ---- 4. details (Instagram's "New post" screen)
      const r = fullCheck(), c = r.counts, over = (n, m) => (n > m ? ` class="over"` : "");
      const feed = t !== "story";
      body.innerHTML = `<div class="cmp-head">${S.reel && usesSlideshow() ? `<video src="${S.reel.url}" muted playsinline></video>` : thumb(S.items[0])}
          ${feed ? `<textarea class="inp cap" rows="5" placeholder="Write a caption... #hashtags">${esc(S.caption)}</textarea>` : `<div class="hint" style="flex:1">Stories have no caption.</div>`}</div>
        ${feed ? `<div class="hint"><span${over(c.caption, LIMITS.caption)}>${c.caption}/${LIMITS.caption}</span> · <span${over(c.hashtags, LIMITS.hashtags)}>${c.hashtags}/${LIMITS.hashtags} #</span> · <span${over(c.mentions, LIMITS.mentions)}>${c.mentions}/${LIMITS.mentions} @</span>
          <select class="inp saved" style="width:auto;display:inline-block;margin:0 0 0 6px;padding:4px 6px"><option value="">Saved captions…</option>${captions.list().map((x, i) => `<option value="${i}">${esc(x.slice(0, 40))}</option>`).join("")}</select>
          <button class="btn small savecap">Save caption</button></div>` : ""}
        ${feed ? `<div class="cmp-sec"><b>Add a poll or a question</b><div class="cmp-chips addon">${[["none", "None"], ["poll", "📊 Poll"], ["prompt", "💬 Comment prompt"]].map(([k, v]) => `<button data-a="${k}" class="${S.addon === k ? "on" : ""}">${v}</button>`).join("")}</div>
          ${S.addon === "poll" ? `<div class="hint">Your caption is the question. 2 to 4 options, 25 characters each.</div>${S.poll.map((o, i) => `<input class="inp popt" data-i="${i}" maxlength="25" placeholder="Option ${i + 1}${i < 2 ? "" : " (optional)"}" value="${esc(o)}">`).join("")}
            <label class="hint" style="display:flex;gap:8px;align-items:center">Keep the poll open (otherwise 3 days) <input type="checkbox" class="pext"${S.pollExt ? " checked" : ""}></label>` : ""}
          ${S.addon === "prompt" ? `<div class="hint">Your caption becomes a question people answer in the comments.</div>` : ""}</div>` : ""}
        <div class="cmp-sec"><b>Tag people</b><div class="cmp-strip">${S.items.map((x, i) => `<button class="cmp-sth${i === tagSel ? " on" : ""}" data-i="${i}">${thumb(x)}${x.tags.length ? `<span class="cmp-tn">${x.tags.length}</span>` : ""}</button>`).join("")}</div>
          ${(() => { const it = S.items[tagSel] || S.items[0]; return it.kind === "image" && t !== "reel" ? `<div class="cmp-tagimg"><img src="${it.url}" alt="">${it.tags.map((g, k) => `<span class="cmp-tag" style="left:${g.x * 100}%;top:${g.y * 100}%">@${esc(g.username)}<button data-k="${k}">×</button></span>`).join("")}</div><div class="hint">Tap the photo where the person is.</div>`
            : `<div class="row">${it.tags.map((g, k) => `<span class="chip tchip">@${esc(g.username)} <button data-k="${k}">×</button></span>`).join("")}<button class="btn small tadd">+ Tag someone</button></div>`; })()}</div>
        ${feed ? `<div class="cmp-sec"><b>Collaborators</b> <span class="hint">(up to 3 - the post shows on their profile too, once they accept)</span>
          <div class="row">${S.collabs.map((u, k) => `<span class="chip cchip">@${esc(u)} <button data-k="${k}">×</button></span>`).join("")}${S.collabs.length < 3 ? `<button class="btn small cadd">+ Invite collaborator</button>` : ""}</div></div>` : ""}
        ${needAltAny() ? `<div class="cmp-sec"><b>Alt text</b> <span class="hint">(required - describe each photo)</span>${S.items.map((it, i) => needAlt(it) ? `<div class="pkalt">${thumb(it)}<div style="flex:1;min-width:0"><textarea class="inp alt" data-i="${i}" rows="2" placeholder="${i + 1}. Describe this photo">${esc(it.alt)}</textarea><div class="hint">${[...it.alt.trim()].length}/${LIMITS.alt}</div></div></div>` : "").join("")}</div>` : ""}
        ${feed ? `<div class="cmp-sec"><b>First comment</b> <span class="hint">(optional - e.g. hashtags; posted right after, pin it in Instagram)</span><textarea class="inp fc" rows="2">${esc(S.first)}</textarea>
          <button class="btn small mvtags">Move #hashtags from caption</button></div>
          <label class="cmp-toggle"><span>Also share to your Story${t === "reel" && S.audio ? `<br><small class="hint">The Story copy has no song - apps can't add music to Stories.</small>` : ""}</span><input type="checkbox" class="story"${S.alsoStory ? " checked" : ""}></label>` : ""}
        ${t === "reel" ? `<div class="cmp-sec"><b>Reel settings</b>
          <label class="cmp-toggle"><span>Also show in Feed / profile grid</span><input type="checkbox" class="feed"${S.shareToFeed ? " checked" : ""}></label>
          <label class="cmp-toggle"><span>Trial reel<br><small class="hint">Shown to non-followers first; shared with followers automatically if it does well.</small></span><input type="checkbox" class="trial"${S.trial ? " checked" : ""}></label>
          <div class="row" style="align-items:center"><span class="hint" style="flex:1">Cover: ${S.coverFrom === "own" || S.coverServer ? "your own image" : "first frame"}</span>${S.cover ? `<img src="${S.cover.url}" class="cmp-cv" alt="">` : ""}<button class="btn small cvpick">Choose cover</button>${S.cover || S.coverServer ? `<button class="btn small cvx">Use first frame</button>` : ""}</div></div>` : ""}
        <div class="verr">${r.errors.filter((e) => !/schedule time/.test(e)).map((e) => `<li>${esc(e)}</li>`).join("")}</div>`;
      const cap = body.querySelector(".cap"); if (cap) cap.addEventListener("input", () => { S.caption = cap.value; refreshCounts(); });
      const sv = body.querySelector(".saved"); if (sv) sv.onchange = () => { const x = captions.list()[sv.value]; if (x) { S.caption = S.caption ? S.caption + "\n" + x : x; drawBody(); } };
      const sc = body.querySelector(".savecap"); if (sc) sc.onclick = () => { if (S.caption.trim()) { captions.add(S.caption.trim()); drawBody(); } };
      body.querySelectorAll(".addon button").forEach((b) => (b.onclick = () => { S.addon = b.dataset.a; drawBody(); }));
      body.querySelectorAll(".popt").forEach((x) => x.addEventListener("input", () => { S.poll[+x.dataset.i] = x.value; refreshCounts(); }));
      const pe = body.querySelector(".pext"); if (pe) pe.onchange = () => (S.pollExt = pe.checked);
      body.querySelectorAll(".cmp-strip .cmp-sth").forEach((b) => (b.onclick = () => { tagSel = +b.dataset.i; drawBody(); }));
      const tagIt = S.items[tagSel] || S.items[0];
      const ask = () => { const u = prompt("Instagram username to tag:"); return u ? u.trim().replace(/^@/, "") : null; };
      const valid = (u) => /^[A-Za-z0-9._]{1,30}$/.test(u) || (alert("That's not a valid Instagram username."), false);
      const ti = body.querySelector(".cmp-tagimg img");
      if (ti) ti.onclick = (e) => { const rc = ti.getBoundingClientRect(), u = ask(); if (!u || !valid(u)) return; if (tagIt.tags.length >= 20) return alert("Instagram allows 20 tags per photo.");
        tagIt.tags.push({ username: u, x: Math.round(((e.clientX - rc.left) / rc.width) * 1000) / 1000, y: Math.round(((e.clientY - rc.top) / rc.height) * 1000) / 1000 }); S.dirtyMeta = true; drawBody(); };
      const ta = body.querySelector(".tadd"); if (ta) ta.onclick = () => { const u = ask(); if (u && valid(u)) { tagIt.tags.push({ username: u, x: 0.5, y: 0.5 }); drawBody(); } };
      body.querySelectorAll(".cmp-tag button, .tchip button").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); tagIt.tags.splice(+b.dataset.k, 1); drawBody(); }));
      body.querySelectorAll(".cchip button").forEach((b) => (b.onclick = () => { S.collabs.splice(+b.dataset.k, 1); drawBody(); }));
      const ca = body.querySelector(".cadd"); if (ca) ca.onclick = () => { const u = ask(); if (u && valid(u) && !S.collabs.includes(u)) { S.collabs.push(u); drawBody(); } };
      body.querySelectorAll(".alt").forEach((x) => x.addEventListener("input", () => { S.items[+x.dataset.i].alt = x.value; x.nextElementSibling.textContent = `${[...x.value.trim()].length}/${LIMITS.alt}`; refreshCounts(); }));
      const fc = body.querySelector(".fc"); if (fc) fc.addEventListener("input", () => { S.first = fc.value; refreshCounts(); });
      const mv = body.querySelector(".mvtags"); if (mv) mv.onclick = () => { const tags = S.caption.match(/#[^\s#]+/g) || []; if (!tags.length) return; S.caption = S.caption.replace(/(^|\s)#[^\s#]+/g, "").replace(/[ \t]+\n/g, "\n").trim(); S.first = [S.first, tags.join(" ")].filter(Boolean).join(" "); drawBody(); };
      const so = body.querySelector(".story"); if (so) so.onchange = () => (S.alsoStory = so.checked);
      const fd = body.querySelector(".feed"); if (fd) fd.onchange = () => (S.shareToFeed = fd.checked);
      const tr = body.querySelector(".trial"); if (tr) tr.onchange = () => (S.trial = tr.checked);
      const cv = body.querySelector(".cvpick"); if (cv) cv.onclick = () => $(".cmp-cover").click();
      const cx = body.querySelector(".cvx"); if (cx) cx.onclick = () => { S.cover = null; S.coverServer = null; S.coverFrom = "first"; drawBody(); };
      return;
    }
    // ---- 5. schedule + preview
    const r = fullCheck(), media = usesSlideshow() ? (S.reel ? [{ url: S.reel.url, kind: "video" }] : []) : S.items;
    body.innerHTML = `<div class="cmp-sec"><b>Schedule time</b><input class="inp when" type="datetime-local" value="${local(S.when)}"><div class="hint whenx">${isNaN(S.when) ? "" : `Posts on ${S.when.toLocaleDateString("en-GB", { weekday: "long" })}, ${fmtDT(S.when)}`}</div></div>
      <div class="cmp-sec"><b>Preview</b> <span class="hint">- exactly what will be posted</span>
        <div class="pvwrap">${media.map((it, i) => `<div class="pvitem">${it.kind === "video" ? `<video src="${it.url}" ${usesSlideshow() || type() === "reel" ? "" : "controls"} playsinline muted loop></video>` : `<img src="${it.url}" alt="">`}${media.length > 1 ? `<span class="pvn">${i + 1}/${media.length}${i === 0 ? " · COVER" : ""}</span>` : ""}</div>`).join("") || `<div class="hint" style="padding:30px">Making your photo Reel…</div>`}</div>
        ${S.audio && type() === "reel" ? `<button class="btn small pvplay">▶ Play with “${esc(S.audio.title)}”</button><div class="hint">Preview with the song's 30-second sample. Instagram mixes the real song in when posting.</div>` : ""}
        <div class="pvcap"><b>@${esc(who.username)}</b> ${type() === "story" ? `<span class="hint">Story</span>` : esc(S.caption) || `<span class="hint">(no caption)</span>`}</div>
        ${S.addon === "poll" ? `<div class="hint">📊 Poll: ${esc(S.poll.filter((x) => x.trim()).join(" / "))}</div>` : S.addon === "prompt" ? `<div class="hint">💬 Comment prompt</div>` : ""}
        ${S.collabs.length ? `<div class="hint">🤝 with ${S.collabs.map((u) => "@" + esc(u)).join(", ")}</div>` : ""}
        ${S.items.some((it) => it.tags.length) ? `<div class="hint">👤 tagged: ${[...new Set(S.items.flatMap((it) => it.tags.map((g) => "@" + g.username)))].map(esc).join(", ")}</div>` : ""}
        ${S.first.trim() && type() !== "story" ? `<div class="hint">First comment: ${esc(S.first)}</div>` : ""}
        <div class="hint">${esc(typeName())}${S.alsoStory && type() !== "story" ? " · also shared as a Story" : ""}${type() === "reel" && S.trial ? " · trial reel" : ""}${type() === "reel" && !S.shareToFeed ? " · Reels tab only" : ""}</div>
        ${S.items.map((it, i) => (it.report ? `<div class="hint">${S.items.length > 1 ? `${i + 1}: ` : ""}${it.report.left.length ? "⚠ still has AI tags" : "✓ no AI tags"} · ${it.report.logos ? "logo replaced by @avikaslife" : "no logo"}</div>` : "")).join("")}</div>
      <div class="verr">${r.errors.map((e) => `<li>${esc(e)}</li>`).join("")}</div>
      ${existing ? "" : `<button class="btn now" style="width:100%">Post now instead</button>`}`;
    const w = body.querySelector(".when");
    const upd = () => { S.when = new Date(w.value); body.querySelector(".whenx").textContent = isNaN(S.when) ? "" : `Posts on ${S.when.toLocaleDateString("en-GB", { weekday: "long" })}, ${fmtDT(S.when)}`; $(".cmp-next").disabled = S.busy || fullCheck().errors.length > 0; body.querySelector(".verr").innerHTML = fullCheck().errors.map((e) => `<li>${esc(e)}</li>`).join(""); };
    w.addEventListener("input", upd); w.addEventListener("change", upd);
    const pp = body.querySelector(".pvplay");
    if (pp) pp.onclick = async () => {
      const v = body.querySelector(".pvitem video"), s = songs.list.find((x) => x.id === S.audio.id) || S.audio;
      if (!audioEl.paused) { audioEl.pause(); if (v) v.pause(); pp.textContent = `▶ Play with “${S.audio.title}”`; return; }
      let url = s.preview; if (!url) { try { const l = (await api("GET", `/api/audio?q=${encodeURIComponent(S.audio.title)}&${profiles.q()}`)).data.find((x) => x.id === S.audio.id); url = l && l.preview; } catch (e) {} }
      if (v) { v.currentTime = 0; v.play().catch(() => {}); }
      if (url) { audioEl.src = url; audioEl.volume = S.audioVol / 100; audioEl.currentTime = 0; audioEl.play().catch(() => {}); }
      pp.textContent = "❚❚ Stop";
    };
    const nw = body.querySelector(".now"); if (nw) nw.onclick = () => submit(true);
    if (usesSlideshow() && !S.reel && !S.busy) ensureReel().then(draw).catch((e) => st("Error: " + e.message));
  }
  const needAltAny = () => S.items.some(needAlt);
  function refreshCounts() { const v = body.querySelector(".verr"); if (v) v.innerHTML = fullCheck().errors.filter((e) => !/schedule time/.test(e)).map((e) => `<li>${esc(e)}</li>`).join(""); }
  const local = (d) => (isNaN(d) ? "" : new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16));
  const thumb = (it) => (!it ? "" : !it.url ? `<div class="cmp-ph"></div>` : it.kind === "video" ? `<video src="${it.url}#t=0.5" muted playsinline preload="metadata"></video>` : `<img src="${it.url}" alt="">`);
  function checkLine(it, i) {
    const r = it.report;
    if (it.loading) return `<div class="hint">${i + 1}: cleaning…</div>`;
    if (!r) return it.server ? `<div class="hint">${i + 1}: ✓ cleaned when it was scheduled</div>` : "";
    return `<div class="ncheck"><span class="tag ${r.left.length ? "bad" : "ok"}">${S.items.length > 1 ? `${i + 1}: ` : ""}${r.left.length ? "⚠ Still has: " + esc(r.left.join(", ")) : "✓ Clean"}</span>
      <span class="hint">🏷 ${r.found.length ? `AI tags removed: ${esc(r.found.join(", "))}` : "no AI tags found"} · 🔍 ${r.logos ? `${r.logos} logo → @avikaslife tag` : "no logo"}${r.filter ? ` · 🎨 ${esc(r.filter)}` : ""}</span></div>`;
  }

  // ---------------------------------------------------------------- navigation
  $(".cmp-back").onclick = () => { if (S.step === 0) { if (!S.items.length || existing || confirm("Discard this post?")) close(); } else { audioEl.pause(); S.step--; draw(); } };
  $(".cmp-next").onclick = async () => {
    if (S.step === 4) return submit(false);
    if (S.step === 0 && shapeErrors().length) return;
    audioEl.pause(); songs.playing = null;
    S.step++;
    if (S.step === 2 && type() === "reel" && !songs.list.length && !songs.loading) loadSongs(MOODS[Math.max(0, songs.tab)][1]);
    if (S.step === 3 && usesSlideshow()) ensureReel().then(() => S.step === 3 && draw()).catch((e) => st("Error: " + e.message));
    draw(); body.scrollTop = 0;
  };

  // ---------------------------------------------------------------- send to the helper
  async function submit(now) {
    const chk = fullCheck(); if (chk.errors.length && !(now && chk.errors.every((e) => /schedule time/.test(e)))) return alert(chk.errors.join("\n"));
    const t = type(), when = now ? new Date() : S.when;
    if (!confirm(existing ? `Save the changes to this ${typeName().toLowerCase()} (posts ${fmtDT(when)})?` : now ? `Post this ${typeName().toLowerCase()} now on @${who.username}?` : `Schedule this ${typeName().toLowerCase()} on @${who.username} for ${fmtDT(when)}?`)) return;
    S.busy = true; draw();
    try {
      const up = async (prep, i, n) => { st(`Uploading ${i}/${n}...`); return api("POST", "/api/media", undefined, { blob: prep.blob, type: prep.type }); };
      let media, tags;
      if (usesSlideshow()) { const rl = await ensureReel(); media = [await up(rl.prep, 1, 1)]; tags = [[...new Set(S.items.flatMap((it) => it.tags.map((g) => g.username)))].map((u) => ({ username: u, x: 0.5, y: 0.5 }))]; }
      else {
        media = [];
        for (const [i, it] of S.items.entries()) {
          if (it.server && !it.dirty) { media.push(it.server); continue; }
          const m = await up(it.prep, i + 1, S.items.length);
          if (it.kind === "image" && it.base && it.base !== it.out && (it.filter || it.crop !== "orig")) {
            m.source = it.baseServer || await up(await prepare(it.base), i + 1, S.items.length);
            m.look = { filter: it.filter || null, crop: it.crop };
          }
          media.push(m);
        }
        tags = S.items.map((it) => it.tags);
      }
      let cover;
      if (t === "reel") cover = S.cover ? await up(S.cover.prep, 1, 1) : S.coverServer && S.coverFrom !== "first" ? S.coverServer : null;
      const b = { type: t, media, caption: t === "story" ? "" : S.caption, firstComment: t === "story" ? "" : S.first, alsoStory: t !== "story" && S.alsoStory,
        altText: t === "image" ? S.items[0].alt : "", altTexts: t === "carousel" ? S.items.map((it) => (it.kind === "image" ? it.alt : "")) : undefined,
        tags, collaborators: t === "story" ? [] : S.collabs, poll: S.addon === "poll" && t !== "story" ? { options: S.poll.map((x) => x.trim()).filter(Boolean), extended: S.pollExt } : null,
        prompt: S.addon === "prompt" && t !== "story", publishAt: now ? undefined : when.toISOString() };
      if (t === "reel") Object.assign(b, { audio: S.audio ? { ...S.audio, audioVolume: S.audioVol, videoVolume: usesSlideshow() ? 100 : S.videoVol } : null, shareToFeed: S.shareToFeed, trial: S.trial, cover, slideshow: usesSlideshow() });
      st("Saving...");
      const out = existing ? await api("PATCH", `/api/posts/${existing.id}`, { ...b, publishAt: when.toISOString() }) : await api("POST", "/api/posts", { ...b, profile: profiles.q().split("=")[1] });
      close(); onDone(out, now);
    } catch (e) { st("Error: " + e.message); S.busy = false; draw(); }
  }

  // ---------------------------------------------------------------- start
  draw();
  if (existing) S.items.forEach((it, i) => { fetch(it.url).then((r) => { if (!r.ok) throw new Error("gone"); return r.blob(); }).then((b) => {
    it.src = new File([b], `x.${it.server.ext}`, { type: it.kind === "video" ? "video/mp4" : "image/jpeg" }); return prepare(it.src); }).then((p) => { it.prep = p; it.srcUrl = it.url; it.loading = false; draw(); })
    .catch(() => { it.loading = false; it.missing = true; st(`Photo ${i + 1} could not be loaded - remove it and add it again.`); draw(); }); });
  else $(".cmp-pick").click();          // straight to your photos, like Instagram (must stay inside the tap)
}
