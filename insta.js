// Instagram features: profiles (up to 5, top-right menu), Schedule tab, Comments tab, Messages tab, Auto-reply tab.
// Talks only to your own helper (Cloudflare), which talks to Instagram. Passwords go only to
// Instagram's own login page; the app never sees them, and never holds Instagram tokens.
import { suggest, remember, learn, loadStyle, styleSummary, classify } from "./replies.js";
import { checkPost, needsAlt, LIMITS } from "./rules.js";
import { openComposer } from "./composer.js";
import { openAiPage } from "./ai-ui.js";
const safeUrl = (u) => (/^https:\/\//i.test(String(u || "")) ? esc(u) : "#");   // only real web links (never javascript: etc.)
// dates are always shown day/month/year, e.g. 30/11/2026, 7:30 AM
const p2 = (n) => String(n).padStart(2, "0");
export const fmtD = (d) => (d = new Date(d), isNaN(d) ? "" : `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`);
const fmtT = (d) => new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
// 22/12/2026: "Updated 2 min ago" lines - they count up by themselves every 30 s
export function stamp(el, at = Date.now(), pre = "Updated") { if (!el) return; el.dataset.at = at; el.dataset.pre = pre; el.classList.add("upd"); tickStamps(); }
function tickStamps() {
  document.querySelectorAll(".upd[data-at]").forEach((e) => {
    const at = +e.dataset.at, m = Math.floor((Date.now() - at) / 60000), d = new Date(at), today = d.toDateString() === new Date().toDateString();
    const t = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
    e.textContent = `🕒 ${e.dataset.pre || "Updated"} ` + (m < 1 ? "just now" : m < 60 ? `${m} min ago` : today ? `at ${t}` : `on ${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")} at ${t}`);
  });
}
setInterval(tickStamps, 30000);
export const fmtDT = (d) => (isNaN(new Date(d)) ? "" : `${fmtD(d)}, ${fmtT(d)}`);
// Instagram gives no text for GIF / sticker comments -> say so (tap "Post" / "Open on Instagram" to see it)
// "See GIF" opens that exact comment in Instagram (instagram.com/p/<code>/c/<comment id>/) - apps get no picture for it
// GIF / sticker comments: Instagram gives apps no picture for them, and neither Instagram's app nor its website
// can jump to one comment from a link. So: open the post + say exactly where to find it.
const igPost = (permalink) => (/^https:\/\/www\.instagram\.com\/(p|reel|tv)\/[\w-]+\/?/.test(String(permalink || "")) ? permalink : null);
const agoTxt = (t) => { const m = (Date.now() - Date.parse(t || 0)) / 6e4; return !t || isNaN(m) ? "" : m < 60 ? `${Math.max(1, Math.round(m))} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const ctext = (t, permalink, user, at) => {
  if (String(t || "").trim()) return esc(t);
  const u = igPost(permalink), when = agoTxt(at);
  return `<span class="gifc">🎞 GIF / sticker</span>${u ? ` <a class="btn small gifsee" href="${safeUrl(u)}" target="_blank" rel="noopener">See GIF ↗</a>` : ""}
    <div class="hint gifhow">In Instagram: open the comments → tap the sort button (“For you”) → <b>Most recent</b> → find <b>@${esc(user || "")}</b>${when ? `, ${when}` : ""}.</div>`;
};
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// ⓘ: a small info icon; the long explanation opens under it on tap (closes when you tap anywhere else)
export const info = (html) => `<details class="info"><summary aria-label="More info" title="More info">i</summary><div class="ipop">${html}</div></details>`;
// 09/12/2026: show the last data at once, then refresh it (Instagram's message calls take 3-7 s)
const memo = {
  get(k, maxAge = 864e5) { try { const v = JSON.parse(localStorage.getItem("aitr.c." + k)); return v && Date.now() - v.t < maxAge ? v.d : null; } catch (e) { return null; } },
  set(k, d) { try { localStorage.setItem("aitr.c." + k, JSON.stringify({ t: Date.now(), d })); } catch (e) { memo.trim(); } },
  trim() { Object.keys(localStorage).filter((k) => k.startsWith("aitr.c.dmt:")).forEach((k) => localStorage.removeItem(k)); },
};
if (!window.__infoClose) { window.__infoClose = 1; document.addEventListener("click", (e) => document.querySelectorAll("details.info[open]").forEach((d) => { if (!d.contains(e.target)) d.open = false; })); }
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
  // 19/12/2026: the profile button at the top already shows @you and switches - this row only appears when something needs you
  if (c && !profiles.error) { const none = document.createElement("div"); none.className = "who-none"; return none; }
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
    <button class="np-plus" aria-label="New post"><span>＋</span></button>
    <div><b>New post</b><div class="hint">You add everything yourself. Hidden AI tags & logos are removed automatically.</div></div>
    <div class="hint quota" style="width:100%"></div>
  </div>
  <div class="card ncard"></div>
  <div class="row" style="justify-content:space-between"><b class="ptitle">Posts</b><button class="btn small refresh">Refresh</button></div>
  <div class="plist"></div></div>`;
  const $ = (s) => root.querySelector(s);
  // ---------------------------------------------------------------- ＋ New post / Edit: the Instagram-style steps (composer.js)
  const D = { api, profiles, esc, checkPost, LIMITS, prepare, fmtDT, tools, getCleaned,
    captions: { list: () => JSON.parse(localStorage.getItem(LS.captions) || "[]"), add: (c) => localStorage.setItem(LS.captions, JSON.stringify([...JSON.parse(localStorage.getItem(LS.captions) || "[]"), c])) },
    mediaUrl: (m) => `${cfg().url}/m/${encodeURIComponent(m.id)}.${encodeURIComponent(m.ext)}` };
  const done = (p, now) => { list(); const w = profiles.current(); toast(now ? `Sent - it will appear on @${w.username} within a few minutes.` : `Scheduled for ${fmtDT(p.publishAt)} ✓`); };
  const compose = (opts = {}) => { try { profiles.q(); } catch (e) { return alert(e.message); } openComposer(D, { ...opts, onDone: done }); };
  $(".np-plus").onclick = () => compose();
  function toast(t) { const d = document.createElement("div"); d.className = "toast"; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 3500); }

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
    $(".calplan").onclick = () => compose({ day: sel });
  }
  root.querySelectorAll(".seg2 button").forEach((b) => (b.onclick = () => { localStorage.setItem("aitr.calView", b.dataset.v); drawCal(); }));
  // the photos/videos of a post that is still waiting (served by your helper until it is posted)
  const murl = (m) => `${cfg().url}/m/${encodeURIComponent(m.id)}.${encodeURIComponent(m.ext)}`;
  const mthumb = (m, i, car) => `<div class="pth">${m.kind === "video" ? `<video src="${murl(m)}#t=0.5" muted playsinline preload="metadata"></video>` : `<img src="${murl(m)}" alt="" loading="lazy">`}${car && i === 0 ? `<span class="cover">COVER</span>` : ""}</div>`;
  const LABEL = { scheduled: ["Scheduled", "var(--accent)"], processing: ["Posting...", "var(--warn)"], published: ["Posted ✓", "var(--ok)"], failed: ["Failed", "var(--bad)"], cancelled: ["Cancelled", "var(--muted)"] };
  let lastKey = null;
  async function list() {
    const c = profiles.current();
    $(".who-slot").replaceChildren(whoLine(menu));
    $(".sched-body").style.display = c ? "" : "none";
    if (!c) return;
    $(".ptitle").textContent = `Posts on @${c.username}`;
    try {
      const posts = await api("GET", `/api/posts?${profiles.q()}`);
      calPosts = posts; drawCal();
      const up = posts.filter((p) => p.status === "scheduled" || p.status === "processing").sort((a, b) => a.publishAt - b.publishAt);
      const rest = posts.filter((p) => !up.includes(p)).sort((a, b) => (b.publishedAt || b.publishAt) - (a.publishedAt || a.publishAt));
      const all = [...up, ...rest];
      // 22/12/2026: nothing changed -> the list is left alone; changed -> swapped in one go (no blank list)
      const key = JSON.stringify(all.map((p) => [p.id, p.status, p.publishAt, p.publishedAt, p.caption, p.error, p.permalink]));
      if (key === lastKey && $(".plist").children.length) return;
      const calm = !!lastKey && $(".plist").children.length > 0; lastKey = key;
      schedPager?.stop(); if (!calm) $(".plist").innerHTML = "";
      schedPager = pager($(".plist"), async (at) => { const i = at || 0; return { items: all.slice(i, i + 10), next: i + 10 < all.length ? i + 10 : null }; }, (items, first, plist) => {
      plist.insertAdjacentHTML("beforeend", items.map((p) => {
        const [l, col] = LABEL[p.status] || [p.status, ""];
        const waiting = p.status === "scheduled" || p.status === "failed" || p.status === "processing";
        return `<div class="card"><div class="row" style="justify-content:space-between;margin:0"><b>${esc({ image: "Photo", reel: "Reel", carousel: "Carousel", story: "Story" }[p.type])} - ${fmtDT(p.publishedAt || p.publishAt)}</b><span style="color:${col}">${l}</span></div>
          ${waiting && p.media && p.media.length ? `<div class="pthumbs">${p.media.map((m, i) => mthumb(m, i, p.type === "carousel")).join("")}</div>` : ""}
          <div class="hint">${esc((p.caption || "").slice(0, 120))}</div>
          ${waiting && p.firstComment ? `<div class="hint">First comment: ${esc(p.firstComment.slice(0, 80))}</div>` : ""}
          ${waiting && p.audio ? `<div class="hint">♪ ${esc(p.audio.title)}${p.audio.artist ? ` - ${esc(p.audio.artist)}` : ""}</div>` : ""}
          ${waiting && p.poll ? `<div class="hint">📊 Poll: ${esc(p.poll.options.join(" / "))}</div>` : waiting && p.prompt ? `<div class="hint">💬 Comment prompt</div>` : ""}
          ${waiting && p.collaborators && p.collaborators.length ? `<div class="hint">🤝 with ${p.collaborators.map((u) => "@" + esc(u)).join(", ")}</div>` : ""}
          ${waiting && p.tags && p.tags.some((t) => t.length) ? `<div class="hint">👤 tagged: ${[...new Set(p.tags.flat().map((t) => "@" + t.username))].map(esc).join(", ")}</div>` : ""}
          ${waiting && p.alsoStory ? `<div class="hint">+ also shared as a Story</div>` : ""}${waiting && p.trial ? `<div class="hint">Trial reel</div>` : ""}
          ${p.error ? `<div class="hint" style="color:var(--bad)">${esc(p.error)}</div>` : ""}
          <div class="row">${p.permalink ? `<a class="btn small" href="${safeUrl(p.permalink)}" target="_blank" rel="noopener">Open on Instagram</a>` : ""}
          ${p.status === "scheduled" || p.status === "failed" ? `<button class="btn small primary pedit" data-id="${p.id}">✏️ Edit</button><button class="btn small pnow" data-id="${p.id}">Post now</button>` : ""}
          ${p.status !== "processing" ? `<button class="btn small pdel" data-id="${p.id}">${p.status === "scheduled" ? "Cancel" : "Remove from list"}</button>` : ""}</div></div>`;
      }).join(""));
      plist.querySelectorAll(".pth img:not([data-on]), .pth video:not([data-on])").forEach((m) => { m.dataset.on = 1; m.addEventListener("error", () => m.parentNode.classList.add("gone")); });
      plist.querySelectorAll(".pedit:not([data-on])").forEach((b) => { b.dataset.on = 1; b.onclick = () => { const p = all.find((x) => x.id === b.dataset.id); if (p) compose({ existing: p }); }; });
      plist.querySelectorAll(".pnow:not([data-on])").forEach((b) => { b.dataset.on = 1; b.onclick = async () => { try { await api("POST", `/api/posts/${b.dataset.id}/now`); list(); } catch (e) { alert(e.message); } }; });
      plist.querySelectorAll(".pdel:not([data-on])").forEach((b) => { b.dataset.on = 1; b.onclick = async () => { if (!confirm("Sure?")) return; try { await api("DELETE", `/api/posts/${b.dataset.id}`); list(); } catch (e) { alert(e.message); } }; });
      return items.length;
      }, { empty: `No posts yet for @${c.username}.`, more: "Load more posts", swap: calm });
      api("GET", `/api/status?${profiles.q()}`).then((s) => { $(".quota").textContent = s.publishingLimit ? `Posts used in the last 24 h on @${c.username}: ${s.publishingLimit.quota_usage}/${s.publishingLimit.config?.quota_total ?? "?"}` : ""; }).catch(() => {});
    } catch (e) { $(".plist").innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
  }
  $(".refresh").onclick = list;
  window.addEventListener("profilechange", () => { if ((root.closest(".page") || root).classList.contains("active")) list(); });
  // ---------------------------------------------------------------- 💬 comment for my next post (17/12/2026)
  // For posts you schedule in Instagram itself: write the comment + the time it should go up (e.g. 7:31 AM).
  // At that time the helper puts it on your newest post (posted in the hour before - or it waits up to 2 hours).
  // Instagram doesn't let apps pin: you get a notification + "Pin it" opens the post.
  const hm = (t) => { const [h, m] = String(t || "").split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
  const nextSlot = () => { const n = new Date(), m = n.getHours() * 60 + n.getMinutes(); return m < 7 * 60 + 31 || m >= 17 * 60 + 1 + 120 ? "07:31" : m < 17 * 60 + 1 ? "17:01" : "07:31"; };
  // the day for a time: today if that time is still ahead, else tomorrow (India time = the phone's time)
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const dayFor = (t) => { const [h, m] = t.split(":").map(Number), d = new Date(); if (d.getHours() * 60 + d.getMinutes() > h * 60 + m) d.setDate(d.getDate() + 1); return ymd(d); };
  const dmy = (x) => x.split("-").reverse().join("/");
  const dayName = (x) => { const t = ymd(new Date()), n = new Date(); n.setDate(n.getDate() + 1); return x === t ? "today" : x === ymd(n) ? "tomorrow" : dmy(x); };
  let ncData = null, ncLast = null;
  async function ncLoad() {
    const box = $(".ncard"); let q;
    try { q = profiles.q(); } catch (e) { box.innerHTML = ""; return; }
    try { ncData = await api("GET", `/api/nextcomment?${q}`); } catch (e) { box.innerHTML = `<b>💬 Comment for my next post</b><div class="hint">${esc(e.message)}</div>`; return; }
    const k = JSON.stringify(ncData); if (k === ncKey && $(".ncard .nctxt")) return; ncKey = k;
    const keep = $(".ncard .nctxt") ? { t: $(".ncard .nctxt").value, m: $(".ncard .ncmode").value, h: $(".ncard .nctime").value, d: $(".ncard .ncdate").value } : null;
    ncPaint();
    if (keep && (keep.t || keep.m !== "time")) { const B = $(".ncard"); B.querySelector(".nctxt").value = keep.t; B.querySelector(".ncmode").value = keep.m; B.querySelector(".nctime").value = keep.h; B.querySelector(".ncdate").value = keep.d; B.querySelector(".ncmode").dispatchEvent(new Event("change")); }
  }
  let ncKey = null;
  function ncPaint() {
    const box = $(".ncard"), d = ncData, waiting = d.list.filter((i) => i.status === "waiting" && !i.every), every = d.list.filter((i) => i.every), past = d.list.filter((i) => !i.every && i.status !== "waiting").slice(0, 20);
    const when = (i) => (i.mode === "time" ? `goes up at <b>${hm(i.time)}</b> ${i.date ? `<b>${dayName(i.date)}</b>${dayName(i.date) === dmy(i.date) ? "" : ` (${dmy(i.date)})`}` : "(the next one)"} on your newest post` : "goes on your <b>next post</b> as soon as it's up");
    const row = (i) => {
      const st = i.every ? `🔁 every new post${i.uses && i.uses.length ? ` · used ${i.uses.length}×, last ${fmtDT(i.uses[i.uses.length - 1].at)}` : ""}`
        : i.status === "waiting" ? `⏳ waiting · ${when(i)}` : i.status === "done" ? `✅ added ${fmtDT(i.doneAt)}` : `⚠️ couldn't add: ${esc(i.error || "")}`;
      const link = i.status === "done" && i.permalink ? i.permalink : i.every && i.uses && i.uses.length ? i.uses[i.uses.length - 1].permalink : null;
      return `<div class="ncrow ${i.status}" data-id="${i.id}"><div class="nctext selectable">${esc(i.text)}</div><div class="hint">${st}</div>
        <div class="row" style="margin:4px 0 0;gap:6px">${link ? `<a class="btn small primary" href="${esc(link)}" target="_blank" rel="noopener">📌 Open post to pin it</a>` : ""}${i.status === "failed" ? `<button class="btn small ncretry">Try on next post</button>` : ""}<button class="btn small ncdel">${i.status === "waiting" || i.every ? "Cancel" : "Remove"}</button></div></div>`;
    };
    box.innerHTML = `<div class="row" style="justify-content:space-between;margin:0"><b>💬 Comment for my next post ${info("<p>For posts you schedule in Instagram: write your comment and the time it should go up. At that time it's added to your newest post (or as soon as the post appears, up to 2 hours later).</p><p>Instagram doesn't let apps pin - you'll get a notification, then tap <b>📌 Open post to pin it</b>.</p><p><b>At a time</b> - pick the day and the time, e.g. <b>tomorrow 7:31 AM</b> for tomorrow's 7:30 post (leave the date empty = the next one, any day): at 7:31 the comment goes on your newest post if it went up in the hour before. If it's late, the helper keeps looking for 2 hours.</p><p><b>Next post</b> - on whatever you post next.</p><p><b>Every new post</b> - used again for each new post; if you add several, they take turns (better than the same text every day).</p><p>It never goes on a post from before you saved it, and only one saved comment goes on each post.</p>")}</b><label style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" class="ncon" ${d.on ? "checked" : ""}> On</label></div>
      <div style="height:6px"></div>
      <textarea class="nctxt" rows="3" placeholder="Your comment - e.g. a question to pin"></textarea>
      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center;margin:6px 0">
        <select class="ncmode"><option value="time">At a time</option><option value="next">On my next post</option><option value="every">On every new post</option></select>
        <input type="time" class="nctime" value="${nextSlot()}"><input type="date" class="ncdate" value="${dayFor(nextSlot())}" min="${ymd(new Date())}"><button class="btn small ncq" data-t="07:31">7:31 AM</button><button class="btn small ncq" data-t="17:01">5:01 PM</button>
      </div>
      <div class="ncpick"></div>
      <div class="row" style="margin:0 0 6px"><button class="btn primary ncsave">Save comment</button></div><div class="ncmsg"></div>
      ${waiting.length || every.length ? `<details class="ncfold"${window.__ncW ? " open" : ""} ontoggle="window.__ncW=this.open"><summary><span>⏳ Waiting <span class="ncn">${waiting.length + every.length}</span></span><span class="arr">▾</span></summary>
        ${waiting.map(row).join("")}${every.length ? `<h4 class="fanh">🔁 On every new post</h4>${every.map(row).join("")}` : ""}</details>` : ""}
      ${past.length ? `<details class="ncfold"${window.__ncD ? " open" : ""} ontoggle="window.__ncD=this.open"><summary><span>✅ Done <span class="ncn">${past.length}</span></span><span class="arr">▾</span></summary>${past.map(row).join("")}</details>` : ""}`;
    const mode = box.querySelector(".ncmode"), time = box.querySelector(".nctime"), date = box.querySelector(".ncdate");
    // 18/12/2026: what is chosen, said plainly (the phone's date box may show another format) + the quick button lights up
    const pick = box.querySelector(".ncpick"), full = (x) => { const d = new Date(x + "T12:00:00"); return `${d.toLocaleDateString("en-IN", { weekday: "short" })} ${dmy(x)}`; };
    const show = () => {
      const t = mode.value === "time";
      box.querySelectorAll(".ncq").forEach((b) => b.classList.toggle("on", t && b.dataset.t === time.value));
      pick.innerHTML = t ? (time.value ? `🕒 Selected: <b>${hm(time.value)}</b> · <b>${date.value ? `${dayName(date.value) === dmy(date.value) ? "" : dayName(date.value) + ", "}${full(date.value)}` : "the next one, any day"}</b>` : "🕒 Pick a time")
        : mode.value === "next" ? "🕒 Selected: <b>my next post</b>, as soon as it's up" : "🔁 Selected: <b>every new post</b>";
    };
    const sync = () => { const t = mode.value === "time"; time.style.display = date.style.display = t ? "" : "none"; box.querySelectorAll(".ncq").forEach((b) => (b.style.display = t ? "" : "none")); show(); };
    if (ncLast) { mode.value = ncLast.mode; time.value = ncLast.time; date.value = ncLast.date; }      // after Save: the form keeps what you chose
    mode.onchange = sync; time.oninput = time.onchange = show; date.oninput = date.onchange = show; sync();
    box.querySelectorAll(".ncq").forEach((b) => (b.onclick = () => { time.value = b.dataset.t; date.value = dayFor(b.dataset.t); show(); }));
    const q = () => profiles.q(), msg = box.querySelector(".ncmsg");
    box.querySelector(".ncon").onchange = async (e) => { try { ncData = await api("POST", `/api/nextcomment/settings?${q()}`, { on: e.target.checked }); } catch (x) { alert(x.message); } ncPaint(); };
    box.querySelector(".ncsave").onclick = async () => {
      const text = box.querySelector(".nctxt").value.trim(), m = mode.value;
      if (!text) { msg.className = "ncmsg bad"; msg.textContent = "Write the comment first."; return; }
      const said = m === "time" ? `It goes up at ${hm(time.value)}${date.value ? ", " + dayName(date.value) + (dayName(date.value) === dmy(date.value) ? "" : ` (${dmy(date.value)})`) : ""} on your newest post.` : m === "next" ? "It goes on your next post as soon as it's up." : "It's used on every new post.";
      const sb = box.querySelector(".ncsave"); sb.disabled = true; sb.textContent = "Saving…";
      try {
        ncData = await api("POST", `/api/nextcomment?${q()}`, { text, mode: m === "time" ? "time" : "next", time: time.value, date: date.value || null, every: m === "every" });
        ncLast = { mode: m, time: time.value, date: date.value }; ncPaint(); const m2 = $(".ncard .ncmsg"); m2.className = "ncmsg good"; m2.innerHTML = `✅ <b>Your comment has been saved successfully.</b> ${esc(said)}`; setTimeout(() => m2.isConnected && (m2.innerHTML = "", m2.className = "ncmsg"), 9000);
        const w = $(".ncard .ncrow.waiting, .ncard .ncrow"); if (w) { const f = w.closest("details"); if (f) { f.open = true; window.__ncW = true; } w.classList.add("justsaved"); }
        toast("✅ Comment saved");
      } catch (x) { msg.className = "ncmsg bad"; msg.textContent = x.message; sb.disabled = false; sb.textContent = "Save comment"; }
    };
    box.querySelectorAll(".ncdel").forEach((b) => (b.onclick = async () => { const id = b.closest(".ncrow").dataset.id; if (!confirm("Remove this comment from the list? (Nothing changes on Instagram.)")) return; try { ncData = await api("DELETE", `/api/nextcomment/${id}?${q()}`); ncPaint(); } catch (x) { alert(x.message); } }));
    box.querySelectorAll(".ncretry").forEach((b) => (b.onclick = async () => { const id = b.closest(".ncrow").dataset.id; try { ncData = await api("POST", `/api/nextcomment/${id}?${q()}`, { retry: true }); ncPaint(); } catch (x) { alert(x.message); } }));
  }
  return { show: async () => { await profiles.load().catch(() => {}); list(); ncLoad(); }, refresh: () => { list(); ncLoad(); } };
}


// ---------------------------------------------------------------- "load more as you scroll"
// Lists show 10 items, then load the next 10 when you scroll near the end (or tap "Load more").
// load(cursor) -> { items, next }   (cursor is null for the first page)
// add(items)   -> puts them on screen, returns how many were shown (filters may hide some)
// top: true    -> older items appear ABOVE (chat), loaded when you scroll up
// 19/12/2026: grey placeholder cards while the first page loads, and a friendly empty screen
const SKELETON = `<div class="skelcards">${'<div class="card skelcard"><span class="skel" style="width:40%"></span><span class="skel"></span><span class="skel" style="width:75%"></span></div>'.repeat(3)}</div>`;
function emptyBox(t) {
  if (!t) return "";
  const icon = (String(t).match(/\p{Extended_Pictographic}/u) || [])[0] || "✨", words = String(t).replace(/\s*\p{Extended_Pictographic}\uFE0F?/gu, "").trim();
  return `<div class="emptybox"><div class="eic">${icon}</div><div>${esc(words)}</div></div>`;
}
export function pager(list, load, add, { empty = "Nothing here.", top = false, more: label = "Load more", auto = true, swap = false } = {}) {
  const tail = document.createElement("div"); tail.className = "more";
  // 22/12/2026: swap = pull-down / Refresh - the old cards stay on screen (no blank list, no skeleton) until the new
  // first page is ready, then the list is swapped in one go with no fade-in. add() gets the box to fill as 3rd value.
  const calm = swap && list.children.length > 0, box = calm ? list.cloneNode(false) : list;
  if (!calm) top ? list.before(tail) : list.after(tail);
  let next = null, first = true, busy = false, done = false, shown = 0, alive = true;
  const near = () => { if (!tail.offsetParent) return false; const r = tail.getBoundingClientRect(); return r.top < innerHeight + 120 && r.bottom > -120; };
  const idle = () => { tail.innerHTML = done ? (shown ? "" : emptyBox(typeof empty === "function" ? empty() : empty)) : `<button class="btn small more-btn">${esc(label)}</button>`; const b = tail.querySelector(".more-btn"); if (b) b.onclick = go; };
  async function go() {
    if (busy || done || !alive) return;
    busy = true; tail.innerHTML = first && !top ? SKELETON : `<p class="hint loadline"><span class="spin"></span> Loading…</p>`;
    try {
      const r = await load(first ? null : next);
      if (!alive) return;
      const wasFirst = first; first = false; next = r.next ?? null; done = next == null;
      const h = document.documentElement.scrollHeight;
      shown += add(r.items || [], wasFirst, box, calm && wasFirst);
      if (calm && wasFirst) { list.replaceWith(box); top ? box.before(tail) : box.after(tail); }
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

// one tap on a comment -> it is in Notes
const NOTE_BTN = `<button class="btn small ghost noteit">📝 Note</button>`;
async function addNote(btn, n) {
  btn.disabled = true;
  try { const r = await api("POST", `/api/auto/notes?${profiles.q()}`, n); btn.textContent = r.already ? "✓ Already noted" : "✓ Noted"; }
  catch (e) { btn.disabled = false; alert(e.message); }
}
const noteOf = (i) => ({ from: String(i.id), comment: i.text || "(GIF / sticker)", user: i.user, permalink: i.permalink });

// ---------------------------------------------------------------- Comments tab
export function setupComments(root, menu) {
  root.innerHTML = `<div class="who-slot"></div>
  <div class="cbody">
  <div class="card style-card"><div class="row" style="margin:0;align-items:center;justify-content:space-between"><span><b>Your reply style</b> <details class="info"><summary aria-label="More info" title="More info">i</summary><div class="ipop style-sum"></div></details></span>
    <button class="btn small learn">Learn my style</button></div><span class="hint learn-msg"></span></div>
  <div class="feed-wrap">
    <div class="row" style="justify-content:space-between"><b>Recent posts</b><button class="btn small refresh">↻ Refresh</button></div>
    <div class="hint rmsg" style="margin:-4px 2px 8px"></div>
    <div class="hint cupd" style="margin:-4px 2px 8px"></div>
    <div class="feed"></div>
  </div>
  <div class="cview" hidden>
    <div class="row" style="justify-content:space-between"><button class="btn small back">← All posts</button><button class="btn small prefresh">↻ Refresh</button></div>
    <div class="hint prmsg" style="margin:-4px 2px 8px"></div>
    <div class="pgrid">
      <div class="pleft">
        <div class="row"><label class="hint"><input type="checkbox" class="unanswered" checked> Only comments I haven't replied to</label></div>
        <div class="phead"></div>
        <aside class="pstats pstats-m"></aside>
        <div class="clist"></div>
      </div>
      <aside class="pstats pstats-d"></aside>
    </div>
  </div></div>`;
  const $ = (s) => root.querySelector(s);
  let current = null, posts = [], feedPager = null, cPager = null, feedScroll = 0;
  // all pictures of a post: carousel -> every item; video -> its cover image
  const pics = (m) => (m.children && m.children.data && m.children.data.length ? m.children.data : [m])
    .map((x) => x.media_type === "VIDEO" ? (x.thumbnail_url || "") : (x.media_url || x.thumbnail_url || "")).filter(Boolean);
  const kindIcon = (m) => m.media_type === "CAROUSEL_ALBUM" ? "▦" : (m.media_type === "VIDEO" || m.media_product_type === "REELS") ? "▶" : "";
  const ago = (t) => { const d = (Date.now() - new Date(t)) / 864e5; return d < 1 ? "today" : d < 2 ? "yesterday" : d < 30 ? `${Math.floor(d)}d ago` : fmtD(t); };
  const showFeed = (on) => { $(".feed-wrap").hidden = !on; $(".style-card").style.display = on ? "" : "none"; $(".cview").hidden = on; (root.closest(".page") || root).classList.toggle("post-open", !on); };

  function feed(calm = false) {
    const c = profiles.current();
    $(".who-slot").replaceChildren(whoLine(menu));
    $(".cbody").style.display = c ? "" : "none";
    feedPager?.stop(); cPager?.stop(); posts = []; if (!calm) $(".feed").innerHTML = "";
    if (!c) return;
    showFeed(true);
    styleCard(root);
    if (!localStorage.getItem(`aitr.style.${c.username}`) && !learnTried[c.username]) { learnTried[c.username] = 1; $(".learn").click(); }   // learn once automatically
    const q = profiles.q();
    feedPager = pager($(".feed"),
      async (after) => { const r = await api("GET", `/api/feed?limit=10&${q}${after ? `&after=${encodeURIComponent(after)}` : ""}`); return { items: r.data || [], next: r.next }; },
      (items, first, box) => {
        posts.push(...items);
        box.insertAdjacentHTML("beforeend", items.map((m) => {
          const ps = pics(m), n = ps.length, k = kindIcon(m);
          return `<div class="plist-row post" data-id="${m.id}">
            <div class="pthumb"><img src="${esc(ps[0] || "")}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">${n > 1 ? `<span class="badge">1/${n}</span>` : k ? `<span class="badge">${k}</span>` : ""}</div>
            <div class="pinfo"><div class="cap">${esc(m.caption || "(no caption)")}</div>
              <div class="stats"><span>♥ ${m.like_count ?? 0}</span><span>💬 ${m.comments_count ?? 0}</span>${m.views != null ? `<span>👁 ${m.views >= 10000 ? (m.views / 1000).toFixed(m.views >= 100000 ? 0 : 1) + "k" : m.views}</span>` : ""}<span>${ago(m.timestamp)}</span></div>
              ${n > 1 ? `<div class="minis">${ps.slice(0, 5).map((u) => `<img src="${esc(u)}" alt="" loading="lazy">`).join("")}${n > 5 ? `<span>+${n - 5}</span>` : ""}</div>` : ""}</div>
            <span class="chev">›</span></div>`;
        }).join(""));
        box.querySelectorAll(".post:not([data-on])").forEach((d) => { d.dataset.on = 1; d.onclick = () => open(d.dataset.id); });
        if (first) stamp($(".cupd"));
        return items.length;
      }, { empty: `No posts found on @${c.username}.`, more: "Load more posts", swap: calm });
  }

  function open(id) {
    current = id; feedScroll = window.scrollY; showFeed(false);
    window.scrollTo(0, 0);
    const m = posts.find((x) => x.id === id);
    $(".phead").innerHTML = m ? `<div class="swipe">${pics(m).map((u) => `<img src="${esc(u)}" alt="">`).join("")}</div>
      <div class="hint selectable" style="margin:0 2px 10px">${esc((m.caption || "").slice(0, 300))}</div>
      ${m.permalink ? `<a class="btn small" href="${safeUrl(m.permalink)}" target="_blank" rel="noopener">Open on Instagram</a>` : ""}` : "";
    $(".clist").innerHTML = "";
    showSavedStats(id);
    cPager?.stop();
    const me = profiles.current().username, q = profiles.q(), onlyNew = $(".unanswered").checked;
    cPager = pager($(".clist"),
      async (after) => { const r = await api("GET", `/api/comments?media=${id}&limit=10&${q}${after ? `&after=${encodeURIComponent(after)}` : ""}`); return { items: r.data || [], next: r.next }; },
      (all) => {
        // 16/12/2026: YOUR comment (e.g. pinned) shows too when someone answered it and you haven't replied to them yet
        const unanswered = (c) => (c.replies?.data || []).filter((r, k, a) => r.username && r.username !== me && !a.slice(k + 1).some((x) => x.username === me && (x.text || "").toLowerCase().includes("@" + r.username.toLowerCase())));
        // 16/12/2026: your own comments (pinned questions) live in the 📌 Pinned tab - not repeated here as "waiting"
        const show = onlyNew ? all.filter((c) => c.username !== me && !(c.replies?.data || []).some((r) => r.username === me)) : all;
        $(".clist").insertAdjacentHTML("beforeend", show.map((c) => {
          const s = suggest(c, me), tag = { spam: ["Looks like spam", "var(--bad)"], careful: ["Negative - answer yourself", "var(--warn)"], question: ["Question - you may want to write your own answer", "var(--accent)"], mention: ["Tags a friend - a reply is optional", "var(--muted)"] }[s.kind];
          const own = c.username === me, open_ = own ? new Set(unanswered(c).map((r) => r.id)) : new Set();
          return `<div class="card cm" data-id="${c.id}">
            ${own ? `<div class="convtag" style="margin-bottom:6px">📌 Your comment - its replies are in the 📌 Pinned tab</div>` : ""}
            <div class="row" style="justify-content:space-between;margin:0"><b>@${esc(c.username || "someone")}</b><span class="hint">${c.timestamp ? fmtDT(c.timestamp) : ""}${c.hidden ? " - hidden" : ""}</span></div>
            <div>${ctext(c.text, m && m.permalink, c.username, c.timestamp)}</div>${tag && !own ? `<div class="hint" style="color:${tag[1]}">${tag[0]}</div>` : ""}
            ${(c.replies?.data || []).map((r) => `<div class="hint rline" style="margin-left:12px${open_.has(r.id) ? ";color:var(--text)" : ""}">↳ @${esc(r.username)}: ${ctext(r.text, m && m.permalink, r.username, r.timestamp)}${r.username && r.username !== me ? ` <button class="btn small rto" data-u="${esc(r.username)}" style="padding:2px 9px;font-size:12px;margin-left:4px">↩ Reply</button>` : ""}</div>`).join("")}
            ${own ? "" : `<div class="row">${s.list.map((t) => `<button class="btn small sug">${esc(t)}</button>`).join("")}</div>`}
            <textarea class="inp rtext" rows="2" placeholder="${own ? "Tap ↩ Reply next to someone, then write..." : "Write a reply..."}"></textarea>
            <div class="row"><button class="btn small primary send">Reply</button><button class="btn small hide">${c.hidden ? "Unhide" : "Hide"}</button><button class="btn small del">Delete</button>${NOTE_BTN}</div></div>`;
        }).join(""));
        $(".clist").querySelectorAll(".cm:not([data-on])").forEach((card) => {
          card.dataset.on = 1;
          const cid = card.dataset.id, c = all.find((x) => x.id === cid), box = card.querySelector(".rtext");
          card.querySelector(".noteit").onclick = (e) => addNote(e.target, { from: cid, comment: c.text || "(GIF / sticker)", user: c.username, permalink: m && m.permalink });
          card.querySelectorAll(".sug").forEach((b) => (b.onclick = () => { box.value = b.textContent; box.focus(); }));
          // reply to someone who answered in this thread: Instagram puts it in the same thread, starting with @them
          card.querySelectorAll(".rto").forEach((b) => (b.onclick = () => { box.value = `@${b.dataset.u} ` + box.value.replace(/^@[\w.]+\s*/, ""); box.focus(); box.setSelectionRange(box.value.length, box.value.length); }));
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
  $(".back").onclick = () => { cPager?.stop(); cPager = null; current = null; sseq++; clearTimeout(sTimer); showFeed(true); window.scrollTo(0, feedScroll); };
  // 14/12/2026: Refresh = ask the helper to read new comments NOW (they go to Needs OK / Planned / Hidden like always), then reload
  async function checkNow(media, msgEl, btn) {
    btn.disabled = true; const old = btn.textContent; btn.textContent = "↻ Checking…"; msgEl.textContent = "Looking for new comments… (nothing is posted)";
    try {
      let r, guard = 0;
      let nw = 0;
      do { r = await api("POST", `/api/auto/check?${profiles.q()}`, media ? { media } : {}); nw += r.found || 0; } while (!r.done && ++guard < 20);
      msgEl.textContent = `Checked ✓ ${nw ? `${nw} new comment${nw > 1 ? "s" : ""} - see Needs OK / Planned below` : "no new comments"} · ${new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
      window.dispatchEvent(new Event("aitr:checked"));
    } catch (e) { msgEl.textContent = e.message; }
    btn.disabled = false; btn.textContent = old;
  }
  $(".refresh").onclick = async () => { await checkNow(null, $(".rmsg"), $(".refresh")); feed(); };
  $(".prefresh").onclick = async () => { const id = current; if (!id) return; await checkNow(id, $(".prmsg"), $(".prefresh")); if (current === id) { const y = window.scrollY; open(id); window.scrollTo(0, y); loadStats(id); } };

  // ---- 14/12/2026: how this post is doing (beside the comments on a wide screen, under the photo on a phone)
  // 14/12/2026 (your rule): post numbers are fetched ONLY when you tap "Get stats" / Refresh - never by themselves
  let sseq = 0, sTimer = null;
  function showSavedStats(id) {
    sseq++; $(".pstats-d").innerHTML = $(".pstats-m").innerHTML = "";
    const saved = memo.get("pstats:" + profiles.q() + ":" + id, 30 * 864e5), box = statsBox();
    if (saved) { paintStats(box, saved, true); return; }
    box.innerHTML = `<div class="card" style="text-align:center"><div class="ctitle">📊 How is this post doing?</div><div class="hint" style="margin:4px 0 10px">Views, reach, saves, shares, health check and more. Loaded only when you ask.</div><button class="btn primary sget">Get stats</button></div>`;
    box.querySelector(".sget").onclick = () => loadStats(id);
  }
  const wide = () => matchMedia("(min-width: 1000px)").matches;
  const statsBox = () => (wide() ? $(".pstats-d") : $(".pstats-m"));
  async function loadStats(id, quiet = false) {
    const my = ++sseq; clearTimeout(sTimer);
    $(".pstats-d").innerHTML = $(".pstats-m").innerHTML = "";
    const box = statsBox();
    const ck = "pstats:" + profiles.q() + ":" + id, saved = memo.get(ck, 864e5);
    if (!quiet) box.innerHTML = `<div class="shimmer"></div><div class="shimmer" style="height:180px"></div>`;
    try {
      const d = await api("GET", `/api/media/${id}/insights?${profiles.q()}`);
      if (my !== sseq || current !== id) return;
      d.fetchedAt = Date.now(); memo.set(ck, d);
      paintStats(statsBox(), d);
    } catch (e) { if (my === sseq) { if (saved) paintStats(statsBox(), saved, true); else box.innerHTML = `<div class="card"><div class="hint">Post stats aren't available: ${esc(e.message)}</div></div>`; } }
  }
  matchMedia("(min-width: 1000px)").addEventListener?.("change", () => { if (current) showSavedStats(current); });
  const k = (v) => (v == null ? "–" : v >= 10000 ? (v / 1000).toFixed(v >= 100000 ? 0 : 1) + "k" : Number(v).toLocaleString());
  const ago2 = (h) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`);
  function viewsSvg(d) {
    const at = Date.parse(d.at), cur = d.curve.map(([t, v]) => [(t - at) / 36e5, v]), nor = d.normalCurve.map(([t, v], i) => [(t - at) / 36e5, v]).filter((x) => x[1] != null);
    const pts0 = [[0, 0], ...cur], W = 320, Hh = 140, L = 8, R = 46, top = 12, bot = 18;
    const maxX = Math.max(1, ...pts0.map((p) => p[0])), maxY = Math.max(1, ...pts0.map((p) => p[1]), ...nor.map((p) => p[1]));
    const x = (h) => L + ((W - L - R) * h) / maxX, y = (v) => top + (Hh - top - bot) * (1 - v / maxY);
    const path = (ps) => ps.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(" ");
    let s = `<svg viewBox="0 0 ${W} ${Hh}" class="chart" role="img"><line x1="4" x2="${W - 4}" y1="${Hh - bot}" y2="${Hh - bot}" class="axis"/>`;
    if (nor.length > 1) s += `<path d="${path([[0, 0], ...nor])}" fill="none" stroke="#8b93a7" stroke-width="1.5" stroke-dasharray="4 4" opacity=".8" class="area"/>`;
    const lp = pts0[pts0.length - 1];
    s += `<path d="${path(pts0)} L${x(lp[0])},${Hh - bot} L${x(0)},${Hh - bot} Z" fill="${CH}" opacity=".12" class="area"/>`;
    s += `<path d="${path(pts0)}" fill="none" stroke="${CH}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" pathLength="1" class="draw"/>`;
    s += `<circle cx="${x(lp[0])}" cy="${y(lp[1])}" r="4.5" fill="${CH}" stroke="var(--panel)" stroke-width="2" class="endpt"/>`;
    s += `<text x="${x(lp[0]) + 7}" y="${y(lp[1]) + 4}" class="val">${esc(k(lp[1]))}</text>`;
    s += `<text x="${x(0)}" y="${Hh - 4}" class="tick">posted</text><text x="${x(maxX)}" y="${Hh - 4}" class="tick" text-anchor="end">${esc(ago2(maxX))}</text>`;
    const pts = cur.map(([h, v]) => ({ x: x(h), label: `${ago2(h)} after posting: ${v.toLocaleString()} views` }));
    return { svg: s + `</svg>`, pts: pts.length ? pts : [{ x: x(0), label: "posted" }] };
  }
  function paintStats(box, d, old = false) {
    if (!box) return;
    const N = d.numbers || {}, nm = d.normal || {}, R_ = d.rates || {}, H = d.health;
    const hl = H ? { great: ["Doing great", `${H.ratio}× your normal views (vs ${H.how}).`], normal: ["Normal", `About your usual views (${H.ratio}× vs ${H.how}).`],
      slow: ["A bit slow", `${Math.round(H.ratio * 100)}% of your usual views (vs ${H.how}).`], low: ["Much lower than usual", `Only ${Math.round(H.ratio * 100)}% of your usual views (vs ${H.how}). Instagram may be showing it to fewer people.`],
      learning: ["Health check is learning", "The helper now saves each post's views every hour. After 2-3 posts it can tell you if a new post is slower or faster than your normal."] }[H.level] : null;
    const tl = (v, label) => `<div class="dtile"><b>${v}</b><span>${label}</span></div>`;
    const pct = (v) => (v == null ? "–" : v + "%");
    const chip = (a, b) => { if (a == null || !b) return `<span class="chip same">–</span>`; const p = Math.round((a / b - 1) * 100); return `<span class="chip ${p > 5 ? "up" : p < -5 ? "down" : "same"}">${p > 0 ? "+" : ""}${p}%</span>`; };
    const meter = (label, v, max, i, note = "") => v == null ? "" : `<div class="meter"><div class="ml"><b>${label}</b><span>${pct(v)}${note}</span></div><div class="mt"><div class="mf" style="--w:${Math.min(100, (v / max) * 100)}%;--d:${i * 90}ms"></div></div></div>`;
    const vc = d.curve && d.curve.length > 1 ? viewsSvg(d) : null;
    const peak = (() => { const c = d.curve || []; let best = null; for (let i = 1; i < c.length; i++) { const g = c[i][1] - c[i - 1][1], hrs = (c[i][0] - c[i - 1][0]) / 36e5; if (hrs > 0.3 && hrs < 3 && (!best || g / hrs > best.g)) best = { g: Math.round(g / hrs), t: c[i][0] }; } return best; })();
    box.innerHTML = `
      <div class="card">
        <div class="hero"><div><div class="big count">${(N.views ?? 0).toLocaleString()}</div><div class="bigl">views · ${ago2(d.ageH)} old</div></div>
          ${d.lastHour && d.lastHour.views > 0 ? `<span class="delta">+${d.lastHour.views.toLocaleString()} in ${d.lastHour.mins} min</span>` : ""}</div>
        ${hl ? `<div class="health ${H.level}" style="margin-top:12px"><span class="dot"></span><div><b>${hl[0]}</b>${esc(hl[1])}</div></div>` : ""}
        ${vc ? chartBox("Views over time", "", vc) + (d.normalCurve.some((x) => x[1] != null) ? `<div class="legend"><span><i style="background:${CH}"></i>this ${d.reel ? "reel" : "post"}</span><span><i style="background:#8b93a7"></i>your normal</span></div>` : "") : `<div class="hint" style="margin-top:10px">📈 The views-over-time graph fills in as the helper saves this post's views every hour.</div>`}
      </div>
      <div class="dtiles small">${[tl(k(N.reach), "reached"), tl(k(N.likes), "likes"), tl(k(N.comments), "comments"), tl(k(N.saved), "saves"), tl(k(N.shares), "shares"),
        d.reel ? tl(N.total_interactions == null ? "–" : k(N.total_interactions), "interactions") : tl(k(N.profile_visits), "profile visits"),
        d.reel ? "" : tl(N.follows == null ? "–" : "+" + N.follows, "follows"), tl(R_.repeatViews == null ? "–" : R_.repeatViews + "×", "views per person")].join("")}</div>
      ${d.watch ? `<div class="card"><div class="ctitle">🎬 Reel watch time</div><div class="dtiles small" style="grid-template-columns:repeat(2,1fr)">${tl(d.watch.avgSec == null ? "–" : d.watch.avgSec + "s", "average watch")}${tl(d.watch.totalMin == null ? "–" : k(d.watch.totalMin) + " min", "watched in total")}</div>
        <div class="hint">${d.watch.avgSec == null ? "" : d.watch.avgSec >= 15 ? "People are staying - great hook 👏" : d.watch.avgSec >= 7 ? "Average hold. A stronger first 2 seconds can push this up." : "Most people swipe away early - try a faster start or text on screen in the first second."}</div></div>` : ""}
      <div class="card"><div class="ctitle">How people reacted</div>
        ${meter("Engagement", R_.engagement, Math.max(100, R_.engagement || 0), 0, " of people reached")}
        ${meter("Liked", R_.likeRate, 30, 1, " of views")}
        ${meter("Saved", R_.saveRate, 10, 2, " of reached")}
        ${meter("Shared", R_.shareRate, 10, 3, " of reached")}
        ${d.reel ? "" : meter("Followed you", R_.followRate, 5, 4, " of reached")}
      </div>
      <div class="card"><div class="ctitle">Vs your normal ${d.reel ? "reel" : "post"}</div><div class="hint">Typical of your last ${nm.posts || 0} ${d.reel ? "reels" : "posts"} (their totals so far - a new post is still growing)</div>
        <div class="cmp"><b>Views</b><span class="hint">${k(N.views)} vs ${k(nm.views)}</span>${chip(N.views, nm.views)}
          <b>Likes</b><span class="hint">${k(N.likes)} vs ${k(nm.likes)}</span>${chip(N.likes, nm.likes)}
          <b>Comments</b><span class="hint">${k(N.comments)} vs ${k(nm.comments)}</span>${chip(N.comments, nm.comments)}</div>
        ${d.rank ? `<div class="hint" style="margin-top:8px">🏅 #${d.rank.place} of your last ${d.rank.of} ${d.reel ? "reels" : "posts"} by views</div>` : ""}
      </div>
      <div class="card"><div class="ctitle">More about this ${d.reel ? "reel" : "post"}</div>
        <div class="drow"><span>Views per hour since posting</span><b>${k(R_.perHour)}</b></div>
        ${peak ? `<div class="drow"><span>Fastest hour</span><b>+${k(peak.g)}/h at ${new Date(peak.t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</b></div>` : ""}
        ${N.profile_visits != null && N.reach ? `<div class="drow"><span>Visited your profile after seeing it</span><b>${((N.profile_visits / N.reach) * 100).toFixed(1)}%</b></div>` : ""}
        <div class="drow"><span>Posted</span><b>${esc(fmtDT(d.at))}</b></div>
      </div>
      <div class="pupd">Numbers from ${d.fetchedAt ? fmtDT(d.fetchedAt) : "now"} · <button class="btn small sget">↻ Update stats</button></div>`;
    box.querySelector(".sget").onclick = () => loadStats(d.id);
    if (vc) chartTip(box.querySelector(".cwrap"), vc.pts);
    countUp(box);
  }
  window.addEventListener("profilechange", () => { if ((root.closest(".page") || root).classList.contains("active")) feed(); });
  return { show: async () => { await profiles.load().catch(() => {}); if (!posts.length || !current) feed(); }, refresh: () => (current ? open(current) : feed(true)) };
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
  let sendOn = false, listPager = null, chatPager = null, listScroll = 0, seq = 0, openId = null;   // seq: a late answer for an older screen is ignored

  const left = (until) => { const h = (until - Date.now()) / 36e5; return h <= 0 ? "" : h < 1 ? `${Math.round(h * 60)} min left` : `${Math.floor(h)} h left`; };
  const draftCard = `<div class="card draft"><b>Draft mode</b>${info("This app never sends messages by itself right now. Tap a suggestion, then <b>Copy & open Instagram</b> and send it there.")}</div>`;

  function list() {
    const c = profiles.current();
    $(".who-slot").replaceChildren(whoLine(menu));
    $(".mbody").style.display = c ? "" : "none";
    listPager?.stop(); chatPager?.stop(); $(".mlist").innerHTML = ""; $(".mstate").innerHTML = "";
    if (!c) return;
    $(".mview").hidden = true; $(".mlist-wrap").hidden = false;
    const q = profiles.q(), onlyWaiting = $(".waiting").checked, my = ++seq;
    let failed = false;
    listPager = pager($(".mlist"),
      async (after) => {
        try {
          const r = await api("GET", `/api/dm/threads?limit=10&${q}${after ? `&after=${encodeURIComponent(after)}` : ""}`);
          if (my !== seq) return { items: [], next: null };
          if (!after) {
            sendOn = !!r.sendEnabled; $(".mstate").innerHTML = sendOn ? "" : draftCard;
            $(".mlist").innerHTML = ""; memo.set("dml:" + q, r);          // fresh list replaces the saved one
            prefetch((r.data || []).filter((t) => t.waiting).slice(0, 3), q);
          }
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
        $(".mlist").insertAdjacentHTML("beforeend", rows(show));
        $(".mlist").querySelectorAll(".thread:not([data-on])").forEach((d) => { d.dataset.on = 1; d.onclick = () => open(d.dataset.id); });
        return show.length;
      }, { empty: () => (failed ? "" : onlyWaiting ? "Nothing waiting - all caught up 🎉" : "No chats found."), more: "Load more chats" });
    const saved = memo.get("dml:" + q);                                     // last list, shown while Instagram answers
    if (saved && !$(".mlist").children.length) {
      sendOn = !!saved.sendEnabled; $(".mstate").innerHTML = sendOn ? "" : draftCard;
      $(".mlist").innerHTML = rows(onlyWaiting ? (saved.data || []).filter((t) => t.waiting) : saved.data || []);
      $(".mlist").querySelectorAll(".thread").forEach((d) => { d.dataset.on = 1; d.onclick = () => open(d.dataset.id); });
    }
  }
  // open the chats you'll most likely tap, in the background, so they show at once
  async function prefetch(ts, q) {
    for (const t of ts) {
      const old = memo.get("dmt:" + t.id, 6e5);
      if (old && old.updated === t.updated) continue;
      try { const r = await api("GET", `/api/dm/thread/${t.id}?limit=10&${q}`); memo.set("dmt:" + t.id, { ...r, updated: t.updated }); } catch (e) { break; }
    }
  }
  function rows(show) {
        return show.map((t) => {
          const k = t.last ? classify(t.last.text) : "", lf = t.waiting && t.replyUntil ? left(t.replyUntil) : "";
          const badge = !t.waiting ? `<span class="mb ok">Replied</span>` : lf ? `<span class="mb wait">${lf}</span>` : `<span class="mb old">Over 24 h</span>`;
          return `<div class="plist-row thread" data-id="${esc(t.id)}">
            <div class="mav">${esc((t.user || "?")[0].toUpperCase())}</div>
            <div class="pinfo"><div style="display:flex;justify-content:space-between;gap:6px"><b>@${esc(t.user)}</b><span class="hint">${t.updated ? timeAgo(t.updated) : ""}</span></div>
              <div class="cap" style="-webkit-line-clamp:1">${t.last ? (t.last.fromMe ? "You: " : "") + esc(t.last.text || (t.last.attachment ? "📎 attachment" : "")) : ""}</div>
              <div class="stats">${badge}${k === "spam" ? `<span class="mb bad">Looks like spam</span>` : ""}</div></div>
            <span class="chev">›</span></div>`;
        }).join("");
  }

  const bubble = (m) => `<div class="bub ${m.fromMe ? "me" : ""}"><div class="selectable">${esc(m.text || (m.attachment ? "📎 attachment" : ""))}</div><span>${m.at ? timeAgo(m.at) : ""}</span></div>`;
  function open(id) {
    openId = id;
    listScroll = window.scrollY;
    $(".mlist-wrap").hidden = true; $(".mview").hidden = false;
    $(".bubbles").innerHTML = ""; $(".mreply").innerHTML = ""; $(".mhead").innerHTML = "";
    chatPager?.stop();
    const q = profiles.q(), me = profiles.current().username, my = ++seq;
    const saved = memo.get("dmt:" + id);                    // shown at once; the fresh copy replaces it in a few seconds
    if (saved) { $(".bubbles").innerHTML = (saved.messages || []).map(bubble).join(""); replyBox(saved, me); setTimeout(() => window.scrollTo(0, document.documentElement.scrollHeight), 0); }
    // newest 10 messages first (at the bottom); scroll up for older ones
    chatPager = pager($(".bubbles"),
      async (after) => {
        const r = await api("GET", `/api/dm/thread/${id}?limit=10&${q}${after ? `&after=${encodeURIComponent(after)}` : ""}`);
        if (!after) memo.set("dmt:" + id, r);
        if (my !== seq) return { items: [], next: null };
        if (!after) { $(".bubbles").innerHTML = ""; replyBox(r, me); }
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
    const canSend = sendOn && t.canReply, typed = $(".mreply .rtext") ? $(".mreply .rtext").value : "";
    $(".mreply").innerHTML = `<div class="card">
      ${t.canReply ? `<div class="hint">You can reply for ${left(t.replyUntil)} (Instagram's 24-hour rule).</div>` : `<div class="hint" style="color:var(--warn)">Their last message is over 24 h old - Instagram only lets apps reply within 24 h. You can still answer in the Instagram app.</div>`}
      ${warn ? `<div class="hint" style="color:var(--warn)">${warn}</div>` : ""}
      <div class="row">${s.list.map((x) => `<button class="btn small sug">${esc(x)}</button>`).join("")}</div>
      <textarea class="inp rtext" rows="2" placeholder="Write a reply..."></textarea>
      <div class="row">${canSend ? `<button class="btn small primary send">Send</button>` : ""}<button class="btn small ${canSend ? "" : "primary"} copy">Copy & open Instagram</button></div>
      <div class="hint sent-msg"></div></div>`;
    const box = $(".rtext"); box.value = typed;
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
  return { show: async () => { if (profiles.list.length) profiles.load().catch(() => {}); else await profiles.load().catch(() => {}); if (!chatPager) list(); },
    refresh: () => (openId && !$(".mview").hidden ? open(openId) : list()) };
}

// ---------------------------------------------------------------- phone notifications
// iPhone: works in the home-screen app (iOS 16.4+). The helper sends an empty push; the app's
// service worker fetches the text (e.g. "3 comments need your OK") and shows it.
const b64uToBytes = (s) => { const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
// Android app (APK 3+, 04/12/2026): Firebase Cloud Messaging through the app's push plugin.
const fcmPlugin = () => native() && window.Capacitor.Plugins.PushNotifications;
function fcmToken(P) {
  return new Promise(async (res, rej) => {
    const t = setTimeout(() => rej(new Error("The phone didn't answer - check the internet and try again.")), 25000);
    const a = await P.addListener("registration", (x) => { clearTimeout(t); a.remove(); res(x.value); });
    const b = await P.addListener("registrationError", (e) => { clearTimeout(t); b.remove(); rej(new Error("Android refused notifications: " + (e.error || "unknown"))); });
    P.register().catch(rej);
  });
}
async function pushOnAndroid() {
  const P = fcmPlugin();
  if (!P) throw new Error("Install the new Android app (AI-Tag-Remover.apk from your laptop) to get notifications here.");
  const { android } = await api("GET", "/api/push/key");
  if (!android) throw new Error("Android notifications aren't set up on the helper yet.");
  if ((await P.requestPermissions()).receive !== "granted") throw new Error("Notifications were not allowed. Allow them in Android Settings → Apps → AI Tag Remover → Notifications.");
  await P.createChannel({ id: "alerts", name: "Comments that need you", importance: 4, visibility: 1 }).catch(() => {});
  const { id } = await api("POST", "/api/push/fcm", { token: await fcmToken(P), name: /Mobile/.test(navigator.userAgent) ? "Android phone" : "Android tablet" });
  localStorage.setItem("aitr.pushId", id);
}
if (fcmPlugin()) {
  // tapping a notification opens that part of the app; the token is refreshed each time the app opens
  fcmPlugin().addListener("pushNotificationActionPerformed", (a) => { const u = a.notification?.data?.url; if (u) location.href = new URL(u.replace(/^\//, ""), location.href).href; });
  const id = localStorage.getItem("aitr.pushId");
  if (id) fcmToken(fcmPlugin()).then((token) => api("POST", "/api/push/fcm", { token, id })).catch(() => {});
}
async function pushOn() {
  if (native()) return pushOnAndroid();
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
  if (fcmPlugin()) { await fcmPlugin().unregister().catch(() => {}); return; }
  const reg = await navigator.serviceWorker.ready.catch(() => null), sub = reg && (await reg.pushManager.getSubscription());
  if (sub) await sub.unsubscribe().catch(() => {});
}

// ---------------------------------------------------------------- Auto-reply tab
// The helper replies to comments by itself, 7:45 AM - 11 PM (India time), only when switched ON here.
// Everything it plans or did is listed here: Planned / Needs your OK / Replied / Hidden / Skipped.
export function setupAuto(root, menu) {
  root.innerHTML = `<div class="who-slot"></div>
  <div class="abody">
    <button class="abar" aria-label="Comment settings"><span class="skel" style="width:70%"></span></button>
    <div class="asheet" aria-hidden="true"><div class="sheetbg"></div><div class="sheetbox" role="dialog" aria-label="Comment settings">
      <div class="sheethead"><span class="grab"></span><b>⚙️ Comment settings</b><button class="sheetx" aria-label="Close">✕</button></div>
      <div class="astatus"><p class="hint">Loading...</p></div><div class="xsets"></div></div></div>
    <div class="segs">
      <button data-tab="pinned">📌 Pinned<span class="n pinn"></span></button>
      <button data-tab="review" class="on">Needs OK<span class="n"></span></button>
      <button data-tab="planned">Planned<span class="n"></span></button>
      <button data-tab="replied">Replied<span class="n"></span></button>
      <button data-tab="skipped">Skipped<span class="n"></span></button>
      <button data-tab="hidden">Hidden<span class="n"></span></button>
      <button data-tab="comments">💬 Comments</button>
      <button data-tab="notes">📝 Notes</button>
    </div>
    <div class="row" style="justify-content:space-between;align-items:center;margin:0"><div class="hint tabhelp"></div><span class="hint aupd"></span></div>
    <div class="simbar"></div>
    <div class="alist"></div>
  </div>`;
  const $ = (s) => root.querySelector(s);
  let tab = "review", lp = null, st = null;
  const HELP = {
    notes: "Ideas to remember, like what people ask you to make. Tap 📝 Note on any comment and it lands here, or write your own. ✏️ Edit changes a note, 🗑 removes it. Only you see them.",
    pinned: "YOUR own comments (like a pinned question), with their replies - a new one shows within about 15 minutes, even before anyone replies. They stay here only: no Needs OK cards, no notifications, and the bot never answers them by itself. Tap ↩ Reply to answer someone. New replies are counted on the tab until you open it. (Replies saying 'fake', AI or spam are still hidden automatically.)",
    review: "Comments waiting for you, most important first: super fans, regulars coming back, questions and the first hour of a new post. Edit the reply if you like, then ✓ to approve or ✗ to skip (or swipe). ▶ Review mode shows one card at a time. ✨ Approve together handles many similar ones at once. Nothing here is posted without your ✓, and after ✓ you have 2 minutes to Undo. When you change the AI's wording, it learns from your version.",
    planned: "Replies the bot will post in the next few minutes (your newest post first, one at a time, 7:45 AM - 11 PM). After you approve one there are 2 minutes to ↩ Undo. ✏️ Edit changes a reply before it goes out, ✗ cancels it, and Post now sends it after the 2-minute Undo time.",
    replied: "Today's replies. The list starts fresh every night at 11:30 PM (the helper still remembers them, so nobody gets a second reply). ✏️ Edit posts your corrected reply and deletes the old one (Instagram doesn't let apps change a posted reply). Undo deletes a reply from Instagram.",
    hidden: "Comments hidden because they mention AI or look like spam (bots, promo / collab offers, crypto). Unhide shows them again. Cleared every night at 11:30 PM.",
    skipped: "Not replied: rude, only tagging friends, people already answered on that post, extra comments from the same person, or skipped by you. You can still reply to one with ✓. Cleared every night at 11:30 PM (they are never answered later by themselves).",
  };
  const when = (t) => (t ? fmtDT(t) : "");
  const moreOpen = new Set();               // "More ideas" you opened stay open when the list redraws
  const pinOpen = new Set();                // 📌 pinned comments you opened stay open
  // 19/12/2026: the settings live in a sheet that slides up from the bottom - the list of cards starts at the top
  const sheet = $(".asheet"), openSheet = (on) => { sheet.classList.toggle("open", on); sheet.setAttribute("aria-hidden", on ? "false" : "true"); document.body.classList.toggle("noscroll", on); };
  $(".abar").onclick = () => openSheet(true);
  partTwoSettings($(".xsets"), bindMic);          // 21/12/2026: 📚 saved answers, 🛡️ word list, ✍️ learned edits
  $(".sheetx").onclick = $(".sheetbg").onclick = () => openSheet(false);
  { let y0 = null; const head = $(".sheethead");                     // drag the top of the sheet down to close it
    head.addEventListener("touchstart", (e) => { y0 = e.touches[0].clientY; }, { passive: true });
    head.addEventListener("touchmove", (e) => { if (y0 != null && e.touches[0].clientY - y0 > 70) { y0 = null; openSheet(false); } }, { passive: true }); }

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
          <div><b>Auto-reply is ${on ? (st.paused ? "paused today" : "ON") : "OFF"}</b>${info(`<p>The bot replies to comments on your posts by itself, 7:45 AM - 11 PM (India time), only while this switch is ON. Everything it planned or did is listed below.</p>
              <p>It looks for new comments every 15 minutes and replies about every 2 minutes. Your newest post always goes first. For 90 minutes after you post, fast mode checks every 10 minutes and replies quickly.</p>
              <p>Comments that need you get a notification 7:45 AM - 10 PM; the night ones wait until 7:45 AM. When someone answers your reply with only an emoji or a GIF, that's the end of the chat - no reply.</p>
              <p>While it's OFF nothing is posted. Check now still fills the lists so you can look first.</p>
              <p>Style: learned from ${st.style.learnedFrom} of your replies${st.style.learnedAt ? ` (${when(st.style.learnedAt)})` : ""}, ${st.style.approvedRules} of your own answers. Re-learns every Monday 8:00 AM.</p>`)}
            ${on && st.paused ? `<div class="hint">Back tomorrow at ${s.startHour}:${String(s.startMin || 0).padStart(2, "0")} AM.</div>` : on && st.fast && st.latest ? `<div class="hint"><b>⚡ Fast mode for your new post until ${new Date(st.latest.at + 90 * 60000).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}</b></div>` : ""}</div>
          <input type="checkbox" class="ena" ${on ? "checked" : ""}>
        </div>
        <div class="stats" style="margin:10px 0 4px;display:flex;flex-wrap:wrap;gap:4px 14px;font-size:13px"><span>Today: <b>${st.today}</b>/${s.perDay}</span><span>Pace: <select class="gap"><option value="1">1 reply / min</option><option value="2">1 reply / 2 min</option><option value="3">1 reply / 3 min</option><option value="5">1 reply / 5 min</option></select></span><span>Max ${s.perRun}/hour</span><span>Last check: ${st.lastScanAt ? when(st.lastScanAt) : "never"}</span><label class="askf" style="display:inline-flex;gap:5px;align-items:center"><input type="checkbox" class="askfol" ${s.askFollow !== false ? "checked" : ""}> 💌 Ask first-timers to follow${info("<p>When someone comments on your posts for the <b>first time ever</b>, about 1 in 5 of their replies gets a short friendly line at the end, like “follow for more 💛”.</p><p>At most 20 a day, never twice to the same person, never on questions, negative comments or other languages. The card shows 💌 so you can see it and edit it out before you ✓.</p><p>Instagram doesn't tell apps who already follows you, so this goes only to first-time commenters.</p>")}</label></div>
        ${s.ai === "suggest" ? `<div class="aitrial">🤖 <b>Gemma trial</b> · day ${Math.floor((Date.now() - (s.aiSince || Date.now())) / 864e5) + 1} · each reply waits for your ✓${info("Gemma writes every reply and each one waits for your ✓ in Needs OK. The trial keeps running until you say it should end.")}</div>` : ""}
        ${st.ai ? aiBox(st, s) : ""}
        ${st.lastError ? `<div class="hint" style="color:var(--bad)">Last problem: ${esc(st.lastError.message)}</div>` : ""}
        <div class="row"><button class="btn small check">Check now</button><button class="btn small train">Learn my style now</button><button class="btn small aibtn">🤖 AI replies</button>${on ? `<button class="btn small pause">${st.paused ? "Resume today" : "Pause today"}</button>` : ""}</div>
        <div class="row nrow">${localStorage.getItem("aitr.pushId") ? `<span class="hint">🔔 Notifications on</span><button class="btn small ntest">Send test</button><button class="btn small noff">Turn off</button>` : `<button class="btn small non">🔔 Turn on notifications</button>`}</div>
        <div class="hint amsg"></div>`;
      for (const [k, v] of Object.entries(st.counts)) { const b = root.querySelector(`.segs [data-tab="${k}"] .n`); if (b) b.textContent = v ? ` ${v}` : ""; }
      { const A = st.ai, cur = A && (A.models || []).find((m) => m.key === A.model), nn = (v) => Number(v || 0).toLocaleString("en-IN");
        const dot = !on ? "off" : st.paused ? "pause" : "on", who = !A ? "" : A.using === "lp" ? "💻 Laptop" : A.using === "hl" ? "🧩 Helper" : A.using === "wait" ? "⏸️ AI waiting" : `☁️ ${esc(AI_SHORT[cur ? cur.name : ""] || (cur ? cur.name : "Cloud"))}`;
        $(".abar").innerHTML = `<span class="adot ${dot}"></span><span class="abt"><b>Auto ${on ? (st.paused ? "paused" : "ON") : "OFF"}</b> · ${st.today}/${s.perDay} today · ${who}${A ? ` · ${nn(A.cloudLeft)} credits` : ""}</span><span class="abgo">⚙️</span>
          ${st.lastError ? `<span class="abwarn">⚠️ ${esc(st.lastError.message).slice(0, 80)}</span>` : on && st.fast && st.latest ? `<span class="abfast">⚡ Fast mode for your new post</span>` : ""}`; }
      $(".ena").onchange = async (e) => {
        const want = e.target.checked;
        if (want && !confirm(`Turn auto-reply ON?\n\nFrom 7:45 AM to 11 PM the app will reply to comments on your posts by itself (max ${s.perRun} per hour, ${s.perDay} per day), and hide comments that mention AI or are spam. Items in "Needs OK" still wait for you.`)) { e.target.checked = false; return; }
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
      $(".aibtn").onclick = () => openAiPage({ api, profiles, esc });
      root.querySelectorAll(".srcsw button").forEach((b) => (b.onclick = async () => {
        if (b.classList.contains("on")) return;
        root.querySelectorAll(".srcsw button").forEach((x) => x.classList.toggle("on", x === b));
        try { await api("POST", "/api/ai/settings", { mode: b.dataset.m }); } catch (x) { alert(x.message); }
        status(); load();
      }));
      // 18/12/2026: which cloud model writes (Gemma, GLM, Qwen, Llama...) - switch any time
      root.querySelectorAll(".mchip").forEach((b) => (b.onclick = async () => {
        if (b.classList.contains("on")) return;
        root.querySelectorAll(".mchip").forEach((x) => x.classList.toggle("on", x === b));
        try { await api("POST", "/api/ai/settings", { model: b.dataset.k }); flash(`✓ Saved - replies now by ${b.querySelector("span").textContent}`); } catch (x) { alert(x.message); }
        status();
      }));
      $(".gap").value = String(s.gapMin || 2);
      $(".askfol").onchange = async (e) => { try { await api("POST", `/api/auto/settings?${profiles.q()}`, { askFollow: e.target.checked }); } catch (x) { alert(x.message); } };
      $(".gap").onchange = async (e) => { try { await api("POST", `/api/auto/settings?${profiles.q()}`, { gapMin: +e.target.value, perRun: Math.max(s.perRun, Math.floor(60 / +e.target.value)) }); } catch (x) { alert(x.message); } status(); };
      if ($(".non")) $(".non").onclick = async () => { try { await pushOn(); status(); } catch (x) { alert(x.message); } };
      if ($(".ntest")) $(".ntest").onclick = async () => { try { const r = await api("POST", "/api/push/test"); if (!r.sent) alert("Sent, but no phone confirmed it. If nothing arrives, turn notifications off and on again."); } catch (x) { alert(x.message); } };
      if ($(".noff")) $(".noff").onclick = async () => { await pushOff().catch(() => {}); status(); };
      if ($(".pause")) $(".pause").onclick = async () => { await api("POST", `/api/auto/settings?${profiles.q()}`, { paused: !st.paused }).catch((x) => alert(x.message)); status(); };
    } catch (e) { $(".astatus").innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
  }

  // 26/12/2026 🪄: tell Gemma what you want ("write a shayari") - what it writes goes into the reply box
  const ASK_BOX = `<div class="askbox"><div class="trh">🪄 Tell Gemma what you want</div>
    <div class="askrow"><textarea class="inp asktext" rows="3" maxlength="500" enterkeyhint="go" placeholder="e.g. write a shayari for them"></textarea><div class="askbtns"><button class="btn small askmic" title="Speak instead of typing" aria-label="Speak">🎤 Speak</button><button class="btn small askgo">✨ Write</button></div></div>
    <div class="hint askmsg"></div><button class="askrule">📌 Make this a rule for next time</button></div>`;
  // 🎤 sound -> 16 kHz mono WAV (the same on every phone, and readable at any moment - so words can show while you talk)
  function wavBase64(chunks, rate) {
    const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0)); let at = 0; for (const c of chunks) { all.set(c, at); at += c.length; }
    const step = rate / 16000, n = Math.floor(all.length / step), v = new DataView(new ArrayBuffer(44 + n * 2));
    const word = (p, t) => [...t].forEach((c, k) => v.setUint8(p + k, c.charCodeAt(0)));
    word(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); word(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); word(36, "data"); v.setUint32(40, n * 2, true);
    for (let k = 0; k < n; k++) {
      const from = Math.floor(k * step), to = Math.max(from + 1, Math.floor((k + 1) * step)); let sum = 0;
      for (let j = from; j < to; j++) sum += all[j] || 0;
      v.setInt16(44 + k * 2, Math.max(-1, Math.min(1, sum / (to - from))) * 32767, true);
    }
    const bytes = new Uint8Array(v.buffer); let bin = "";
    for (let k = 0; k < bytes.length; k += 32768) bin += String.fromCharCode(...bytes.subarray(k, k + 32768));
    return btoa(bin);
  }
  function bindMic(box) {
    const mic = box.querySelector(".askmic"), inp = box.querySelector(".asktext"), msg = box.querySelector(".askmsg"); if (!mic) return;
    let stop = null, starting = false;
    mic.onclick = async () => {
      if (stop) return stop();                   // second tap = finished speaking
      if (starting) return;
      starting = true;
      let stream, ac;
      try {
        ac = new (window.AudioContext || window.webkitAudioContext)();   // made on the tap itself (iPhone needs that)
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        await ac.resume();
      } catch { ac?.close(); stream?.getTracks().forEach((t) => t.stop()); msg.textContent = "The mic isn't allowed here. Tap the box and use the 🎤 on your phone's keyboard instead."; starting = false; return; }
      const chunks = [], src = ac.createMediaStreamSource(stream), node = ac.createScriptProcessor(4096, 1, 1);
      node.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      src.connect(node); node.connect(ac.destination);
      const typed = inp.value.trim(), began = Date.now();
      let over = false, busy = false, askedAt = began, heard = 0;
      const show = (text) => { inp.value = `${typed} ${text}`.trim().slice(0, 500); inp.dispatchEvent(new Event("input")); };
      const listen = () => api("POST", "/api/ai/hear", { audio: wavBase64(chunks, ac.sampleRate) });
      // while you talk: every few seconds, what was said so far (less often as it gets longer - saves the free allowance)
      const live = async () => {
        if (!box.isConnected) return stop();     // the card left the screen: mic off
        const now = Date.now();
        if (now - began >= 60000) return stop();
        if (busy || chunks.length === heard || now - askedAt < Math.max(2000, (now - began) / 5)) return;
        busy = true; askedAt = now; heard = chunks.length;
        try { const d = await listen(); if (!over) show(d.text); } catch { /* nothing clear yet */ }
        busy = false;
      };
      const tick = setInterval(live, 500);
      stop = async () => {
        over = true; stop = null; clearInterval(tick); node.onaudioprocess = null; src.disconnect(); node.disconnect();
        stream.getTracks().forEach((t) => t.stop());
        mic.classList.remove("on"); mic.textContent = "🎤 Speak"; mic.disabled = true; msg.textContent = "Checking the words once more…";
        try { show((await listen()).text); msg.textContent = "Check the words in the box, then tap ✨ Write."; }
        catch (e) { msg.textContent = e.message; }
        mic.disabled = false; ac.close();
      };
      starting = false;
      mic.classList.add("on"); mic.textContent = "⏹ Stop"; msg.textContent = "Listening… your words show as you talk. Tap ⏹ when done.";
    };
  }
  function bindAsk(box, it) {                    // box = the card that holds .rtext and .askbox
    const inp = box.querySelector(".asktext"); if (!inp || !it) return;
    bindMic(box);
    const btn = box.querySelector(".askgo"), msg = box.querySelector(".askmsg"), rt = box.querySelector(".rtext");
    inp.oninput = () => { inp.style.height = "auto"; inp.style.height = `${inp.scrollHeight + 2}px`; };   // grows so all of it can be read
    let tried = [], last = "", base = "";       // what Gemma already wrote on this card: "Write" again must give a new one
    const go = async () => {
      const want = inp.value.trim(); if (!want) return inp.focus();
      if (btn.disabled) return;
      btn.disabled = true; btn.textContent = "✨ writing…"; msg.textContent = "";
      const old = rt.value, en = box.querySelector(".entext"), oldEn = en ? en.value : "", wasAsked = box.dataset.asked || "";
      try {
        const again = want.toLowerCase() === last;
        if (!again) base = old;                  // a new request works on what is in the box; a repeat starts where the first one did
        const d = await api("POST", "/api/ai/ask", { want, text: it.text, user: it.user, history: it.history || [], current: again ? base : old, tried, again, ...(it.langName ? { lang: it.langName, en: it.en } : {}) });
        rt.value = `${it.user ? "@" + it.user + " " : ""}${d.reply}`;
        rt.rows = Math.min(8, Math.max(rt.rows, d.reply.split("\n").length + 1));
        box.dataset.asked = "1";
        last = want.toLowerCase(); tried = [...tried, d.reply].slice(-5);
        if (en) { en.value = d.means || ""; const m = box.querySelector(".means"); if (m) m.textContent = ""; }
        msg.innerHTML = `Written in the reply box above - check it, then ✓ Approve. Don't like it? Tap ✨ Write again for another.${!en && d.means ? `<br>🌐 English: ${esc(d.means)}` : ""} <button class="askundo">↩ Put back the old reply</button>`;
        msg.querySelector(".askundo").onclick = () => { rt.value = old; if (en) en.value = oldEn; box.dataset.asked = wasAsked; msg.textContent = ""; };
      } catch (e) { msg.textContent = e.message; }
      btn.disabled = false; btn.textContent = "✨ Write";
    };
    btn.onclick = go;
    const rule = box.querySelector(".askrule");
    if (rule) rule.onclick = async () => {
      const want = inp.value.trim(); if (!want) { msg.textContent = "Type or speak what you want first, then make it a rule."; return inp.focus(); }
      const t = prompt("Gemma will follow this for new comments. Say for which messages, and what to do:", `When someone writes something like "${String(it.text || "").slice(0, 80)}": ${want}`);
      if (!t || !t.trim()) return;
      rule.disabled = true;
      try { await api("POST", `/api/auto/rules?${profiles.q()}`, { add: t }); msg.textContent = "📌 Saved. See all your rules in the settings, under Teach Gemma."; }
      catch (e) { msg.textContent = e.message; }
      rule.disabled = false;
    };
    inp.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); go(); } };
  }
  function card(i) {
    const pic = i.thumb ? `<img class="athumb" src="${esc(i.thumb)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : "";
    const head = `<div style="display:flex;gap:10px">${pic}<div style="flex:1;min-width:0">
        <div class="ahead"><button class="auser fanbtn" data-u="${esc(i.user)}" title="Open their fan page">@${esc(i.user)}</button><span class="hint ameta">${i.ai ? `<span class="aibadge">${aiTag(i.ai)}</span> ` : ""}${when(i.at)}</span></div>
        ${(i.conv || i.thread) && i.history && i.history.length ? `<div class="convh">${i.history.map((m, k) => `<div class="${m.fromMe ? "me" : ""}"><b>${m.fromMe ? "you" : "@" + esc(m.user || "")}</b> ${esc(m.text || "") || "(GIF / sticker)"}${i.histEn && i.histEn[k] && i.histEn[k] !== m.text ? `<div class="tr">↳ ${esc(i.histEn[k])}</div>` : ""}</div>`).join("")}</div>` : ""}
        ${whyTags(i)}<div class="selectable">${fanTag(i)}${i.conv ? `<span class="convtag">🗨️ round ${i.round || 2}/3</span> ` : i.ownThread ? `<span class="convtag">📌 reply to YOUR comment</span> ` : i.thread ? `<span class="convtag">↩️ in @${esc(i.thread)}'s thread</span> ` : i.parent ? `<span class="convtag">↩️ reply in a thread</span> ` : ""}${ctext(i.text, i.permalink, i.user, i.at)}</div>
        ${i.langName && i.en ? `<div class="trbox"><div class="trh">🌐 Translation · ${esc(i.langName)} → English</div><span class="selectable">${esc(i.en)}</span></div>` : ""}
        <div class="hint">${esc(String(i.reason || "").replace(/Gemma(?=.s suggestion)/, i.ai && !/:/.test(i.ai) ? (AI_SHORT[i.ai] || i.ai) : i.ai ? "Laptop AI" : "Gemma"))}${i.lang === "hinglish" ? " · Hinglish" : ""}${i.others ? ` · +${i.others} other comment${i.others > 1 ? "s" : ""} from this person (skipped)` : ""}${i.held ? " · used if you skip their chosen one" : ""}${i.error ? ` · <span style="color:var(--bad)">${esc(i.error)}</span>` : ""}</div></div></div>`;
    const open = i.permalink ? `<a class="btn small ghost" href="${safeUrl(i.permalink)}" target="_blank" rel="noopener" title="Open the post on Instagram">↗ Open</a>` : "";
    let body = "";
    if (i.action === "review" || ((i.action === "skipped" || i.action === "rejected") && tab === "skipped")) {
      body = `${i.langPending && !(st && st.aiOut) ? `<div class="hint aiwait">🌐 Checking the language… <button class="btn small refresh">↻ Refresh</button></div>` : (i.aiPending || i.langPending) && st && st.aiOut ? `<div class="hint aiwait" style="color:var(--warn)">${st.ai && st.ai.using === "hl" ? "🧩 HL (helper only) - this is the helper's reply. Edit it or ✓." : st.ai && st.ai.mode === "lp" ? "💻 LP is chosen but the laptop AI isn't running - double-click “Start laptop AI” on the laptop. The helper's reply is in the box below - edit it or ✓." : "☁️ Cloud Gemma's free credits are used up until 5:30 AM (choose LP to use your laptop). The helper's reply is in the box below - edit it or ✓."}</div>` : i.aiPending ? `<div class="hint aiwait">🤖 Gemma is writing a reply${i.langName ? ` in ${esc(i.langName)}` : ""}… <button class="btn small refresh">↻ Refresh</button></div>` : i.aiErr && !i.ai ? `<div class="hint" style="color:var(--warn)">🤖 Gemma couldn't write this one (${esc(i.aiErr.slice(0, 90))}) - tap 🤖 Another idea to try again.</div>` : ""}${i.langName ? `<div class="trh lbl">💬 Reply in ${esc(i.langName)} - this is what gets posted</div>` : ""}<textarea class="inp rtext" rows="2">${esc(i.reply || "")}</textarea>
        ${i.langName && i.action === "review" ? `<div class="trbox enbox"><div class="trh">✏️ The same reply in English - change it here, then tap Translate</div>
          <textarea class="inp entext" rows="2" placeholder="Write your reply in English…">${esc(i.means && !i.aiPending ? String(i.means).replace(/^@[\w.]+\s*/, "") : "")}</textarea>
          <div class="row"><button class="btn small trans">🌐 Translate to ${esc(i.langName)}</button></div><div class="hint means"></div></div>` : ""}
        ${i.action === "review" ? ASK_BOX : ""}
        ${i.action === "review" || (i.ai && (i.alts || []).length) ? `<details class="more"${moreOpen.has(String(i.id)) ? " open" : ""}><summary>💡 More ideas${(i.alts || []).length ? ` · ${(i.alts || []).length}` : ""}<span class="arr">▾</span></summary>
        ${i.action === "review" ? `<div class="row"><button class="btn small aiagain">🤖 Another idea</button>${i.ruleReply && i.ruleReply !== i.reply ? `<button class="btn small simple">Simple: ${esc(String(i.ruleReply).replace(/^@[\w.]+\s*/, "").slice(0, 24))}</button>` : ""}</div>
        ${i.langName ? `<div class="alts fxideas"></div>` : ""}${!i.aiPending && !i.aiAsk && !i.langName && i.ai ? `<div class="alts">${(i.alts || []).length ? `<div class="trh">💡 Or tap one of these:</div>${i.alts.map((a) => `<button class="altbtn">${esc(String(a).replace(/^@[\w.]+\s*/, ""))}</button>`).join("")}` : i.altsPending ? `<div class="hint aiwait">💡 Gemma is writing 1 more idea… <button class="btn small refresh">↻ Refresh</button></div>` : ""}</div>` : ""}` : ""}
        </details>` : ""}
        <div class="row acts"><button class="btn primary ok">✓ Approve</button>${i.action === "review" ? `<button class="btn no">✗ Skip</button>` : ""}${open}</div>`;
    } else if (i.action === "planned" || i.action === "hide-planned") {
      body = i.action === "hide-planned" ? `<div class="reply-line">🙈 Will be hidden (${esc(/word list/.test(i.reason || "") ? "your word list" : /fake/.test(i.reason || "") ? "said fake" : /spam/.test(i.reason || "") ? "spam" : "mentions AI")})</div>` : `<div class="reply-line">↳ <span class="rl">${esc(i.reply)}</span></div><div class="editbox" hidden></div>`;
      body += holdLine(i);
      body += `<div class="row">${i.action === "planned" ? `<button class="btn small edit">✏️ Edit</button>` : ""}${i.postNow ? "" : `<button class="btn small now">${i.action === "hide-planned" ? "Hide now" : "Post now"}</button>`}<button class="btn small no">✗ Cancel</button>${open}</div>`;
    } else if (i.action === "replied" || i.action === "undone") {
      body = `<div class="reply-line">↳ <span class="rl">${esc(i.reply)}</span> <span class="hint">${when(i.doneAt)}</span></div><div class="editbox" hidden></div>
        <button class="rm-btn">✕ Remove from list</button>
        <div class="row">${i.action === "replied" ? `<button class="btn small edit">✏️ Edit</button><button class="btn small undo">Undo (delete reply)</button>` : `<span class="hint">Undone ✓</span>`}${open}</div>`;
    } else if (i.action === "hidden" || i.action === "unhidden") {
      body = `<div class="row">${i.action === "hidden" ? `<button class="btn small unhide">Unhide</button>` : `<span class="hint">Unhidden ✓</span>`}${open}</div>`;
    } else if (i.action === "failed") body = `<div class="row">${open}</div>`;
    return `<div class="card aitem" data-id="${i.id}">${head}<div class="row" style="justify-content:flex-end;margin:0">${NOTE_BTN}</div>${body}</div>`;
  }

  // a card shrinks and flies to its tab button; the list closes the gap; the tab's number goes up with a little bump
  const count = (tab, by) => { const n = root.querySelector(`.segs [data-tab="${tab}"] .n`); if (!n) return; const v = Math.max(0, (parseInt(n.textContent, 10) || 0) + by); n.textContent = v ? ` ${v}` : ""; };
  function flyTo(el, dest) {
    const btn = root.querySelector(`.segs [data-tab="${dest}"]`), a = el.getBoundingClientRect(), t = btn ? btn.getBoundingClientRect() : { left: a.left, top: -80, width: 0, height: 0 };
    const dx = t.left + t.width / 2 - (a.left + a.width / 2), dy = t.top + t.height / 2 - (a.top + a.height / 2);
    el.style.pointerEvents = "none"; count(tab, -1);
    const done = (a, ms) => Promise.race([a.finished, new Promise((r) => setTimeout(r, ms))]);   // never waits on a paused animation (app in the background)
    const fly = done(el.animate([{ transform: "none", opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(.12)`, opacity: 0.15 }], { duration: 480, easing: "cubic-bezier(.55,0,.75,.35)", fill: "forwards" }), 650);
    return fly.then(() => {
      count(dest, 1); if (btn) { btn.classList.remove("bump"); void btn.offsetWidth; btn.classList.add("bump"); }
      const h = el.offsetHeight; el.style.overflow = "hidden";
      return done(el.animate([{ height: h + "px", marginBottom: getComputedStyle(el).marginBottom }, { height: "0px", marginBottom: "0px", paddingTop: "0px", paddingBottom: "0px" }], { duration: 220, easing: "ease-out", fill: "forwards" }), 400);
    }).catch(() => {});
  }
  // 12/12/2026: more motion - a removed card slides away; a card that changes in place gives a little pop
  const still = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  function slideOut(el) {
    if (still()) return Promise.resolve();
    const done = (a, ms) => Promise.race([a.finished, new Promise((r) => setTimeout(r, ms))]);
    el.style.pointerEvents = "none";
    return done(el.animate([{ transform: "none", opacity: 1 }, { transform: "translateX(-105%)", opacity: 0 }], { duration: 300, easing: "ease-in", fill: "forwards" }), 450).then(() => {
      const h = el.offsetHeight; el.style.overflow = "hidden";
      return done(el.animate([{ height: h + "px", marginBottom: getComputedStyle(el).marginBottom }, { height: "0px", marginBottom: "0px", paddingTop: "0px", paddingBottom: "0px" }], { duration: 200, easing: "ease-out", fill: "forwards" }), 350);
    }).catch(() => {});
  }
  function pop(el) { if (!still()) el.animate([{ transform: "scale(1)" }, { transform: "scale(.97)" }, { transform: "scale(1.01)" }, { transform: "scale(1)" }], { duration: 380, easing: "ease-out" }); }
  function appear(els) {                         // new cards fade up into the list, one after another
    if (still()) return;
    [...els].forEach((el, k) => el.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], { duration: 260, delay: Math.min(k, 8) * 45, easing: "ease-out", fill: "backwards" }));
  }
  function land(el, dest) {                     // the helper said no: the card comes back
    count(dest, -1); count(tab, 1);
    el.getAnimations().forEach((x) => x.cancel()); el.style.overflow = ""; el.style.pointerEvents = "";
    el.animate([{ opacity: 0, transform: "scale(.96)" }, { opacity: 1, transform: "none" }], { duration: 250 });
  }

  // ---- 24/12/2026: 📝 Notes - ideas from comments (or typed), editable
  async function loadNotes() {
    const q = profiles.q(), box = $(".alist");
    box.innerHTML = `<p class="hint">Loading...</p>`;
    let list;
    try { list = (await api("GET", `/api/auto/notes?${q}`)).data; } catch (e) { box.innerHTML = `<p class="hint">${esc(e.message)}</p>`; return; }
    const paint = () => {
      if (tab !== "notes") return;
      box.innerHTML = `<div class="card" style="grid-column:1/-1"><textarea class="inp nnew" rows="2" placeholder="Write a new note…"></textarea><div class="row"><button class="btn small primary nadd">＋ Add note</button></div></div>`
        + (list.length ? "" : `<div style="grid-column:1/-1">${emptyBox("No notes yet 📝")}</div>`)
        + list.map((n) => `<div class="card note" data-id="${n.id}">
          <div class="ntext selectable" style="white-space:pre-wrap">${esc(n.text)}</div>
          ${n.comment && n.comment !== n.text ? `<div class="hint selectable">💬 ${esc(n.comment)}</div>` : ""}
          <div class="hint">${n.user ? "@" + esc(n.user) + " · " : ""}${fmtDT(n.at)}</div>
          <div class="row"><button class="btn small nedit">✏️ Edit</button><button class="btn small ndel">🗑 Delete</button>${n.permalink ? `<a class="btn small ghost" href="${safeUrl(n.permalink)}" target="_blank" rel="noopener">↗ Open</a>` : ""}</div></div>`).join("");
      const send = async (path, body, btn) => {
        btn.disabled = true;
        try { list = (await api("POST", `${path}?${q}`, body)).data; paint(); } catch (e) { btn.disabled = false; alert(e.message); }
      };
      box.querySelector(".nadd").onclick = (e) => { const t = box.querySelector(".nnew"); if (!t.value.trim()) return t.focus(); send("/api/auto/notes", { text: t.value }, e.target); };
      box.querySelectorAll(".note").forEach((el) => {
        const n = list.find((x) => x.id === el.dataset.id);
        el.querySelector(".ndel").onclick = (e) => { if (confirm("Delete this note?")) send(`/api/auto/notes/${n.id}`, { delete: true }, e.target); };
        el.querySelector(".nedit").onclick = () => {
          el.innerHTML = `<textarea class="inp nbox" rows="4">${esc(n.text)}</textarea><div class="row"><button class="btn small primary nsave">Save</button><button class="btn small ncancel">Cancel</button></div>`;
          const t = el.querySelector(".nbox"); t.focus(); t.setSelectionRange(t.value.length, t.value.length);
          el.querySelector(".ncancel").onclick = paint;
          el.querySelector(".nsave").onclick = (e) => { if (!t.value.trim()) return t.focus(); send(`/api/auto/notes/${n.id}`, { text: t.value }, e.target); };
        };
      });
    };
    paint();
  }
  // ---- 16/12/2026: 📌 Pinned - your comment on top, everyone's replies under it
  async function loadPinned() {
    const q = profiles.q(), box = $(".alist");
    box.innerHTML = `<p class="hint">Loading...</p>`;
    let r; try { r = await api("GET", `/api/auto/pinned?${q}`); } catch (e) { box.innerHTML = `<p class="hint">${esc(e.message)}</p>`; return; }
    if (tab !== "pinned") return;
    const me = (profiles.current() || {}).username;
    if (!r.data.length) { box.innerHTML = emptyBox("No comments of your own yet 📌"); return; }
    // 21/12/2026: collapsed - only your comment shows; a comment with new replies is highlighted; tap to open it
    box.innerHTML = r.data.map((p) => {
      const others = p.replies.filter((x) => !x.mine), fresh = others.filter((x) => x.new).length, isOpen = pinOpen.has(String(p.id));
      return `<div class="card pincard${fresh ? " hasnew" : ""}${isOpen ? " open" : ""}" data-id="${p.id}" style="grid-column:1/-1">
        <button class="pinhead" aria-expanded="${isOpen}">
          ${p.thumb ? `<img src="${esc(p.thumb)}" alt="" onerror="this.style.display='none'">` : ""}
          <span class="pinmain"><span class="convtag">📌 Your comment${fresh ? ` · <b>${fresh} new</b>` : ""}</span>
            <span class="pintext">${esc(p.text)}</span>
            <span class="hint">${others.length} repl${others.length === 1 ? "y" : "ies"} · ${fmtDT(p.at)}</span></span>
          <span class="arr">▾</span></button>
        <div class="pinreplies">${p.permalink ? `<a class="hint" href="${safeUrl(p.permalink)}" target="_blank" rel="noopener">↗ Open post</a>` : ""}${p.replies.map((x, k) => `<div class="pinr${x.mine ? " mine" : ""}${x.new ? " new" : ""}${k < p.replies.length - 25 ? " old" : ""}" data-r="${x.id}" data-u="${esc(x.user)}">
            <div class="row" style="justify-content:space-between;margin:0;gap:6px"><b>${x.mine ? "you" : `<button class="linkbtn fanbtn" data-u="${esc(x.user)}">@${esc(x.user)}</button>`}${x.new ? ` <span class="newdot">new</span>` : ""}${x.answered ? ` <span class="hint">✓ replied</span>` : ""}</b><span class="hint">${x.at ? fmtDT(x.at) : ""}</span></div>
            <div class="selectable">${esc(x.text)}</div>${x.en ? `<div class="tr">🌐 ${x.lang ? esc(x.lang) + " → " : ""}English: ${esc(x.en)}</div>` : ""}
            ${x.mine ? "" : `<button class="btn small rto" style="margin-top:4px">↩ Reply</button> ${NOTE_BTN}<div class="rbox" hidden></div>`}
          </div>`).join("")}
          ${p.replies.length > 25 ? `<button class="btn small showall">Show all ${p.replies.length}</button>` : ""}</div>
      </div>`;
    }).join("");
    box.querySelectorAll(".showall").forEach((b) => (b.onclick = () => { b.closest(".pinreplies").classList.add("all"); b.remove(); }));
    box.querySelectorAll(".pinhead").forEach((h) => (h.onclick = () => {
      const c = h.closest(".pincard"), on = !c.classList.contains("open");
      c.classList.toggle("open", on); h.setAttribute("aria-expanded", on); on ? pinOpen.add(c.dataset.id) : pinOpen.delete(c.dataset.id);
      if (on) { const n = c.querySelector(".pinr.new"); if (n) setTimeout(() => n.scrollIntoView({ block: "center", behavior: still() ? "auto" : "smooth" }), 60); }
    }));
    box.querySelectorAll(".fanbtn").forEach((x) => (x.onclick = () => openFan(x.dataset.u)));
    box.querySelectorAll(".pinr .noteit").forEach((b) => (b.onclick = () => { const row = b.closest(".pinr"), p = r.data.find((x) => String(x.id) === b.closest(".pincard").dataset.id); addNote(b, { from: row.dataset.r, comment: row.querySelector(".selectable").textContent, user: row.dataset.u, permalink: p && p.permalink }); }));
    box.querySelectorAll(".pinr .rto").forEach((b) => (b.onclick = () => {
      const row = b.closest(".pinr"), card = b.closest(".pincard"), rb = row.querySelector(".rbox"), u = row.dataset.u;
      if (!rb.hidden) { rb.hidden = true; return; }
      const txt = row.querySelector(".selectable").textContent, sg = suggest({ text: txt, username: u }, me).list.slice(0, 3);
      rb.hidden = false;
      rb.innerHTML = `<div class="row" style="margin:6px 0">${sg.map((t) => `<button class="btn small sug">${esc(t)}</button>`).join("")}</div>
        <textarea class="inp rtext" rows="2">@${esc(u)} </textarea>
        <div class="row"><button class="btn small primary send">Reply</button><button class="btn small cancel">Cancel</button><span class="hint rmsg"></span></div>`;
      const ta = rb.querySelector(".rtext"); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
      rb.querySelectorAll(".sug").forEach((x) => (x.onclick = () => { ta.value = x.textContent; ta.focus(); }));
      rb.querySelector(".cancel").onclick = () => (rb.hidden = true);
      rb.querySelector(".send").onclick = async () => {
        const msg = ta.value.trim(); if (!msg || msg === "@" + u) return ta.focus();
        const btn = rb.querySelector(".send"); btn.disabled = true; btn.textContent = "Sending…";
        try {
          await api("POST", `/api/auto/pinned/reply?${profiles.q()}`, { comment: card.dataset.id, to: row.dataset.r, message: msg });
          remember(msg);
          rb.hidden = true; b.remove();
          row.querySelector("b").insertAdjacentHTML("beforeend", ` <span class="hint">✓ replied</span>`);
          row.insertAdjacentHTML("afterend", `<div class="pinr mine"><div class="row" style="justify-content:space-between;margin:0"><b>you</b><span class="hint">just now</span></div><div class="selectable">${esc(msg)}</div></div>`);
          if (!stillMotion()) row.nextElementSibling.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 300, easing: "ease-out" });
        } catch (e) { btn.disabled = false; btn.textContent = "Reply"; rb.querySelector(".rmsg").textContent = e.message; }
      };
    }));
    // you've seen them now: the number on the tab goes away (the "new" marks stay until you leave the tab)
    if (r.unread) api("POST", `/api/auto/pinned/seen?${q}`).then(() => { const n = root.querySelector(".pinn"); if (n) n.textContent = ""; }).catch(() => {});
  }
  // a card changed in place (Post now -> countdown): draw it again where it is
  function redraw(el, items, r) {
    const k = items.findIndex((x) => String(x.id) === String(r.id)); if (k >= 0) items[k] = r;
    const tmp = document.createElement("div"); tmp.innerHTML = card(r); const n = tmp.firstElementChild;
    el.replaceWith(n); bindCard(n, items); pop(n);
  }
  function addForeignIdea(el, it, reply, mean) {
    const box = el.querySelector(".fxideas"), at = it.user ? "@" + it.user + " " : "";
    if (!box.querySelector(".trh")) box.insertAdjacentHTML("afterbegin", `<div class="trh">💡 Ideas in ${esc(it.langName)} - tap one to use it</div>`);
    const b = document.createElement("button"); b.className = "altbtn fx";
    b.innerHTML = `<span>${esc(String(reply).replace(/^@[\w.]+\s*/, ""))}</span><small>🌐 English: ${esc(String(mean || "(no English yet)").replace(/^@[\w.]+\s*/, ""))}</small>`;
    b.onclick = () => {
      el.querySelector(".rtext").value = at + String(reply).replace(/^@[\w.]+\s*/, "");
      const en = el.querySelector(".entext"), mn = el.querySelector(".means");
      if (en && mean) en.value = String(mean).replace(/^@[\w.]+\s*/, "");
      if (mn) mn.textContent = "Idea used ✓ - the reply above is what gets posted"; pop(el);
    };
    box.appendChild(b);
  }
  // ✨ approve similar ones together + ▶ review mode (top of Needs OK)
  async function paintSimbar() {
    const bar = $(".simbar"), t0 = tab;
    bar.innerHTML = `<button class="btn small rvgo">▶ Review mode</button>`;
    bar.querySelector(".rvgo").onclick = reviewMode;
    try {
      const g = await api("GET", `/api/auto/similar?${profiles.q()}`); if (tab !== t0) return;
      for (const grp of g.groups) bar.insertAdjacentHTML("beforeend", `<button class="btn small simgo" data-k="${esc(grp.key)}">✨ ${grp.items.length} × ${esc(grp.title)} · approve together</button>`);
      bar.querySelectorAll(".simgo").forEach((b) => (b.onclick = () => approveTogether(g.groups.find((x) => x.key === b.dataset.k))));
    } catch (e) { /* the button is just not shown */ }
  }
  function approveTogether(grp) {
    const S = panel(`✨ ${esc(grp.title)}`, `<p class="hint">Each one keeps its own reply (a repeat gets one of its other ideas). Untick any you'd rather check yourself. They go out after 2 minutes, one at a time - you can Undo.</p>
      ${grp.items.map((i) => `<label class="togrow"><input type="checkbox" checked value="${esc(i.id)}"><span><b>@${esc(i.user)}</b> ${i.fan && i.fan.tier && i.fan.tier !== "new" ? (i.fan.tier === "super" ? "💎" : "⭐") : ""} <span class="selectable">${ctext(i.text, null, i.user, null)}</span><span class="fme">↳ ${esc(String(i.reply).replace(/^@[\w.]+\s*/, ""))}</span></span></label>`).join("")}
      <div class="stickyacts"><button class="btn primary goall">✓ Approve ${grp.items.length}</button></div>`);
    const boxes = () => [...S.body.querySelectorAll(".togrow input:checked")].map((x) => x.value), go = S.body.querySelector(".goall");
    S.body.querySelectorAll(".togrow input").forEach((x) => (x.onchange = () => { const n = boxes().length; go.textContent = `✓ Approve ${n}`; go.disabled = !n; }));
    go.onclick = async () => {
      go.disabled = true; go.textContent = "Approving…";
      try {
        const r = await inLine(() => api("POST", `/api/auto/approve-many?${profiles.q()}`, { ids: boxes() }));
        S.close(); status(); load();
        undoBar(`✓ Approved ${r.approved} - they go out after 2 min`, async () => { for (const id of r.ids) await inLine(() => api("POST", `/api/auto/items/${id}/unapprove?${profiles.q()}`)); status(); load(); });
      } catch (e) { alert(e.message); go.disabled = false; go.textContent = `✓ Approve ${boxes().length}`; }
    };
  }
  // ▶ review mode: one card at a time, full screen - ✓ / ✗ / Later, or swipe
  async function reviewMode() {
    const S = panel("▶ Review mode", SKELETON, { full: true, onClose: () => { status(); if (tab === "review") load(); } });
    let list = [];
    try { list = (await api("GET", `/api/auto/items?tab=review&limit=50&${profiles.q()}`)).data.filter((i) => !i.aiPending && !i.langPending); }
    catch (e) { S.body.innerHTML = `<p class="hint">${esc(e.message)}</p>`; return; }
    let k = 0, done = 0;
    const strip = (x) => String(x || "").replace(/^@[\w.]+\s*/, "");
    const paint = () => {
      if (k >= list.length) {
        S.body.innerHTML = emptyBox(`${done ? `${done} done · ` : ""}All caught up 🎉`) + `<div class="row" style="justify-content:center"><button class="btn primary rvclose">Close</button></div>`;
        S.body.querySelector(".rvclose").onclick = S.close; return;
      }
      const i = list[k], ideas = [...(i.alts || []), ...(i.ruleReply && i.ruleReply !== i.reply ? [i.ruleReply] : [])];
      S.body.innerHTML = `<div class="rvtop"><span>${k + 1} of ${list.length}</span><div class="rvbar"><div style="width:${(k / list.length) * 100}%"></div></div></div>
        <div class="card rvcard">
          <div class="ahead"><button class="auser fanbtn" data-u="${esc(i.user)}">@${esc(i.user)}</button><span class="hint ameta">${i.ai ? `<span class="aibadge">${aiTag(i.ai)}</span> ` : ""}${fmtDT(i.at)}</span></div>
          ${whyTags(i)}<div>${fanTag({ ...i, followAsk: null })}${i.followAsk ? `<span class="fantag ask">💌 has a follow line</span>` : ""}${i.conv ? `<span class="convtag">🗨️ round ${i.round || 2}/3</span>` : ""}</div>
          ${(i.conv || i.thread) && i.history && i.history.length ? `<div class="convh">${i.history.map((m, n) => `<div class="${m.fromMe ? "me" : ""}"><b>${m.fromMe ? "you" : "@" + esc(m.user || "")}</b> ${esc(m.text || "") || "(GIF / sticker)"}${i.histEn && i.histEn[n] && i.histEn[n] !== m.text ? `<div class="tr">↳ ${esc(i.histEn[n])}</div>` : ""}</div>`).join("")}</div>` : ""}
          <div class="rvtext selectable">${ctext(i.text, i.permalink, i.user, i.at)}</div>
          ${i.langName && i.en ? `<div class="trbox"><div class="trh">🌐 ${esc(i.langName)} → English</div>${esc(i.en)}</div>` : ""}
          ${i.langName ? `<div class="trh lbl">💬 Reply in ${esc(i.langName)} - this is what gets posted</div>` : ""}
          <textarea class="inp rtext" rows="3">${esc(i.reply || "")}</textarea>
          ${i.langName && i.means ? `<div class="hint">🌐 English: ${esc(strip(i.means))}</div>` : ""}
          ${ASK_BOX}
          ${ideas.length && !i.langName ? `<div class="alts"><div class="trh">💡 Or tap one:</div>${ideas.map((a) => `<button class="altbtn">${esc(strip(a))}</button>`).join("")}</div>` : ""}
          ${i.permalink ? `<a class="btn small ghost" href="${safeUrl(i.permalink)}" target="_blank" rel="noopener">↗ Open post</a>` : ""}
          ${NOTE_BTN}
        </div>
        <div class="rvacts"><button class="btn no">✗ Skip</button><button class="btn ghost later">Later</button><button class="btn primary ok">✓ Approve</button></div>
        <p class="hint" style="text-align:center">Swipe the card → to approve, ← to skip.</p>`;
      const c = S.body.querySelector(".rvcard"), rt = c.querySelector(".rtext");
      bindAsk(c, i);
      c.querySelector(".fanbtn").onclick = () => openFan(i.user);
      c.querySelector(".noteit").onclick = (e) => addNote(e.target, noteOf(i));
      c.querySelectorAll(".altbtn").forEach((x) => (x.onclick = () => { const old = strip(rt.value); rt.value = (i.user ? "@" + i.user + " " : "") + x.textContent; x.textContent = old; delete c.dataset.asked; }));
      const next = (dir) => {
        const go = () => { k++; paint(); };
        if (still() || !dir) return go();
        Promise.race([c.animate([{ transform: "none", opacity: 1 }, { transform: `translateX(${dir * 110}%) rotate(${dir * 8}deg)`, opacity: 0 }], { duration: 260, easing: "ease-in", fill: "forwards" }).finished, new Promise((r) => setTimeout(r, 350))]).then(go);
      };
      const send = (name, body, dir) => {
        const id = i.id, who = i.user;
        inLine(() => api("POST", `/api/auto/items/${id}/${name}?${profiles.q()}`, body))
          .then((r) => { if (name === "approve" && r && r.holdUntil) undoBar(`✓ Approved @${who}`, () => inLine(() => api("POST", `/api/auto/items/${id}/unapprove?${profiles.q()}`))); })
          .catch((e) => alert(`@${who}: ${e.message}`));
        done++; next(dir);
      };
      S.body.querySelector(".ok").onclick = () => { if (!rt.value.trim()) return rt.focus(); send("approve", { reply: rt.value, asked: c.dataset.asked === "1" }, 1); };
      S.body.querySelector(".no").onclick = () => send("skip", {}, -1);
      S.body.querySelector(".later").onclick = () => next(0);
      if (!still()) {
        let x0 = null, y0 = 0, dx = 0, side = false;
        c.addEventListener("touchstart", (e) => { if (e.target.closest("textarea, input, button, a, .selectable, .convh")) { x0 = null; return; } x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; side = false; }, { passive: true });
        c.addEventListener("touchmove", (e) => {
          if (x0 == null) return; const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
          if (!side) { if (Math.abs(my) > 12) { x0 = null; return; } if (Math.abs(mx) > 14) side = true; else return; }
          dx = mx; c.style.transition = "none"; c.style.transform = `translateX(${dx}px) rotate(${dx / 60}deg)`; c.classList.toggle("swr", dx > 40); c.classList.toggle("swl", dx < -40);
        }, { passive: true });
        const end = () => { if (x0 == null) return; x0 = null; c.style.transition = "transform .2s ease"; c.style.transform = ""; c.classList.remove("swr", "swl");
          if (dx > 110) S.body.querySelector(".ok").click(); else if (dx < -110) S.body.querySelector(".no").click(); };
        c.addEventListener("touchend", end); c.addEventListener("touchcancel", end);
      }
    };
    paint();
  }
  function load(calm = false) {
    lp?.stop(); if (!calm) { $(".alist").innerHTML = ""; $(".simbar").innerHTML = ""; const u = $(".aupd"); u.classList.remove("upd"); u.textContent = ""; }
    // 22/12/2026: 💬 Comments is its own tab (your posts and their comments) - not shown under every list any more
    const page = root.closest(".page"); if (page) page.classList.toggle("show-comments", tab === "comments");
    if (tab === "comments") { $(".tabhelp").innerHTML = ""; return; }
    $(".tabhelp").innerHTML = `About this list${info(esc(HELP[tab]))}`;
    if (tab === "pinned") return loadPinned();
    if (tab === "notes") return loadNotes();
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
      (items, first, box, quiet) => {
        if (first) stamp($(".aupd"));
        box.insertAdjacentHTML("beforeend", items.map(card).join(""));
        if (!quiet) appear(box.querySelectorAll(".aitem:not([data-on])"));
        box.querySelectorAll(".aitem:not([data-on])").forEach((el) => bindCard(el, items));
        return items.length;
      }, { empty: { review: "Nothing waiting for you 🎉", planned: "Nothing planned.", replied: "No replies yet.", hidden: "Nothing hidden.", skipped: "Nothing skipped." }[t], more: "Load more", auto: false, swap: calm });
    if (t === "review") paintSimbar();
  }
  function bindCard(el, items) {
          el.dataset.on = 1;
          { const nb = el.querySelector(".noteit"), it = items.find((x) => String(x.id) === el.dataset.id); if (nb && it) nb.onclick = () => addNote(nb, noteOf(it)); }
          const id = el.dataset.id, op = (name, body) => inLine(() => api("POST", `/api/auto/items/${id}/${name}?${profiles.q()}`, body));
          const done = (msg) => { pop(el); el.style.transition = "opacity .3s"; el.style.opacity = 0.45; el.querySelectorAll("button,textarea").forEach((b) => (b.disabled = true)); el.insertAdjacentHTML("beforeend", `<div class="hint">${msg}</div>`); status(); };
          const b = (sel, fn) => { const x = el.querySelector(sel); if (x) x.onclick = async () => { try { await fn(); } catch (e) { alert(e.message); } }; };
          { const m = el.querySelector("details.more"); if (m) m.ontoggle = () => (m.open ? moreOpen.add(id) : moreOpen.delete(id)); }
          // 19/12/2026: swipe a Needs OK card right = ✓ Approve, left = ✗ Skip (the buttons still work the same)
          if (el.querySelector(".acts .ok") && el.querySelector(".acts .no") && !still()) {
            let x0 = null, y0 = 0, dx = 0, sideways = false;
            const skip = (t) => t.closest("textarea, input, select, button, a, details, .selectable, .convh");
            el.addEventListener("touchstart", (e) => { if (skip(e.target) || e.touches.length > 1) { x0 = null; return; } x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; sideways = false; }, { passive: true });
            el.addEventListener("touchmove", (e) => {
              if (x0 == null) return;
              const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
              if (!sideways) { if (Math.abs(my) > 12) { x0 = null; return; } if (Math.abs(mx) > 14) sideways = true; else return; }
              dx = mx; el.style.transition = "none"; el.style.transform = `translateX(${dx}px) rotate(${dx / 60}deg)`;
              el.classList.toggle("swr", dx > 40); el.classList.toggle("swl", dx < -40);
            }, { passive: true });
            const end = () => {
              if (x0 == null) return; x0 = null;
              const go = dx > 110 ? ".ok" : dx < -110 ? ".no" : null;
              el.style.transition = "transform .2s ease"; el.style.transform = ""; el.classList.remove("swr", "swl");
              if (go) { if (navigator.vibrate) navigator.vibrate(12); setTimeout(() => el.querySelector(".acts " + go).click(), 60); }
            };
            el.addEventListener("touchend", end); el.addEventListener("touchcancel", end);
          }
          // 10/12/2026: ✓ / ✗ - the card flies into the Planned / Skipped tab at once and the counts move with it.
          // If the helper says no, it comes back in its place with the reason.
          const quick = async (dest, call) => {
            const gone = flyTo(el, dest);
            try { const r = await call(); await gone; el.remove(); status(); if (!root.querySelector(".aitem")) load(); return r; }
            catch (e) { await gone; land(el, dest); throw e; }
          };
          b(".ok", async () => {
            const r = await quick("planned", () => op("approve", { reply: el.querySelector(".rtext").value, asked: el.dataset.asked === "1" }));
            if (r && r.holdUntil) undoBar(`✓ Approved @${r.user} - goes out after 2 min`, async () => { await inLine(() => api("POST", `/api/auto/items/${r.id}/unapprove?${profiles.q()}`)); status(); if (tab === "review") load(); });
          });
          b(".no", async () => { const r = await quick("skipped", () => op(el.querySelector(".now") ? "cancel" : "skip")); if (r && r.fallback) setTimeout(() => { alert("Skipped ✓ - their next-best comment on this post was picked instead (see Planned / Needs OK)"); load(); }, 50); });
          // 12/12/2026: Planned -> Post now / Hide now: the card flies into the Replied / Hidden tab
          b(".now", async () => {
            const hide = /hide/i.test(el.querySelector(".now").textContent);
            if (hide) { if (!confirm("Hide this comment on Instagram now?")) return; await quick("hidden", () => op("post-now")); return; }
            if (!confirm("Post this on Instagram?\n\nIt goes out in 2 minutes - until then you can ↩ Undo on the card.")) return;
            const r = await op("post-now");
            if (r.action === "replied") { await slideOut(el); el.remove(); status(); return; }
            redraw(el, items, r); flash("📤 Goes out in 2 minutes - Undo on the card");
          });
          // 21/12/2026: ↩ Undo (within 2 minutes) - back to Needs OK
          b(".unap", async () => { await quick("review", () => op("unapprove")); flash("↩ Back in Needs OK"); });
          // 21/12/2026: ✏️ Edit - Planned: changes the reply before it goes out; Replied: posts the new one and deletes the old one
          b(".edit", async () => {
            const box = el.querySelector(".editbox"), line = el.querySelector(".rl"); if (!box || !line) return;
            if (!box.hidden) { box.hidden = true; return; }
            const posted = !!el.querySelector(".undo");
            box.hidden = false;
            box.innerHTML = `<textarea class="inp etext" rows="2">${esc(line.textContent)}</textarea>
              ${posted ? `<div class="hint">Instagram doesn't let apps change a posted reply - the app posts your new reply and deletes the old one (likes on the old one are lost).</div>` : ""}
              <div class="row"><button class="btn small primary esave">${posted ? "Save & re-post" : "Save"}</button><button class="btn small ecancel">Cancel</button><span class="hint emsg"></span></div>`;
            const ta = box.querySelector(".etext"); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
            box.querySelector(".ecancel").onclick = () => (box.hidden = true);
            box.querySelector(".esave").onclick = async () => {
              const v = ta.value.trim(); if (!v) return ta.focus();
              if (posted && !confirm("Post the new reply on Instagram and delete the old one?")) return;
              const btn = box.querySelector(".esave"); btn.disabled = true; btn.textContent = "Saving…";
              try { const r = await op(posted ? "repost" : "edit", { reply: v }); line.textContent = r.reply; box.hidden = true; pop(el); flash(posted ? "✓ Re-posted" : "✓ Saved"); if (r.error) alert(r.error); }
              catch (e) { btn.disabled = false; btn.textContent = posted ? "Save & re-post" : "Save"; box.querySelector(".emsg").textContent = e.message; }
            };
          });
          el.querySelectorAll(".fanbtn").forEach((x) => (x.onclick = () => openFan(x.dataset.u)));
          b(".undo", async () => { if (!confirm("Delete this reply from Instagram?")) return; await op("undo"); done("Reply deleted ✓"); });
          b(".unhide", async () => { await op("unhide"); done("Unhidden ✓"); });
          // 18/12/2026: they already follow you -> the follow line comes out of the reply
          b(".nofol", async () => {
            const ask = it && it.followAsk, r = await op("nofollow"), cut = (x) => (ask ? String(x).replace(" " + ask, "").replace(ask, "").trim() : String(x));
            el.querySelector(".rtext").value = cut(el.querySelector(".rtext").value);
            el.querySelectorAll(".altbtn").forEach((x) => (x.textContent = cut(x.textContent)));   // the ideas lose the follow line too
            if (it) { it.followAsk = null; it.reply = r.item.reply; it.alts = r.item.alts; it.ruleReply = r.item.ruleReply; }
            const sb = el.querySelector(".simple"); if (sb && r.item.ruleReply) sb.textContent = "Simple: " + String(r.item.ruleReply).replace(/^@[\w.]+\s*/, "").slice(0, 24);
            el.querySelectorAll(".fantag.ask,.nofol").forEach((x) => x.remove()); pop(el);
          });
          b(".rm-btn", async () => { await op("remove"); await slideOut(el); el.remove(); status(); if (!root.querySelector(".aitem")) load(); });           // list only, the reply stays on Instagram
          const it = items.find((x) => String(x.id) === String(id));
          bindAsk(el, it);
          b(".aiagain", async () => {                                 // a fresh Gemma idea (nothing is posted)
            delete el.dataset.asked;
            const btn = el.querySelector(".aiagain"); btn.disabled = true; btn.textContent = "🤖 thinking…";
            try {
              const d = await api("POST", "/api/ai/draft", { kind: "comment", text: it ? it.text : "", user: it ? it.user : "", history: it && it.history ? it.history : [], ...(it && it.langName ? { lang: it.langName, en: it.en } : {}),
                avoid: [el.querySelector(".rtext").value, ...items.filter((x) => it && x.media === it.media && x.id !== it.id && x.reply).map((x) => x.reply)].slice(0, 20) });
              if (!d.ask && it && it.langName && el.querySelector(".fxideas")) {     // 21/12/2026: another language - the idea comes with its English meaning
                let mean = d.means; if (!mean) mean = (await api("POST", "/api/ai/translate", { text: d.reply, to: "English" }).catch(() => ({ text: "" }))).text;
                addForeignIdea(el, it, d.reply, mean); return;
              }
              el.querySelector(".rtext").value = d.ask ? el.querySelector(".rtext").value : `${it && it.user ? "@" + it.user + " " : ""}${d.reply}${it && it.followAsk && !d.reply.includes(it.followAsk) ? " " + it.followAsk : ""}`;
              if (!d.ask && d.means && el.querySelector(".entext")) { el.querySelector(".entext").value = d.means.replace(/^@[\w.]+\s*/, ""); el.querySelector(".means").textContent = ""; }
              if (d.ask) alert(`Gemma thinks you should answer this one yourself: ${d.reason}`);
            } finally { btn.disabled = false; btn.textContent = "🤖 Another idea"; }
          });
          b(".fixlang", async () => {                                // 11/12/2026: language is checked only when you tap this
            const btn = el.querySelector(".fixlang"); btn.disabled = true; btn.textContent = "🌐 checking…";
            try {
              const r = await op("lang", {});
              if (!r.foreign) { alert("Gemma reads this as English / Hindi - the reply stays as it is."); btn.remove(); return; }
              load(); status();
            } catch (e) { alert(e.message); btn.disabled = false; btn.textContent = "🌐 Other language?"; }
          });
          // other languages: change the English box -> 🌐 Translate writes it in their language above, and checks it back (nothing is posted)
          const mn = el.querySelector(".means"), rt = el.querySelector(".rtext"), en = el.querySelector(".entext");
          if (mn && en) en.addEventListener("input", () => { mn.textContent = "Changed - tap 🌐 Translate to update the reply above"; });
          if (mn && rt) rt.addEventListener("input", () => { mn.textContent = "You edited the reply above directly - the English box may not match it any more"; });
          b(".trans", async () => {
            const txt = (en && en.value.trim()) || "";
            if (!txt) { alert("Write your reply in English first."); return; }
            const btn = el.querySelector(".trans"), label = btn.textContent; btn.disabled = true; btn.textContent = "🌐 translating…";
            try {
              const r = await api("POST", "/api/ai/translate", { text: txt, to: it ? it.langName : "" });
              rt.value = r.text.startsWith("@") || !(it && it.user) ? r.text : `@${it.user} ${r.text}`;
              if (mn) mn.textContent = r.means ? `✓ Done. Check - Gemma reads it back as: "${r.means.replace(/^@[\w.]+\s*/, "")}"` : "Translated ✓";
            } finally { btn.disabled = false; btn.textContent = label; }
          });
          el.querySelectorAll(".refresh").forEach((x) => (x.onclick = () => { x.disabled = true; x.textContent = "↻ …"; load(); status(); }));
          el.querySelectorAll(".altbtn").forEach((x) => (x.onclick = () => {         // tap a suggestion: it goes into the reply box (the old text takes its place)
            if (en) { const old = en.value; en.value = x.textContent; x.textContent = old || x.textContent; if (mn) mn.textContent = "Suggestion added in English - tap 🌐 Translate to put it in the reply above"; return; }
            const rt2 = el.querySelector(".rtext"), at = it && it.user ? "@" + it.user + " " : "", old = rt2.value.replace(/^@[\w.]+\s*/, "");
            rt2.value = at + x.textContent; x.textContent = old; delete el.dataset.asked;
          }));
          b(".simple", async () => {
            if (!(it && it.ruleReply)) return;
            if (en) {                       // another language: the suggestion goes into the English box - tap 🌐 Translate to put it in the reply
              en.value = String(it.ruleReply).replace(/^@[\w.]+\s*/, "");
              if (mn) mn.textContent = "Suggestion added in English - tap 🌐 Translate to put it in the reply above";
              en.focus(); en.scrollIntoView({ block: "center", behavior: "smooth" });
            } else { el.querySelector(".rtext").value = it.ruleReply; delete el.dataset.asked; }
          });
  }
  root.querySelectorAll(".segs button").forEach((b) => (b.onclick = () => {
    tab = b.dataset.tab; root.querySelectorAll(".segs button").forEach((x) => x.classList.toggle("on", x === b)); load();
  }));
  window.addEventListener("profilechange", () => { if ((root.closest(".page") || root).classList.contains("active")) { status(); load(); } });
  window.addEventListener("aitr:checked", () => { status(); load(true); });      // 14/12/2026: Refresh in Comments -> Needs OK / Planned update at once
  return { show: async () => { if (profiles.list.length) profiles.load().catch(() => {}); else await profiles.load().catch(() => {}); status(); load(); }, refresh: () => Promise.all([status(), load(true)]) };
}

// ---------------------------------------------------------------- Dashboard tab
// One place for how the account is doing: followers, this week, top posts, the bot, best times, what's next.
// Charts: single series in one validated hue (#7484fa on the dark card), thin marks, tap/hover for values.
const CH = "#7484fa";
const stillMotion = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
// 14/12/2026: numbers count up from 0 when a card appears ("1,234", "+56", "12.5%", "3.2k" keep their look)
function countUp(root) {
  root.querySelectorAll(".dtile").forEach((t, i) => t.style.setProperty("--i", i));
  if (stillMotion()) return;
  root.querySelectorAll(".dtile b, .count").forEach((el) => {
    const txt = el.textContent.trim(), m = txt.match(/^([+-]?)([\d,]*\.?\d+)(.*)$/);
    if (!m || el.dataset.counted === txt) return;
    el.dataset.counted = txt;
    const sign = m[1], num = parseFloat(m[2].replace(/,/g, "")), dec = (m[2].split(".")[1] || "").length, rest = m[3], comma = m[2].includes(",") || num >= 1000;
    if (!(num > 0)) return;
    const t0 = performance.now(), dur = 900 + Math.min(500, num);
    const fmt = (v) => sign + (dec ? v.toFixed(dec) : comma ? Math.round(v).toLocaleString() : String(Math.round(v))) + rest;
    const step = (t) => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = fmt(num * e); if (k < 1) requestAnimationFrame(step); else el.textContent = txt; };
    requestAnimationFrame(step);
  });
}
// Instagram's "online followers" hours are in US Pacific time - turn them into India time
function onlineIst(online) {
  const now = new Date(), la = new Date(now.toLocaleString("en-US", { timeZone: "America/Los_Angeles" })), utc = new Date(now.toLocaleString("en-US", { timeZone: "UTC" }));
  const laOff = Math.round((la - utc) / 60000);           // e.g. -480
  return Object.entries(online).map(([h, v]) => { const m = (((+h * 60 - laOff + 330) % 1440) + 1440) % 1440; return [m, v]; }).sort((a, b) => a[0] - b[0]);
}
const hm12 = (m) => { const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}${mm ? ":" + String(mm).padStart(2, "0") : ""}${h < 12 ? "am" : "pm"}`; };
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
// 26/12/2026: every chart has a scale (round numbers on the left with faint lines), so heights can be read
const GL = 30;                                        // room for the scale
function niceStep(x) { const p = Math.pow(10, Math.floor(Math.log10(Math.max(1, x)))); return Math.max(1, [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= x && Number.isInteger(k)) || 10 * p); }
export function niceScale(lo, hi, parts = 3) {
  if (hi <= lo) hi = lo + 1;
  const step = niceStep((hi - lo) / parts), a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, ticks = [];
  for (let v = a; v <= b; v += step) ticks.push(v);
  return { lo: a, hi: b, ticks };
}
const shortNum = (v) => (Math.abs(v) >= 10000 ? (v / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 }) + "k" : v.toLocaleString("en-US"));
const gridSvg = (ticks, y, W, x0 = GL, right = 4) => ticks.map((t) => `<line x1="${x0}" x2="${W - right}" y1="${y(t)}" y2="${y(t)}" stroke="currentColor" opacity=".13"/><text x="${x0 - 4}" y="${y(t) + 3}" class="tick" text-anchor="end">${esc(shortNum(t))}</text>`).join("");
function barsSvg(vals, labels, fmt = (v) => v, tickEvery = 1, faded = () => false) {
  const W = 320, Hh = 130, pad = 18, n = vals.length, slot = (W - GL - 4) / n, bw = Math.max(1, Math.min(24, slot - 2));
  const sc = niceScale(0, Math.max(1, ...vals)), y = (v) => Hh - pad - ((Hh - pad - 14) * v) / sc.hi, mi = vals.indexOf(Math.max(...vals.filter((v, i) => !faded(i))));
  let s = `<svg viewBox="0 0 ${W} ${Hh}" class="chart" role="img">${gridSvg(sc.ticks, y, W)}<line x1="${GL}" x2="${W - 4}" y1="${Hh - pad}" y2="${Hh - pad}" class="axis"/>`;
  const pts = [];
  vals.forEach((v, i) => {
    const cx = GL + slot * i + slot / 2, x = cx - bw / 2, top = y(v), h = Hh - pad - top;
    if (h > 0.5) { const r = Math.min(4, h, bw / 2); s += `<path d="M${x},${Hh - pad} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${Hh - pad} Z" fill="${CH}"${faded(i) ? ' opacity=".4"' : ""} class="cbar" style="--i:${i}"/>`; }
    if (i % tickEvery === 0) s += `<text x="${cx}" y="${Hh - 4}" class="tick" text-anchor="middle">${esc(labels[i])}</text>`;
    if (v > 0 && (n <= 10 || i === mi)) s += `<text x="${Math.min(W - 16, cx)}" y="${top - 4}" class="val" text-anchor="middle">${esc(Number(v).toLocaleString())}</text>`;
    pts.push({ x: cx, label: `${labels[i]}: ${fmt(v)}` });
  });
  return { svg: s + `</svg>`, pts };
}
function lineSvg(points, fmt = (v) => v) {   // points: [[label, value]]
  const W = 320, Hh = 140, pad = 18, vals = points.map((p) => p[1]), sc = niceScale(Math.min(...vals), Math.max(...vals), 4);
  const x = (i) => GL + 4 + ((W - GL - 48) * i) / Math.max(1, points.length - 1), y = (v) => 12 + (Hh - pad - 14) * (1 - (v - sc.lo) / (sc.hi - sc.lo));
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join(" ");
  const last = points.length - 1;
  let s = `<svg viewBox="0 0 ${W} ${Hh}" class="chart" role="img">${gridSvg(sc.ticks, y, W)}<line x1="${GL}" x2="${W - 4}" y1="${Hh - pad}" y2="${Hh - pad}" class="axis"/>`;
  s += `<path d="${d} L${x(last)},${Hh - pad} L${x(0)},${Hh - pad} Z" fill="${CH}" opacity=".1" class="area"/>`;
  s += `<path d="${d}" fill="none" stroke="${CH}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" pathLength="1" class="draw"/>`;
  s += `<circle cx="${x(last)}" cy="${y(points[last][1])}" r="4.5" fill="${CH}" stroke="var(--panel)" stroke-width="2" class="endpt"/>`;
  s += `<text x="${x(last) + 7}" y="${y(points[last][1]) - 6}" class="val" text-anchor="middle">${esc(fmt(points[last][1]))}</text>`;
  s += `<text x="${x(0)}" y="${Hh - 4}" class="tick">${esc(points[0][0])}</text><text x="${x(last)}" y="${Hh - 4}" class="tick" text-anchor="end">${esc(points[last][0])}</text>`;
  return { svg: s + `</svg>`, pts: points.map((p, i) => ({ x: x(i), label: `${p[0]}: ${fmt(p[1])}` })) };
}
// bars that can go below zero (a day with more unfollows than follows); null = no count that day
function signedBarsSvg(vals, labels, fmt = (v) => v, tickEvery = 1) {
  const W = 320, Hh = 140, top = 14, bot = 18, n = vals.length, slot = (W - GL - 4) / Math.max(1, n), bw = Math.max(1, Math.min(22, slot - (slot > 4 ? 2 : 0.5)));
  const nums = vals.filter((v) => v != null), sc = niceScale(Math.min(0, ...nums), Math.max(0, ...nums));
  const y = (v) => top + ((Hh - top - bot) * (sc.hi - v)) / (sc.hi - sc.lo), y0 = y(0), mi = nums.length ? vals.indexOf(Math.max(...nums)) : -1;
  let s = `<svg viewBox="0 0 ${W} ${Hh}" class="chart" role="img">${gridSvg(sc.ticks, y, W)}<line x1="${GL}" x2="${W - 4}" y1="${y0}" y2="${y0}" class="axis"/>`;
  const pts = [];
  vals.forEach((v, i) => {
    const cx = GL + slot * i + slot / 2, x = cx - bw / 2;
    if (v != null && v !== 0) {
      const yv = y(v), h = Math.abs(yv - y0), r = Math.min(bw > 6 ? 4 : 1, h);
      s += v > 0
        ? `<path d="M${x},${y0} V${yv + r} Q${x},${yv} ${x + r},${yv} H${x + bw - r} Q${x + bw},${yv} ${x + bw},${yv + r} V${y0} Z" fill="${CH}" class="cbar" style="--i:${i}"/>`
        : `<path d="M${x},${y0} V${yv - r} Q${x},${yv} ${x + r},${yv} H${x + bw - r} Q${x + bw},${yv} ${x + bw},${yv - r} V${y0} Z" fill="${CH}" opacity=".55" class="cbar neg" style="--i:${i}"/>`;
    }
    if (i % tickEvery === 0) s += `<text x="${cx}" y="${Hh - 4}" class="tick" text-anchor="middle">${esc(labels[i])}</text>`;
    if (i === mi && v > 0) s += `<text x="${Math.min(W - 20, Math.max(GL + 12, cx))}" y="${y(v) - 4}" class="val" text-anchor="middle">${esc(sgn(v))}</text>`;
    pts.push({ x: cx, label: `${labels[i]}: ${v == null ? "no count" : fmt(v)}` });
  });
  return { svg: s + `</svg>`, pts };
}

// ---- Followers card (09/12/2026): calendar periods, like the user asked -
// a day = 00:00 to 23:59, a week = Sunday to Saturday, a month = the 1st to the last day, a year = 1 Jan to 31 Dec.
// ◀ ▶ step to earlier / later periods.
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dAdd = (d, k) => new Date(Date.parse(d + "T00:00:00Z") + k * 86400000).toISOString().slice(0, 10);
const dow = (d) => new Date(d + "T00:00:00Z").getUTCDay();
const dmy = (d) => d.split("-").reverse().join("/");
const dShort = (d) => `${+d.slice(8)} ${MON[+d.slice(5, 7) - 1]}`;
const sgn = (v) => (v == null ? "–" : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toLocaleString());
const monthEnd = (d) => { const y = +d.slice(0, 4), m = +d.slice(5, 7); return dAdd(m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`, -1); };
// the period (kind = day | week | month | year | all) that contains date d
export function periodOf(kind, d, first) {
  if (kind === "day") return [d, d];
  if (kind === "week") { const a = dAdd(d, -dow(d)); return [a, dAdd(a, 6)]; }
  if (kind === "month") return [d.slice(0, 8) + "01", monthEnd(d)];
  if (kind === "year") return [d.slice(0, 4) + "-01-01", d.slice(0, 4) + "-12-31"];
  return [first, "9999-12-31"];
}
export function followerStats(f) {      // pure maths, also used by the tests
  const start = Object.fromEntries((f.days || []).filter((x) => x[1] != null)), today = f.today;
  const end = (d) => (d === today ? f.now : d > today ? null : start[dAdd(d, 1)] ?? null);   // followers at 23:59 of a day
  const gain = (d) => (start[d] != null && end(d) != null ? end(d) - start[d] : null);
  const first = Object.keys(start).sort()[0] || today;
  // gained between the start of day a and the end of day b (b after today = up to now)
  const between = (a, b) => {
    const to = b >= today ? f.now : start[dAdd(b, 1)];
    let from = a; while (start[from] == null && from <= b && from <= today) from = dAdd(from, 1);
    return start[from] == null || to == null ? { v: null, from: null } : { v: to - start[from], from };
  };
  return { start, end, gain, first, today, between };
}
const h12 = (h) => { const x = ((h % 24) + 24) % 24; return `${x % 12 === 0 ? 12 : x % 12} ${x < 12 ? "AM" : "PM"}`; };
const t12 = (hf) => { const h = Math.floor(hf), m = Math.round((hf - h) * 60); return m ? `${h12(h).split(" ")[0]}:${String(m).padStart(2, "0")} ${h12(h).split(" ")[1]}` : h12(h); };
// a day on a real clock: x = time of day (12 AM .. 12 AM), a dot on each count; gaps of more than an hour dashed
function daySvg(pts) {   // pts: [{h (0..24), v, now?}]
  const W = 320, Hh = 140, L = GL + 2, R = 36, pad = 18, vals = pts.map((p) => p.v), sc = niceScale(Math.min(...vals), Math.max(...vals), 4);
  const x = (h) => L + ((W - L - R) * h) / 24, y = (v) => 14 + (Hh - pad - 16) * (1 - (v - sc.lo) / (sc.hi - sc.lo));
  let s = `<svg viewBox="0 0 ${W} ${Hh}" class="chart" role="img">${gridSvg(sc.ticks, y, W)}<line x1="${GL}" x2="${W - 4}" y1="${Hh - pad}" y2="${Hh - pad}" class="axis"/>`;
  for (const t of [0, 6, 12, 18, 24]) s += `<line x1="${x(t)}" x2="${x(t)}" y1="${Hh - pad}" y2="${Hh - pad + 3}" class="axis"/><text x="${x(t)}" y="${Hh - 4}" class="tick" text-anchor="${t === 0 ? "start" : t === 24 ? "end" : "middle"}">${h12(t)}</text>`;
  const area = `M${x(pts[0].h)},${Hh - pad} ` + pts.map((p) => `L${x(p.h).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ") + ` L${x(pts[pts.length - 1].h)},${Hh - pad} Z`;
  s += `<path d="${area}" fill="${CH}" opacity=".1" class="area"/>`;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dashed = b.h - a.h > 1.01;
    s += `<line x1="${x(a.h).toFixed(1)}" y1="${y(a.v).toFixed(1)}" x2="${x(b.h).toFixed(1)}" y2="${y(b.v).toFixed(1)}" stroke="${CH}" stroke-width="2" stroke-linecap="round"${dashed ? ' stroke-dasharray="4 4" opacity=".6"' : ""}/>`;
  }
  pts.forEach((p, i) => { const last = i === pts.length - 1; s += `<circle cx="${x(p.h).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="${last ? 4.5 : 3}" fill="${CH}" stroke="var(--panel)" stroke-width="${last ? 2 : 1}" class="endpt" style="animation-delay:${Math.round(300 + 700 * i / Math.max(1, pts.length - 1))}ms"/>`; });
  const lp = pts[pts.length - 1];
  s += `<text x="${Math.min(W - 18, x(lp.h) + 4)}" y="${y(lp.v) - 7}" class="val" text-anchor="middle">${esc(Number(lp.v).toLocaleString())}</text>`;
  return { svg: s + `</svg>`, pts: pts.map((p) => ({ x: x(p.h), label: `${p.now ? "now (" + t12(p.h) + ")" : p.h === 24 ? "11:59 PM" : h12(p.h)}: ${Number(p.v).toLocaleString()} followers` })) };
}
function followersCard(el, f) {
  const S = followerStats(f), KINDS = [["day", "Day"], ["week", "Week"], ["month", "Month"], ["year", "Year"], ["all", "All"]];
  let kind = localStorage.getItem("dashPeriod") || "day"; if (!KINDS.some((k) => k[0] === kind)) kind = "day";
  let anchor = S.today;
  const render = (tap = true) => {
    if (tap) el.classList.remove("calm");
    const [a, b] = periodOf(kind, anchor, S.first), cur = b >= S.today, last = cur ? S.today : b;
    const g = S.between(a, b), prevAnchor = dAdd(a, -1), [pa, pb] = periodOf(kind, prevAnchor, S.first), prev = kind === "all" ? { v: null } : S.between(pa, pb);
    const title = kind === "day" ? (a === S.today ? "Today" : a === dAdd(S.today, -1) ? "Yesterday" : `${WD[dow(a)]} ${dmy(a)}`)
      : kind === "week" ? `${cur ? "This week · " : ""}Sun ${dmy(a).slice(0, 5)} – Sat ${dmy(b)}`
      : kind === "month" ? `${MONTH[+a.slice(5, 7) - 1]} ${a.slice(0, 4)}` : kind === "year" ? a.slice(0, 4) : `Since ${dmy(S.first)}`;
    const canBack = kind !== "all" && b > S.first && a > S.first, canFwd = kind !== "all" && !cur;
    const prevName = { day: a === S.today ? "yesterday" : "the day before", week: "the week before", month: "the month before", year: "the year before" }[kind];
    const atEnd = cur ? f.now : S.end(b);
    // charts
    let line = null, bars = null, barTitle = "", lineTitle = "Total followers", dayGap = "";
    if (kind === "day") {
      // 10/12/2026: the day graph runs 12 AM -> 11:59 PM on a real clock; a dot on every counted hour, 12-hour times.
      // The 12 AM point is the day's first count (taken at midnight). Hours with no count = dashed line, no bar.
      const hrs = (f.hours || []).filter((h) => h[0].startsWith(a) && h[1] != null).map((h) => ({ h: +h[0].slice(11), v: h[1] }));
      if (S.start[a] != null && !hrs.some((x) => x.h === 0)) hrs.unshift({ h: 0, v: S.start[a] });
      const nowH = (((f.at || Date.now()) + 5.5 * 3600000) % 86400000) / 3600000;
      const endPt = cur ? (f.now != null ? { h: Math.max(nowH, hrs.length ? hrs[hrs.length - 1].h : 0), v: f.now, now: true } : null) : S.end(a) != null ? { h: 24, v: S.end(a) } : null;
      const pts = [...hrs, ...(endPt ? [endPt] : [])];
      if (pts.length >= 2) line = daySvg(pts);
      lineTitle = "Followers through the day";
      const hv = [], hl = [], tips = [];
      const lastH = cur ? Math.floor(nowH) : 23;
      for (let h = 0; h <= 23; h++) {
        const p0 = h > lastH ? null : hrs.find((x) => x.h === h), p1 = h === lastH && endPt ? endPt : hrs.find((x) => x.h === h + 1);
        const v = p0 && p1 ? p1.v - p0.v : null;
        hv.push(v); hl.push(h % 3 === 0 ? h12(h).replace(" ", "") : "");
        tips.push(`${h12(h)}–${h === lastH && cur ? "now" : h12(h + 1)}: ${h > lastH ? "still to come" : v == null ? "not counted" : sgn(v)}`);
      }
      if (hv.some((v) => v != null)) {
        bars = signedBarsSvg(hv, hl, (v) => `${sgn(v)} followers`, 1);
        bars.pts = bars.pts.map((p, i) => ({ ...p, label: tips[i] }));
        barTitle = "Gained each hour";
      }
      const gap = hv.slice(0, lastH + 1).some((v) => v == null) && hrs.length;
      dayGap = gap ? "Dashed line / missing bars = hours that weren't counted (hour-by-hour counting started 08/12/2026 at 1 PM)." : "";
    } else {
      let buckets = [];                  // {label, tip, v, endV}
      if (kind === "week" || kind === "month") {
        for (let d = a; d <= b; d = dAdd(d, 1)) buckets.push({ label: kind === "week" ? WD[dow(d)] : String(+d.slice(8)), tip: `${WD[dow(d)]} ${dmy(d)}`, v: d > S.today ? null : S.gain(d), endV: d > S.today ? null : S.end(d), d });
      } else {
        let m = kind === "year" ? a : S.first.slice(0, 8) + "01";
        const stop = kind === "year" ? b : S.today;
        for (; m <= stop; m = dAdd(monthEnd(m), 1)) { const me = monthEnd(m), r = S.between(m, me); buckets.push({ label: kind === "year" ? MON[+m.slice(5, 7) - 1][0] : `${MON[+m.slice(5, 7) - 1]} ${m.slice(2, 4)}`, tip: `${MONTH[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`, v: m > S.today ? null : r.v, endV: m > S.today ? null : me >= S.today ? f.now : S.end(me), d: m }); }
      }
      const pts = buckets.filter((x) => x.endV != null).map((x) => [kind === "week" ? x.label : kind === "month" ? dShort(x.d) : x.tip.slice(0, 3) + (kind === "all" ? " " + x.d.slice(2, 4) : ""), x.endV]);
      if (pts.length >= 2) line = lineSvg(pts, (v) => Number(v).toLocaleString());
      bars = signedBarsSvg(buckets.map((x) => x.v), buckets.map((x) => x.label), (v) => `${sgn(v)} followers`, kind === "month" ? 5 : kind === "all" ? Math.max(1, Math.ceil(buckets.length / 7)) : 1);
      bars.pts = bars.pts.map((p, i) => ({ ...p, label: `${buckets[i].tip}: ${buckets[i].v == null ? "no count" : sgn(buckets[i].v)}` }));
      barTitle = kind === "week" || kind === "month" ? "Gained each day" : "Gained each month";
    }
    const rows = kind === "week" || kind === "month" ? (() => { const r = []; for (let d = last; d >= a; d = dAdd(d, -1)) if (S.start[d] != null) r.push(d); return r; })() : [];
    el.innerHTML = `<div class="ctitle">Followers${info(`A day runs 12 AM–11:59 PM, a week Sunday–Saturday, a month the 1st to the last day (India time). Counting started ${dmy(S.first)}.`)}</div>
      <div class="segs fr">${KINDS.map(([k, t]) => `<button data-k="${k}" class="${k === kind ? "on" : ""}">${t}</button>`).join("")}</div>
      <div class="fnav"><button class="btn small fb" ${canBack ? "" : "disabled"} aria-label="Earlier">◀</button><b>${esc(title)}</b><button class="btn small ff" ${canFwd ? "" : "disabled"} aria-label="Later">▶</button></div>
      <div class="fsum"><b class="${g.v > 0 ? "up" : g.v < 0 ? "down" : ""}">${sgn(g.v)}</b><span>gained${g.from && g.from > a ? ` (counted from ${dmy(g.from)})` : ""}${prev.v != null ? ` · ${prevName} ${sgn(prev.v)}` : ""}</span>
        <b>${atEnd == null ? "–" : atEnd.toLocaleString()}</b><span>${cur ? "followers now" : "followers at the end"}</span></div>
      ${line ? chartBox(lineTitle, kind === "day" ? "12 AM to 11:59 PM" : "At the end of each day" + (kind === "year" || kind === "all" ? " / month" : ""), line, (kind === "day" ? "A dot for every hour, India time. " : "") + "Tap or slide on the graph to see the number." + (dayGap ? `<br><br>${dayGap}` : "")) : kind === "day" ? `<div class="hint" style="margin-top:6px">${a < dAdd(S.today, -34) ? "Hour-by-hour counts are kept for 35 days." : "The hourly graph fills in as the day goes - the helper counts on every hour."}</div>` : ""}
      ${bars ? `<div class="fbars">${chartBox(barTitle, "", bars, "Tap a bar for the number. Faded bars below the line = followers lost.")}</div>` : ""}
      ${rows.length ? `<details class="fdays"><summary>Every day (${rows.length})</summary><table><tr><th>Date</th><th>Followers</th><th>Gained</th></tr>${rows.map((d) => `<tr data-d="${d}"><td>${WD[dow(d)]} ${dmy(d)}</td><td>${S.end(d) == null ? "–" : S.end(d).toLocaleString()}</td><td class="${S.gain(d) > 0 ? "up" : S.gain(d) < 0 ? "down" : ""}">${sgn(S.gain(d))}</td></tr>`).join("")}</table></details>` : ""}
      <label class="flook hint">Go to a day <input type="date" min="${S.first}" max="${S.today}" value="${kind === "day" ? a : ""}"></label>`;
    el.querySelectorAll("[data-k]").forEach((x) => (x.onclick = () => { kind = x.dataset.k; localStorage.setItem("dashPeriod", kind); anchor = S.today; render(); }));
    el.querySelector(".fb").onclick = () => { anchor = prevAnchor; render(); };
    el.querySelector(".ff").onclick = () => { anchor = dAdd(b, 1); render(); };
    el.querySelector(".flook input").onchange = (e) => { if (e.target.value) { kind = "day"; anchor = e.target.value; render(); } };
    el.querySelectorAll("tr[data-d]").forEach((r) => (r.onclick = () => { kind = "day"; anchor = r.dataset.d; render(); }));
    if (line) chartTip(el.querySelector(".cwrap"), line.pts);
    if (bars) chartTip(el.querySelector(".fbars .cwrap"), bars.pts);
  };
  render(false);
}

// ---------------------------------------------------------------- ⭐ Fans tab (17/12/2026)
// The helper's own list of everyone who commented, across ALL posts (no Instagram call - opening the tab is free).
export function setupFans(root, menu) {
  root.innerHTML = `<div class="who-slot"></div><div class="fbody">
    <div class="row" style="justify-content:space-between;margin-top:0"><b class="dtitle">⭐ Your fans</b><button class="btn small fref">↻ Refresh</button></div>
    <div class="hint fwhen" style="margin:-2px 2px 8px"></div>
    <div class="fcontent"></div></div>`;
  const $ = (s) => root.querySelector(s);
  let data = null, filter = "", seq = 0, ftab = localStorage.getItem("fansTab") || "top";
  const badge = (x) => (x.tier === "super" ? "💎" : x.tier === "regular" ? "⭐" : "🙂");
  const pl = (k) => `${k} post${k === 1 ? "" : "s"}`;
  const ago = (t) => { const dd = Math.floor((Date.now() - t) / 864e5); return dd <= 0 ? "today" : dd === 1 ? "yesterday" : `${dd} days ago`; };
  const prof = (u) => `https://www.instagram.com/${encodeURIComponent(u)}/`;
  const person = (x, sub, i = 0, mx = 0) => `<button class="fanp fanbtn" data-u="${esc(x.user)}" style="--d:${i * 40}ms">
      <span class="fb">${badge(x)}</span>
      <span class="fn"><b>@${esc(x.user)}</b><span class="hint">${sub}</span>${mx ? `<span class="ft"><span class="ff" style="--w:${(x.posts / mx) * 100}%"></span></span>` : ""}</span>
      ${mx ? `<span class="fc">${x.posts}</span>` : ""}</button>`;
  function paint() {
    const F = data, box = $(".fcontent");
    if (!F) { box.innerHTML = `<div class="card"><p class="hint">Loading...</p></div>`; return; }
    if (!F.built) { box.innerHTML = `<div class="card"><div class="hint">Reading all your posts to find your fans - this takes a few minutes the first time. Pull down or tap Refresh later.</div></div>`; return; }
    const f = filter.trim().toLowerCase().replace(/^@/, ""), match = (x) => !f || x.user.toLowerCase().includes(f);
    const top = F.top.filter((x) => x.posts >= 2), mx = Math.max(1, ...top.map((x) => x.posts)), L = F.levels || { r: 8, s: 15 };
    const sec = (title, tip, arr, render, empty) => `<div class="card"><div class="ctitle">${title}${tip ? info(tip) : ""}</div><div class="fanlist">${arr.length ? arr.map(render).join("") : `<div class="hint">${empty}</div>`}</div></div>`;
    // 22/12/2026: side-by-side tabs (one list at a time - no long scrolling) + fan levels folded under the numbers
    const proms = F.promises || [], open = proms.filter((x) => !x.told && !x.post).length;
    const TABS = [["top", "🏆 Top", top.length], ["prom", "🤝 Promises", open || proms.length], ["new", "🆕 New", F.newest.length], ["back", "💤 Win-back", F.quiet.length]];
    if (!TABS.some((t) => t[0] === ftab)) ftab = "top";
    const one = {
      top: () => sec("🏆 Top commenters", "<p>Who commented on the most of your posts. Fake / AI / spam people are never counted.</p>", top.filter(match), (x, i) => person(x, `${pl(x.posts)} · last ${ago(x.last)}`, i, mx), f ? "No one with that name in the top list." : "Nobody has commented on 2 or more posts yet."),
      prom: () => sec("🤝 Promises", "<p>Things you said you'd do - promises the app noticed in your replies (like “I'll try red next time”). When a new post's caption has the same words - or you tap ✅ Did it on their page - their next comment there gets a reply saying it's for them.</p><p>Also a handy list of post ideas.</p>", proms.filter(match), (x) => `<button class="fanp fanbtn prom" data-u="${esc(x.user)}"><span class="pn">@${esc(x.user)}</span><span class="pt">${esc(x.t)}</span><span class="hint">${x.told ? "✅ done" : x.post ? "✅ kept by a post" : "⏳ " + ago(x.at)}</span></button>`, f ? "No one with that name." : "No promises yet - when you tell a fan you'll do something (“I'll wear red next time”), it shows up here."),
      new: () => sec("🆕 New this week", "<p>People who commented on your posts for the first time in the last 7 days.</p>", F.newest.filter(match), (x) => person(x, `first comment ${ago(x.first)}`), f ? "No one with that name." : "Nobody new this week."),
      back: () => sec("💤 Win-back list", "<p>Regulars who haven't commented for 2 weeks or more. When one of them comments again, the card shows 💤 and the AI's reply says it missed them.</p>", F.quiet.filter(match), (x) => person(x, `${pl(x.posts)} · last ${ago(x.last)}`), f ? "No one with that name." : "Everyone is still around 🙌"),
    };
    box.innerHTML = `<div class="dtiles fantiles">
        <div class="dtile"><b>${F.superFans}</b><span>💎 super fans</span></div><div class="dtile"><b>${F.regulars}</b><span>⭐ regulars</span></div>
        <div class="dtile"><b>${F.newThisWeek}</b><span>🆕 new this week</span></div><div class="dtile"><b>${F.asked}</b><span>💌 asked to follow</span></div></div>
      <div class="hint" style="margin:2px 2px 8px">${F.people.toLocaleString("en-IN")} people commented across ${F.posts} posts. 💎 = ${L.s}+ posts, ⭐ = ${L.r}+ posts. Tap a name to see all their comments.</div>
      <details class="card lvcard"${window.__lvOpen ? " open" : ""} ontoggle="window.__lvOpen=this.open"><summary><span>⚙️ Fan levels <span class="hint">⭐ ${L.r}+ · 💎 ${L.s}+ posts</span></span><span class="arr">▾</span></summary>
        <div class="hint" style="margin:6px 0">How many different posts someone must comment on to be a ⭐ regular or a 💎 super fan. Raise them as you grow. New cards use the new numbers at once.</div>
        <div class="row lvrow"><label>⭐ Regular from <input class="inp lvr" type="number" min="2" max="500" value="${L.r}"> posts</label><label>💎 Super fan from <input class="inp lvs" type="number" min="3" max="1000" value="${L.s}"> posts</label></div>
        <div class="row"><button class="btn small primary lvsave">Save levels</button><span class="hint lvmsg"></span></div></details>
      <div class="segs ftabs" role="tablist">${TABS.map(([k, t, n]) => `<button role="tab" data-t="${k}" class="${k === ftab ? "on" : ""}" aria-selected="${k === ftab}"><span>${t}</span><span class="n">${n}</span></button>`).join("")}</div>
      <input class="fsearch" type="search" placeholder="Find someone (username)" value="${esc(filter)}">
      <div class="fone">${one[ftab]()}</div>`;
    box.querySelectorAll(".ftabs [data-t]").forEach((b) => (b.onclick = () => { ftab = b.dataset.t; localStorage.setItem("fansTab", ftab); paint(); }));
    box.querySelectorAll(".fanbtn").forEach((b) => (b.onclick = () => openFan(b.dataset.u)));
    box.querySelector(".lvsave").onclick = async () => {
      const m = box.querySelector(".lvmsg"); m.textContent = "Saving…";
      try { const r = await api("POST", `/api/auto/fans/levels?${profiles.q()}`, { regular: +box.querySelector(".lvr").value, super: +box.querySelector(".lvs").value }); flash(`✓ Saved - ⭐ ${r.levels.r}+ posts, 💎 ${r.levels.s}+ posts`); load(); }
      catch (e) { m.textContent = e.message; }
    };
    const inp = $(".fsearch"); inp.oninput = () => { filter = inp.value; const pos = inp.selectionStart; paint(); const n = $(".fsearch"); n.focus(); n.setSelectionRange(pos, pos); };
    countUp(box);
  }
  async function load() {
    const c = profiles.current();
    $(".who-slot").replaceChildren(whoLine(menu));
    $(".fbody").style.display = c ? "" : "none";
    if (!c) return;
    const q = profiles.q(), key = "fans:" + q, my = ++seq, saved = memo.get(key, 365 * 864e5), ref = $(".fref");
    if (saved && !data) { data = saved.f; paint(); stamp($(".fwhen"), saved.at); } else if (!data) paint();
    ref.disabled = true; ref.textContent = "Updating…";
    try { const f = await api("GET", `/api/auto/fans?${q}`); if (my !== seq) return; data = f; memo.set(key, { f, at: Date.now() }); paint(); stamp($(".fwhen")); }
    catch (e) { if (my === seq && !data) $(".fcontent").innerHTML = `<div class="card"><div class="hint">${esc(e.message)}</div></div>`; }
    finally { if (my === seq) { ref.disabled = false; ref.textContent = "↻ Refresh"; } }
  }
  $(".fref").onclick = () => load();
  window.addEventListener("profilechange", () => { data = null; if ((root.closest(".page") || root).classList.contains("active")) load(); });
  return { show: async () => { if (!profiles.list.length) await profiles.load().catch(() => {}); load(); }, refresh: () => load() };
}

// 18/12/2026: the card's tag says which AI wrote it (old cards said "Gemma" for every model)
const AI_SHORT = { "Gemma 4 26B": "Gemma", "Llama 3.1 8B": "Llama 8B", "Qwen 3.8 27B": "Qwen", "GLM 4.7 Flash": "GLM", "Llama 3.3 70B": "Llama 70B", "Llama 4 Scout": "Llama Scout", "Mistral Small 3.1": "Mistral", "GPT-OSS 120B": "GO · GPT-OSS" };
const aiTag = (name) => (/:/.test(String(name)) ? "💻 Laptop AI" : "🤖 " + esc(AI_SHORT[name] || String(name)));
// 18/12/2026: card taps go to the helper ONE AT A TIME (approving 10 cards fast used to send 10 at once - they
// queued for the helper's lock and the last ones gave up "busy", so those cards jumped back to Needs OK).
// "Busy" is also retried quietly for up to ~2 minutes before the card comes back with the message.
let lineTail = Promise.resolve();
function inLine(fn) {
  const run = async () => {
    for (let k = 0; ; k++) {
      try { return await fn(); }
      catch (e) { if (!/busy/i.test(e.message) || k >= 5) throw e; await new Promise((r) => setTimeout(r, 4000 + k * 3000)); }
    }
  };
  const p = lineTail.then(run, run); lineTail = p.catch(() => {}); return p;
}
function flash(t) { const d = document.createElement("div"); d.className = "toast"; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 3000); }
// 18/12/2026: 🤖 who writes the replies + every free limit in one place
function aiBox(st, s) {
  const A = st.ai, ms = A.models || [], cur = ms.find((m) => m.key === A.model) || { name: "Gemma 4 26B", short: "GM" }, n = (v) => Number(v || 0).toLocaleString("en-IN");
  const MODES = [["auto", "Auto"], ["cg", "☁️ Cloud"], ["lp", "💻 Laptop"], ["hl", "🧩 Helper"]];
  const now = { cg: `☁️ ${esc(cur.name)} (cloud)`, lp: "💻 Laptop AI", hl: "🧩 Helper only", wait: A.mode === "lp" ? "⏸️ waiting - the laptop AI is not running (helper's reply in the box)" : "⏸️ waiting - cloud credits used up until 5:30 AM (helper's reply in the box)" }[A.using];
  const gem = ms.find((m) => m.key === "gemma");
  const chip = (m) => `<button class="mchip${m.key === A.model ? " on" : ""}" data-k="${m.key}"><b>${esc(m.short || "")}</b><span>${esc(m.name)}</span><small>${m.per} credits a reply${m.key !== "gemma" && gem && m.per >= gem.per * 2 ? ` (${Math.round(m.per / gem.per)}× Gemma)` : ""}</small><small>${m.repliesLeft ? `~${n(m.repliesLeft)} replies left` : "used up today"}</small></button>`;
  const left = A.cloudLeft, pct = Math.round((left / (A.daily || 1)) * 100);
  return `<div class="aisrc"><span>🤖 Replies by</span><div class="srcsw">${MODES.map(([k, t]) => `<button data-m="${k}" class="${A.mode === k ? "on" : ""}">${t}</button>`).join("")}</div>${info(`<p><b>Auto</b> - the cloud model you picked below first; when today's free cloud credits run out, your laptop (if “Start laptop AI” is running); if neither, the helper.</p><p><b>☁️ Cloud</b> - only the cloud model you picked (free credits, back every day at 5:30 AM).</p><p><b>💻 Laptop</b> - your laptop only (free, no limit - the laptop must be on with “Start laptop AI” open).</p><p><b>🧩 Helper</b> - the helper's own short replies, no AI at all.</p><p>Whatever is chosen, the helper's reply is always in the box when the AI can't write.</p>`)}</div>
    <div class="hint srcnow">Now: ${now}</div>
    <div class="credline">☁️ Free Cloudflare credits: <b>${n(left)}</b> of ${n(A.daily)} left today · ~${n(cur.repliesLeft || 0)} ${esc(cur.name)} replies · back at 5:30 AM</div>
    ${ms.length ? `<details class="mbox"${window.__mOpen ? " open" : ""} ontoggle="window.__mOpen=this.open"><summary><span>☁️ Cloud model: <b>${esc(cur.name)}</b></span><span class="arr">▾</span></summary><div class="hint" style="margin:4px 0 6px">All of them are on Cloudflare and share the same free credits. Tap one to switch - it is saved at once.</div><div class="mchips">${ms.map(chip).join("")}</div></details>` : ""}
    <details class="limits"${window.__limOpen ? " open" : ""} ontoggle="window.__limOpen=this.open"><summary>📏 Today's limits</summary>
      <div class="lrow"><span>☁️ Free cloud credits</span><b>${n(left)} of ${n(A.daily)} left</b></div><div class="meter"><div class="mt"><div class="mf" style="--w:${pct}%"></div></div></div>
      ${A.outInfo ? `<div class="hint" style="color:var(--warn,#ffb020)">⚠️ Cloudflare said “used up” at ${new Date(A.outInfo.at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })} (while writing with ${esc(A.outInfo.model)}, ${n(A.outInfo.used)} counted by the helper).</div>` : ""}
      <div class="hint">Shared by every cloud model and the translations. Back at 5:30 AM every day. A bigger model uses more per reply, so fewer replies fit.</div>
      ${ms.map((m) => `<div class="lrow"><span>${esc(m.short || "")} · ${esc(m.name)}</span><span>${m.per} per reply${m.measured ? "" : " (estimate)"} · ~${n(m.repliesLeft)} left${m.callsToday ? ` · used ${n(m.callsToday)}× today` : ""}</span></div>`).join("")}
      <div class="lrow"><span>💻 Laptop AI</span><span>no limit (laptop on, “Start laptop AI” open)</span></div>
      <div class="lrow"><span>🧩 Helper replies</span><span>no limit</span></div>
      <div class="lrow"><span>📤 Replies posted on Instagram</span><b>${n(st.today)} of ${n(s.perDay)} today · max ${s.perRun}/hour</b></div>
      <div class="lrow"><span>💌 Follow lines</span><span>max 20 a day, first-timers only</span></div>
      <div class="hint">When the cloud credits run out: switch to 💻 Laptop (free, no limit) or 🧩 Helper, or pick a smaller model (more replies left) - or just wait until 5:30 AM.</div>
    </details>`;
}

