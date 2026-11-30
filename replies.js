// Reply suggestions that learn YOUR style from the replies you already wrote (comments and DMs).
// Everything is learned and stored on this phone only (localStorage) - nothing is posted or sent.
//
// How it works:
//   1. every comment/message is sorted into a kind: emoji-only, compliment, greeting, question, other,
//      spam (no suggestions) or negative (answer yourself)
//   2. learn(): for each of your past replies, the comment's kind + your reply (without the @name) is counted
//      -> "for emoji comments you mostly write ❤️❤️", plus how often you tag the person, say thanks, etc.
//   3. suggest(): picks your most-used replies for that kind first, then fresh variations built from your
//      own words and emojis, never repeating what you sent recently.

const KEY = (who) => `aitr.style.${who || "default"}`;
const USED = "aitr.usedReplies";

const SPAM = /(follow (me|back)|free followers|check (my|out my) (profile|bio)|link in (my )?bio|dm (me|us) (for|to)|promo(te|tion)?\b|crypto|bitcoin|forex|investment|earn \$|whatsapp|telegram|onlyfans|giveaway winner|collab\? dm|sugar ?(daddy|mommy)|send (me )?(money|paytm|upi))/i;
const NEGATIVE = /(fake|ugly|hate|worst|scam|disgusting|stupid|terrible|awful|unfollow|ai generated|this is ai|bakwas|bekar|ganda)/i;
const GREETING = /^(hi+|hey+|hello+|hlo+|helo+|hii+|namaste|namaskar|salam|assalam\w*|hola|good (morning|night|evening|afternoon)|gm|gn)\b/i;
const QUESTION = /\?\s*$|^(where|how|what|which|who|when|why|is|are|can|could|do|does|did|will|kaha|kahan|kya|kaise|kab|kon|kaun)\b/i;
const LETTER = /[\p{L}\p{N}]/u;

export function classify(text) {
  const t = (text || "").trim();
  if (!t) return "gif";                                   // GIF / sticker comment (Instagram sends no text)
  if (SPAM.test(t) || /https?:\/\//i.test(t)) return "spam";
  if (NEGATIVE.test(t)) return "careful";
  if (/^(@[\w.]+\s*)+$/.test(t.replace(/[^\w@.\s]/g, ""))) return "mention";      // only tags other people
  if (!LETTER.test(t)) return "emoji";
  if (GREETING.test(t) && t.length < 40) return "greeting";
  if (QUESTION.test(t)) return "question";
  return "praise";
}

// strip the leading @names from your reply -> the reusable part
const body = (reply) => (reply || "").trim().replace(/^(@[\w.]+\s*)+/, "").replace(/❤(?!️)/g, "❤️").replace(/\s+/g, " ").trim();
const emojisOf = (s) => (s.match(/\p{Extended_Pictographic}(️|‍\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*/gu) || []);

// Starting style (learned from @avikaslife's 596 replies, Nov 2026) - used until "Learn my style" runs.
const BASE = {
  learnedFrom: 0, mentionRate: 0.91, thanksRate: 0.31,
  kinds: {
    emoji: { "❤️❤️": 155, "❤️❤️❤️": 47, "❤️": 24, "🫶🏻": 17, "thanks ❤️": 9, "thanks ❤️❤️": 8, "❤️🔥": 3, "😍😍": 3 },
    praise: { "thanks ❤️❤️": 95, "❤️❤️": 40, "thanks ❤️": 27, "❤️": 16, "🫶🏻": 9, "❤️❤️❤️": 8, "🙌": 6, "thanks ❤️❤️❤️": 6, "thanks 🫶🏻": 2, "thanks 🙏": 2 },
    greeting: { "hey": 2, "hi ❤️": 1, "👍👍": 1, "good morning ❤️": 1 },
    question: {}, other: {},
  },
  emojis: { "❤️": 900, "🫶🏻": 40, "🙌": 12, "🙏": 8, "😍": 8, "😮": 8, "😂": 7, "🔥": 5, "👍": 5 },
  words: { thanks: 180, Thanks: 13, thankyou: 1, "thanks ji": 1, hmm: 4, okay: 1 },
};

export function loadStyle(who) {
  try {
    const s = JSON.parse(localStorage.getItem(KEY(who)) || "null");
    if (s && s.kinds) return {                      // fill anything missing (old or damaged saved style) from the starting style
      ...BASE, ...s, kinds: { ...BASE.kinds, ...s.kinds },
      emojis: Object.keys(s.emojis || {}).length ? s.emojis : BASE.emojis, words: Object.keys(s.words || {}).length ? s.words : BASE.words,
      mentionRate: Number.isFinite(s.mentionRate) ? s.mentionRate : BASE.mentionRate, thanksRate: Number.isFinite(s.thanksRate) ? s.thanksRate : BASE.thanksRate,
    };
  } catch (e) {}
  return BASE;
}

// pairs: [{ comment: "their text", reply: "your reply" }, ...]
export function learn(pairs, who) {
  if (pairs.length < 10) return loadStyle(who);                       // too few replies to learn from - keep the current style
  const s = { learnedFrom: pairs.length, learnedAt: Date.now(), mentionRate: 0, thanksRate: 0, kinds: {}, emojis: {}, words: {} };
  let m = 0, th = 0;
  for (const p of pairs) {
    const r = (p.reply || "").trim(); if (!r) continue;
    const b = body(r); if (!b || b.length > 120) continue;            // long one-off answers aren't reusable
    if (r.startsWith("@")) m++;
    if (/thank/i.test(b)) th++;
    let k = classify(p.comment); if (k === "gif") k = "emoji"; if (k === "spam" || k === "careful" || k === "mention") k = "other";
    (s.kinds[k] ||= {})[b] = (s.kinds[k][b] || 0) + 1;
    for (const e of emojisOf(b)) s.emojis[e] = (s.emojis[e] || 0) + 1;
    const w = b.replace(/\p{Extended_Pictographic}|[️‍\u{1F3FB}-\u{1F3FF}]/gu, "").trim();
    if (w && w.length <= 20) s.words[w] = (s.words[w] || 0) + 1;
  }
  const n = pairs.length || 1;
  s.mentionRate = m / n; s.thanksRate = th / n;
  for (const k of Object.keys(BASE.kinds)) s.kinds[k] ||= {};
  // keep it small: top 30 per kind, top 15 emojis / words
  const top = (o, x) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, x));
  for (const k of Object.keys(s.kinds)) s.kinds[k] = top(s.kinds[k], 30);
  s.emojis = top(s.emojis, 15); s.words = top(s.words, 15);
  localStorage.setItem(KEY(who), JSON.stringify(s));
  return s;
}

