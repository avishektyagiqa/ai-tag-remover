// Instagram tabs: Schedule (posts at a chosen time) + Comments (reply / hide / delete on your posts).
// Talks only to your own helper (Cloudflare), which talks to Instagram.
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const LS = { url: "aitr.helperUrl", key: "aitr.appKey", captions: "aitr.captions", used: "aitr.usedReplies" };
const cfg = () => ({ url: (localStorage.getItem(LS.url) || "").replace(/\/+$/, ""), key: localStorage.getItem(LS.key) || "" });

async function api(method, path, body, raw) {
  const { url, key } = cfg();
  if (!url || !key) throw new Error("Connect the helper first (Settings at the top of the Schedule tab).");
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

// ---------------------------------------------------------------- Schedule tab
export function setupSchedule(root, getCleaned) {
  root.innerHTML = `
  <details class="card settings"><summary><b>Settings</b> <span class="hint conn">not connected</span></summary>
    <p class="hint">One-time setup: your helper's address and app key (from the setup steps), then your Instagram token from Meta's dashboard.</p>
    <label class="hint">Helper address</label><input class="inp h-url" placeholder="https://aitr-helper.yourname.workers.dev">
    <label class="hint">App key</label><input class="inp h-key" type="password" placeholder="app key">
    <button class="btn small save-h">Save</button>
    <label class="hint" style="margin-top:10px;display:block">Instagram token (from Meta's dashboard)</label><input class="inp ig-tok" type="password" placeholder="paste token">
    <button class="btn small connect">Connect Instagram</button>
    <div class="hint acct"></div>
  </details>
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
    <div class="status s-status"></div>
  </div>
  <div class="row" style="justify-content:space-between"><b>Your posts</b><button class="btn small refresh">Refresh</button></div>
  <div class="plist"></div>`;
  const $ = (s) => root.querySelector(s);
  let picked = [];
  const conn = $(".conn"), st = (t) => ($(".s-status").textContent = t || "");
  $(".h-url").value = cfg().url; $(".h-key").value = cfg().key;
  const d = new Date(Date.now() + 3600e3); d.setMinutes(0, 0, 0);
  $(".when").value = new Date(d - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16);

  async function status() {
    try {
      const s = await api("GET", "/api/status");
      conn.textContent = s.connected ? `@${s.username}` : "helper OK - Instagram not connected";
      $(".acct").innerHTML = s.connected ? `Connected as <b>@${esc(s.username)}</b> (${esc(s.accountType || "")}). Login renews automatically${s.tokenExpiresAt ? `; current one valid until ${new Date(s.tokenExpiresAt).toLocaleDateString()}` : ""}.${s.tokenError ? ` <span style="color:var(--bad)">Renewal problem: ${esc(s.tokenError)}</span>` : ""}${s.publishingLimit ? `<br>Posts used today: ${s.publishingLimit.quota_usage}/${s.publishingLimit.config?.quota_total ?? "?"}` : ""}` : "";
      if (!s.connected) root.querySelector(".settings").open = true;
    } catch (e) { conn.textContent = "not connected"; $(".acct").textContent = e.message; root.querySelector(".settings").open = true; }
  }
  $(".save-h").onclick = () => { localStorage.setItem(LS.url, $(".h-url").value.trim()); localStorage.setItem(LS.key, $(".h-key").value.trim()); status(); list(); };
  $(".connect").onclick = async () => { try { const r = await api("POST", "/api/connect", { token: $(".ig-tok").value.trim() }); $(".ig-tok").value = ""; alert(`Connected to @${r.username}`); status(); } catch (e) { alert(e.message); } };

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
    if (!picked.length) return alert("Add a photo or video first.");
    const when = now ? null : new Date($(".when").value);
    if (!now && (isNaN(when) || when < Date.now() - 60e3)) return alert("Pick a time in the future (or use Post now).");
    $(".sched").disabled = $(".now").disabled = true;
    try {
      const media = [];
      for (let i = 0; i < picked.length; i++) { st(`Uploading ${i + 1}/${picked.length}...`); media.push(await api("POST", "/api/media", undefined, { blob: picked[i].blob, type: picked[i].type })); }
      st("Scheduling...");
      await api("POST", "/api/posts", { type, media, caption, publishAt: now ? undefined : when.toISOString() });
      st(now ? "Sent - it will appear on Instagram within a few minutes." : `Scheduled for ${when.toLocaleString()}.`);
      picked = []; drawPicked(); $(".caption").value = ""; count(); list();
    } catch (e) { st("Error: " + e.message); }
    $(".sched").disabled = $(".now").disabled = false;
  }
  $(".sched").onclick = () => submit(false);
  $(".now").onclick = () => submit(true);

  const LABEL = { scheduled: ["Scheduled", "var(--accent)"], processing: ["Posting...", "var(--warn)"], published: ["Posted ✓", "var(--ok)"], failed: ["Failed", "var(--bad)"], cancelled: ["Cancelled", "var(--muted)"] };
  async function list() {
    try {
      const posts = await api("GET", "/api/posts");
      // upcoming first (soonest on top), then everything else (newest on top)
      const up = posts.filter((p) => p.status === "scheduled" || p.status === "processing").sort((a, b) => a.publishAt - b.publishAt);
      const rest = posts.filter((p) => !up.includes(p)).sort((a, b) => (b.publishedAt || b.publishAt) - (a.publishedAt || a.publishAt));
      $(".plist").innerHTML = posts.length ? [...up, ...rest].map((p) => {
        const [l, c] = LABEL[p.status] || [p.status, ""];
        return `<div class="card"><div class="row" style="justify-content:space-between;margin:0"><b>${esc({ image: "Photo", reel: "Reel", carousel: "Carousel", story: "Story" }[p.type])} - ${new Date(p.publishedAt || p.publishAt).toLocaleString()}</b><span style="color:${c}">${l}</span></div>
          <div class="hint">${esc((p.caption || "").slice(0, 120))}</div>
          ${p.error ? `<div class="hint" style="color:var(--bad)">${esc(p.error)}</div>` : ""}
          <div class="row">${p.permalink ? `<a class="btn small" href="${esc(p.permalink)}" target="_blank" rel="noopener">Open on Instagram</a>` : ""}
          ${p.status === "scheduled" || p.status === "failed" ? `<button class="btn small pnow" data-id="${p.id}">Post now</button>` : ""}
          ${p.status !== "processing" ? `<button class="btn small pdel" data-id="${p.id}">${p.status === "scheduled" ? "Cancel" : "Remove from list"}</button>` : ""}</div></div>`;
      }).join("") : `<p class="hint">No posts yet.</p>`;
      $(".plist").querySelectorAll(".pnow").forEach((b) => (b.onclick = async () => { try { await api("POST", `/api/posts/${b.dataset.id}/now`); list(); } catch (e) { alert(e.message); } }));
      $(".plist").querySelectorAll(".pdel").forEach((b) => (b.onclick = async () => { if (!confirm("Sure?")) return; try { await api("DELETE", `/api/posts/${b.dataset.id}`); list(); } catch (e) { alert(e.message); } }));
    } catch (e) { $(".plist").innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
  }
  $(".refresh").onclick = () => { status(); list(); };
  return { show: () => { if (cfg().url) { status(); list(); } else root.querySelector(".settings").open = true; } };
}

// ---------------------------------------------------------------- Comments tab
export function setupComments(root) {
  root.innerHTML = `
  <div class="row" style="justify-content:space-between"><b>Your recent posts</b><button class="btn small refresh">Refresh</button></div>
  <div class="feed"></div>
  <div class="cview" hidden>
    <button class="btn small back">← All posts</button>
    <div class="row"><label class="hint"><input type="checkbox" class="unanswered" checked> Only comments I haven't replied to</label></div>
    <div class="clist"></div>
  </div>`;
  const $ = (s) => root.querySelector(s);
  let me = null, current = null;

  async function feed() {
    $(".cview").hidden = true; $(".feed").hidden = false;
    $(".feed").innerHTML = `<p class="hint">Loading...</p>`;
    try {
      me = me || (await api("GET", "/api/status")).username;
      const f = await api("GET", "/api/feed");
      $(".feed").innerHTML = (f.data || []).map((m) => `<div class="card post" data-id="${m.id}" style="display:flex;gap:10px;cursor:pointer">
          <img class="thumb" src="${esc(m.thumbnail_url || m.media_url || "")}" alt="" onerror="this.style.visibility='hidden'">
          <div style="flex:1;min-width:0"><div class="hint">${new Date(m.timestamp).toLocaleDateString()} - ${m.like_count ?? 0} likes</div>
          <div>${esc((m.caption || "").slice(0, 80))}</div><b>${m.comments_count ?? 0} comments</b></div></div>`).join("") || `<p class="hint">No posts found.</p>`;
      $(".feed").querySelectorAll(".post").forEach((d) => (d.onclick = () => open(d.dataset.id)));
    } catch (e) { $(".feed").innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
  }

  async function open(id) {
    current = id; $(".feed").hidden = true; $(".cview").hidden = false;
    $(".clist").innerHTML = `<p class="hint">Loading comments...</p>`;
    try {
      const all = (await api("GET", `/api/comments?media=${id}`)).data || [];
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
          try { await api("POST", `/api/comments/${cid}/reply`, { message: msg }); remember(msg); card.style.opacity = 0.5; card.querySelector(".send").textContent = "Replied ✓"; } catch (e) { alert(e.message); }
        };
        card.querySelector(".hide").onclick = async () => { try { await api("POST", `/api/comments/${cid}/hide`, { hide: !c.hidden }); open(current); } catch (e) { alert(e.message); } };
        card.querySelector(".del").onclick = async () => { if (!confirm("Delete this comment from your post? This can't be undone.")) return; try { await api("DELETE", `/api/comments/${cid}`); card.remove(); } catch (e) { alert(e.message); } };
      });
    } catch (e) { $(".clist").innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
  }
  $(".unanswered").onchange = () => current && open(current);
  $(".back").onclick = feed;
  $(".refresh").onclick = feed;
  return { show: () => { if (cfg().url) feed(); else $(".feed").innerHTML = `<p class="hint">Connect the helper first in the Schedule tab's Settings.</p>`; } };
}