// 21/12/2026: why a card is near the top (smart order) and 📚 when your saved answer was used
// 22/12/2026: 🧠 the reply uses something the app remembers about them, 🤝 this post keeps what you promised them
const whyTags = (i) => { const w = (i.why || []).filter((x) => /❓|🚀/.test(x)), f = (i.usedFacts || []).length ? [`📚 your answer: ${i.usedFacts.join(", ")}`] : [];
  const m = [...(i.memPromise ? ["🤝 your promise - this post"] : i.usedMemory ? ["🧠 remembers them"] : []), ...(i.langCheck ? ["🌐 check language"] : []), ...(i.autoTrust ? ["🛡️ auto"] : [])];
  return w.length || f.length || m.length ? `<div class="whys">${[...w, ...f, ...m].map((x) => `<span class="whytag${/📚/.test(x) ? " fact" : /🧠|🤝/.test(x) ? " mem" : /🌐 check/.test(x) ? " lang" : /🛡️/.test(x) ? " auto" : ""}">${esc(x)}</span>`).join("")}</div>` : ""; };
// 17/12/2026: ⭐ regulars / 💎 super fans / 🆕 first comment ever, and 💌 when the reply asks them to follow
const fanTag = (i) => (i.fan ? `<span class="fantag ${i.fan.tier}">${i.fan.tier === "super" ? `💎 Super fan · ${i.fan.n} posts` : i.fan.tier === "regular" ? `⭐ Regular · ${i.fan.n} posts` : "🆕 First comment ever"}</span> ${i.fan.back ? `<span class="fantag back">💤 back after ${i.fan.back} days</span> ` : ""}` : "") + (i.followAsk ? `<a class="fantag ask" href="https://www.instagram.com/${encodeURIComponent(i.user)}/" target="_blank" rel="noopener" title="Open their profile - if Instagram shows “Follows you” / “Follow back”, they already follow you">💌 asks to follow · check profile ↗</a> <button class="btn small nofol">✓ Already follows me</button> ` : "");
const chartBox = (title, sub, c, more = "") => `<div class="cwrap"><div class="ctitle">${title}${more ? info(more) : ""}</div>${sub ? `<div class="hint">${sub}</div>` : ""}<div class="cplot">${c.svg}<div class="ctip" hidden></div></div></div>`;