export function styleSummary(s) {
  const fav = (o) => Object.entries(o || {}).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
  return `${s.learnedFrom ? `Learned from ${s.learnedFrom} of your replies` : "Starting style (tap Learn my style to update)"} - `
    + `you tag the person ${Math.round(s.mentionRate * 100)}% of the time, emoji comments get "${fav(s.kinds.emoji)}", compliments get "${fav(s.kinds.praise)}".`;
}

// new variations in your own words + emojis, so suggestions don't always look the same
function variations(s, kind, theirText) {
  const WARM = /❤|🫶|🙏|🙌|😍|💙|🤍|🥰|💫|✨|🌸/u;      // only warm emojis go after "thanks"
  const em = Object.keys(s.emojis), heart = em.find((e) => WARM.test(e)) || "❤️", alt = em.filter((e) => e !== heart && WARM.test(e)).slice(0, 4);
  const thanks = Object.keys(s.words).find((w) => /thank/i.test(w)) || "thanks";
  const out = [heart + heart, `${thanks} ${heart}${heart}`, `${thanks} ${heart}`, heart + heart + heart, ...alt.map((e) => `${thanks} ${e}`), ...alt.map((e) => heart + e)];
  if (kind === "emoji") {                 // mirror their emoji (you do this sometimes: 😮 -> 😮)
    const theirs = [...new Set(emojisOf(theirText || ""))].filter((e) => !/❤|♥/.test(e));
    if (theirs.length === 1) out.unshift(theirs[0] + theirs[0], theirs[0] + " " + heart);
  }
  if (kind === "greeting") out.unshift("hey " + heart, "hi " + heart, "hello " + heart);
  if (kind === "question") out.unshift(`${thanks} for asking ${heart}`, `will share soon ${heart}`, `soon ${heart}`, `DM me ${heart}`);
  if (/morning/i.test(theirText || "")) out.unshift("good morning " + heart);
  if (/night/i.test(theirText || "")) out.unshift("good night " + heart);
  return out;
}

// c: { text, username } -> { kind, list: [up to `count` replies] }
export function suggest(c, who, count = 4) {
  const kind = classify(c.text);
  if (kind === "spam" || kind === "careful") return { kind, list: [] };
  const s = loadStyle(who), k = kind === "mention" || kind === "gif" ? "emoji" : kind;
  const learned = Object.entries(s.kinds[k] || {}).sort((a, b) => b[1] - a[1]).map((e) => e[0]);
  const used = JSON.parse(localStorage.getItem(USED) || "[]").slice(-12).map(body);
  const tag = c.username && s.mentionRate >= 0.5 ? "@" + c.username + " " : "";
  const timeOk = (x) => (!/morning/i.test(x) || /morning|\bgm\b/i.test(c.text || "")) && (!/night/i.test(x) || /night|\bgn\b/i.test(c.text || ""));
  const vars = variations(s, k, c.text), mirror = k === "emoji" && vars[0] && vars[0] !== learned[0] && !/❤/.test(vars[0]) ? [vars[0]] : [];
  const few = Object.values(s.kinds[k] || {}).reduce((a, b) => a + b, 0) < 8;      // too little history for this kind -> lean on variations
  const pool = [...new Set(few ? [...vars, ...learned] : [...learned.slice(0, 1), ...learned.slice(1, 3), ...vars, ...learned.slice(3)])].filter((x) => x && timeOk(x));
  // your #1 reply first (unless you just used it a lot), then a mix
  const fresh = pool.filter((x) => used.filter((u) => u === x).length < 3);
  const first = fresh[0] || pool[0], rest = fresh.slice(1).filter((x) => !mirror.includes(x));
  const pick = [first, ...mirror.filter((x) => x !== first)];
  while (pick.length < count && rest.length) {
    const i = Math.floor(Math.random() * Math.min(rest.length, 8));       // stay near your most typical replies
    pick.push(rest.splice(i, 1)[0]);
  }
  return { kind, list: pick.filter(Boolean).map((x) => tag + x) };
}

export function remember(reply) {
  const used = JSON.parse(localStorage.getItem(USED) || "[]"); used.push(reply);
  localStorage.setItem(USED, JSON.stringify(used.slice(-40)));
}
