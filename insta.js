// Instagram features: profiles (up to 5, top-right menu), Schedule tab, Comments tab.
// Talks only to your own helper (Cloudflare), which talks to Instagram. Passwords go only to
// Instagram's own login page; the app never sees them, and never holds Instagram tokens.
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
  async load() {
    if (!cfg().url) { this.list = []; return; }
    const r = await api("GET", "/api/profiles");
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

// ---------------------------------------------------------------- reply suggestions (varied, never the same twice in a row)
const POOLS = {
  praise: ["Thank you so much {n}! 💙", "Aww thanks {n} 🥹", "So glad you like it {n}! ✨", "Means a lot {n} 🙏", "Thank you {n}! Happy you enjoyed it 😊",
    "You're the best {n} 💫", "Thanks a ton {n}! 🌸", "Appreciate it {n} 🤍", "Yay, thank you {n}! 😄", "Thanks for the love {n} ❤️", "Hehe thank you {n} 🙈", "That made my day {n} ☀️"],
  question: ["Great question {n}! ", "Good one {n} - ", "Hey {n}! ", "Thanks for asking {n}! "],
  emoji: ["🥰", "💙✨", "🙏😊", "❤️", "🤍🌸", "😄💫"],
};
const SPAM = /(follow (me|back)|free followers|check (my|out my) (profile|bio)|link in (my )?bio|dm (me|us) (for|to)|promo(te|tion)?|crypto|bitcoin|investment|earn \$|whatsapp|telegram|onlyfans|giveaway winner|collab\? dm|sugar ?(daddy|mommy))/i;
const NEGATIVE = /(fake|ugly|hate|worst|scam|disgusting|stupid|terrible|awful|unfollow|ai generated|this is ai)/i;
export function classify(text) {
  const t = (text || "").trim();
  if (SPAM.test(t) || /https?:\/\//i.test(t)) return "spam";
  if (NEGATIVE.test(t)) return "careful";
  if (/\?\s*$|^(where|how|what|which|who|when|why|is|are|can|do|does)\b/i.test(t)) return "question";
  if (!/[a-z0-9]/i.test(t)) return "emoji";
  return "praise";
}
export function suggest(c, count = 3) {
  const kind = classify(c.text), n = c.username ? "@" + c.username : "";
  if (kind === "spam" || kind === "careful") return { kind, list: [] };
  const used = JSON.parse(localStorage.getItem(LS.used) || "[]");
  const pool = (kind === "emoji" ? [...POOLS.emoji, ...POOLS.praise] : kind === "question" ? POOLS.question : POOLS.praise).map((s) => s.replace("{n}", n).replace(/\s+([!,.])/g, "$1").trim());
  const fresh = pool.filter((s) => !used.includes(s)), pick = [];
  const src = fresh.length >= count ? fresh : pool;
  while (pick.length < Math.min(count, src.length)) { const s = src[Math.floor(Math.random() * src.length)]; if (!pick.includes(s)) pick.push(s); }
  return { kind, list: pick };
}
function remember(reply) {
  const used = JSON.parse(localStorage.getItem(LS.used) || "[]"); used.push(reply);
  localStorage.setItem(LS.used, JSON.stringify(used.slice(-40)));
}

const whoLine = (menu) => {
  const c = profiles.current();
  const el = document.createElement("div"); el.className = "card who";
  el.innerHTML = c ? `<div style="display:flex;align-items:center;gap:10px">${avatar(c, 34)}<div style="flex:1">Working on <b>@${esc(c.username)}</b></div><button class="btn small sw">Switch</button></div>`
    : `<div>No Instagram profile yet.</div><button class="btn primary sw" style="width:100%;margin-top:8px">+ Add profile</button>`;
  el.querySelector(".sw").onclick = () => menu.open();
  return el;
};

// ---------------------------------------------------------------- Schedule tab
export function setupSchedule(root, getCleaned, menu) {
  root.innerHTML = `<div class="who-slot"></div><div class="sched-body">
  <div class="card">
    <b>New post</b>
    <div class="opts" style="margin-top:8px">
      <label>Type <select class="ptype"><option value="image">Photo post</option><option value="carousel">Carousel (2-10)</option><option value="reel">Reel</option><option value="story">Story</option></select></label>
    </div>
    <div class="row"><button class="btn small from-clean">+ From cleaned results</button><button class="btn small from-phone">+ From phone</button><input type="file" class="pick" multiple accept="image/*,video/*" hidden></div>
    <div class="picked"></div>
    <textarea class="inp caption" rows="5" placeholder="Caption... #hashtags"></textarea>
    <div class="hint ccount"></div>
    <div class="row"><select class="inp saved"><option value="">Saved captions & hashtag sets...</option></select><button class="btn small save-cap">Save this caption</button></div>
    <label class="hint">When</label><input class="inp when" type="datetime-local">
    <div class="row"><button class="btn primary sched" style="flex:1">Schedule</button><button class="btn now">Post now</button></div>
    <div class="status s-status"></div><div class="hint quota"></div>
  </div>
  <div class="row" style="justify-content:space-between"><b class="ptitle">Posts</b><button class="btn small refresh">Refresh</button></div>
  <div class="plist"></div></div>`;
  const $ = (s) => root.querySelector(s);
  let picked = [];
  const st = (t) => ($(".s-status").textContent = t || "");
  const d = new Date(Date.now() + 3600e3); d.setMinutes(0, 0, 0);
  $(".when").value = new Date(d - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16);

  // captions
  const caps = () => JSON.parse(localStorage.getItem(LS.captions) || "[]");
  const fillCaps = () => { $(".saved").innerHTML = `<option value="">Saved captions & hashtag sets...</option>` + caps().map((c, i) => `<option value="${i}">${esc(c.slice(0, 50))}</option>`).join(""); };
  fillCaps();
  $(".saved").onchange = () => { const c = caps()[$(".saved").value]; if (c) { const t = $(".caption"); t.value = t.value ? t.value + "\n" + c : c; count(); } $(".saved").value = ""; };
  $(".save-cap").onclick = () => { const v = $(".caption").value.trim(); if (!v) return; localStorage.setItem(LS.captions, JSON.stringify([...caps(), v])); fillCaps(); };
  const count = () => { const v = $(".caption").value, tags = (v.match(/#[^\s#]+/g) || []).length; $(".ccount").textContent = `${v.length}/2200 characters - ${tags}/30 hashtags`; $(".ccount").style.color = v.length > 2200 || tags > 30 ? "var(--bad)" : ""; };
  $(".caption").oninput = count; count();

  // picking media
  const drawPicked = () => {
    $(".picked").innerHTML = picked.map((p, i) => `<div class="pk">${p.kind === "video" ? `<video src="${p.url}#t=0.5" muted playsinline></video>` : `<img src="${p.url}">`}<button class="x" data-i="${i}">×</button>${p.warn ? `<div class="hint" style="color:var(--warn)">${esc(p.warn)}</div>` : ""}</div>`).join("");
    $(".picked").querySelectorAll(".x").forEach((b) => (b.onclick = () => { picked.splice(+b.dataset.i, 1); drawPicked(); }));
  };
  async function addFiles(files) {
    for (const f of files) { try { const p = await prepare(f); picked.push({ ...p, name: f.name, url: URL.createObjectURL(f) }); } catch (e) { alert(`${f.name}: ${e.message}`); } }
    drawPicked();
  }
  $(".from-phone").onclick = () => $(".pick").click();
  $(".pick").onchange = () => { addFiles([...$(".pick").files]); $(".pick").value = ""; };
  $(".from-clean").onclick = () => {
    const files = getCleaned();
    if (!files.length) return alert("No cleaned files yet - clean photos/videos in the Photos or Videos tab first.");
    addFiles(files);
  };

  async function submit(now) {
    const type = $(".ptype").value, caption = $(".caption").value;
    let pq; try { pq = profiles.q(); } catch (e) { return alert(e.message); }
    if (!picked.length) return alert("Add a photo or video first.");
    const when = now ? null : new Date($(".when").value);
    if (!now && (isNaN(when) || when < Date.now() - 60e3)) return alert("Pick a time in the future (or use Post now).");
    const who = profiles.current();
    if (now && !confirm(`Post this now on @${who.username}?`)) return;
    $(".sched").disabled = $(".now").disabled = true;
    try {
      const media = [];
      for (let i = 0; i < picked.length; i++) { st(`Uploading ${i + 1}/${picked.length}...`); media.push(await api("POST", "/api/media", undefined, { blob: picked[i].blob, type: picked[i].type })); }
      st("Scheduling...");
      await api("POST", "/api/posts", { profile: pq.split("=")[1], type, media, caption, publishAt: now ? undefined : when.toISOString() });
      st(now ? `Sent - it will appear on @${who.username} within a few minutes.` : `Scheduled for ${when.toLocaleString()} on @${who.username}.`);
      picked = []; drawPicked(); $(".caption").value = ""; count(); list();
    } catch (e) { st("Error: " + e.message); }
    $(".sched").disabled = $(".now").disabled = false;
  }
  $(".sched").onclick = () => submit(false);
  $(".now").onclick = () => submit(true);

  const LABEL = { scheduled: ["Scheduled", "var(--accent)"], processing: ["Posting...", "var(--warn)"], published: ["Posted ✓", "var(--ok)"], failed: ["Failed", "var(--bad)"], cancelled: ["Cancelled", "var(--muted)"] };
  async function list() {
    const c = profiles.current();
    $(".who-slot").replaceChildren(whoLine(menu));
    $(".sched-body").style.display = c ? "" : "none";
    if (!c) return;
    $(".ptitle").textContent = `Posts on @${c.username}`;
    try {
      const posts = await api("GET", `/api/posts?${profiles.q()}`);
      const up = posts.filter((p) => p.status === "scheduled" || p.status === "processing").sort((a, b) => a.publishAt - b.publishAt);
      const rest = posts.filter((p) => !up.includes(p)).sort((a, b) => (b.publishedAt || b.publishAt) - (a.publishedAt || a.publishAt));
      $(".plist").innerHTML = posts.length ? [...up, ...rest].map((p) => {
        const [l, col] = LABEL[p.status] || [p.status, ""];
        return `<div class="card"><div class="row" style="justify-content:space-between;margin:0"><b>${esc({ image: "Photo", reel: "Reel", carousel: "Carousel", story: "Story" }[p.type])} - ${new Date(p.publishedAt || p.publishAt).toLocaleString()}</b><span style="color:${col}">${l}</span></div>
          <div class="hint">${esc((p.caption || "").slice(0, 120))}</div>
          ${p.error ? `<div class="hint" style="color:var(--bad)">${esc(p.error)}</div>` : ""}
          <div class="row">${p.permalink ? `<a class="btn small" href="${esc(p.permalink)}" target="_blank" rel="noopener">Open on Instagram</a>` : ""}
          ${p.status === "scheduled" || p.status === "failed" ? `<button class="btn small pnow" data-id="${p.id}">Post now</button>` : ""}
          ${p.status !== "processing" ? `<button class="btn small pdel" data-id="${p.id}">${p.status === "scheduled" ? "Cancel" : "Remove from list"}</button>` : ""}</div></div>`;
      }).join("") : `<p class="hint">No posts yet for @${esc(c.username)}.</p>`;
      $(".plist").querySelectorAll(".pnow").forEach((b) => (b.onclick = async () => { try { await api("POST", `/api/posts/${b.dataset.id}/now`); list(); } catch (e) { alert(e.message); } }));
      $(".plist").querySelectorAll(".pdel").forEach((b) => (b.onclick = async () => { if (!confirm("Sure?")) return; try { await api("DELETE", `/api/posts/${b.dataset.id}`); list(); } catch (e) { alert(e.message); } }));
      api("GET", `/api/status?${profiles.q()}`).then((s) => { $(".quota").textContent = s.publishingLimit ? `Posts used in the last 24 h on @${c.username}: ${s.publishingLimit.quota_usage}/${s.publishingLimit.config?.quota_total ?? "?"}` : ""; }).catch(() => {});
    } catch (e) { $(".plist").innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
  }
  $(".refresh").onclick = list;
  window.addEventListener("profilechange", () => { if (root.classList.contains("active")) list(); });
  return { show: async () => { await profiles.load().catch(() => {}); list(); } };
}

// ---------------------------------------------------------------- Comments tab
export function setupComments(root, menu) {
  root.innerHTML = `<div class="who-slot"></div>
  <div class="cbody"><div class="row" style="justify-content:space-between"><b>Recent posts</b><button class="btn small refresh">Refresh</button></div>
  <div class="feed"></div>
  <div class="cview" hidden>
    <button class="btn small back">← All posts</button>
    <div class="row"><label class="hint"><input type="checkbox" class="unanswered" checked> Only comments I haven't replied to</label></div>
    <div class="phead"></div>
    <div class="clist"></div>
  </div></div>`;
  const $ = (s) => root.querySelector(s);
  let current = null, posts = [];
  // all pictures of a post: carousel -> every item; video -> its cover image
  const pics = (m) => (m.children && m.children.data && m.children.data.length ? m.children.data : [m])
    .map((x) => x.media_type === "VIDEO" ? (x.thumbnail_url || "") : (x.media_url || x.thumbnail_url || "")).filter(Boolean);
  const kindIcon = (m) => m.media_type === "CAROUSEL_ALBUM" ? "▦" : (m.media_type === "VIDEO" || m.media_product_type === "REELS") ? "▶" : "";
  const ago = (t) => { const d = (Date.now() - new Date(t)) / 864e5; return d < 1 ? "today" : d < 2 ? "yesterday" : d < 30 ? `${Math.floor(d)}d ago` : new Date(t).toLocaleDateString(); };

  async function feed() {
    const c = profiles.current();
    $(".who-slot").replaceChildren(whoLine(menu));
    $(".cbody").style.display = c ? "" : "none";
    if (!c) return;
    $(".cview").hidden = true; $(".feed").hidden = false; $(".cbody > .row").style.display = "";
    $(".feed").innerHTML = `<p class="hint">Loading...</p>`;
    try {
      const f = await api("GET", `/api/feed?${profiles.q()}`);
      posts = f.data || [];
      $(".feed").innerHTML = posts.map((m) => {
        const ps = pics(m), n = ps.length, k = kindIcon(m);
        return `<div class="plist-row post" data-id="${m.id}">
          <div class="pthumb"><img src="${esc(ps[0] || "")}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">${n > 1 ? `<span class="badge">1/${n}</span>` : k ? `<span class="badge">${k}</span>` : ""}</div>
          <div class="pinfo"><div class="cap">${esc(m.caption || "(no caption)")}</div>
            <div class="stats"><span>♥ ${m.like_count ?? 0}</span><span>💬 ${m.comments_count ?? 0}</span><span>${ago(m.timestamp)}</span></div>
            ${n > 1 ? `<div class="minis">${ps.slice(0, 5).map((u) => `<img src="${esc(u)}" alt="" loading="lazy">`).join("")}${n > 5 ? `<span>+${n - 5}</span>` : ""}</div>` : ""}</div>
          <span class="chev">›</span></div>`;
      }).join("") || `<p class="hint">No posts found on @${esc(c.username)}.</p>`;
      $(".feed").querySelectorAll(".post").forEach((d) => (d.onclick = () => open(d.dataset.id)));
    } catch (e) { $(".feed").innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
  }

  async function open(id) {
    current = id; $(".feed").hidden = true; $(".cview").hidden = false; $(".cbody > .row").style.display = "none";
    window.scrollTo(0, 0);
    const m = posts.find((x) => x.id === id);
    $(".phead").innerHTML = m ? `<div class="swipe">${pics(m).map((u) => `<img src="${esc(u)}" alt="">`).join("")}</div>
      <div class="hint selectable" style="margin:0 2px 10px">${esc((m.caption || "").slice(0, 300))}</div>
      ${m.permalink ? `<a class="btn small" href="${esc(m.permalink)}" target="_blank" rel="noopener">Open on Instagram</a>` : ""}` : "";
    $(".clist").innerHTML = `<p class="hint">Loading comments...</p>`;
    const me = profiles.current().username;
    try {
      const all = (await api("GET", `/api/comments?media=${id}&${profiles.q()}`)).data || [];
      const show = $(".unanswered").checked ? all.filter((c) => c.username !== me && !(c.replies?.data || []).some((r) => r.username === me)) : all;
      $(".clist").innerHTML = show.length ? show.map((c) => {
        const s = suggest(c), tag = { spam: ["Looks like spam", "var(--bad)"], careful: ["Negative - answer yourself", "var(--warn)"], question: ["Question", "var(--accent)"] }[s.kind];
        return `<div class="card cm" data-id="${c.id}">
          <div class="row" style="justify-content:space-between;margin:0"><b>@${esc(c.username || "someone")}</b><span class="hint">${c.timestamp ? new Date(c.timestamp).toLocaleString() : ""}${c.hidden ? " - hidden" : ""}</span></div>
          <div>${esc(c.text)}</div>${tag ? `<div class="hint" style="color:${tag[1]}">${tag[0]}</div>` : ""}
          ${(c.replies?.data || []).map((r) => `<div class="hint" style="margin-left:12px">↳ @${esc(r.username)}: ${esc(r.text)}</div>`).join("")}
          <div class="row">${s.list.map((t) => `<button class="btn small sug">${esc(t)}</button>`).join("")}</div>
          <textarea class="inp rtext" rows="2" placeholder="Write a reply..."></textarea>
          <div class="row"><button class="btn small primary send">Reply</button><button class="btn small hide">${c.hidden ? "Unhide" : "Hide"}</button><button class="btn small del">Delete</button></div></div>`;
      }).join("") : `<p class="hint">Nothing waiting - all caught up 🎉</p>`;
      $(".clist").querySelectorAll(".cm").forEach((card) => {
        const cid = card.dataset.id, c = all.find((x) => x.id === cid), box = card.querySelector(".rtext");
        card.querySelectorAll(".sug").forEach((b) => (b.onclick = () => { box.value = b.textContent; box.focus(); }));
        card.querySelector(".send").onclick = async () => {
          const msg = box.value.trim(); if (!msg) return box.focus();
          try { await api("POST", `/api/comments/${cid}/reply?${profiles.q()}`, { message: msg }); remember(msg); card.style.opacity = 0.5; card.querySelector(".send").textContent = "Replied ✓"; } catch (e) { alert(e.message); }
        };
        card.querySelector(".hide").onclick = async () => { try { await api("POST", `/api/comments/${cid}/hide?${profiles.q()}`, { hide: !c.hidden }); open(current); } catch (e) { alert(e.message); } };
        card.querySelector(".del").onclick = async () => { if (!confirm("Delete this comment from your post? This can't be undone.")) return; try { await api("DELETE", `/api/comments/${cid}?${profiles.q()}`); card.remove(); } catch (e) { alert(e.message); } };
      });
    } catch (e) { $(".clist").innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
  }
  $(".unanswered").onchange = () => current && open(current);
  $(".back").onclick = feed;
  $(".refresh").onclick = feed;
  window.addEventListener("profilechange", () => { if (root.classList.contains("active")) feed(); });
  return { show: async () => { await profiles.load().catch(() => {}); feed(); } };
}