export function setupDashboard(root, menu, go = () => {}) {
  root.innerHTML = `<div class="who-slot"></div><div class="dbody">
    <div class="row" style="justify-content:space-between;margin-top:0"><b class="dtitle">Overview</b><button class="btn small dref">↻ Refresh</button></div>
    <div class="hint dwhen" style="margin:-2px 2px 8px"></div>
    <div class="dtiles"></div>
    <div class="card dfoll"></div>
    <div class="card dgrow"></div>
    <div class="card dtop"></div>
    <div class="card dbot"></div>
    <div class="card dtimes"></div>
    <div class="card daud"></div>
    <div class="card dnext"></div>
  </div>`;
  const $ = (s) => root.querySelector(s), n = (v) => (v == null ? "–" : Number(v).toLocaleString());
  const tile = (v, label, cls = "", tap = "") => `<div class="dtile ${cls}" ${tap ? `data-go="${tap}"` : ""}><b>${v}</b><span>${label}</span></div>`;
  const signed = (v) => (v == null ? "–" : (v > 0 ? "+" : "") + v);
  let dseq = 0;
  // 22/12/2026: smooth Refresh (like the Fans page) - a card is only redrawn when its numbers really changed, and a
  // redraw over a card already on screen is "calm": no fade-in / bars growing from zero again. A number that
  // changed slides from the old value to the new one and glows for a moment.
  const tilesOf = (el) => new Map([...el.querySelectorAll(".dtile")].map((t) => [(t.querySelector("span") || {}).textContent + "|" + (t.dataset.go || ""), (t.querySelector("b") || {}).textContent]));
  function put(el, html, after) {
    if (el._h === html) return false;
    const calm = el._h != null && !!el.querySelector(".dtile, svg, .hbar, .rbest, .drow, .fsum"), old = calm ? tilesOf(el) : null;
    el.classList.toggle("calm", calm); el._h = html;
    if (typeof html === "string") el.innerHTML = html; else html(el);
    if (calm) el.querySelectorAll(".dtile").forEach((t) => {
      const b = t.querySelector("b"), k = (t.querySelector("span") || {}).textContent + "|" + (t.dataset.go || "");
      if (!b) return; b.dataset.counted = b.textContent.trim();
      if (old.has(k) && old.get(k) !== b.textContent) { t.classList.add("fresh"); slide(b, old.get(k)); }
    });
    if (after) after(el);
    return true;
  }
  function slide(b, from) {
    const RX = /^([+-]?)([\d,]*\.?\d+)(.*)$/, to = b.textContent.trim(), m = to.match(RX), o = String(from || "").trim().match(RX);
    if (!m || !o || o[3] !== m[3] || stillMotion()) return;          // only plain numbers with the same ending ("12%" -> "15%", not "3/100")
    const num = (x) => (x[1] === "-" ? -1 : 1) * parseFloat(x[2].replace(/,/g, "")), a = num(o), z = num(m), dec = (m[2].split(".")[1] || "").length, comma = m[2].includes(",") || Math.abs(z) >= 1000;
    const plus = m[1] === "+" || o[1] === "+", fmt = (v) => (v > 0 && plus ? "+" : v < 0 ? "-" : "") + (dec ? Math.abs(v).toFixed(dec) : comma ? Math.round(Math.abs(v)).toLocaleString() : String(Math.round(Math.abs(v)))) + m[3];
    const t0 = performance.now(), dur = 700;
    const step = (t) => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); b.textContent = k < 1 ? fmt(a + (z - a) * e) : to; if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
  const md = (d) => { const [, m, dd] = d.split("-"); return `${+dd} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+m - 1]}`; };

  async function load(fetchNow = false) {
    const c = profiles.current();
    $(".who-slot").replaceChildren(whoLine(menu));
    $(".dbody").style.display = c ? "" : "none";
    if (!c) return;
    // 09/12/2026: the last numbers show at once; fresh ones replace them in 1-3 s. The message count
    // (Instagram takes 5-7 s for it) no longer holds up the page - it fills in by itself.
    const q = profiles.q(), my = ++dseq, key = "dash:" + q, saved = memo.get(key, 365 * 864e5), ref = $(".dref");
    // 14/12/2026 (your rule): opening the dashboard shows the last numbers; Instagram is asked only when you tap Refresh
    if (!fetchNow) {
      if (saved) { paint(saved); if (saved.ins) paintIns(saved.ins); $(".dwhen").textContent = saved.at ? `Numbers from ${fmtDT(saved.at)} - tap Refresh for new ones` : "Tap Refresh for new numbers"; }
      else { put($(".dtiles"), `<p class="hint">Tap <b>Refresh</b> to load your numbers.</p>`); root.querySelectorAll(".dbody > .card").forEach((c) => { c.innerHTML = ""; c._h = null; c.classList.remove("calm"); }); $(".dwhen").textContent = ""; }
      return;
    }
    if (saved) paint(saved); else put($(".dtiles"), `<div class="shimmer" style="grid-column:1/-1;height:90px"></div>`);   // already on screen -> nothing is redrawn
    ref.disabled = true; ref.textContent = "Updating…"; root.querySelector(".dbody").classList.add("updating");
    if (saved) $(".dwhen").textContent = `Getting new numbers… (showing ${fmtDT(saved.at)})`;
    const dmsP = api("GET", `/api/dm/threads?limit=25&${q}`).catch(() => null);
    const insP = api("GET", `/api/insights/account?fresh=1&${q}`).catch(() => null);      // 14/12/2026: follows/unfollows + audience (slower - fills in by itself)
    if (saved && saved.ins) paintIns(saved.ins);
    const [rep, bt, posts, stat, fol] = await Promise.all([
      api("GET", `/api/report?${q}`).catch((e) => ({ error: e.message })),
      api("GET", `/api/best-times?${q}`).catch(() => null),
      api("GET", `/api/posts?${q}`).catch(() => []),
      api("GET", `/api/status?${q}`).catch(() => null),
      api("GET", `/api/followers?${q}`).catch(() => null),
    ]);
    if (my !== dseq) return;
    ref.disabled = false; ref.textContent = "↻ Refresh"; root.querySelector(".dbody").classList.remove("updating");
    if (rep.error) { if (saved) $(".dwhen").textContent = `Numbers from ${fmtDT(saved.at)} - couldn't update`; if (!saved) $(".dtiles").innerHTML = `<p class="hint">${esc(rep.error)}</p>`; else alert(`Couldn't update: ${rep.error}`); return; }
    const d = { rep, bt, posts, stat, fol, dmsWaiting: saved ? saved.dmsWaiting : null, ins: saved ? saved.ins : null, at: Date.now() };
    $(".dwhen").textContent = `Numbers from ${fmtDT(d.at)}`;
    const same = saved && JSON.stringify({ ...saved, dmsWaiting: 0, ins: 0, at: 0 }) === JSON.stringify({ ...d, dmsWaiting: 0, ins: 0, at: 0 });
    if (!same) paint(d);                       // unchanged -> leave the page as it is (keeps the day you were looking at)
    memo.set(key, d);
    insP.then((ins) => { if (my !== dseq || !ins) return; d.ins = ins; memo.set(key, d); if (!saved || JSON.stringify(saved.ins) !== JSON.stringify(ins)) paintIns(ins); });
    const dms = await dmsP;
    if (my !== dseq || !dms || !dms.data) return;
    d.dmsWaiting = dms.data.filter((t) => t.waiting).length; memo.set(key, d);
    const t = root.querySelector(".dmw");
    if (t) { t.querySelector("b").textContent = d.dmsWaiting; t.classList.toggle("warn", d.dmsWaiting > 0); }
  }
  function paint({ rep, bt, posts, stat, fol, dmsWaiting }) {
    // ---- headline tiles
    put($(".dtiles"), `<div class="dtiles small" style="grid-column:1/-1;margin:0">${[
      tile(n(rep.followers), "followers"),
      ...(() => {      // calendar periods: today 00:00 -> now, this week from Sunday, this month from the 1st
        const FS = fol && fol.days ? followerStats(fol) : null, t = FS ? FS.today : null;
        const v = (k) => (FS ? FS.between(periodOf(k, t)[0], t).v : null), cls = (x) => (x > 0 ? "up" : x < 0 ? "down" : "");
        const d = FS ? v("day") : rep.gainedToday, w = FS ? v("week") : rep.gained, m = FS ? v("month") : rep.gained30;
        return [tile(signed(d), "gained today", cls(d)), tile(signed(w), "gained this week", cls(w)), tile(signed(m), "gained this month", cls(m))];
      })(),
    ].join("")}</div>` + [
      `<div class="hint" style="grid-column:1/-1;margin:2px 2px 0">Followers come from Instagram's data for apps - it can be a few behind the Instagram app.</div>`,
      `<div class="ctitle" style="grid-column:1/-1;margin:8px 2px 0">Your posts · last 7 days</div>`,
      tile(rep.posts, "posts"), tile(n(rep.likes), "likes"), tile(n(rep.comments), "comments from others"),
      tile(n(rep.avgLikes), "likes per post"), tile(rep.engagement == null ? "–" : rep.engagement + "%", "engagement"),
      tile(rep.needsOk, "need your OK", rep.needsOk ? "warn" : "", "comments"),
    ].join("") + (rep.commentsCounted != null && rep.commentsCounted < rep.posts ? `<div class="hint" style="grid-column:1/-1;margin:2px">Your own replies are still being counted for ${rep.posts - rep.commentsCounted} post${rep.posts - rep.commentsCounted === 1 ? "" : "s"} - comments may be a little high until the next check.</div>` : ""));
    // ---- followers: Today / 7 / 30 / 90 days / Year / All
    if (fol && fol.days) { const fe = $(".dfoll"), fk = JSON.stringify(fol); if (fe._fk !== fk) { fe._fk = fk; fe._h = null; put(fe, (el) => followersCard(el, fol)); } }
    else put($(".dfoll"), `<div class="ctitle">Followers</div><div class="hint">Follower history isn't available right now - tap Refresh.</div>`);
    // ---- top posts (30 days)
    put($(".dtop"), `<div class="ctitle">Top posts · last 30 days</div>` + ((rep.top || []).length ? rep.top.map((p, i) => `<a class="rbest" href="${safeUrl(p.permalink)}" target="_blank" rel="noopener"><span class="rank">${i + 1}</span><img src="${esc(p.thumb)}" alt="" onerror="this.style.visibility='hidden'"><div style="min-width:0"><div class="hint">♥ ${n(p.likes)} · 💬 ${n(p.comments)}</div><div class="hint cap">${esc(p.caption || "(no caption)")}</div></div></a>`).join("") : `<div class="hint">No posts in the last 30 days.</div>`));
    // ---- the bot
    const daily = rep.daily || [], bars = barsSvg(daily.map((d) => d.replies), daily.map((d) => md(d.date).split(" ")[0]), (v) => `${v} repl${v === 1 ? "y" : "ies"}`);
    put($(".dbot"), `<div class="ctitle">Auto-reply</div>
      <div class="dtiles small">${tile(rep.today, "today")}${tile(rep.botReplies, "last 7 days")}${tile(rep.planned, "planned")}${tile(rep.botHidden, "hidden · 7 days")}</div>
      ${daily.some((d) => d.replies) ? chartBox("Replies per day", "Last 7 days", bars) : `<div class="hint" style="margin-top:6px">No auto-replies in the last 7 days yet - the chart fills in as the bot replies.</div>`}`, (el) => { if (daily.some((d) => d.replies)) chartTip(el.querySelector(".cwrap"), bars.pts); });
    // ---- best times (26/12/2026: only what your own posts really did - no guessed bars)
    if (bt && bt.byHour) {
      const hours = Array.from({ length: 24 }, (_, h) => h), at = Object.fromEntries(bt.byHour.map((r) => [r.hour, r])), few = (h) => !at[h] || at[h].posts < 3;
      const tb = barsSvg(hours.map((h) => (at[h] ? at[h].typical : 0)), hours.map((h) => h12(h).replace(" ", "")), (v) => v, 4, few);
      const proven = bt.proven || [];
      put($(".dtimes"), chartBox("Best times to post", proven.length ? `Your best: ${proven.map((h) => h12(h)).join(", ")}` : "Not enough posts at any one hour yet", tb, `How a typical post of yours did at each hour it was posted (likes + 2 × comments from others, India time), from ${bt.basedOn} posts older than 2 days. Faded bars = only 1 or 2 posts at that hour, too few to trust. No bar = you have not posted then. Tap a bar for details.`),
        (el) => chartTip(el.querySelector(".cwrap"), tb.pts.map((p, h) => ({ ...p, label: `${h12(h)}: ${at[h] ? `${at[h].posts} post${at[h].posts === 1 ? "" : "s"} · typical ${at[h].typical.toLocaleString()}` : "no posts yet"}` }))));
    } else put($(".dtimes"), `<div class="ctitle">Best times to post</div><div class="hint">${bt ? "Tap Refresh for new numbers." : "Not available right now."}</div>`);
    // ---- what's next
    const up = posts.filter((p) => p.status === "scheduled").sort((a, b) => a.publishAt - b.publishAt), failed = posts.filter((p) => p.status === "failed").length;
    const waiting = dmsWaiting, quota = stat && stat.publishingLimit;
    put($(".dnext"), `<div class="ctitle">Coming up</div>
      ${up.slice(0, 3).map((p) => `<div class="drow"><b>${new Date(p.publishAt).toLocaleDateString("en-GB", { weekday: "short" })} ${fmtDT(p.publishAt)}</b><span class="hint">${esc({ image: "Photo", reel: "Reel", carousel: "Carousel", story: "Story" }[p.type])} · ${esc((p.caption || "").slice(0, 40))}</span></div>`).join("") || `<div class="hint">Nothing scheduled.</div>`}
      <div class="dtiles small" style="margin-top:8px">${tile(up.length, "scheduled", "", "schedule")}${tile(failed, "failed", failed ? "down" : "", "schedule")}${tile(waiting == null ? "–" : waiting, "DMs waiting", (waiting ? "warn " : "") + "dmw", "messages")}${tile(quota ? `${quota.quota_usage}/${quota.config?.quota_total ?? 100}` : "–", "posts used (24 h)")}</div>`);
    root.querySelectorAll("[data-go]").forEach((el) => (el.onclick = () => go(el.dataset.go)));
    countUp(root);
  }
  // 14/12/2026: new followers vs unfollows per day, and who your audience is
  function paintIns(ins) {
    const ist = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);   // today has no count yet - no empty bar
    const days = (ins.days || []).filter((x) => x.follows != null || x.date < ist).slice(-14), have = days.filter((x) => x.follows != null);
    if (have.length) {
      const W = 320, Hh = 150, top = 14, bot = 18, nn = days.length, slot = (W - GL - 4) / nn, bw = Math.min(14, slot - 4);
      const sc = niceScale(-Math.max(0, ...have.map((x) => x.unfollows || 0)), Math.max(1, ...have.map((x) => x.follows)));
      const at = (v) => top + ((Hh - top - bot) * (sc.hi - v)) / (sc.hi - sc.lo), mid = at(0), y = (v) => at(v), yd = (v) => at(-v);
      let s = `<svg viewBox="0 0 ${W} ${Hh}" class="chart" role="img">${gridSvg(sc.ticks, at, W)}<line x1="${GL}" x2="${W - 4}" y1="${mid}" y2="${mid}" class="axis"/>`; const pts = [];
      days.forEach((x, i) => {
        const cx = GL + slot * i + slot / 2, bx = cx - bw / 2;
        if (x.follows) { const t = y(x.follows), r = Math.min(4, mid - t); s += `<path d="M${bx},${mid} V${t + r} Q${bx},${t} ${bx + r},${t} H${bx + bw - r} Q${bx + bw},${t} ${bx + bw},${t + r} V${mid} Z" fill="#3ecf8e" class="cbar" style="--i:${i}"/>`; }
        if (x.unfollows) { const t = yd(x.unfollows), r = Math.min(4, t - mid); s += `<path d="M${bx},${mid} V${t - r} Q${bx},${t} ${bx + r},${t} H${bx + bw - r} Q${bx + bw},${t} ${bx + bw},${t - r} V${mid} Z" fill="#ff7a7a" class="cbar neg" style="--i:${i}"/>`; }
        if (i % 2 === (nn - 1) % 2) s += `<text x="${cx}" y="${Hh - 4}" class="tick" text-anchor="middle">${esc(md(x.date).split(" ")[0])}</text>`;
        pts.push({ x: cx, label: `${md(x.date)}: ${x.follows == null ? "not counted yet" : `+${x.follows} new, -${x.unfollows || 0} left (net ${x.follows - (x.unfollows || 0) >= 0 ? "+" : ""}${x.follows - (x.unfollows || 0)})`}${x.reach ? ` · ${x.reach.toLocaleString()} reached` : ""}` });
      });
      const c = { svg: s + `</svg>`, pts }, last7 = have.slice(-7), sum = (k) => last7.reduce((a, x) => a + (x[k] || 0), 0);
      const reach7 = days.slice(-7).reduce((a, x) => a + (x.reach || 0), 0), gone = days.filter((x) => x.follows == null).length;
      put($(".dgrow"), `<div class="ctitle">New followers vs unfollows</div>
        <div class="dtiles small">${tile("+" + sum("follows").toLocaleString(), "new · 7 days", "up")}${tile("-" + sum("unfollows").toLocaleString(), "left · 7 days", "down")}${tile((sum("unfollows") / Math.max(1, sum("follows")) * 100).toFixed(0) + "%", "left vs new")}${tile(n(reach7), "reached · 7 days")}</div>
        ${chartBox("Per day", `Instagram's own days (not India time), so they can differ from the Followers card · last ${days.length} days · tap a bar${gone ? ` · Instagram adds the last ${gone} day${gone > 1 ? "s" : ""} after ~2 days` : ""}`, c)}
        <div class="legend"><span><i style="background:#3ecf8e"></i>new followers</span><span><i style="background:#ff7a7a"></i>unfollowed</span></div>`, (el) => chartTip(el.querySelector(".cwrap"), pts));
    } else put($(".dgrow"), `<div class="ctitle">New followers vs unfollows</div><div class="hint">${ins.errors && ins.errors.follows ? esc(ins.errors.follows) : "Instagram hasn't shared these numbers yet."}</div>`);
    // audience
    const A = ins.audience || {}, total = (arr) => arr.reduce((a, x) => a + x[1], 0);
    let cn = null; try { cn = new Intl.DisplayNames(["en"], { type: "region" }); } catch (e) {}
    const list = (arr, name = (k) => k) => { const t = total(arr) || 1, mx = Math.max(1, ...arr.map((x) => x[1])); return arr.map(([k, v], i) => `<div class="hbar"><span>${esc(name(k))}</span><div class="t"><div class="f" style="--w:${(v / mx) * 100}%;--d:${i * 60}ms"></div></div><span class="v">${Math.round((v / t) * 100)}%</span></div>`).join(""); };
    const g = { M: "Men", F: "Women", U: "Not shown" };
    let online = "";
    if (ins.online) {
      const oi = onlineIst(ins.online), best = [...oi].sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x[0]).sort((a, b) => a - b);
      const ob = barsSvg(oi.map((x) => x[1]), oi.map((x) => hm12(x[0])), (v) => `${v} online`, 4);
      online = chartBox("When your followers are online", `India time · busiest: ${best.map(hm12).join(", ")}`, ob, "From Instagram: how many of your followers were on Instagram at each hour (average of recent days).");
      online = { html: online, pts: ob.pts };
    }
    put($(".daud"), `<div class="ctitle">Your audience</div>
      ${A.country || A.city || A.age || A.gender ? `<div class="agrid">
        ${A.country ? `<div><h4>Countries</h4>${list(A.country, (k) => (cn ? cn.of(k) : k))}</div>` : ""}
        ${A.city ? `<div><h4>Cities</h4>${list(A.city, (k) => k.split(",")[0])}</div>` : ""}
        ${A.age ? `<div><h4>Age</h4>${list([...A.age].sort((a, b) => (a[0] < b[0] ? -1 : 1)))}</div>` : ""}
        ${A.gender ? `<div><h4>Gender</h4>${list(A.gender, (k) => g[k] || k)}</div>` : ""}</div>` : `<div class="hint">Instagram shares audience details once an account has enough followers.</div>`}
      ${online ? online.html : ""}`, (el) => { const w = el.querySelector(".cwrap"); if (w && online) chartTip(w, online.pts); });
    countUp($(".dgrow"));
  }
  $(".dref").onclick = () => load(true);
  window.addEventListener("profilechange", () => { if ((root.closest(".page") || root).classList.contains("active")) load(); });
  return { show: async () => { if (profiles.list.length) profiles.load().catch(() => {}); else await profiles.load().catch(() => {}); load(); }, refresh: () => load(true) };
}

// ---------------------------------------------------------------- 21/12/2026: Part 2 - shared pieces
// a bottom sheet for anything (fan page, review mode, approve-together list); full = the whole screen
function panel(title, html = "", { onClose, full = false } = {}) {
  const el = document.createElement("div"); el.className = "asheet xsheet" + (full ? " full" : "");
  el.innerHTML = `<div class="sheetbg"></div><div class="sheetbox" role="dialog" aria-label="${esc(String(title).replace(/<[^>]+>/g, ""))}"><div class="sheethead"><span class="grab"></span><b>${title}</b><button class="sheetx" aria-label="Close">✕</button></div><div class="sbody">${html}</div></div>`;
  document.body.appendChild(el); document.body.classList.add("noscroll");
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("open")));
  let shut = false;
  const close = () => {
    if (shut) return; shut = true; el.classList.remove("open");
    setTimeout(() => { el.remove(); document.body.classList.toggle("noscroll", !!document.querySelector(".asheet.open")); }, 280);
    if (onClose) onClose();
  };
  el.querySelector(".sheetx").onclick = el.querySelector(".sheetbg").onclick = close;
  { let y0 = null; const head = el.querySelector(".sheethead");
    head.addEventListener("touchstart", (e) => { y0 = e.touches[0].clientY; }, { passive: true });
    head.addEventListener("touchmove", (e) => { if (y0 != null && e.touches[0].clientY - y0 > 70) { y0 = null; close(); } }, { passive: true }); }
  return { el, body: el.querySelector(".sbody"), close };
}
// "✓ Approved · ↩ Undo" at the bottom for a few seconds (the card in Planned keeps its own Undo for the full 2 minutes)
function undoBar(text, onUndo, ms = 12000) {
  document.querySelectorAll(".undobar").forEach((x) => x.remove());
  const d = document.createElement("div"); d.className = "undobar"; d.setAttribute("role", "status");
  d.innerHTML = `<span>${esc(text)}</span><button class="btn small">↩ Undo</button>`;
  document.body.appendChild(d);
  const t = setTimeout(() => d.remove(), ms);
  d.querySelector("button").onclick = async (e) => {
    e.target.disabled = true; e.target.textContent = "…";
    try { await onUndo(); clearTimeout(t); d.querySelector("span").textContent = "Undone ✓ - back in Needs OK"; d.querySelector("button").remove(); setTimeout(() => d.remove(), 2500); }
    catch (x) { alert(x.message); e.target.disabled = false; e.target.textContent = "↩ Undo"; }
  };
}
// ⏳ countdowns on Planned cards ("goes out in 1:42")
const mmss = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${p2(s % 60)}`; };
if (!window.__cdTimer) window.__cdTimer = setInterval(() => document.querySelectorAll(".holdline[data-until]").forEach((h) => {
  const left = +h.dataset.until - Date.now(), b = h.querySelector(".cd");
  if (left > 0) { if (b) b.textContent = mmss(left); return; }
  h.removeAttribute("data-until");
  h.innerHTML = h.dataset.now ? "📤 Going out now - check Replied in a minute" : "✓ Undo time over - it goes out at its turn (✗ Cancel still works)";
}), 1000);
const holdLine = (i) => (i.action === "planned" && i.holdUntil && i.holdUntil > Date.now()
  ? `<div class="holdline" data-until="${i.holdUntil}"${i.postNow ? ' data-now="1"' : ""}>${i.postNow ? "📤 Posting in" : "⏳ Undo time:"} <b class="cd">${mmss(i.holdUntil - Date.now())}</b> <button class="btn small unap">↩ Undo</button></div>`
  : i.action === "planned" && i.postNow ? `<div class="holdline">📤 Going out now - check Replied in a minute</div>` : "");

// 👤 fan page - tap any @name on a card or in Fans
const tierTxt = (t, L) => (t === "super" ? `💎 Super fan (${L ? L.s : 15}+ posts)` : t === "regular" ? `⭐ Regular (${L ? L.r : 8}+ posts)` : "🙂 Commenter");
const ACT_TXT = { review: "waiting in Needs OK", planned: "planned", "hide-planned": "will be hidden", replied: "replied", undone: "reply deleted", hidden: "hidden", unhidden: "unhidden", skipped: "skipped", rejected: "skipped by you", failed: "failed" };
async function openFan(user) {
  const S = panel(`👤 @${esc(user)}`, SKELETON);
  try {
    const f = await api("GET", `/api/auto/fan?user=${encodeURIComponent(user)}&${profiles.q()}`);
    const days = (t) => { const d = Math.floor((Date.now() - t) / 864e5); return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`; };
    const postBox = (p, label) => (p && (p.thumb || p.permalink) ? `<a class="fpost" href="${safeUrl(p.permalink)}" target="_blank" rel="noopener">${p.thumb ? `<img src="${esc(p.thumb)}" alt="" onerror="this.style.visibility='hidden'">` : `<span class="fpi">🖼️</span>`}<span>${label}${p.at ? `<small>${fmtD(p.at)}</small>` : ""}</span></a>` : "");
    S.body.innerHTML = `<div class="fanhead">
        <div class="fbig">${f.tier === "super" ? "💎" : f.tier === "regular" ? "⭐" : "🙂"}</div>
        <div><b>${f.known ? tierTxt(f.tier, f.levels) : "No comments found yet"}</b>
          ${f.known ? `<div class="hint">Commented on <b>${f.posts}</b> post${f.posts === 1 ? "" : "s"} · first ${fmtD(f.first)} · last ${days(f.last)}</div>` : ""}
          ${f.known && f.tier && f.quietDays >= 14 ? `<div class="fantag back">💤 quiet for ${f.quietDays} days - the next reply will say “missed you”</div>` : ""}
          ${f.blocked ? `<div class="hint" style="color:var(--bad)">Wrote something that got hidden (fake / AI / spam) - never counted as a fan.</div>` : ""}</div></div>
      <div class="row"><a class="btn small" href="https://www.instagram.com/${encodeURIComponent(user)}/" target="_blank" rel="noopener">Open Instagram profile ↗</a></div>
      <div class="card memcard"><div class="ctitle">🧠 What the app remembers${info("<p>Once a day the AI reads this person's newest comments and your replies and keeps a few short notes: 🤝 things you said you'd do, 💬 how they talk, 😊 how you are with them, 📌 things they told you, 🕐 your last talk.</p><p>When they comment, the AI may use ONE note - at most every third reply, so it never feels creepy. Cards that used a note show 🧠.</p><p>Delete anything wrong, or add your own note (✍️ only you write those). People quiet for 6 months are forgotten.</p>")}</div><div class="membox"></div></div>
      ${f.firstPost || f.lastPost ? `<div class="fposts">${postBox(f.firstPost, "First post they commented on")}${postBox(f.lastPost, "Latest post they commented on")}</div>` : ""}
      ${(f.now || []).length ? `<div class="ctitle" style="margin-top:12px">In your lists now</div>${f.now.map((x) => `<div class="fcm"><div class="selectable">${ctext(x.text, x.permalink, user, x.at)}</div><div class="hint">${esc(ACT_TXT[x.action] || x.action)}${x.at ? ` · ${fmtDT(x.at)}` : ""}</div>${x.reply ? `<div class="fme">↳ ${esc(x.reply)}</div>` : ""}</div>`).join("")}` : ""}
      <div class="ctitle" style="margin-top:12px">Their comments ${f.known ? info("<p>The last 8 comments the helper has read from them, newest first, with your reply under each. Older ones are counted in the post number but not kept.</p>") : ""}</div>
      ${(f.comments || []).length ? f.comments.map((c) => `<div class="fcm"><div class="selectable">${ctext(c.text, null, user, c.at)}</div><div class="hint">${fmtDT(c.at)}</div>${c.mine ? `<div class="fme">↳ you: ${esc(c.mine)}</div>` : `<div class="hint">no reply from you</div>`}</div>`).join("") : `<p class="hint">Nothing kept yet - their comments show up here from the next check (the full list fills on Monday's learning run).</p>`}`;
    paintMem(S.body.querySelector(".membox"), user, f.memory || [], f.memoryAt);
  } catch (e) { S.body.innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
}
const MEM_ICON = { promise: "🤝", talk: "💬", you: "😊", fact: "📌", last: "🕐", note: "✍️" };
function paintMem(box, user, lines, at) {
  if (!box) return;
  const save = async (body, msg) => {
    box.classList.add("busy");
    try { const r = await api("POST", `/api/auto/fan/memory?${profiles.q()}`, { user, ...body }); lines = r.memory; paint(); if (msg) flash(msg); }
    catch (e) { flash(e.message); } finally { box.classList.remove("busy"); }
  };
  const paint = () => {
    box.innerHTML = `${lines.length ? lines.map((l, k) => `<div class="memln${l.own ? " own" : ""}"><span class="mi">${MEM_ICON[l.k] || "•"}</span>
        <div class="mt">${esc(l.t)}${l.k === "promise" ? `<div class="hint">${l.told ? "✅ done - your reply told them" : l.post ? "✅ kept by a post - their next comment there gets “it's for you” 😉" : "not done yet"}</div>` : ""}</div>
        ${l.k === "promise" && !l.post ? `<button class="btn small mdid" data-k="${k}" title="I did it in my newest post">✅ Did it</button>` : ""}<button class="btn small mdel" data-k="${k}" aria-label="Delete this note">✕</button></div>`).join("")
      : `<p class="hint">Nothing yet. Notes are written once a day for ⭐ regulars and 💎 super fans who commented lately.</p>`}
      ${at ? `<div class="hint" style="margin-top:4px">Last written ${fmtDT(at)}</div>` : ""}
      <div class="row" style="margin-top:8px"><input class="inp madd" maxlength="160" placeholder="Add your own note, e.g. my cousin - keep it simple"><button class="btn small mgo">Add</button></div>
      ${lines.length ? `<button class="btn small mclr" style="margin-top:6px">Forget this person</button>` : ""}`;
    box.querySelectorAll(".mdel").forEach((b) => (b.onclick = () => save({ del: +b.dataset.k }, "Deleted")));
    box.querySelectorAll(".mdid").forEach((b) => (b.onclick = () => save({ did: +b.dataset.k }, "✓ Marked as done in your newest post")));
    const inp = box.querySelector(".madd"), go = () => { const t = inp.value.trim(); if (t) save({ add: t }, "✓ Note added"); };
    box.querySelector(".mgo").onclick = go; inp.onkeydown = (e) => { if (e.key === "Enter") go(); };
    const clr = box.querySelector(".mclr"); if (clr) clr.onclick = () => { if (confirm(`Forget everything the app remembers about @${user}?`)) save({ clear: true }, "Forgotten"); };
  };
  paint();
}

// ⚙️ settings sheet: 📚 saved answers, 🛡️ your word list, ✍️ learned from your edits (each loads when you open it)
function partTwoSettings(box, bindMic) {
  box.insertAdjacentHTML("beforeend", `
    <details class="xsec rul"><summary>📌 Teach Gemma <span class="arr">▾</span></summary><div class="xin"></div></details>
    <details class="xsec tru"><summary>🧪 Trust score &amp; test set <span class="arr">▾</span></summary><div class="xin"></div></details>
    <details class="xsec ans"><summary>📚 Saved answers <span class="arr">▾</span></summary><div class="xin"></div></details>
    <details class="xsec wrd"><summary>🛡️ Your word list <span class="arr">▾</span></summary><div class="xin"></div></details>
    <details class="xsec edt"><summary>✍️ Learned from your edits <span class="arr">▾</span></summary><div class="xin"></div></details>`);
  const q = () => profiles.q();
  const ans = box.querySelector(".ans"), wrd = box.querySelector(".wrd"), edt = box.querySelector(".edt"), tru = box.querySelector(".tru");
  // 22/12/2026 🧪 Step 3: how often you approve each kind of reply as it is -> you may let a kind go out by itself
  tru.ontoggle = async () => {
    if (!tru.open) return; const x = tru.querySelector(".xin"); x.innerHTML = `<p class="hint">Loading…</p>`;
    let T;
    try { T = await api("GET", `/api/auto/trust?${q()}`); } catch (e) { x.innerHTML = `<p class="hint">${esc(e.message)}</p>`; return; }
    const chip = (k) => k.auto ? `<span class="tchip on">🛡️ Auto</span>` : k.ready ? `<span class="tchip ok">🟢 Ready</span>` : k.need ? `<span class="tchip">🟡 ${k.need} more</span>` : `<span class="tchip bad">🔴 needs 90%</span>`;
    const paint = () => {
      const t = T.test, d = (at) => new Date(at).toLocaleDateString("en-GB");
      x.innerHTML = `<p class="hint">The app counts what you do with each kind of suggested reply: ✓ as it is, ✏️ changed, ✗ skipped. A kind is 🟢 <b>ready</b> after 30 answers with 90%+ approved as they were.</p>
        <p class="hint">Only <b>you</b> can switch a kind to <b>Auto</b>: its replies then skip Needs OK and go to Planned (2 minutes to Undo, posting hours as usual). If you undo or change 3 of the last 10, it goes back to Needs OK by itself. 🌐 “check language” cards never go out by themselves.</p>
        ${T.off ? `<div class="hint twarn">⚠️ ${esc((T.kinds.find((k) => k.k === T.off.k) || {}).name || T.off.k)} went back to Needs OK on ${d(T.off.at)} - you changed or undid 3 of the last 10.</div>` : ""}
        <div class="tlist">${T.kinds.map((k) => `<div class="trow" data-k="${k.k}">
          <div class="tname"><b>${esc(k.name)}</b>${chip(k)}</div>
          <div class="ttrack"><div class="tfill${k.score >= 90 ? " good" : ""}" style="--w:${k.score || 0}%"></div><i style="left:90%"></i></div>
          <div class="row" style="margin:2px 0 0;justify-content:space-between;align-items:center"><span class="hint">${k.n ? `${k.score}% as they were · ✓ ${k.ok} · ✏️ ${k.edit} · ✗ ${k.skip} (last ${k.n})` : "no answers yet"}</span>
            <label class="tsw${k.ready || k.auto ? "" : " off"}"><input type="checkbox" class="tauto" ${k.auto ? "checked" : ""} ${k.ready || k.auto ? "" : "disabled"}> Auto</label></div></div>`).join("")}</div>
        <div class="ctitle" style="margin-top:12px">🧪 Test set</div>
        <p class="hint">${14} sample comments (greetings, praise, questions, flirty, other languages). The AI answers each one and the app checks your rules: no praising back, no “taste”, greet back only, right language, not the same reply twice. Uses about 14 AI replies of today's free credits.</p>
        <div class="row"><button class="btn small primary trun">▶ Run the test</button><span class="hint tmsg"></span></div>
        ${t ? `<div class="tres"><b>${t.pass} of ${t.total} passed</b> <span class="hint tupd"></span>
          ${t.rows.map((r) => `<div class="tcase ${r.ok ? "ok" : "bad"}"><span>${r.ok ? "✅" : "❌"}</span><div><div class="hint">“${esc(r.text)}”</div><div>${esc(r.reply || "-")}${r.means && r.means !== r.reply ? ` <span class="hint">(${esc(r.means)})</span>` : ""}</div>${r.why ? `<div class="hint twhy">${esc(r.why)}</div>` : ""}</div></div>`).join("")}</div>` : ""}`;
      if (t) stamp(x.querySelector(".tupd"), t.at, "Run");
      x.querySelectorAll(".tauto").forEach((c) => (c.onchange = async () => {
        const k = c.closest(".trow").dataset.k, name = T.kinds.find((y) => y.k === k).name;
        if (c.checked && !confirm(`Switch ${name} to Auto?\n\nThese replies will go out without waiting for your OK (you get 2 minutes to Undo them in Planned).`)) { c.checked = false; return; }
        try { T = await api("POST", `/api/auto/trust?${q()}`, { kind: k, auto: c.checked }); paint(); flash(c.checked ? `🛡️ ${name}: Auto on` : `${name}: back to Needs OK`); } catch (e) { c.checked = !c.checked; alert(e.message); }
      }));
      x.querySelector(".trun").onclick = async () => {
        const b = x.querySelector(".trun"), m = x.querySelector(".tmsg"); b.disabled = true; m.innerHTML = `<span class="spin"></span> The AI is answering 14 comments… (about a minute)`;
        try { T = await api("POST", `/api/auto/trust/test?${q()}`, {}); paint(); } catch (e) { m.textContent = e.message; b.disabled = false; }
      };
    };
    paint();
  };
  // 📌 26/12/2026: her own rules - "when someone asks X, reply like this" (spoken or typed, editable)
  const rul = box.querySelector(".rul");
  rul.ontoggle = async () => {
    if (!rul.open) return; const x = rul.querySelector(".xin"); x.innerHTML = `<p class="hint">Loading…</p>`;
    let list = [];
    try { list = (await api("GET", `/api/auto/rules?${q()}`)).rules; } catch (e) { x.innerHTML = `<p class="hint">${esc(e.message)}</p>`; return; }
    const paint = () => {
      x.innerHTML = `<p class="hint">Tell Gemma how to answer a kind of message. Example: <i>When someone asks for a shayari, write two lines in Hinglish.</i> A new comment that fits gets a reply written that way, marked 📌, and waits in Needs OK for your ✓. Not used for emoji-only comments, greetings, or comments you already have a saved reply for.</p>
        <div class="askbox rnew"><div class="askrow"><textarea class="inp asktext" rows="3" maxlength="300" placeholder="When someone asks…, reply…"></textarea><div class="askbtns"><button class="btn small askmic">🎤 Speak</button><button class="btn small primary radd">📌 Save rule</button></div></div><div class="hint askmsg"></div></div>
        ${list.length ? `<div class="trh" style="margin-top:10px">Your rules (${list.length} of 20)</div>` : `<p class="hint">No rules yet.</p>`}
        ${list.map((r, k) => `<div class="rulerow" data-k="${k}"><textarea class="inp rtxt" rows="2" maxlength="300">${esc(r.t)}</textarea><div class="row" style="margin:4px 0 0"><button class="btn small rsave">Save change</button><button class="btn small rdel">🗑 Delete</button></div></div>`).join("")}`;
      const nb = x.querySelector(".rnew"), t = nb.querySelector(".asktext"), m = nb.querySelector(".askmsg");
      t.oninput = () => { t.style.height = "auto"; t.style.height = `${t.scrollHeight + 2}px`; };
      bindMic(nb);
      const send = async (body, done) => {
        try { list = (await api("POST", `/api/auto/rules?${q()}`, body)).rules; paint(); flash(done); }
        catch (e) { m.textContent = e.message; }
      };
      x.querySelector(".radd").onclick = () => { if (!t.value.trim()) return t.focus(); send({ add: t.value }, "📌 Rule saved"); };
      x.querySelectorAll(".rulerow").forEach((row) => {
        const k = +row.dataset.k;
        row.querySelector(".rsave").onclick = () => send({ rules: list.map((r, n) => (n === k ? { ...r, t: row.querySelector(".rtxt").value } : r)) }, "✓ Rule changed");
        row.querySelector(".rdel").onclick = () => { if (confirm("Delete this rule?")) send({ rules: list.filter((r, n) => n !== k) }, "Rule deleted"); };
      });
    };
    paint();
  };
  ans.ontoggle = async () => {
    if (!ans.open) return; const x = ans.querySelector(".xin"); x.innerHTML = `<p class="hint">Loading…</p>`;
    let list = [];
    try { list = (await api("GET", `/api/auto/answers?${q()}`)).answers; } catch (e) { x.innerHTML = `<p class="hint">${esc(e.message)}</p>`; return; }
    const row = (a) => `<div class="ansrow"><div class="row" style="margin:0;gap:6px"><input class="inp atopic" placeholder="Topic, e.g. location" value="${esc(a.topic || "")}"><button class="btn small adel" aria-label="Delete">🗑</button></div>
        <input class="inp awords" placeholder="Words people use, with commas: where, location, kaha" value="${esc(a.words || "")}">
        <textarea class="inp aans" rows="2" placeholder="The true answer, e.g. Goa, Calangute beach">${esc(a.a || "")}</textarea></div>`;
    const paint = () => {
      x.innerHTML = `<p class="hint">Questions people ask again and again. When a comment has one of the words, the AI answers with your fact, in your style. The card shows 📚.</p>
        <div class="anslist">${list.map(row).join("")}</div>
        <div class="row"><button class="btn small aadd">+ Add answer</button><button class="btn small primary asave">Save</button><span class="hint amsg2"></span></div>`;
      const read = () => [...x.querySelectorAll(".ansrow")].map((r) => ({ topic: r.querySelector(".atopic").value, words: r.querySelector(".awords").value, a: r.querySelector(".aans").value }));
      x.querySelector(".aadd").onclick = () => { list = [...read(), { topic: "", words: "", a: "" }]; paint(); x.querySelector(".ansrow:last-child .atopic").focus(); };
      x.querySelectorAll(".adel").forEach((b, k) => (b.onclick = () => { list = read(); list.splice(k, 1); paint(); }));
      x.querySelector(".asave").onclick = async () => {
        const m = x.querySelector(".amsg2"); m.textContent = "Saving…";
        try { list = (await api("POST", `/api/auto/answers?${q()}`, { answers: read() })).answers; paint(); flash(`✓ Saved ${list.length} answer${list.length === 1 ? "" : "s"}`); }
        catch (e) { m.textContent = e.message; }
      };
    };
    paint();
  };
  wrd.ontoggle = async () => {
    if (!wrd.open) return; const x = wrd.querySelector(".xin"); x.innerHTML = `<p class="hint">Loading…</p>`;
    let W;
    try { W = await api("GET", `/api/auto/words?${q()}`); } catch (e) { x.innerHTML = `<p class="hint">${esc(e.message)}</p>`; return; }
    const chips = (k) => (W[k] || []).map((w, n) => `<span class="wchip">${esc(w)}<button data-k="${k}" data-n="${n}" aria-label="Remove">✕</button></span>`).join("") || `<span class="hint">none yet</span>`;
    const paint = () => {
      x.innerHTML = `<p class="hint">Whole words or short phrases, any language. Applies to new comments from now on.</p>
        <div class="trh">🙈 Always hide</div><div class="wchips"><span class="wchip fixed">AI</span><span class="wchip fixed">fake</span><span class="wchip fixed">spam / bots</span>${chips("hide")}</div>
        <div class="row" style="margin-top:6px"><input class="inp whi" placeholder="Add a word to hide"><button class="btn small wadd" data-k="hide">Add</button></div>
        <div class="trh" style="margin-top:10px">✋ Always needs my OK</div><div class="wchips">${chips("ok")}</div>
        <div class="row" style="margin-top:6px"><input class="inp wok" placeholder="Add a word that always waits for you"><button class="btn small wadd" data-k="ok">Add</button></div>
        <p class="hint">⚠️ Troll alert is on: if one post gets 3 or more rude comments within an hour, you get one notification (7:45 AM - 10 PM).</p>`;
      const save = async () => { try { W = { ...W, ...(await api("POST", `/api/auto/words?${q()}`, { hide: W.hide, ok: W.ok })) }; flash("✓ Word list saved"); } catch (e) { alert(e.message); } paint(); };
      x.querySelectorAll(".wchip button").forEach((b) => (b.onclick = () => { W[b.dataset.k].splice(+b.dataset.n, 1); save(); }));
      x.querySelectorAll(".wadd").forEach((b) => (b.onclick = () => {
        const inp = x.querySelector(b.dataset.k === "hide" ? ".whi" : ".wok"), v = inp.value.trim().toLowerCase();
        if (!v) return inp.focus();
        W[b.dataset.k] = [...new Set([...(W[b.dataset.k] || []), v])]; save();
      }));
      x.querySelectorAll(".whi,.wok").forEach((inp) => (inp.onkeydown = (e) => { if (e.key === "Enter") inp.nextElementSibling.click(); }));
    };
    paint();
  };
  edt.ontoggle = async () => {
    if (!edt.open) return; const x = edt.querySelector(".xin"); x.innerHTML = `<p class="hint">Loading…</p>`;
    const paint = (E) => {
      x.innerHTML = `<p class="hint">When you change the AI's reply before ✓, it remembers your version and writes more like you. The closest ones are shown to the AI each time.</p>
        ${E.length ? E.map((e) => `<div class="edrow"><div class="hint">On “${esc(e.c)}”</div><div class="eddraft">AI: ${esc(e.a)}</div><div class="edmine">You: ${esc(e.m)}</div><button class="btn small edx" data-at="${e.at}">Forget</button></div>`).join("") + `<div class="row"><button class="btn small edall">Forget all</button></div>` : `<p class="hint">Nothing yet - edit a reply in Needs OK and approve it.</p>`}`;
      x.querySelectorAll(".edx").forEach((b) => (b.onclick = async () => { try { paint((await api("POST", `/api/auto/edits?${q()}`, { at: b.dataset.at })).edits); } catch (e) { alert(e.message); } }));
      const all = x.querySelector(".edall"); if (all) all.onclick = async () => { if (!confirm("Forget all your learned edits?")) return; try { paint((await api("POST", `/api/auto/edits?${q()}`, { all: true })).edits); } catch (e) { alert(e.message); } };
    };
    try { paint((await api("GET", `/api/auto/edits?${q()}`)).edits); } catch (e) { x.innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
  };
}
