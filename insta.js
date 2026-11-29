// Instagram features: profiles (up to 5, top-right menu), Schedule tab, Comments tab, Messages tab, Auto-reply tab.
// Talks only to your own helper (Cloudflare), which talks to Instagram. Passwords go only to
// Instagram's own login page; the app never sees them, and never holds Instagram tokens.
import { suggest, remember, learn, loadStyle, styleSummary, classify } from "./replies.js";
import { checkPost, needsAlt, LIMITS } from "./rules.js";
const safeUrl = (u) => (/^https:\/\//i.test(String(u || "")) ? esc(u) : "#");   // only real web links (never javascript: etc.)
// dates are always shown day/month/year, e.g. 30/11/2026, 7:30 AM
const p2 = (n) => String(n).padStart(2, "0");
export const fmtD = (d) => (d = new Date(d), isNaN(d) ? "" : `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`);
const fmtT = (d) => new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
export const fmtDT = (d) => (isNaN(new Date(d)) ? "" : `${fmtD(d)}, ${fmtT(d)}`);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const LS = { url: "aitr.helperUrl", key: "aitr.appKey", profile: "aitr.profile", captions: "aitr.captions", used: "aitr.usedReplies" };
const cfg = () => ({ url: (localStorage.getItem(LS.url) || "").replace(/\/+$/, ""), key: localStorage.getItem(LS.key) || "" });
const native = () => window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, path, body, raw) {
  const { url, key } = cfg();
  if (!url || !key) throw new Error("Connect the helper first: profile button (top right) → Helper connection.");
  const headers = { "X-App-Key": key };
  let data;
  if (raw) { data = raw.blob; headers["X-Media-Type"] = raw.type; headers["Content-Type"] = "application/octet-stream"; }
  else if (body !== undefined) { data = JSON.stringify(body); headers["Content-Type"] = "application/json"; }
  let res;
  try { res = await fetch(url + path, { method, headers, body: data }); }
  catch (e) { throw new Error("No connection to the helper - check your internet."); }
  const out = await res.json().catch(() => ({}));
  if (!res.ok || out.error) throw new Error(out.error || `Helper error ${res.status}`);
  return out;
}

// ---------------------------------------------------------------- profiles
export const profiles = {
  list: [], max: 5, loginReady: false,
  current() { return this.list.find((p) => p.userId === localStorage.getItem(LS.profile)) || this.list[0] || null; },
  q() { const c = this.current(); if (!c) throw new Error("Add an Instagram profile first (profile button, top right)."); return `profile=${c.userId}`; },
  error: null,
  async load() {
    if (!cfg().url) { this.list = []; return; }
    let r;
    try { r = await api("GET", "/api/profiles"); this.error = null; localStorage.setItem("aitr.profilesCache", JSON.stringify(r)); }
    catch (e) {
      // helper unreachable or busy: keep showing your saved profiles (they are never deleted by an error)
      this.error = e.message;
      try { r = JSON.parse(localStorage.getItem("aitr.profilesCache") || "null"); } catch (x) { r = null; }
      if (!r) throw e;
    }
    this.list = r.profiles; this.max = r.max; this.loginReady = r.loginReady;
    if (this.list.length && !this.list.some((p) => p.userId === localStorage.getItem(LS.profile))) localStorage.setItem(LS.profile, this.list[0].userId);
  },
  select(uid) { localStorage.setItem(LS.profile, uid); window.dispatchEvent(new Event("profilechange")); },
};

const avatar = (p, size = 32) => p && p.picture
  ? `<img src="${esc(p.picture)}" style="width:${size}px;height:${size}px;border-radius:50%;object-fit:cover" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'av',textContent:'${esc((p.username || "?")[0].toUpperCase())}'}))">`
  : `<span class="av" style="width:${size}px;height:${size}px;line-height:${size}px">${esc(p ? (p.username || "?")[0].toUpperCase() : "+")}</span>`;

// top-right button + the profile sheet (list, add profile -> login page, helper connection)
export function setupProfileMenu(btn) {
  const sheet = document.createElement("div"); sheet.className = "sheet"; sheet.hidden = true;
  document.body.appendChild(sheet);
  const drawBtn = () => {
    const c = profiles.current();
    btn.innerHTML = c ? `${avatar(c, 26)}<span class="pname">@${esc(c.username)}</span>` : `${avatar(null, 26)}<span class="pname">Profile</span>`;
  };
  async function refresh() { try { await profiles.load(); } catch (e) { /* shown in the sheet */ } drawBtn(); }
  const close = () => { sheet.hidden = true; };

  function showList(msg = "") {
    const c = profiles.current(), full = profiles.list.length >= profiles.max;
    sheet.innerHTML = `<div class="sheet-box">
      <div class="row" style="justify-content:space-between;margin:0 0 8px"><b>Profiles</b><button class="btn small x-close">Close</button></div>
      ${msg ? `<p class="hint" style="color:var(--warn)">${esc(msg)}</p>` : ""}
      ${profiles.list.map((p) => `<div class="prow ${c && p.userId === c.userId ? "cur" : ""}" data-id="${p.userId}">
          ${avatar(p, 40)}<div style="flex:1;min-width:0"><b>@${esc(p.username)}</b>
          <div class="hint">${p.tokenError ? `<span style="color:var(--bad)">Login problem - add it again</span>` : c && p.userId === c.userId ? "Selected ✓" : "Tap to switch"}</div></div>
          <button class="btn small rmp" data-id="${p.userId}" data-name="${esc(p.username)}">Remove</button></div>`).join("") || `<p class="hint">No profiles yet.</p>`}
      <button class="btn primary addp" style="width:100%;margin-top:10px" ${full ? "disabled" : ""}>+ Add profile ${full ? `(max ${profiles.max})` : `(${profiles.list.length}/${profiles.max})`}</button>
      <details style="margin-top:14px"><summary class="hint">Helper connection ${cfg().url ? "✓" : "(needed once)"}</summary>
        <label class="hint">Helper address</label><input class="inp h-url" placeholder="https://aitr-helper.yourname.workers.dev" value="${esc(cfg().url)}">
        <label class="hint">App key</label><input class="inp h-key" type="password" placeholder="app key" value="${esc(cfg().key)}">
        <button class="btn small save-h">Save</button> <span class="hint h-msg"></span></details>
      <p class="hint appver" style="text-align:center;margin:12px 0 0">App version ${window.AITR_VERSION || ""}</p></div>`;
    sheet.hidden = false;
    sheet.querySelector(".x-close").onclick = close;
    sheet.querySelectorAll(".prow").forEach((r) => (r.onclick = (e) => { if (e.target.closest(".rmp")) return; profiles.select(r.dataset.id); drawBtn(); close(); }));
    sheet.querySelectorAll(".rmp").forEach((b) => (b.onclick = async () => {
      if (!confirm(`Remove @${b.dataset.name} from the app? Its scheduled posts that haven't gone out yet will be cancelled. (Nothing changes on Instagram itself.)`)) return;
      try { await api("DELETE", `/api/profiles/${b.dataset.id}`); await refresh(); window.dispatchEvent(new Event("profilechange")); showList(); } catch (e) { alert(e.message); }
    }));
    sheet.querySelector(".addp").onclick = () => (cfg().url ? showLogin() : showList("Fill in the helper connection below first."));
    sheet.querySelector(".save-h").onclick = async () => {
      localStorage.setItem(LS.url, sheet.querySelector(".h-url").value.trim()); localStorage.setItem(LS.key, sheet.querySelector(".h-key").value.trim());
      try { await profiles.load(); drawBtn(); window.dispatchEvent(new Event("profilechange")); showList(); }
      catch (e) { sheet.querySelector(".h-msg").textContent = e.message; }
    };
  }

  // the login page: Instagram's own login opens; when done, the new profile appears here
  function showLogin() {
    sheet.innerHTML = `<div class="sheet-box">
      <div class="row" style="justify-content:space-between;margin:0 0 8px"><b>Add profile</b><button class="btn small back">← Back</button></div>
      <div style="text-align:center;padding:10px 0">
        <div style="font-size:42px">📸</div>
        <p>Log in and choose the Instagram account(s) you want to add.</p>
        <p class="hint">Meta's own login page opens (Facebook / Instagram). Your password goes only to Meta - this app never sees it.
        On that page, pick your business portfolio and <b>tick the Instagram account(s)</b> to add - you can add several at once.
        Accounts must be Professional (Creator/Business). Logins don't expire.</p>
        <button class="btn primary go-login" style="width:100%">Log in with Facebook / Instagram</button>
        <p class="hint l-msg" style="margin-top:12px"></p>
      </div>
      <details><summary class="hint">Or paste a token from Meta's dashboard</summary>
        <input class="inp tok" type="password" placeholder="token"><button class="btn small use-tok">Add with token</button></details></div>`;
    const msg = (t, c) => { const m = sheet.querySelector(".l-msg"); m.textContent = t; m.style.color = c || ""; };
    let polling = true;
    sheet.querySelector(".back").onclick = () => { polling = false; showList(); };
    sheet.querySelector(".go-login").onclick = async () => {
      try {
        if (!profiles.loginReady) await profiles.load();
        const { url, state } = await api("POST", "/api/login/start");
        if (native() && window.Capacitor.Plugins.Browser) await window.Capacitor.Plugins.Browser.open({ url });
        else window.open(url, "_blank");
        msg("Waiting for you to log in on Instagram... come back here when it says the profile was added.");
        for (let i = 0; i < 300 && polling; i++) {          // up to 10 minutes
          await sleep(2000);
          const st = await api("GET", `/api/login/status?state=${state}`).catch(() => ({ status: "waiting" }));
          if (st.status === "done") {
            if (native() && window.Capacitor.Plugins.Browser) window.Capacitor.Plugins.Browser.close().catch(() => {});
            await profiles.load(); profiles.select(st.userId); drawBtn();
            msg(`${(st.usernames || [st.username]).map((u) => "@" + u).join(", ")} added ✓${st.skipped && st.skipped.length ? ` (not added - 5-profile limit: ${st.skipped.map((u) => "@" + u).join(", ")})` : ""}`, "var(--ok)");
            await sleep(1800); showList(); return;
          }
          if (st.status === "error" || st.status === "expired") { msg(st.error || "Login expired - try again.", "var(--bad)"); return; }
        }
      } catch (e) { msg(e.message, "var(--bad)"); }
    };
    sheet.querySelector(".use-tok").onclick = async () => {
      try { const p = await api("POST", "/api/connect", { token: sheet.querySelector(".tok").value.trim() }); await profiles.load(); profiles.select(p.userId); drawBtn(); showList(p.skipped && p.skipped.length ? `Not added (5-profile limit): ${p.skipped.join(", ")}` : ""); }
      catch (e) { msg(e.message, "var(--bad)"); }
    };
  }

  btn.onclick = async () => { await refresh(); showList(); };
  sheet.onclick = (e) => { if (e.target === sheet) close(); };
  refresh();
  return { refresh, open: async () => { await refresh(); showList(); } };
}

// ---------------------------------------------------------------- media preparation
// Instagram wants JPEG photos (MP4 videos). Photos are converted if needed; ratio is checked.
async function prepare(file) {
  const isVideo = file.type.startsWith("video/") || /\.(mp4|mov|m4v)$/i.test(file.name);
  if (isVideo) return { blob: file, type: /\.mov$/i.test(file.name) || file.type === "video/quicktime" ? "video/quicktime" : "video/mp4", kind: "video", warn: "" };
  const bmp = await createImageBitmap(file), r = bmp.width / bmp.height;
  const warn = r < 0.8 || r > 1.91 ? "Instagram feed photos must be between 4:5 (tall) and 1.91:1 (wide) - this one may be rejected (fine for Stories)." : "";
  if (file.type === "image/jpeg") return { blob: file, type: "image/jpeg", kind: "image", warn };
  const c = new OffscreenCanvas(bmp.width, bmp.height); c.getContext("2d").drawImage(bmp, 0, 0);
  return { blob: await c.convertToBlob({ type: "image/jpeg", quality: 0.95 }), type: "image/jpeg", kind: "image", warn };
}

