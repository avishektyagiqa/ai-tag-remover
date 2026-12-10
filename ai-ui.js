// 🤖 AI replies page: compare the AI models on your real comments / DMs, edit the voice (persona) and the example
// replies, choose where the AI runs (Cloudflare, or your own server later). Nothing here posts anything.

export function openAiPage(D) {
  const { api, profiles, esc } = D;
  const info = (html) => `<details class="info"><summary aria-label="More info" title="More info">i</summary><div class="ipop">${html}</div></details>`;
  const el = document.createElement("div"); el.className = "composer aipage";
  el.innerHTML = `<div class="cmp-top"><button class="cmp-back" aria-label="Close">✕</button><b class="cmp-title">🤖 AI replies</b><span style="width:64px"></span></div>
    <div class="cmp-tabs ai-tabs" style="padding:0 14px">${[["test", "Compare models"], ["voice", "Personality"], ["ex", "Example replies"], ["where", "Where it runs"]].map(([k, v]) => `<button data-t="${k}">${v}</button>`).join("")}</div>
    <div class="cmp-body"></div><div class="cmp-status"></div>`;
  document.body.appendChild(el); document.body.classList.add("cmp-open");
  const $ = (q) => el.querySelector(q), body = $(".cmp-body"), st = (t) => ($(".cmp-status").textContent = t || "");
  const close = () => { el.remove(); document.body.classList.remove("cmp-open"); };
  $(".cmp-back").onclick = close;
  let S = null, tab = "test", test = { items: [], results: {}, picks: {}, running: false };

  const usage = () => (S ? `AI used today: <b>${S.usedToday.toLocaleString()}</b> / ${S.daily.toLocaleString()} free “neurons” (≈ ${Math.max(0, Math.floor((S.daily - S.usedToday) / 10))} more replies today · resets 5:30 AM)` : "");
  async function load() { S = await api("GET", "/api/ai/settings"); draw(); }

  // 20 real messages: comments waiting in Needs OK + the newest DMs
  async function gather() {
    st("Collecting your real comments and DMs..."); const out = [];
    try {
      const r = await api("GET", `/api/auto/items?tab=review&limit=50&${profiles.q()}`);
      for (const i of r.data || []) if (out.length < 12 && String(i.text || "").trim()) out.push({ kind: "comment", text: i.text, user: i.user });
    } catch (e) {}
    try {
      const t = await api("GET", `/api/dm/threads?limit=10&${profiles.q()}`);
      for (const c of (t.data || []).filter((x) => x.last && !x.last.fromMe && x.last.text).slice(0, 20 - out.length)) {
        let history = [];
        try { history = (await api("GET", `/api/dm/thread/${encodeURIComponent(c.id)}?limit=8&${profiles.q()}`)).messages || []; } catch (e) {}
        const lastTheirs = [...history].reverse().find((m) => !m.fromMe) || c.last;
        out.push({ kind: "dm", text: lastTheirs.text, user: c.user, history: history.slice(0, history.lastIndexOf(lastTheirs) >= 0 ? history.lastIndexOf(lastTheirs) : history.length) });
      }
    } catch (e) {}
    st(""); return out.slice(0, 20);
  }
  async function runTest() {
    if (test.running) return;
    test.running = true; test.results = {}; test.picks = {}; draw();
    test.items = await gather();
    if (!test.items.length) { st("No comments in Needs OK and no DMs to test with yet."); test.running = false; return draw(); }
    for (let i = 0; i < test.items.length; i++) {
      st(`Asking the 3 AI models... ${i + 1}/${test.items.length} (nothing is posted)`);
      try { const r = await api("POST", "/api/ai/compare", test.items[i]); test.results[i] = r.results; S.usedToday = r.usedToday; }
      catch (e) { test.results[i] = [{ error: e.message }]; if (/allowance/.test(e.message)) break; }
      draw();
    }
    test.running = false; st("Done ✓ - tap 👍 on the best reply for each message."); draw();
  }

  function draw() {
    el.querySelectorAll(".ai-tabs button").forEach((b) => b.classList.toggle("on", b.dataset.t === tab));
    if (!S) { body.innerHTML = `<div class="hint">Loading…</div>`; return; }
    if (tab === "test") {
      const tally = {}; for (const k of Object.values(test.picks)) tally[k] = (tally[k] || 0) + 1;
      const best = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
      body.innerHTML = `<div class="hint cmp-msg">The 3 AI models answer the same 20 real comments and DMs from your account. Nothing is posted. Pick the reply that sounds most like you - the winner becomes your AI.</div>
        <div class="hint">${usage()}</div>
        <div class="row"><button class="btn primary run"${test.running ? " disabled" : ""}>${test.items.length ? "Run again" : "Run the test (about 20 × 3 replies)"}</button></div>
        <div class="hint">Now using: <b>${esc(S.models[S.model] || S.model)}</b>${S.provider === "ollama" ? " (your own server)" : ""}</div>
        ${best ? `<div class="cmp-msg">Your picks: ${Object.entries(tally).map(([k, n]) => `${esc(S.models[k] || k)} ${n}`).join(" · ")} <button class="btn small primary usebest" data-k="${best[0]}">Use ${esc(S.models[best[0]] || best[0])}</button></div>` : ""}
        ${test.items.map((it, i) => `<div class="card aicmp"><div class="hint">${it.kind === "dm" ? "💬 DM" : "🗨️ Comment"} from @${esc(it.user || "someone")}</div>
          ${it.kind === "dm" && it.history && it.history.length ? `<div class="aihist">${it.history.slice(-4).map((m) => `<div class="${m.fromMe ? "me" : ""}">${esc(m.text || "(photo / sticker)")}</div>`).join("")}</div>` : ""}
          <div><b>${esc(it.text)}</b></div>
          ${(test.results[i] || []).map((r) => r.error ? `<div class="hint" style="color:var(--bad)">${esc(r.modelName || "")}: ${esc(r.error)}</div>` : `<div class="aires${test.picks[i] === r.model ? " on" : ""}">
              <span class="hint">${esc(r.modelName)}</span><div class="aitxt">${r.ask ? `<span class="tag">Needs your OK</span> <span class="hint">${esc(r.reason)}</span>` : esc(r.reply)}</div>
              <button class="btn small aipick" data-i="${i}" data-k="${r.model}">👍</button></div>`).join("") || (test.running ? `<div class="hint">…</div>` : "")}
        </div>`).join("")}`;
      body.querySelector(".run").onclick = runTest;
      body.querySelectorAll(".aipick").forEach((b) => (b.onclick = () => { test.picks[b.dataset.i] = b.dataset.k; draw(); }));
      const ub = body.querySelector(".usebest"); if (ub) ub.onclick = async () => { await api("POST", "/api/ai/settings", { model: ub.dataset.k }); await load(); st(`${S.models[S.model]} is now your AI ✓`); };
      return;
    }
    if (tab === "voice") {
      body.innerHTML = `<div class="hint cmp-msg">This is who the AI speaks as and where it must stop. Change anything - it's plain text.</div>
        <textarea class="inp pers" rows="22">${esc(S.persona)}</textarea>
        <div class="row"><button class="btn primary psave">Save personality</button>${S.personaIsDefault ? "" : `<button class="btn small preset">Back to the default</button>`}</div>`;
      body.querySelector(".psave").onclick = async () => { await api("POST", "/api/ai/settings", { persona: body.querySelector(".pers").value }); await load(); st("Saved ✓"); };
      const pr = body.querySelector(".preset"); if (pr) pr.onclick = async () => { if (confirm("Go back to the default personality?")) { await api("POST", "/api/ai/settings", { persona: null }); await load(); } };
      return;
    }
    if (tab === "ex") {
      const ex = S.examples;
      body.innerHTML = `<div class="hint cmp-msg">The AI copies the style of these replies (it picks the most similar ones each time). <b>[[ASK]]</b> means “don't answer - send it to Needs OK”. Edit, delete or add your own.</div>
        <div class="row"><button class="btn primary exsave">Save examples</button>${S.examplesAreDefault ? "" : `<button class="btn small exreset">Back to the defaults</button>`}<span class="hint">${ex.length} examples</span></div>
        <div class="card"><b>Add one</b><div class="row"><select class="inp nk" style="width:auto"><option value="comment">Comment</option><option value="dm">DM</option></select></div>
          <input class="inp nin" placeholder="What they wrote"><input class="inp nout" placeholder="Your reply (or [[ASK]] reason)"><button class="btn small nadd">+ Add</button></div>
        ${ex.map((e, i) => `<div class="aiex" data-i="${i}"><span class="tag">${e[0] === "dm" ? "DM" : "Comment"}</span>
          <input class="inp exi" value="${esc(e[1])}"><input class="inp exo" value="${esc(e[2])}"><button class="btn small exdel">×</button></div>`).join("")}`;
      const collect = () => [...body.querySelectorAll(".aiex")].map((r) => [ex[+r.dataset.i][0], r.querySelector(".exi").value.trim(), r.querySelector(".exo").value.trim()]).filter((e) => e[1] && e[2]);
      body.querySelectorAll(".exdel").forEach((b) => (b.onclick = () => { S.examples = collect().filter((_, i) => i !== +b.closest(".aiex").dataset.i); draw(); }));
      body.querySelector(".nadd").onclick = () => { const a = body.querySelector(".nin").value.trim(), b = body.querySelector(".nout").value.trim(); if (!a || !b) return; S.examples = [[body.querySelector(".nk").value, a, b], ...collect()]; draw(); };
      body.querySelector(".exsave").onclick = async () => { await api("POST", "/api/ai/settings", { examples: collect() }); await load(); st("Saved ✓"); };
      const er = body.querySelector(".exreset"); if (er) er.onclick = async () => { if (confirm("Go back to the default examples?")) { await api("POST", "/api/ai/settings", { examples: null }); await load(); } };
      return;
    }
    // where it runs (swappable)
    body.innerHTML = `<div class="hint cmp-msg">Cloudflare's free AI runs next to your helper - nothing to keep switched on. Later you can move the AI to your own server (your laptop or an Oracle free server running Ollama) without changing anything else.</div>
      <div class="hint">${usage()}</div>
      <div class="card"><label class="cmp-toggle"><span><b>💻 Use my laptop when the free AI runs out</b><br><small class="hint">${S.laptopOnline ? "🟢 Laptop AI is on and ready" : S.url ? "⚪ Laptop AI is off - double-click “Start laptop AI” on the laptop" : "Not set up on the laptop yet"}${S.laptopAt ? ` · last started ${new Date(S.laptopAt).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true })}` : ""}</small></span><input type="checkbox" class="lapon"${S.laptop ? " checked" : ""}></label>
        ${info("Cloudflare gives Gemma a free amount each day (it comes back at 5:30 AM). When it runs out and this is on, Gemma writes the replies from your laptop instead - free, as many as you like. The laptop must be on with the “Start laptop AI” window open. If both are off, the helper's own reply stays in the box for you to approve or edit.")}</div>
      <label class="cmp-toggle"><span><b>Cloudflare AI</b> (free, recommended)</span><input type="radio" name="prov" value="cloudflare"${S.provider === "cloudflare" ? " checked" : ""}></label>
      <div class="cmp-chips models">${Object.entries(S.models).map(([k, v]) => `<button data-m="${k}" class="${S.model === k ? "on" : ""}">${esc(v)}</button>`).join("")}</div>
      <label class="cmp-toggle"><span><b>My own AI server</b><br><small class="hint">Ollama on your laptop / Oracle - needs an https address</small></span><input type="radio" name="prov" value="ollama"${S.provider === "ollama" ? " checked" : ""}></label>
      <input class="inp surl" placeholder="https://..." value="${esc(S.url || "")}"><input class="inp smodel" placeholder="Model name, e.g. qwen3:8b" value="${esc(S.ollamaModel || "")}">
      <button class="btn primary wsave">Save</button>`;
    body.querySelector(".lapon").onchange = async (e) => { try { await api("POST", "/api/ai/settings", { laptop: e.target.checked }); await load(); st(e.target.checked ? "Laptop AI switched on ✓" : "Laptop AI switched off ✓"); } catch (x) { st("Error: " + x.message); } };
    body.querySelectorAll(".models button").forEach((b) => (b.onclick = () => { S.model = b.dataset.m; draw(); }));
    body.querySelector(".wsave").onclick = async () => {
      try { await api("POST", "/api/ai/settings", { provider: body.querySelector('input[name=prov]:checked').value, model: S.model, url: body.querySelector(".surl").value.trim(), ollamaModel: body.querySelector(".smodel").value.trim() }); await load(); st("Saved ✓"); }
      catch (e) { st("Error: " + e.message); }
    };
  }
  el.querySelectorAll(".ai-tabs button").forEach((b) => (b.onclick = () => { tab = b.dataset.t; draw(); }));
  draw(); load().catch((e) => st("Error: " + e.message));
}