const whoLine = (menu) => {
  const c = profiles.current();
  const el = document.createElement("div"); el.className = "card who";
  el.innerHTML = (c ? `<div style="display:flex;align-items:center;gap:10px">${avatar(c, 34)}<div style="flex:1">Working on <b>@${esc(c.username)}</b></div><button class="btn small sw">Switch</button></div>`
    : profiles.error ? `<div>Can't reach your helper right now.</div>` : `<div>No Instagram profile yet.</div><button class="btn primary sw" style="width:100%;margin-top:8px">+ Add profile</button>`)
    + (profiles.error ? `<div class="hint" style="color:var(--warn);margin-top:6px">⚠ Helper problem: ${esc(profiles.error)} - your profile is still saved; try again in a few minutes.</div>` : "");
  if (!el.querySelector(".sw")) return el;
  el.querySelector(".sw").onclick = () => menu.open();
  return el;
};

// ---------------------------------------------------------------- Schedule tab
export function setupSchedule(root, getCleaned, menu, tools = {}) {
  root.innerHTML = `<div class="who-slot"></div><div class="sched-body">
  <div class="card pcal">
    <div style="display:flex;justify-content:space-between;align-items:center"><b>📅 Post calendar</b>
      <div class="seg2"><button data-v="week">Weekly</button><button data-v="month">Monthly</button></div></div>
    <div class="calgrid"></div>
    <div class="calday"></div>
  </div>
  <div class="card npost">
    <b>New post</b>
    <div class="hint" style="margin:4px 0 8px">You add everything yourself. Hidden tags & logos are removed automatically from the photos/videos you add.</div>
    <div class="opts">
      <label>Post type <select class="ptype"><option value="image">Photo post</option><option value="carousel">Carousel (2-10, 1st = cover)</option><option value="reel">Reel</option><option value="story">Story</option></select></label>
      <label style="flex-wrap:wrap">Schedule time <input class="inp when" type="datetime-local" style="width:100%;margin:6px 0 0"><span class="hint whenx" style="width:100%;margin-top:4px"></span></label>
      <label>Filter <button type="button" class="btn small fbtn">Original</button></label>
      <label class="storyrow">Also share as a Story <input type="checkbox" class="alsostory" checked></label>
    </div>
    <div class="row"><button class="btn small primary from-phone">+ Add photos / videos</button><button class="btn small from-clean">+ From cleaned results</button><input type="file" class="pick" multiple accept="image/*,video/*" hidden></div>
    <div class="status s-status"></div>
    <div class="np-rest" hidden>
      <div class="hint np-items-hint"></div>
      <div class="np-items"></div>
      <div class="capbox">
        <textarea class="inp caption" rows="5" placeholder="Caption... #hashtags"></textarea>
        <div class="hint ccount"></div>
        <div class="row"><select class="inp saved"><option value="">Saved captions & hashtag sets...</option></select><button class="btn small save-cap">Save this caption</button></div>
        <textarea class="inp fcomment" rows="2" placeholder="First comment (optional) - e.g. your hashtags, posted right after"></textarea><div class="hint fccount"></div>
        <div class="row"><button class="btn small mvtags">Move #hashtags to first comment</button></div>
      </div>
      <div class="verr"></div>
      <button class="btn pvbtn" style="width:100%;margin-bottom:6px">👁 Preview final post</button>
      <div class="row"><button class="btn primary sched" style="flex:1">Schedule</button><button class="btn now">Post now</button></div>
    </div>
    <div class="hint quota"></div>
  </div>
  <div class="row" style="justify-content:space-between"><b class="ptitle">Posts</b><button class="btn small refresh">Refresh</button></div>
  <div class="plist"></div></div>`;
  const $ = (s) => root.querySelector(s);
  // ---------------------------------------------------------------- New post (one form, everything added by hand)
  // 1. type, time (default 7:30 AM), filter (default Original), also-Story (default ON)
  // 2. add photos/videos -> tags & logos removed automatically, your filter applied
  // 3. then: order (carousel: 1st = cover), alt text per photo, caption, first comment -> Schedule
  let items = [], busy = false;                       // items: { src, fromClean, prep, url, alt }
  const st = (t) => ($(".s-status").textContent = t || "");
  const local = (d) => new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
  const defaultWhen = () => { const d = new Date(); d.setHours(7, 30, 0, 0); if (d < Date.now() + 10 * 6e4) d.setDate(d.getDate() + 1); return d; };   // next 7:30 AM
  const whenx = () => { const d = new Date($(".when").value); $(".whenx").textContent = isNaN(d) ? "" : `Posts on ${d.toLocaleDateString("en-GB", { weekday: "long" })}, ${fmtDT(d)}`; };
  $(".when").addEventListener("input", whenx); $(".when").addEventListener("change", whenx);
  $(".when").value = local(defaultWhen()); whenx();
  const type = () => $(".ptype").value;

  // captions
  const caps = () => JSON.parse(localStorage.getItem(LS.captions) || "[]");
  const fillCaps = () => { $(".saved").innerHTML = `<option value="">Saved captions & hashtag sets...</option>` + caps().map((c, i) => `<option value="${i}">${esc(c.slice(0, 50))}</option>`).join(""); };
  fillCaps();
  $(".saved").onchange = () => { const c = caps()[$(".saved").value]; if (c) { const t = $(".caption"); t.value = t.value ? t.value + "\n" + c : c; count(); } $(".saved").value = ""; };
  $(".save-cap").onclick = () => { const v = $(".caption").value.trim(); if (!v) return; localStorage.setItem(LS.captions, JSON.stringify([...caps(), v])); fillCaps(); };

  // Instagram's limits + what each type needs, checked live (rules.js - the helper checks the same again)
  const over = (n, max) => (n > max ? ` class="over"` : "");
  const shapeErrors = () => {
    const t = type(), n = items.length, kinds = items.map((it) => it.prep.kind), e = [];
    if (!n) return e;
    if (t === "image") { if (n > 1) e.push("A photo post has 1 photo - choose Carousel for more."); if (kinds.includes("video")) e.push("That's a video - choose Reel (or Carousel / Story)."); }
    if (t === "carousel" && (n < 2 || n > 10)) e.push(`A carousel needs 2 to 10 photos/videos (you have ${n}).`);
    if (t === "reel") { if (n > 1) e.push("A reel has 1 video."); if (kinds.includes("image")) e.push("A reel needs a video, not a photo."); }
    if (t === "story" && n > 1) e.push("A story has 1 photo or video.");
    items.forEach((it, i) => { if (it.report && it.report.left.length) e.push(`${i + 1}: AI tags still found (${it.report.left.join(", ")}) - remove it and add it again.`); });
    return e;
  };
  const count = () => {
    const t = type(), car = t === "carousel";
    const r = checkPost({ type: t, caption: $(".caption").value, firstComment: $(".fcomment").value, altText: items[0] ? items[0].alt : "",
      hasPhoto: items.some((it) => it.prep.kind === "image"), kinds: car ? items.map((it) => it.prep.kind) : null, altTexts: car ? items.map((it) => it.alt || "") : null });
    const c = r.counts, errors = [...shapeErrors(), ...r.errors];
    $(".np-items").querySelectorAll(".pkc").forEach((el) => { const n = [...String(items[+el.dataset.i].alt || "").trim()].length; el.innerHTML = `<span${over(n, LIMITS.alt)}>${n}/${LIMITS.alt} characters</span>`; });
    $(".ccount").innerHTML = `<span${over(c.caption, LIMITS.caption)}>${c.caption}/${LIMITS.caption} characters</span> · <span${over(c.hashtags, LIMITS.hashtags)}>${c.hashtags}/${LIMITS.hashtags} hashtags</span> (caption + first comment) · <span${over(c.mentions, LIMITS.mentions)}>${c.mentions}/${LIMITS.mentions} @mentions</span>`;
    $(".fccount").innerHTML = c.comment ? `<span${over(c.comment, LIMITS.comment)}>${c.comment}/${LIMITS.comment} characters</span>` : "";
    $(".verr").innerHTML = errors.length ? `<ul>${errors.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>` : "";
    $(".sched").disabled = $(".now").disabled = busy || !items.length || errors.length > 0;
    return { ...r, errors };
  };
  for (const k of [".caption", ".fcomment"]) $(k).addEventListener("input", count);

  // the photos/videos: order (carousel cover first), alt text per photo
  const needAlt = (it) => it.prep.kind === "image" && (type() === "image" || type() === "carousel");
  const thumb = (it) => (it.prep.kind === "video" ? `<video src="${it.url}#t=0.5" muted playsinline></video>` : `<img src="${it.url}" alt="">`);
  function drawItems() {
    const t = type(), car = t === "carousel";
    $(".np-rest").hidden = !items.length;
    $(".capbox").hidden = t === "story";                 // stories have no caption
    $(".storyrow").hidden = t === "story";
    $(".np-items-hint").textContent = car && items.length ? "Use ↑ ↓ to change the order - the first one is the cover." : "";
    $(".np-items").innerHTML = items.map((it, i) => `<div class="aprow" data-i="${i}">${thumb(it)}${car && i === 0 ? `<span class="cover">COVER</span>` : ""}
        <div style="flex:1;min-width:0">
          <div style="display:flex;gap:6px;align-items:center"><b class="hint" style="flex:1">${i + 1}. ${it.prep.kind === "video" ? "Video" : "Photo"}</b>
            ${car ? `<button class="btn small mvup"${i ? "" : " disabled"}>↑</button><button class="btn small mvdn"${i < items.length - 1 ? "" : " disabled"}>↓</button>` : ""}<button class="btn small apx">×</button></div>
          ${needAlt(it) ? `<textarea class="inp apa" rows="2" placeholder="Alt text (required) - describe this photo">${esc(it.alt || "")}</textarea><div class="hint pkc" data-i="${i}"></div>` : `<div class="hint">${it.prep.kind === "video" ? "No alt text needed for videos." : "Stories have no alt text."}</div>`}
          ${checkHtml(it)}
          ${it.prep.warn && t !== "story" ? `<div class="hint" style="color:var(--warn)">${esc(it.prep.warn)}</div>` : ""}
        </div></div>`).join("");
    $(".np-items").querySelectorAll(".aprow").forEach((row) => {
      const i = +row.dataset.i, it = items[i];
      row.querySelector("img, video").onclick = () => preview(i);
      const a = row.querySelector(".apa"); if (a) a.addEventListener("input", () => { it.alt = a.value; count(); });
      const up = row.querySelector(".mvup"), dn = row.querySelector(".mvdn");
      if (up) up.onclick = () => { [items[i - 1], items[i]] = [items[i], items[i - 1]]; drawItems(); };
      if (dn) dn.onclick = () => { [items[i + 1], items[i]] = [items[i], items[i + 1]]; drawItems(); };
      row.querySelector(".apx").onclick = () => { URL.revokeObjectURL(it.url); if (it.srcUrl) URL.revokeObjectURL(it.srcUrl); items.splice(i, 1); drawItems(); };
    });
    count();
  }
  // the cleaning check shown under every photo/video: what was found, what was removed, what is left
  function checkHtml(it) {
    const r = it.report; if (!r) return "";
    const ok = !r.left.length;
    return `<div class="ncheck">
      <span class="tag ${ok ? "ok" : "bad"}">${ok ? "✓ Clean - checked after cleaning" : "⚠ Still has: " + esc(r.left.join(", "))}</span>
      <div class="hint">🏷 ${r.found.length ? `AI tags found: <b>${esc(r.found.join(", "))}</b> → removed` : "No AI tags were found"}${r.metaBefore ? ` · hidden info ${r.metaBefore} block${r.metaBefore > 1 ? "s" : ""} → ${r.metaLeft ? `${r.metaLeft} left` : "all removed (colour profile kept)"}` : ""}</div>
      <div class="hint">🔍 ${r.logos ? `${r.logos} logo${r.logos > 1 ? "s" : ""} removed · <b>@avikaslife</b> tag added in its place` : "No known logo found - nothing added"}${r.note ? ` · ${esc(r.note)}` : ""}</div>
      ${r.filter ? `<div class="hint">🎨 Filter: ${esc(r.filter)}</div>` : ""}</div>`;
  }
  // preview: the final post exactly as it will be uploaded (swipe for a carousel, hold to see the original)
  function preview(start = 0) {
    if (!items.length) return;
    const t = type(), who = profiles.current(), when = new Date($(".when").value);
    const sh = document.createElement("div"); sh.className = "sheet";
    sh.innerHTML = `<div class="sheet-box">
      <div style="display:flex;justify-content:space-between;align-items:center"><b>Preview - final ${t === "image" ? "photo post" : t}</b><button class="btn small primary pvdone">Close</button></div>
      <div class="hint" style="margin:4px 0">This is exactly what will be posted. ${items.length > 1 ? "Swipe to see each one. " : ""}Press and hold <b>Hold: original</b> to compare.</div>
      <div class="pvwrap">${items.map((it, i) => `<div class="pvitem" data-i="${i}">${it.prep.kind === "video" ? `<video src="${it.url}" controls playsinline muted></video>` : `<img src="${it.url}" alt="">`}
        ${t === "carousel" ? `<span class="pvn">${i + 1}/${items.length}${i === 0 ? " · COVER" : ""}</span>` : ""}</div>`).join("")}</div>
      <div class="row"><button class="btn small pvorig">Hold: original</button></div>
      <div class="pvcap">${who ? `<b>@${esc(who.username)}</b> ` : ""}${t === "story" ? `<span class="hint">Story - no caption</span>` : esc($(".caption").value) || `<span class="hint">(no caption)</span>`}</div>
      ${t !== "story" && $(".fcomment").value.trim() ? `<div class="hint">First comment: ${esc($(".fcomment").value)}</div>` : ""}
      <div class="hint" style="margin-top:6px">📅 ${isNaN(when) ? "No time set" : fmtDT(when)}${t !== "story" && $(".alsostory").checked ? " · also shared as a Story" : ""}</div>
      ${items.map((it, i) => it.report ? `<div class="hint">${items.length > 1 ? `${i + 1}: ` : ""}${it.report.left.length ? "⚠ still has AI tags" : "✓ no AI tags"} · ${it.report.logos ? "logo replaced by @avikaslife" : "no logo"}</div>` : "").join("")}
    </div>`;
    document.body.appendChild(sh);
    const wrap = sh.querySelector(".pvwrap"), cur = () => Math.round(wrap.scrollLeft / Math.max(1, wrap.clientWidth));
    requestAnimationFrame(() => (wrap.scrollLeft = start * wrap.clientWidth));
    const close = () => { sh.querySelectorAll("video").forEach((v) => v.pause()); sh.remove(); };
    sh.querySelector(".pvdone").onclick = close; sh.onclick = (e) => { if (e.target === sh) close(); };
    const b = sh.querySelector(".pvorig");
    const on = (e) => { e.preventDefault(); const i = cur(), m = sh.querySelectorAll(".pvitem")[i].querySelector("img, video"); m.dataset.final = m.src; m.src = items[i].srcUrl; b.textContent = "Original"; };
    const off = () => { sh.querySelectorAll(".pvitem img, .pvitem video").forEach((m) => { if (m.dataset.final) { m.src = m.dataset.final; delete m.dataset.final; } }); b.textContent = "Hold: original"; };
    b.onpointerdown = on; b.onpointerup = off; b.onpointerleave = off; b.oncontextmenu = (e) => e.preventDefault();
  }
  // clean (remove hidden tags + logos, add the @avikaslife tag where a logo was) and apply the chosen filter
  async function process(it, label) {
    const filt = tools.planFilter ? tools.planFilter() : null;
    const out = tools.autoClean ? await tools.autoClean(it.src, (w) => st(`${label}: ${w}`), filt) : it.src;
    if (it.url) URL.revokeObjectURL(it.url);
    it.report = out.report || null; it.prep = await prepare(out); it.url = URL.createObjectURL(out);
    if (!it.srcUrl) it.srcUrl = URL.createObjectURL(it.src);
  }
  async function addFiles(files, fromClean) {
    if (busy) return;
    busy = true; count();
    // Android only lets the app read picked files for a short time -> copy them right away
    const copies = await Promise.all(files.slice(0, 10).map(async (f) => new File([await f.arrayBuffer()], f.name, { type: f.type })));
    for (let i = 0; i < copies.length; i++) {
      const it = { src: copies[i], fromClean, alt: "" };
      try { await process(it, `Cleaning ${i + 1}/${copies.length}`); items.push(it); } catch (e) { alert(`${copies[i].name}: ${e.message}`); }
    }
    // pick the type that fits what was added (you can still change it)
    if (type() === "image" && items.length > 1) $(".ptype").value = "carousel";
    else if ((type() === "image" || type() === "carousel") && items.length === 1) $(".ptype").value = items[0].prep.kind === "video" ? "reel" : "image";
    busy = false; st(items.length ? "Ready - fill in the details below, then tap Schedule." : ""); drawItems();
  }
  $(".from-phone").onclick = () => $(".pick").click();
  $(".pick").onchange = () => { const f = [...$(".pick").files]; $(".pick").value = ""; addFiles(f, false); };
  $(".from-clean").onclick = () => {
    const files = getCleaned();
    if (!files.length) return alert("No cleaned files yet - clean photos/videos in the Tag Remover tab first.");
    addFiles(files, true);
  };
  // filter: Original by default; changing it re-applies it to what you already added
  const fName = () => (tools.planFilterName ? tools.planFilterName() : "Original");
  const showF = () => ($(".fbtn").textContent = fName());
  showF();
  $(".fbtn").onclick = () => {
    if (!tools.pickPlanFilter) return;
    const before = fName(), first = items.find((it) => it.prep.kind === "image");
    tools.pickPlanFilter(first ? first.src : null, async () => {
      showF();
      if (fName() === before || !items.length || busy) return;
      busy = true; count();
      try { for (let i = 0; i < items.length; i++) await process(items[i], `Applying filter ${i + 1}/${items.length}`); st("Filter applied ✓"); } catch (e) { st("Error: " + e.message); }
      busy = false; drawItems();
    });
  };
  $(".ptype").addEventListener("change", drawItems);
  drawItems();

  async function submit(now) {
    const t = type(), caption = t === "story" ? "" : $(".caption").value, first = t === "story" ? "" : $(".fcomment").value;
    let pq; try { pq = profiles.q(); } catch (e) { return alert(e.message); }
    if (!items.length) return alert("Add a photo or video first.");
    const chk = count(); if (chk.errors.length) return alert(chk.errors.join("\n"));
    const when = now ? null : new Date($(".when").value);
    if (!now && (isNaN(when) || when < Date.now() - 60e3)) return alert("Pick a schedule time in the future (or use Post now).");
    const who = profiles.current(), story = t !== "story" && $(".alsostory").checked;
    const what = `${t === "image" ? "photo post" : t === "carousel" ? `${items.length}-item carousel` : t}${story ? " + Story" : ""}`;
    if (!confirm(now ? `Post this ${what} now on @${who.username}?` : `Schedule this ${what} on @${who.username} for ${fmtDT(when)}?`)) return;
    busy = true; count();
    try {
      const media = [];
      for (let i = 0; i < items.length; i++) { st(`Uploading ${i + 1}/${items.length}...`); media.push(await api("POST", "/api/media", undefined, { blob: items[i].prep.blob, type: items[i].prep.type })); }
      st("Scheduling...");
      await api("POST", "/api/posts", { profile: pq.split("=")[1], type: t, media, caption, publishAt: now ? undefined : when.toISOString(), firstComment: first, alsoStory: story,
        altText: t === "image" ? items[0].alt || "" : "", altTexts: t === "carousel" ? items.map((it) => (it.prep.kind === "image" ? it.alt || "" : "")) : undefined });
      st(now ? `Sent - it will appear on @${who.username} within a few minutes.` : `Scheduled for ${fmtDT(when)} on @${who.username} ✓ - see the calendar above.`);
      items.forEach((it) => { URL.revokeObjectURL(it.url); if (it.srcUrl) URL.revokeObjectURL(it.srcUrl); }); items = [];
      $(".caption").value = ""; $(".fcomment").value = ""; $(".alsostory").checked = true; $(".when").value = local(defaultWhen()); whenx();
      $(".ptype").value = "image"; if (tools.resetPlanFilter) tools.resetPlanFilter(); showF();      // next post starts fresh: Photo post, Original
      list();
    } catch (e) { st("Error: " + e.message); }
    busy = false; drawItems();
  }
  $(".pvbtn").onclick = () => preview(0);
  $(".sched").onclick = () => submit(false);
  $(".now").onclick = () => submit(true);
  const splitTags = (text) => { const tags = text.match(/#[^\s#]+/g) || []; return { text: text.replace(/(^|\s)#[^\s#]+/g, "").replace(/[ \t]+\n/g, "\n").trim(), tags: tags.join(" ") }; };
  $(".mvtags").onclick = () => { const s = splitTags($(".caption").value); if (!s.tags) return; $(".caption").value = s.text; $(".fcomment").value = [$(".fcomment").value, s.tags].filter(Boolean).join(" "); count(); };

  let schedPager = null, calPosts = [], calSel = null;
  // ---------------------------------------------------------------- post calendar
  // Weekly = today + next 6 days, Monthly = today + next 29 days. Only today and future dates.
  // ✓ green = a post is scheduled that day, ✕ red = nothing scheduled yet. Tap a day to see / plan it.
  const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  function drawCal() {
    const view = localStorage.getItem("aitr.calView") || "week", days = view === "month" ? 30 : 7;
    root.querySelectorAll(".seg2 button").forEach((b) => b.classList.toggle("on", b.dataset.v === view));
    const by = {};
    for (const p of calPosts) if (p.status === "scheduled" || p.status === "processing") { const k = dayKey(new Date(p.publishAt)); (by[k] ||= []).push(p); }
    const t0 = new Date(); t0.setHours(0, 0, 0, 0);
    const cells = Array.from({ length: days }, (_, i) => new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() + i));
    const wd = (d) => d.toLocaleDateString([], { weekday: "short" }), mo = (d) => d.toLocaleDateString([], { month: "short" });
    $(".calgrid").className = `calgrid ${view}`;
    $(".calgrid").innerHTML = cells.map((d, i) => {
      const k = dayKey(d), n = (by[k] || []).length, first = i === 0 || d.getDate() === 1;
      return `<button class="calc${n ? " has" : " none"}${calSel === k ? " sel" : ""}" data-k="${k}" data-t="${d.getTime()}" aria-label="${d.toDateString()}: ${n ? n + " scheduled" : "nothing scheduled"}">
        <span class="cwd">${i === 0 ? "Today" : wd(d)}</span><span class="cdn">${d.getDate()}${first ? ` <small>${mo(d)}</small>` : ""}</span>
        <span class="cmk">${n ? `✓${n > 1 ? n : ""}` : "✕"}</span></button>`;
    }).join("");
    $(".calgrid").querySelectorAll(".calc").forEach((b) => (b.onclick = () => { calSel = calSel === b.dataset.k ? null : b.dataset.k; drawCal(); }));
    const sel = cells.find((d) => dayKey(d) === calSel);
    if (!sel) { $(".calday").innerHTML = ""; return; }
    const list = (by[calSel] || []).sort((a, b) => a.publishAt - b.publishAt);
    $(".calday").innerHTML = `<div class="hint" style="margin:8px 2px 4px"><b>${sel.toLocaleDateString("en-GB", { weekday: "long" })}, ${fmtD(sel)}</b></div>
      ${list.map((p) => `<div class="drow"><b>${new Date(p.publishAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · ${esc({ image: "Photo", reel: "Reel", carousel: "Carousel", story: "Story" }[p.type])}</b><span class="hint">${esc((p.caption || "").slice(0, 60))}</span></div>`).join("") || `<div class="hint">Nothing scheduled this day.</div>`}
      <button class="btn small calplan" style="margin-top:6px">+ Plan a post this day</button>`;
    $(".calplan").onclick = () => {
      const w = new Date($(".when").value || Date.now()), d = new Date(sel); d.setHours(w.getHours() || 19, w.getMinutes(), 0, 0);
      if (d < Date.now() + 5 * 6e4) d.setTime(Date.now() + 60 * 6e4);
      $(".when").value = new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
      root.querySelector(".ptype").scrollIntoView({ behavior: "smooth", block: "center" });
    };
  }
  root.querySelectorAll(".seg2 button").forEach((b) => (b.onclick = () => { localStorage.setItem("aitr.calView", b.dataset.v); drawCal(); }));
  // the photos/videos of a post that is still waiting (served by your helper until it is posted)
  const murl = (m) => `${cfg().url}/m/${encodeURIComponent(m.id)}.${encodeURIComponent(m.ext)}`;
  const mthumb = (m, i, car) => `<div class="pth">${m.kind === "video" ? `<video src="${murl(m)}#t=0.5" muted playsinline preload="metadata"></video>` : `<img src="${murl(m)}" alt="" loading="lazy">`}${car && i === 0 ? `<span class="cover">COVER</span>` : ""}</div>`;
  // edit a waiting post: time, photo order, alt text, caption, first comment, also-Story
  function editSheet(p0) {
    const p = JSON.parse(JSON.stringify(p0)), car = p.type === "carousel", order = p.media.map((_, i) => i);
    const alts = car ? p.media.map((m, i) => (p.altTexts && p.altTexts[i]) || "") : [p.altText || ""];
    const sh = document.createElement("div"); sh.className = "sheet";
    sh.innerHTML = `<div class="sheet-box">
      <div style="display:flex;justify-content:space-between;align-items:center"><b>Edit ${esc({ image: "photo post", reel: "reel", carousel: "carousel", story: "story" }[p.type])}</b><button class="btn small ecancel">Cancel</button></div>
      <label class="hint">Schedule time</label><input class="inp ewhen" type="datetime-local" value="${local(new Date(p.publishAt))}"><div class="hint ewhenx"></div>
      <div class="eitems"></div>
      ${p.type !== "story" ? `<label class="hint">Caption</label><textarea class="inp ecap" rows="5">${esc(p.caption || "")}</textarea><div class="hint ecc"></div>
      <label class="hint">First comment (optional)</label><textarea class="inp efc" rows="2">${esc(p.firstComment || "")}</textarea>
      <label class="hint" style="display:flex;align-items:center;gap:8px;margin:8px 0">Also share as a Story <input type="checkbox" class="estory"${p.alsoStory ? " checked" : ""}></label>` : `<div class="hint">Stories have no caption.</div>`}
      <div class="verr eerr"></div>
      <button class="btn primary esave" style="width:100%">Save changes</button><div class="status estat"></div>
      <div class="hint">To change the photos themselves, cancel this post and make a new one.</div></div>`;
    document.body.appendChild(sh);
    const q = (x) => sh.querySelector(x);
    const close = () => sh.remove();
    q(".ecancel").onclick = close; sh.onclick = (e) => { if (e.target === sh) close(); };
    const wx = () => { const d = new Date(q(".ewhen").value); q(".ewhenx").textContent = isNaN(d) ? "" : `Posts on ${d.toLocaleDateString("en-GB", { weekday: "long" })}, ${fmtDT(d)}`; };
    q(".ewhen").addEventListener("input", wx); q(".ewhen").addEventListener("change", wx); wx();
    const needA = (m) => m.kind === "image" && (p.type === "image" || car);
    const draw = () => {
      q(".eitems").innerHTML = order.map((oi, i) => { const m = p.media[oi]; return `<div class="aprow" data-i="${i}">${mthumb(m, i, car)}
        <div style="flex:1;min-width:0">
          <div style="display:flex;gap:6px;align-items:center"><b class="hint" style="flex:1">${i + 1}. ${m.kind === "video" ? "Video" : "Photo"}</b>
            ${car ? `<button class="btn small eup"${i ? "" : " disabled"}>↑</button><button class="btn small edn"${i < order.length - 1 ? "" : " disabled"}>↓</button>` : ""}</div>
          ${needA(m) ? `<textarea class="inp ealt" rows="2" placeholder="Alt text (required) - describe this photo">${esc(alts[car ? oi : 0])}</textarea>` : ""}
        </div></div>`; }).join("");
      sh.querySelectorAll(".eitems .aprow").forEach((row) => {
        const i = +row.dataset.i, a = row.querySelector(".ealt");
        if (a) a.addEventListener("input", () => { alts[car ? order[i] : 0] = a.value; check(); });
        const up = row.querySelector(".eup"), dn = row.querySelector(".edn");
        if (up) up.onclick = () => { [order[i - 1], order[i]] = [order[i], order[i - 1]]; draw(); };
        if (dn) dn.onclick = () => { [order[i + 1], order[i]] = [order[i], order[i + 1]]; draw(); };
      });
      check();
    };
    const body = () => {
      const b = { publishAt: new Date(q(".ewhen").value).toISOString() };
      if (p.type !== "story") { b.caption = q(".ecap").value; b.firstComment = q(".efc").value; b.alsoStory = q(".estory").checked; }
      if (car) { b.order = order; b.altTexts = order.map((oi) => alts[oi]); } else if (p.type === "image") b.altText = alts[0];
      return b;
    };
    function check() {
      let errs = [];
      const d = new Date(q(".ewhen").value);
      if (isNaN(d) || d < Date.now() - 60e3) errs.push("Pick a schedule time in the future.");
      const cap = q(".ecap") ? q(".ecap").value : "", fc = q(".efc") ? q(".efc").value : "";
      const r = checkPost({ type: p.type, caption: cap, firstComment: fc, altText: alts[0], hasPhoto: p.media.some((m) => m.kind === "image"),
        kinds: car ? order.map((oi) => p.media[oi].kind) : null, altTexts: car ? order.map((oi) => alts[oi]) : null });
      errs = errs.concat(r.errors);
      if (q(".ecc")) q(".ecc").textContent = `${r.counts.caption}/${LIMITS.caption} characters · ${r.counts.hashtags}/${LIMITS.hashtags} hashtags · ${r.counts.mentions}/${LIMITS.mentions} @mentions`;
      q(".eerr").innerHTML = errs.length ? `<ul>${errs.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>` : "";
      q(".esave").disabled = errs.length > 0;
      return errs;
    }
    for (const x of [".ecap", ".efc", ".ewhen"]) if (q(x)) q(x).addEventListener("input", check);
    q(".ewhen").addEventListener("change", check);
    draw();
    q(".esave").onclick = async () => {
      if (check().length) return;
      q(".esave").disabled = true; q(".estat").textContent = "Saving...";
      try { await api("PATCH", `/api/posts/${p.id}`, body()); close(); list(); }
      catch (e) { q(".estat").textContent = "Error: " + e.message; q(".esave").disabled = false; }
    };
  }
  const LABEL = { scheduled: ["Scheduled", "var(--accent)"], processing: ["Posting...", "var(--warn)"], published: ["Posted ✓", "var(--ok)"], failed: ["Failed", "var(--bad)"], cancelled: ["Cancelled", "var(--muted)"] };
  async function list() {
    const c = profiles.current();
    $(".who-slot").replaceChildren(whoLine(menu));
    $(".sched-body").style.display = c ? "" : "none";
    if (!c) return;
    $(".ptitle").textContent = `Posts on @${c.username}`;
    showF();
    try {
      const posts = await api("GET", `/api/posts?${profiles.q()}`);
      calPosts = posts; drawCal();
      const up = posts.filter((p) => p.status === "scheduled" || p.status === "processing").sort((a, b) => a.publishAt - b.publishAt);
      const rest = posts.filter((p) => !up.includes(p)).sort((a, b) => (b.publishedAt || b.publishAt) - (a.publishedAt || a.publishAt));
      const all = [...up, ...rest];
      schedPager?.stop(); $(".plist").innerHTML = "";
      schedPager = pager($(".plist"), async (at) => { const i = at || 0; return { items: all.slice(i, i + 10), next: i + 10 < all.length ? i + 10 : null }; }, (items) => {
      $(".plist").insertAdjacentHTML("beforeend", items.map((p) => {
        const [l, col] = LABEL[p.status] || [p.status, ""];
        const waiting = p.status === "scheduled" || p.status === "failed" || p.status === "processing";
        return `<div class="card"><div class="row" style="justify-content:space-between;margin:0"><b>${esc({ image: "Photo", reel: "Reel", carousel: "Carousel", story: "Story" }[p.type])} - ${fmtDT(p.publishedAt || p.publishAt)}</b><span style="color:${col}">${l}</span></div>
          ${waiting && p.media && p.media.length ? `<div class="pthumbs">${p.media.map((m, i) => mthumb(m, i, p.type === "carousel")).join("")}</div>` : ""}
          <div class="hint">${esc((p.caption || "").slice(0, 120))}</div>
          ${waiting && p.firstComment ? `<div class="hint">First comment: ${esc(p.firstComment.slice(0, 80))}</div>` : ""}
          ${waiting && p.alsoStory ? `<div class="hint">+ also shared as a Story</div>` : ""}
          ${p.error ? `<div class="hint" style="color:var(--bad)">${esc(p.error)}</div>` : ""}
          <div class="row">${p.permalink ? `<a class="btn small" href="${safeUrl(p.permalink)}" target="_blank" rel="noopener">Open on Instagram</a>` : ""}
          ${p.status === "scheduled" || p.status === "failed" ? `<button class="btn small primary pedit" data-id="${p.id}">✏️ Edit</button><button class="btn small pnow" data-id="${p.id}">Post now</button>` : ""}
          ${p.status !== "processing" ? `<button class="btn small pdel" data-id="${p.id}">${p.status === "scheduled" ? "Cancel" : "Remove from list"}</button>` : ""}</div></div>`;
      }).join(""));
      $(".plist").querySelectorAll(".pth img:not([data-on]), .pth video:not([data-on])").forEach((m) => { m.dataset.on = 1; m.addEventListener("error", () => m.parentNode.classList.add("gone")); });
      $(".plist").querySelectorAll(".pedit:not([data-on])").forEach((b) => { b.dataset.on = 1; b.onclick = () => { const p = all.find((x) => x.id === b.dataset.id); if (p) editSheet(p); }; });
      $(".plist").querySelectorAll(".pnow:not([data-on])").forEach((b) => { b.dataset.on = 1; b.onclick = async () => { try { await api("POST", `/api/posts/${b.dataset.id}/now`); list(); } catch (e) { alert(e.message); } }; });
      $(".plist").querySelectorAll(".pdel:not([data-on])").forEach((b) => { b.dataset.on = 1; b.onclick = async () => { if (!confirm("Sure?")) return; try { await api("DELETE", `/api/posts/${b.dataset.id}`); list(); } catch (e) { alert(e.message); } }; });
      return items.length;
      }, { empty: `No posts yet for @${c.username}.`, more: "Load more posts" });
      api("GET", `/api/status?${profiles.q()}`).then((s) => { $(".quota").textContent = s.publishingLimit ? `Posts used in the last 24 h on @${c.username}: ${s.publishingLimit.quota_usage}/${s.publishingLimit.config?.quota_total ?? "?"}` : ""; }).catch(() => {});
    } catch (e) { $(".plist").innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
  }
  $(".refresh").onclick = list;
  window.addEventListener("profilechange", () => { if ((root.closest(".page") || root).classList.contains("active")) list(); });
  return { show: async () => { await profiles.load().catch(() => {}); list(); } };
}


// ---------------------------------------------------------------- "load more as you scroll"
// Lists show 10 items, then load the next 10 when you scroll near the end (or tap "Load more").
// load(cursor) -> { items, next }   (cursor is null for the first page)
// add(items)   -> puts them on screen, returns how many were shown (filters may hide some)
// top: true    -> older items appear ABOVE (chat), loaded when you scroll up
function pager(list, load, add, { empty = "Nothing here.", top = false, more: label = "Load more", auto = true } = {}) {
  const tail = document.createElement("div"); tail.className = "more";
  top ? list.before(tail) : list.after(tail);
  let next = null, first = true, busy = false, done = false, shown = 0, alive = true;
  const near = () => { if (!tail.offsetParent) return false; const r = tail.getBoundingClientRect(); return r.top < innerHeight + 120 && r.bottom > -120; };
  const idle = () => { tail.innerHTML = done ? (shown ? "" : `<p class="hint">${esc(typeof empty === "function" ? empty() : empty)}</p>`) : `<button class="btn small more-btn">${esc(label)}</button>`; const b = tail.querySelector(".more-btn"); if (b) b.onclick = go; };
  async function go() {
    if (busy || done || !alive) return;
    busy = true; tail.innerHTML = `<p class="hint">Loading...</p>`;
    try {
      const r = await load(first ? null : next);
      if (!alive) return;
      const wasFirst = first; first = false; next = r.next ?? null; done = next == null;
      const h = document.documentElement.scrollHeight;
      shown += add(r.items || [], wasFirst);
      if (top && !wasFirst) window.scrollBy(0, document.documentElement.scrollHeight - h);   // keep your place when older messages appear above
    } catch (e) {
      busy = false; if (!alive) return;
      tail.innerHTML = `<p class="hint">${esc(e.message)}</p><button class="btn small more-btn">Try again</button>`; tail.querySelector(".more-btn").onclick = go; return;
    }
    busy = false; idle();
    if (auto && !top && !done && near()) setTimeout(go, 50);        // still at the bottom (or the filter hid everything) -> keep going
  }
  const io = new IntersectionObserver((es) => { if (auto && !first && es.some((e) => e.isIntersecting)) go(); }, { rootMargin: "120px" });
  io.observe(tail);
  const onScroll = () => { if (auto && !first && !busy && !done && near()) go(); };     // backup for phones where the observer is lazy
  addEventListener("scroll", onScroll, { passive: true });
  go();
  return { stop() { alive = false; io.disconnect(); removeEventListener("scroll", onScroll); tail.remove(); } };
}
// every page of a list (used by "Learn my style"); path must already contain "?"
async function fetchAll(path, cap = 1000) {
  const out = []; let after = null;
  do {
    const r = await api("GET", path + (after ? `&after=${encodeURIComponent(after)}` : ""));
    out.push(...(r.data || r.messages || [])); after = r.next || null;
  } while (after && out.length < cap);
  return out;
}

// ---------------------------------------------------------------- learn your reply style (read-only)
// Reads your posts' comments + your replies (and DM chats, if Instagram allows) and learns from them.
const timeAgo = (t) => { const m = (Date.now() - new Date(t)) / 6e4; return m < 60 ? `${Math.max(1, Math.round(m))}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`; };
async function learnFromAccount(progress) {
  const c = profiles.current(), me = c.username, q = profiles.q(), pairs = [];
  progress("Reading your posts...");
  const posts = await fetchAll(`/api/feed?limit=50&${q}`, 100);
  let n = 0;
  for (const m of posts) {
    n++; progress(`Reading your replies... post ${n}/${posts.length}`);
    if (!m.comments_count) continue;
    for (const x of await fetchAll(`/api/comments?media=${m.id}&limit=50&${q}`, 500)) {
      if (x.username === me) continue;
      for (const r of (x.replies?.data || [])) if (r.username === me) pairs.push({ comment: x.text, reply: r.text });
    }
  }
  const style = learn(pairs, me);
  // DMs: their message -> your next message
  let dmPairs = [];
  try {
    progress("Reading your message replies...");
    const t = await fetchAll(`/api/dm/threads?limit=50&${q}`, 50);
    for (const th of t) {
      const ms = (await api("GET", `/api/dm/thread/${th.id}?limit=25&${q}`)).messages || [];
      for (let i = 1; i < ms.length; i++) if (ms[i].fromMe && !ms[i - 1].fromMe && ms[i].text && ms[i - 1].text) dmPairs.push({ comment: ms[i - 1].text, reply: ms[i].text });
    }
    if (dmPairs.length >= 5) learn(dmPairs, "dm:" + me);
  } catch (e) { /* messages not available - comment style is used for DMs */ }
  return { style, comments: pairs.length, dms: dmPairs.length };
}
function styleCard(root) {
  const el = root.querySelector(".style-card"), me = profiles.current()?.username;
  if (!el || !me) return;
  el.querySelector(".style-sum").textContent = styleSummary(loadStyle(me));
}

// ---------------------------------------------------------------- Comments tab
export function setupComments(root, menu) {
  root.innerHTML = `<div class="who-slot"></div>
  <div class="cbody">
  <div class="card style-card"><b>Your reply style</b><div class="hint style-sum" style="margin:4px 0 8px"></div>
    <button class="btn small learn">Learn my style</button> <span class="hint learn-msg"></span></div>
  <div class="feed-wrap">
    <div class="row" style="justify-content:space-between"><b>Recent posts</b><button class="btn small refresh">Refresh</button></div>
    <div class="feed"></div>
  </div>
  <div class="cview" hidden>
    <button class="btn small back">← All posts</button>
    <div class="row"><label class="hint"><input type="checkbox" class="unanswered" checked> Only comments I haven't replied to</label></div>
    <div class="phead"></div>
    <div class="clist"></div>
  </div></div>`;
  const $ = (s) => root.querySelector(s);
  let current = null, posts = [], feedPager = null, cPager = null, feedScroll = 0;
  // all pictures of a post: carousel -> every item; video -> its cover image
  const pics = (m) => (m.children && m.children.data && m.children.data.length ? m.children.data : [m])
    .map((x) => x.media_type === "VIDEO" ? (x.thumbnail_url || "") : (x.media_url || x.thumbnail_url || "")).filter(Boolean);
  const kindIcon = (m) => m.media_type === "CAROUSEL_ALBUM" ? "▦" : (m.media_type === "VIDEO" || m.media_product_type === "REELS") ? "▶" : "";
  const ago = (t) => { const d = (Date.now() - new Date(t)) / 864e5; return d < 1 ? "today" : d < 2 ? "yesterday" : d < 30 ? `${Math.floor(d)}d ago` : fmtD(t); };
  const showFeed = (on) => { $(".feed-wrap").hidden = !on; $(".style-card").style.display = on ? "" : "none"; $(".cview").hidden = on; (root.closest(".page") || root).classList.toggle("post-open", !on); };

  function feed() {
    const c = profiles.current();
    $(".who-slot").replaceChildren(whoLine(menu));
    $(".cbody").style.display = c ? "" : "none";
    feedPager?.stop(); cPager?.stop(); posts = []; $(".feed").innerHTML = "";
    if (!c) return;
    showFeed(true);
    styleCard(root);
    if (!localStorage.getItem(`aitr.style.${c.username}`) && !learnTried[c.username]) { learnTried[c.username] = 1; $(".learn").click(); }   // learn once automatically
    const q = profiles.q();
    feedPager = pager($(".feed"),
      async (after) => { const r = await api("GET", `/api/feed?limit=10&${q}${after ? `&after=${encodeURIComponent(after)}` : ""}`); return { items: r.data || [], next: r.next }; },
      (items) => {
        posts.push(...items);
        $(".feed").insertAdjacentHTML("beforeend", items.map((m) => {
          const ps = pics(m), n = ps.length, k = kindIcon(m);
          return `<div class="plist-row post" data-id="${m.id}">
            <div class="pthumb"><img src="${esc(ps[0] || "")}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">${n > 1 ? `<span class="badge">1/${n}</span>` : k ? `<span class="badge">${k}</span>` : ""}</div>
            <div class="pinfo"><div class="cap">${esc(m.caption || "(no caption)")}</div>
              <div class="stats"><span>♥ ${m.like_count ?? 0}</span><span>💬 ${m.comments_count ?? 0}</span><span>${ago(m.timestamp)}</span></div>
              ${n > 1 ? `<div class="minis">${ps.slice(0, 5).map((u) => `<img src="${esc(u)}" alt="" loading="lazy">`).join("")}${n > 5 ? `<span>+${n - 5}</span>` : ""}</div>` : ""}</div>
            <span class="chev">›</span></div>`;
        }).join(""));
        $(".feed").querySelectorAll(".post:not([data-on])").forEach((d) => { d.dataset.on = 1; d.onclick = () => open(d.dataset.id); });
        return items.length;
      }, { empty: `No posts found on @${c.username}.`, more: "Load more posts" });
  }

  function open(id) {
    current = id; feedScroll = window.scrollY; showFeed(false);
    window.scrollTo(0, 0);
    const m = posts.find((x) => x.id === id);
    $(".phead").innerHTML = m ? `<div class="swipe">${pics(m).map((u) => `<img src="${esc(u)}" alt="">`).join("")}</div>
      <div class="hint selectable" style="margin:0 2px 10px">${esc((m.caption || "").slice(0, 300))}</div>
      ${m.permalink ? `<a class="btn small" href="${safeUrl(m.permalink)}" target="_blank" rel="noopener">Open on Instagram</a>` : ""}` : "";
    $(".clist").innerHTML = "";
    cPager?.stop();
    const me = profiles.current().username, q = profiles.q(), onlyNew = $(".unanswered").checked;
    cPager = pager($(".clist"),
      async (after) => { const r = await api("GET", `/api/comments?media=${id}&limit=10&${q}${after ? `&after=${encodeURIComponent(after)}` : ""}`); return { items: r.data || [], next: r.next }; },
      (all) => {
        const show = onlyNew ? all.filter((c) => c.username !== me && !(c.replies?.data || []).some((r) => r.username === me)) : all;
        $(".clist").insertAdjacentHTML("beforeend", show.map((c) => {
          const s = suggest(c, me), tag = { spam: ["Looks like spam", "var(--bad)"], careful: ["Negative - answer yourself", "var(--warn)"], question: ["Question - you may want to write your own answer", "var(--accent)"], mention: ["Tags a friend - a reply is optional", "var(--muted)"] }[s.kind];
          return `<div class="card cm" data-id="${c.id}">
            <div class="row" style="justify-content:space-between;margin:0"><b>@${esc(c.username || "someone")}</b><span class="hint">${c.timestamp ? fmtDT(c.timestamp) : ""}${c.hidden ? " - hidden" : ""}</span></div>
            <div>${esc(c.text)}</div>${tag ? `<div class="hint" style="color:${tag[1]}">${tag[0]}</div>` : ""}
            ${(c.replies?.data || []).map((r) => `<div class="hint" style="margin-left:12px">↳ @${esc(r.username)}: ${esc(r.text)}</div>`).join("")}
            <div class="row">${s.list.map((t) => `<button class="btn small sug">${esc(t)}</button>`).join("")}</div>
            <textarea class="inp rtext" rows="2" placeholder="Write a reply..."></textarea>
            <div class="row"><button class="btn small primary send">Reply</button><button class="btn small hide">${c.hidden ? "Unhide" : "Hide"}</button><button class="btn small del">Delete</button></div></div>`;
        }).join(""));
        $(".clist").querySelectorAll(".cm:not([data-on])").forEach((card) => {
          card.dataset.on = 1;
          const cid = card.dataset.id, c = all.find((x) => x.id === cid), box = card.querySelector(".rtext");
          card.querySelectorAll(".sug").forEach((b) => (b.onclick = () => { box.value = b.textContent; box.focus(); }));
          card.querySelector(".send").onclick = async () => {
            const msg = box.value.trim(); if (!msg) return box.focus();
            try { await api("POST", `/api/comments/${cid}/reply?${profiles.q()}`, { message: msg }); remember(msg); card.style.opacity = 0.5; card.querySelector(".send").textContent = "Replied ✓"; } catch (e) { alert(e.message); }
          };
          card.querySelector(".hide").onclick = async () => {
            try { await api("POST", `/api/comments/${cid}/hide?${profiles.q()}`, { hide: !c.hidden }); c.hidden = !c.hidden; card.querySelector(".hide").textContent = c.hidden ? "Unhide" : "Hide"; } catch (e) { alert(e.message); }
          };
          card.querySelector(".del").onclick = async () => { if (!confirm("Delete this comment from your post? This can't be undone.")) return; try { await api("DELETE", `/api/comments/${cid}?${profiles.q()}`); card.remove(); } catch (e) { alert(e.message); } };
        });
        return show.length;
      }, { empty: onlyNew ? "Nothing waiting - all caught up 🎉" : "No comments yet.", more: "Load more comments" });
  }
  $(".unanswered").onchange = () => current && open(current);
  const learnTried = {};
  $(".learn").onclick = async () => {
    const b = $(".learn"), msg = $(".learn-msg"); b.disabled = true;
    try { const r = await learnFromAccount((t) => (msg.textContent = t)); msg.textContent = `Done ✓ ${r.comments} comment replies${r.dms ? ` + ${r.dms} message replies` : ""} learned.`; styleCard(root); }
    catch (e) { msg.textContent = e.message; }
    b.disabled = false;
  };
  // back keeps the posts you already loaded and your place in the list
  $(".back").onclick = () => { cPager?.stop(); cPager = null; current = null; showFeed(true); window.scrollTo(0, feedScroll); };
  $(".refresh").onclick = feed;
  window.addEventListener("profilechange", () => { if ((root.closest(".page") || root).classList.contains("active")) feed(); });
  return { show: async () => { await profiles.load().catch(() => {}); if (!posts.length || !current) feed(); } };
}

// ---------------------------------------------------------------- Messages tab (DMs)
// Reads your Instagram DMs and suggests replies in your style. Sending is OFF in the helper by
// default ("draft mode"): you tap "Copy & open Instagram" and send it yourself.
export function setupMessages(root, menu) {
  root.innerHTML = `<div class="who-slot"></div>
  <div class="mbody">
    <div class="mstate"></div>
    <div class="mlist-wrap">
      <div class="row" style="justify-content:space-between"><label class="hint"><input type="checkbox" class="waiting" checked> Only chats waiting for my reply</label><button class="btn small refresh">Refresh</button></div>
      <div class="mlist"></div>
    </div>
    <div class="mview" hidden>
      <button class="btn small back">← All chats</button>
      <div class="mhead"></div>
      <div class="bubbles"></div>
      <div class="mreply"></div>
    </div>
  </div>`;
  const $ = (s) => root.querySelector(s);
  let sendOn = false, listPager = null, chatPager = null, listScroll = 0;

  const left = (until) => { const h = (until - Date.now()) / 36e5; return h <= 0 ? "" : h < 1 ? `${Math.round(h * 60)} min left` : `${Math.floor(h)} h left`; };
  const draftCard = `<div class="card draft"><b>Draft mode</b><div class="hint">This app never sends messages by itself right now. Tap a suggestion, then <b>Copy & open Instagram</b> and send it there.</div></div>`;

  function list() {
    const c = profiles.current();
    $(".who-slot").replaceChildren(whoLine(menu));
    $(".mbody").style.display = c ? "" : "none";
    listPager?.stop(); chatPager?.stop(); $(".mlist").innerHTML = ""; $(".mstate").innerHTML = "";
    if (!c) return;
    $(".mview").hidden = true; $(".mlist-wrap").hidden = false;
    const q = profiles.q(), onlyWaiting = $(".waiting").checked;
    let failed = false;
    listPager = pager($(".mlist"),
      async (after) => {
        try {
          const r = await api("GET", `/api/dm/threads?limit=10&${q}${after ? `&after=${encodeURIComponent(after)}` : ""}`);
          if (!after) { sendOn = !!r.sendEnabled; $(".mstate").innerHTML = sendOn ? "" : draftCard; }
          return { items: r.data || [], next: r.next };
        } catch (e) {
          if (after) throw e;
          $(".mstate").innerHTML = `<div class="card"><b>Messages are not connected yet</b><div class="hint selectable" style="margin:6px 0">${esc(e.message)}</div><button class="btn small retry">Try again</button></div>`;
          $(".retry").onclick = list;
          failed = true; return { items: [], next: null };
        }
      },
      (items) => {
        const show = onlyWaiting ? items.filter((t) => t.waiting) : items;
        $(".mlist").insertAdjacentHTML("beforeend", show.map((t) => {
          const k = t.last ? classify(t.last.text) : "", lf = t.waiting && t.replyUntil ? left(t.replyUntil) : "";
          const badge = !t.waiting ? `<span class="mb ok">Replied</span>` : lf ? `<span class="mb wait">${lf}</span>` : `<span class="mb old">Over 24 h</span>`;
          return `<div class="plist-row thread" data-id="${esc(t.id)}">
            <div class="mav">${esc((t.user || "?")[0].toUpperCase())}</div>
            <div class="pinfo"><div style="display:flex;justify-content:space-between;gap:6px"><b>@${esc(t.user)}</b><span class="hint">${t.updated ? timeAgo(t.updated) : ""}</span></div>
              <div class="cap" style="-webkit-line-clamp:1">${t.last ? (t.last.fromMe ? "You: " : "") + esc(t.last.text || (t.last.attachment ? "📎 attachment" : "")) : ""}</div>
              <div class="stats">${badge}${k === "spam" ? `<span class="mb bad">Looks like spam</span>` : ""}</div></div>
            <span class="chev">›</span></div>`;
        }).join(""));
        $(".mlist").querySelectorAll(".thread:not([data-on])").forEach((d) => { d.dataset.on = 1; d.onclick = () => open(d.dataset.id); });
        return show.length;
      }, { empty: () => (failed ? "" : onlyWaiting ? "Nothing waiting - all caught up 🎉" : "No chats found."), more: "Load more chats" });
  }

  const bubble = (m) => `<div class="bub ${m.fromMe ? "me" : ""}"><div class="selectable">${esc(m.text || (m.attachment ? "📎 attachment" : ""))}</div><span>${m.at ? timeAgo(m.at) : ""}</span></div>`;
  function open(id) {
    listScroll = window.scrollY;
    $(".mlist-wrap").hidden = true; $(".mview").hidden = false;
    $(".bubbles").innerHTML = ""; $(".mreply").innerHTML = ""; $(".mhead").innerHTML = "";
    chatPager?.stop();
    const q = profiles.q(), me = profiles.current().username;
    // newest 10 messages first (at the bottom); scroll up for older ones
    chatPager = pager($(".bubbles"),
      async (after) => {
        const r = await api("GET", `/api/dm/thread/${id}?limit=10&${q}${after ? `&after=${encodeURIComponent(after)}` : ""}`);
        if (!after) replyBox(r, me);
        return { items: r.messages || [], next: r.next };
      },
      (msgs, firstPage) => {
        $(".bubbles").insertAdjacentHTML("afterbegin", msgs.map(bubble).join(""));
        if (firstPage) setTimeout(() => window.scrollTo(0, document.documentElement.scrollHeight), 0);   // start at the newest message
        return msgs.length;
      }, { top: true, empty: "No messages.", more: "Load earlier messages" });
  }
  function replyBox(t, me) {
    $(".mhead").innerHTML = `<div class="row" style="align-items:center;margin:8px 0"><div class="mav">${esc((t.user || "?")[0].toUpperCase())}</div><b>@${esc(t.user)}</b></div>`;
    const lastTheirs = [...(t.messages || [])].reverse().find((m) => !m.fromMe);
    if (!lastTheirs) return;
    // DM style if learned, otherwise your comment style - without the @name (it's a private chat)
    const dmStyle = localStorage.getItem(`aitr.style.dm:${me}`) ? "dm:" + me : me;
    const s = suggest({ text: lastTheirs.text, username: "" }, dmStyle);
    const warn = { spam: "Looks like spam - better not to answer.", careful: "Negative message - answer it yourself.", question: "A question - you may want to write your own answer." }[s.kind] || "";
    const canSend = sendOn && t.canReply;
    $(".mreply").innerHTML = `<div class="card">
      ${t.canReply ? `<div class="hint">You can reply for ${left(t.replyUntil)} (Instagram's 24-hour rule).</div>` : `<div class="hint" style="color:var(--warn)">Their last message is over 24 h old - Instagram only lets apps reply within 24 h. You can still answer in the Instagram app.</div>`}
      ${warn ? `<div class="hint" style="color:var(--warn)">${warn}</div>` : ""}
      <div class="row">${s.list.map((x) => `<button class="btn small sug">${esc(x)}</button>`).join("")}</div>
      <textarea class="inp rtext" rows="2" placeholder="Write a reply..."></textarea>
      <div class="row">${canSend ? `<button class="btn small primary send">Send</button>` : ""}<button class="btn small ${canSend ? "" : "primary"} copy">Copy & open Instagram</button></div>
      <div class="hint sent-msg"></div></div>`;
    const box = $(".rtext");
    root.querySelectorAll(".mreply .sug").forEach((b) => (b.onclick = () => { box.value = b.textContent; box.focus(); }));
    $(".copy").onclick = async () => {
      const txt = box.value.trim(); if (!txt) return box.focus();
      try { await navigator.clipboard.writeText(txt); } catch (e) { box.select(); document.execCommand && document.execCommand("copy"); }
      remember(txt); $(".sent-msg").textContent = "Copied ✓ - paste it in the chat and tap Send in Instagram.";
      const url = `https://ig.me/m/${encodeURIComponent(t.user)}`;
      if (native() && window.Capacitor.Plugins.Browser) window.Capacitor.Plugins.Browser.open({ url }).catch(() => {}); else window.open(url, "_blank");
    };
    if (canSend) $(".send").onclick = async () => {
      const txt = box.value.trim(); if (!txt) return box.focus();
      try { await api("POST", `/api/dm/send?${profiles.q()}`, { recipient: t.userId, text: txt }); remember(txt); $(".sent-msg").textContent = "Sent ✓"; open(t.id); }
      catch (e) { $(".sent-msg").textContent = e.message; }
    };
  }
  $(".waiting").onchange = list;
  $(".back").onclick = () => { chatPager?.stop(); chatPager = null; $(".mview").hidden = true; $(".mlist-wrap").hidden = false; window.scrollTo(0, listScroll); };
  $(".refresh").onclick = list;
  window.addEventListener("profilechange", () => { if ((root.closest(".page") || root).classList.contains("active")) list(); });
  return { show: async () => { await profiles.load().catch(() => {}); if (!chatPager) list(); } };
}

// ---------------------------------------------------------------- phone notifications
// iPhone: works in the home-screen app (iOS 16.4+). The helper sends an empty push; the app's
// service worker fetches the text (e.g. "3 comments need your OK") and shows it.
const b64uToBytes = (s) => { const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
async function pushOn() {
  if (native()) throw new Error("Notifications work in the iPhone home-screen app. In this Android app they aren't available yet.");
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) throw new Error("This browser can't receive notifications. On iPhone, open the app from its Home Screen icon (iOS 16.4 or newer).");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Notifications were not allowed. You can allow them in iPhone Settings → Notifications → AI Tag Remover.");
  const { key } = await api("GET", "/api/push/key");
  if (!key) throw new Error("Notifications aren't set up on the helper yet.");
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(key) }));
  const { id } = await api("POST", "/api/push/subscribe", { subscription: sub.toJSON(), name: /iPhone|iPad/.test(navigator.userAgent) ? "iPhone" : "phone" });
  await (await caches.open("aitr-push")).put("push-config", new Response(JSON.stringify({ helper: cfg().url, id })));
  localStorage.setItem("aitr.pushId", id);
}
async function pushOff() {
  const id = localStorage.getItem("aitr.pushId"); localStorage.removeItem("aitr.pushId");
  if (id) await api("POST", "/api/push/unsubscribe", { id }).catch(() => {});
  const reg = await navigator.serviceWorker.ready.catch(() => null), sub = reg && (await reg.pushManager.getSubscription());
  if (sub) await sub.unsubscribe().catch(() => {});
}

// ---------------------------------------------------------------- Auto-reply tab
// The helper replies to comments by itself, hourly 8 AM - 10 PM (India time), only when switched ON here.
// Everything it plans or did is listed here: Planned / Needs your OK / Replied / Hidden / Skipped.
export function setupAuto(root, menu) {
  root.innerHTML = `<div class="who-slot"></div>
  <div class="abody">
    <div class="card astatus"><p class="hint">Loading...</p></div>
    <div class="segs">
      <button data-tab="review" class="on">Needs OK<span class="n"></span></button>
      <button data-tab="planned">Planned<span class="n"></span></button>
      <button data-tab="replied">Replied<span class="n"></span></button>
      <button data-tab="hidden">Hidden<span class="n"></span></button>
      <button data-tab="skipped">Skipped<span class="n"></span></button>
    </div>
    <div class="hint tabhelp"></div>
    <div class="alist"></div>
  </div>`;
  const $ = (s) => root.querySelector(s);
  let tab = "review", lp = null, st = null;
  const HELP = {
    review: "Comments the bot isn't sure about. Edit the reply if you like, then ✓ to approve or ✗ to skip. Nothing here is posted without your ✓.",
    planned: "Replies the bot will post at the next hourly check (only while auto-reply is ON). ✗ cancels one; Post now sends it right away.",
    replied: "What the bot replied. These stay here until you remove them. \"Remove from list\" / Clear all only tidy this list; Undo deletes the reply from Instagram.",
    hidden: "Comments hidden because they mention AI. Unhide shows them again.",
    skipped: "Not replied: spam, rude, only tagging friends, people already answered on that post, extra comments from the same person, or skipped by you. You can still reply to one with ✓.",
  };
  const when = (t) => (t ? fmtDT(t) : "");

  async function status() {
    const c = profiles.current();
    $(".who-slot").replaceChildren(whoLine(menu));
    $(".abody").style.display = c ? "" : "none";
    if (!c) return;
    try {
      st = await api("GET", `/api/auto/status?${profiles.q()}`);
      const s = st.settings, on = s.enabled;
      $(".astatus").innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
          <div><b>Auto-reply is ${on ? (st.paused ? "paused today" : "ON") : "OFF"}</b>
            <div class="hint">${on ? (st.paused ? `Back tomorrow at ${s.startHour}:00.` : `Checks every hour, ${s.startHour}:00-${s.endHour}:00 (India time). Next check: ${st.nextCheck || "-"}`) : "Nothing is posted while it's off. Check now still fills the lists so you can look first."}</div></div>
          <input type="checkbox" class="ena" ${on ? "checked" : ""}>
        </div>
        <div class="stats" style="margin:10px 0 4px;display:flex;flex-wrap:wrap;gap:4px 14px;font-size:13px"><span>Today: <b>${st.today}</b>/${s.perDay}</span><span>Pace: <select class="gap"><option value="1">1 reply / min</option><option value="2">1 reply / 2 min</option><option value="3">1 reply / 3 min</option><option value="5">1 reply / 5 min</option></select></span><span>Max ${s.perRun}/hour</span><span>Last check: ${st.lastScanAt ? when(st.lastScanAt) : "never"}</span></div>
        <div class="hint">Style: learned from ${st.style.learnedFrom} of your replies${st.style.learnedAt ? ` (${when(st.style.learnedAt)})` : ""}, ${st.style.approvedRules} of your own answers. Re-learns every Monday 8:00.</div>
        ${st.lastError ? `<div class="hint" style="color:var(--bad)">Last problem: ${esc(st.lastError.message)}</div>` : ""}
        <div class="row"><button class="btn small check">Check now</button><button class="btn small train">Learn my style now</button>${on ? `<button class="btn small pause">${st.paused ? "Resume today" : "Pause today"}</button>` : ""}</div>
        <div class="row nrow">${localStorage.getItem("aitr.pushId") ? `<span class="hint">🔔 Notifications on</span><button class="btn small ntest">Send test</button><button class="btn small noff">Turn off</button>` : `<button class="btn small non">🔔 Turn on notifications</button>`}</div>
        <div class="hint amsg"></div>`;
      for (const [k, v] of Object.entries(st.counts)) { const b = root.querySelector(`.segs [data-tab="${k}"] .n`); if (b) b.textContent = v ? ` ${v}` : ""; }
      $(".ena").onchange = async (e) => {
        const want = e.target.checked;
        if (want && !confirm(`Turn auto-reply ON?\n\nFrom ${s.startHour}:00 to ${s.endHour}:00 the app will reply to comments on your posts by itself (max ${s.perRun} per hour, ${s.perDay} per day), and hide comments that mention AI. Items in "Needs OK" still wait for you.`)) { e.target.checked = false; return; }
        try { await api("POST", `/api/auto/settings?${profiles.q()}`, { enabled: want }); } catch (x) { alert(x.message); }
        status();
      };
      $(".check").onclick = async () => {
        const m = $(".amsg"); m.textContent = "Checking all posts... (nothing is posted)";
        try { let r; do { r = await api("POST", `/api/auto/check?${profiles.q()}`, {}); } while (!r.done); m.textContent = "Done ✓"; status(); load(); }
        catch (x) { m.textContent = x.message; }
      };
      $(".train").onclick = async () => {
        const m = $(".amsg"); m.textContent = "Reading all your replies...";
        try { let r; do { r = await api("POST", `/api/auto/train?${profiles.q()}`); } while (!r.done); m.textContent = `Learned from ${r.learnedFrom} of your replies ✓`; status(); }
        catch (x) { m.textContent = x.message; }
      };
      $(".gap").value = String(s.gapMin || 2);
      $(".gap").onchange = async (e) => { try { await api("POST", `/api/auto/settings?${profiles.q()}`, { gapMin: +e.target.value, perRun: Math.max(s.perRun, Math.floor(60 / +e.target.value)) }); } catch (x) { alert(x.message); } status(); };
      if ($(".non")) $(".non").onclick = async () => { try { await pushOn(); status(); } catch (x) { alert(x.message); } };
      if ($(".ntest")) $(".ntest").onclick = async () => { try { const r = await api("POST", "/api/push/test"); if (!r.sent) alert("Sent, but no phone confirmed it. If nothing arrives, turn notifications off and on again."); } catch (x) { alert(x.message); } };
      if ($(".noff")) $(".noff").onclick = async () => { await pushOff().catch(() => {}); status(); };
      if ($(".pause")) $(".pause").onclick = async () => { await api("POST", `/api/auto/settings?${profiles.q()}`, { paused: !st.paused }).catch((x) => alert(x.message)); status(); };
    } catch (e) { $(".astatus").innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
  }

  function card(i) {
    const pic = i.thumb ? `<img class="athumb" src="${esc(i.thumb)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : "";
    const head = `<div style="display:flex;gap:10px">${pic}<div style="flex:1;min-width:0">
        <div style="display:flex;justify-content:space-between;gap:6px"><b>@${esc(i.user)}</b><span class="hint">${when(i.at)}</span></div>
        <div class="selectable">${esc(i.text)}</div>
        <div class="hint">${esc(i.reason || "")}${i.lang === "hinglish" ? " · Hinglish" : ""}${i.others ? ` · +${i.others} other comment${i.others > 1 ? "s" : ""} from this person (skipped)` : ""}${i.held ? " · used if you skip their chosen one" : ""}${i.error ? ` · <span style="color:var(--bad)">${esc(i.error)}</span>` : ""}</div></div></div>`;
    const open = i.permalink ? `<a class="btn small" href="${safeUrl(i.permalink)}" target="_blank" rel="noopener">Post</a>` : "";
    let body = "";
    if (i.action === "review" || ((i.action === "skipped" || i.action === "rejected") && tab === "skipped")) {
      body = `<textarea class="inp rtext" rows="2">${esc(i.reply || "")}</textarea>
        <div class="row"><button class="btn small primary ok">✓ Approve</button>${i.action === "review" ? `<button class="btn small no">✗ Skip</button>` : ""}${open}</div>`;
    } else if (i.action === "planned" || i.action === "hide-planned") {
      body = i.action === "hide-planned" ? `<div class="reply-line">🙈 Will be hidden (mentions AI)</div>` : `<div class="reply-line">↳ ${esc(i.reply)}</div>`;
      body += `<div class="row"><button class="btn small now">${i.action === "hide-planned" ? "Hide now" : "Post now"}</button><button class="btn small no">✗ Cancel</button>${open}</div>`;
    } else if (i.action === "replied" || i.action === "undone") {
      body = `<div class="reply-line">↳ ${esc(i.reply)} <span class="hint">${when(i.doneAt)}</span></div>
        <button class="rm-btn">✕ Remove from list</button>
        <div class="row">${i.action === "replied" ? `<button class="btn small undo">Undo (delete reply)</button>` : `<span class="hint">Undone ✓</span>`}${open}</div>`;
    } else if (i.action === "hidden" || i.action === "unhidden") {
      body = `<div class="row">${i.action === "hidden" ? `<button class="btn small unhide">Unhide</button>` : `<span class="hint">Unhidden ✓</span>`}${open}</div>`;
    } else if (i.action === "failed") body = `<div class="row">${open}</div>`;
    return `<div class="card aitem" data-id="${i.id}">${head}${body}</div>`;
  }

  function load() {
    lp?.stop(); $(".alist").innerHTML = ""; $(".tabhelp").textContent = HELP[tab];
    // Replied tab: stays until you clear it (Clear all) or remove items one by one
    if (tab === "replied") {
      $(".tabhelp").insertAdjacentHTML("beforeend", ` <button class="btn small clear-all" style="margin-top:6px">Clear all</button>`);
      $(".clear-all").onclick = async () => {
        if (!confirm("Clear the whole Replied list?\n\nThis only empties the list in the app. The replies stay on Instagram.")) return;
        try { const r = await api("POST", `/api/auto/clear?${profiles.q()}`, { tab: "replied" }); status(); load(); setTimeout(() => alert(`Cleared ${r.removed} from the list ✓`), 50); } catch (e) { alert(e.message); }
      };
    }
    const q = profiles.q(), t = tab;
    lp = pager($(".alist"),
      async (after) => { const r = await api("GET", `/api/auto/items?tab=${t}&limit=10&${q}${after ? `&after=${after}` : ""}`); return { items: r.data || [], next: r.next }; },
      (items) => {
        $(".alist").insertAdjacentHTML("beforeend", items.map(card).join(""));
        $(".alist").querySelectorAll(".aitem:not([data-on])").forEach((el) => {
          el.dataset.on = 1;
          const id = el.dataset.id, op = (name, body) => api("POST", `/api/auto/items/${id}/${name}?${profiles.q()}`, body);
          const done = (msg) => { el.style.opacity = 0.45; el.querySelectorAll("button,textarea").forEach((b) => (b.disabled = true)); el.insertAdjacentHTML("beforeend", `<div class="hint">${msg}</div>`); status(); };
          const b = (sel, fn) => { const x = el.querySelector(sel); if (x) x.onclick = async () => { try { await fn(); } catch (e) { alert(e.message); } }; };
          b(".ok", async () => { await op("approve", { reply: el.querySelector(".rtext").value }); done("Approved ✓ - will be posted at the next hourly check"); });
          b(".no", async () => { const r = await op(el.querySelector(".now") ? "cancel" : "skip"); done(r.fallback ? "Skipped ✓ - their next-best comment on this post was picked instead (see Planned / Needs OK)" : "Skipped ✓"); });
          b(".now", async () => { if (!confirm("Post this on Instagram now?")) return; await op("post-now"); done("Done ✓"); });
          b(".undo", async () => { if (!confirm("Delete this reply from Instagram?")) return; await op("undo"); done("Reply deleted ✓"); });
          b(".unhide", async () => { await op("unhide"); done("Unhidden ✓"); });
          b(".rm-btn", async () => { await op("remove"); el.remove(); status(); });           // list only, the reply stays on Instagram
        });
        return items.length;
      }, { empty: { review: "Nothing waiting for you 🎉", planned: "Nothing planned.", replied: "No replies yet.", hidden: "Nothing hidden.", skipped: "Nothing skipped." }[t], more: "Load more", auto: false });
  }
  root.querySelectorAll(".segs button").forEach((b) => (b.onclick = () => {
    tab = b.dataset.tab; root.querySelectorAll(".segs button").forEach((x) => x.classList.toggle("on", x === b)); load();
  }));
  window.addEventListener("profilechange", () => { if ((root.closest(".page") || root).classList.contains("active")) { status(); load(); } });
  return { show: async () => { await profiles.load().catch(() => {}); await status(); load(); } };
}

// ---------------------------------------------------------------- Dashboard tab
// One place for how the account is doing: followers, this week, top posts, the bot, best times, what's next.
// Charts: single series in one validated hue (#7484fa on the dark card), thin marks, tap/hover for values.
const CH = "#7484fa";
function chartTip(wrap, pts) {           // pts: [{x, label}] in svg viewBox units; shows the nearest one
  const svg = wrap.querySelector("svg"), tip = wrap.querySelector(".ctip");
  const show = (e) => {
    const r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal, x = ((e.clientX - r.left) / r.width) * vb.width;
    let best = pts[0]; for (const p of pts) if (Math.abs(p.x - x) < Math.abs(best.x - x)) best = p;
    tip.textContent = best.label; tip.hidden = false;
    tip.style.left = Math.min(r.width - tip.offsetWidth, Math.max(0, (best.x / vb.width) * r.width - tip.offsetWidth / 2)) + "px";
  };
  svg.onpointermove = show; svg.onpointerdown = show; svg.onpointerleave = () => (tip.hidden = true);
}
function barsSvg(vals, labels, fmt = (v) => v, tickEvery = 1) {
  const W = 320, Hh = 120, pad = 18, n = vals.length, slot = (W - 8) / n, bw = Math.min(24, slot - 2), max = Math.max(1, ...vals);
  const y = (v) => Hh - pad - ((Hh - pad - 14) * v) / max, mi = vals.indexOf(Math.max(...vals));
  let s = `<svg viewBox="0 0 ${W} ${Hh}" class="chart" role="img"><line x1="4" x2="${W - 4}" y1="${Hh - pad}" y2="${Hh - pad}" class="axis"/>`;
  const pts = [];
  vals.forEach((v, i) => {
    const cx = 4 + slot * i + slot / 2, x = cx - bw / 2, top = y(v), h = Hh - pad - top;
    if (h > 0.5) { const r = Math.min(4, h); s += `<path d="M${x},${Hh - pad} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${Hh - pad} Z" fill="${CH}"/>`; }
    if (i % tickEvery === 0) s += `<text x="${cx}" y="${Hh - 4}" class="tick" text-anchor="middle">${esc(labels[i])}</text>`;
    if (i === mi && v > 0) s += `<text x="${cx}" y="${top - 4}" class="val" text-anchor="middle">${esc(fmt(v))}</text>`;
    pts.push({ x: cx, label: `${labels[i]}: ${fmt(v)}` });
  });
  return { svg: s + `</svg>`, pts };
}
function lineSvg(points, fmt = (v) => v) {   // points: [[label, value]]
  const W = 320, Hh = 130, pad = 18, vals = points.map((p) => p[1]), lo = Math.min(...vals), hi = Math.max(...vals), span = Math.max(1, hi - lo);
  const x = (i) => 8 + ((W - 56) * i) / Math.max(1, points.length - 1), y = (v) => 12 + (Hh - pad - 24) * (1 - (v - lo) / span);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join(" ");
  const last = points.length - 1;
  let s = `<svg viewBox="0 0 ${W} ${Hh}" class="chart" role="img"><line x1="4" x2="${W - 4}" y1="${Hh - pad}" y2="${Hh - pad}" class="axis"/>`;
  s += `<path d="${d} L${x(last)},${Hh - pad} L${x(0)},${Hh - pad} Z" fill="${CH}" opacity=".1"/>`;
  s += `<path d="${d}" fill="none" stroke="${CH}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  s += `<circle cx="${x(last)}" cy="${y(points[last][1])}" r="4.5" fill="${CH}" stroke="var(--panel)" stroke-width="2"/>`;
  s += `<text x="${x(last) + 8}" y="${y(points[last][1]) + 4}" class="val">${esc(fmt(points[last][1]))}</text>`;
  s += `<text x="${x(0)}" y="${Hh - 4}" class="tick">${esc(points[0][0])}</text><text x="${x(last)}" y="${Hh - 4}" class="tick" text-anchor="end">${esc(points[last][0])}</text>`;
  return { svg: s + `</svg>`, pts: points.map((p, i) => ({ x: x(i), label: `${p[0]}: ${fmt(p[1])}` })) };
}
const chartBox = (title, sub, c) => `<div class="cwrap"><div class="ctitle">${title}</div>${sub ? `<div class="hint">${sub}</div>` : ""}<div class="cplot">${c.svg}<div class="ctip" hidden></div></div></div>`;

export function setupDashboard(root, menu, go = () => {}) {
  root.innerHTML = `<div class="who-slot"></div><div class="dbody">
    <div class="row" style="justify-content:space-between;margin-top:0"><b class="dtitle">This week</b><button class="btn small dref">Refresh</button></div>
    <div class="dtiles"></div>
    <div class="card dfoll"></div>
    <div class="card dtop"></div>
    <div class="card dbot"></div>
    <div class="card dtimes"></div>
    <div class="card dnext"></div>
  </div>`;
  const $ = (s) => root.querySelector(s), n = (v) => (v == null ? "–" : Number(v).toLocaleString());
  const tile = (v, label, cls = "", tap = "") => `<div class="dtile ${cls}" ${tap ? `data-go="${tap}"` : ""}><b>${v}</b><span>${label}</span></div>`;
  const signed = (v) => (v == null ? "–" : (v > 0 ? "+" : "") + v);
  const md = (d) => { const [, m, dd] = d.split("-"); return `${+dd} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+m - 1]}`; };

  async function load() {
    const c = profiles.current();
    $(".who-slot").replaceChildren(whoLine(menu));
    $(".dbody").style.display = c ? "" : "none";
    if (!c) return;
    const q = profiles.q();
    $(".dtiles").innerHTML = `<p class="hint">Loading...</p>`;
    const [rep, bt, posts, stat, dms] = await Promise.all([
      api("GET", `/api/report?${q}`).catch((e) => ({ error: e.message })),
      api("GET", `/api/best-times?${q}`).catch(() => null),
      api("GET", `/api/posts?${q}`).catch(() => []),
      api("GET", `/api/status?${q}`).catch(() => null),
      api("GET", `/api/dm/threads?limit=25&${q}`).catch(() => null),
    ]);
    if (rep.error) { $(".dtiles").innerHTML = `<p class="hint">${esc(rep.error)}</p>`; return; }
    // ---- headline tiles
    $(".dtiles").innerHTML = [
      tile(n(rep.followers), "followers"),
      tile(signed(rep.gained), rep.gained == null ? "gained (counting started)" : "gained this week", rep.gained > 0 ? "up" : rep.gained < 0 ? "down" : ""),
      tile(signed(rep.gained30), rep.gained30 == null ? "gained 30 days" : "gained 30 days", rep.gained30 > 0 ? "up" : rep.gained30 < 0 ? "down" : ""),
      tile(rep.posts, "posts"), tile(n(rep.likes), "likes"), tile(n(rep.comments), "comments"),
      tile(n(rep.avgLikes), "likes per post"), tile(rep.engagement == null ? "–" : rep.engagement + "%", "engagement"),
      tile(rep.needsOk, "need your OK", rep.needsOk ? "warn" : "", "comments"),
    ].join("");
    // ---- followers trend
    const hist = (rep.history || []).filter((h) => h[1] != null);
    if (hist.length >= 2) {
      const ch = lineSvg(hist.map(([d, v]) => [md(d), v]), n);
      $(".dfoll").innerHTML = chartBox("Followers", `Last ${hist.length} days`, ch); chartTip($(".dfoll .cwrap"), ch.pts);
    } else $(".dfoll").innerHTML = `<div class="ctitle">Followers</div><div class="hint">The follower chart fills in day by day - the helper counts your followers once a day (started ${rep.history && rep.history[0] ? md(rep.history[0][0]) : "today"}).</div>`;
    // ---- top posts (30 days)
    $(".dtop").innerHTML = `<div class="ctitle">Top posts · last 30 days</div>` + ((rep.top || []).length ? rep.top.map((p, i) => `<a class="rbest" href="${safeUrl(p.permalink)}" target="_blank" rel="noopener"><span class="rank">${i + 1}</span><img src="${esc(p.thumb)}" alt="" onerror="this.style.visibility='hidden'"><div style="min-width:0"><div class="hint">♥ ${n(p.likes)} · 💬 ${n(p.comments)}</div><div class="hint cap">${esc(p.caption || "(no caption)")}</div></div></a>`).join("") : `<div class="hint">No posts in the last 30 days.</div>`);
    // ---- the bot
    const daily = rep.daily || [], bars = barsSvg(daily.map((d) => d.replies), daily.map((d) => md(d.date).split(" ")[0]), (v) => `${v} repl${v === 1 ? "y" : "ies"}`);
    $(".dbot").innerHTML = `<div class="ctitle">Auto-reply</div>
      <div class="dtiles small">${tile(rep.today, "today")}${tile(rep.botReplies, "this week")}${tile(rep.planned, "planned")}${tile(rep.botHidden, "AI hidden")}</div>
      ${daily.some((d) => d.replies) ? chartBox("Replies per day", "Last 7 days", bars) : `<div class="hint" style="margin-top:6px">No auto-replies in the last 7 days yet - the chart fills in as the bot replies.</div>`}`;
    if (daily.some((d) => d.replies)) chartTip($(".dbot .cwrap"), bars.pts);
    // ---- best times
    if (bt && bt.ranked) {
      const hours = Array.from({ length: 16 }, (_, i) => i + 8), score = Object.fromEntries(bt.ranked.map((r) => [r.hour, r.score]));
      const tb = barsSvg(hours.map((h) => Math.round(score[h] || 0)), hours.map((h) => String(h)), () => "best", 3);
      $(".dtimes").innerHTML = chartBox("Best times to post", `India time · your best: ${bt.hours.map((h) => h + ":00").join(", ")} · from ${bt.basedOn} posts`, tb);
      chartTip($(".dtimes .cwrap"), tb.pts.map((p, i) => ({ ...p, label: `${hours[i]}:00 - ${score[hours[i]] ? (bt.hours.includes(hours[i]) ? "one of your best" : "ok") : "few posts"}` })));
    } else $(".dtimes").innerHTML = `<div class="ctitle">Best times to post</div><div class="hint">Not available right now.</div>`;
    // ---- what's next
    const up = posts.filter((p) => p.status === "scheduled").sort((a, b) => a.publishAt - b.publishAt), failed = posts.filter((p) => p.status === "failed").length;
    const waiting = dms && dms.data ? dms.data.filter((t) => t.waiting).length : null, quota = stat && stat.publishingLimit;
    $(".dnext").innerHTML = `<div class="ctitle">Coming up</div>
      ${up.slice(0, 3).map((p) => `<div class="drow"><b>${new Date(p.publishAt).toLocaleDateString("en-GB", { weekday: "short" })} ${fmtDT(p.publishAt)}</b><span class="hint">${esc({ image: "Photo", reel: "Reel", carousel: "Carousel", story: "Story" }[p.type])} · ${esc((p.caption || "").slice(0, 40))}</span></div>`).join("") || `<div class="hint">Nothing scheduled.</div>`}
      <div class="dtiles small" style="margin-top:8px">${tile(up.length, "scheduled", "", "schedule")}${tile(failed, "failed", failed ? "down" : "", "schedule")}${tile(waiting == null ? "–" : waiting, "DMs waiting", waiting ? "warn" : "", "messages")}${tile(quota ? `${quota.quota_usage}/${quota.config?.quota_total ?? 100}` : "–", "posts used (24 h)")}</div>`;
    root.querySelectorAll("[data-go]").forEach((el) => (el.onclick = () => go(el.dataset.go)));
  }
  $(".dref").onclick = load;
  window.addEventListener("profilechange", () => { if ((root.closest(".page") || root).classList.contains("active")) load(); });
  return { show: async () => { await profiles.load().catch(() => {}); load(); } };
}
