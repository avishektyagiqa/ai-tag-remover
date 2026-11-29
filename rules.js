// Instagram's limits for a post - one copy of the rules, used by the helper AND the app
// (identical copy of instagram-helper/src/rules.js - keep both the same).
// Sources: Meta's IG User Media reference (caption: 2,200 characters, 30 hashtags, 20 @tags;
// alt_text: images only, up to 1,000 characters). The 30-hashtag cap counts caption + comments.

export const LIMITS = { caption: 2200, hashtags: 30, mentions: 20, alt: 1000, comment: 2200 };

// Instagram counts characters, not bytes: an emoji is one character here
export const chars = (s) => [...String(s || "")].length;
export const hashtags = (s) => String(s || "").match(/#[\p{L}\p{N}_]+/gu) || [];
export const mentions = (s) => String(s || "").match(/(?<![\w.])@[A-Za-z0-9._]{1,30}/g) || [];
export const needsAlt = (type) => type === "image" || type === "carousel";

// -> { errors: [..], counts: {...} }   (empty errors = OK to post)
export function checkPost({ type, caption = "", firstComment = "", altText = "", hasPhoto = true }) {
  const errors = [], c = String(caption || ""), f = String(firstComment || ""), a = String(altText || "").trim();
  const counts = { caption: chars(c), hashtags: hashtags(c).length + hashtags(f).length, mentions: mentions(c).length, alt: chars(a), comment: chars(f) };
  if (type !== "story") {
    if (counts.caption > LIMITS.caption) errors.push(`Caption is ${counts.caption} characters - Instagram allows ${LIMITS.caption}.`);
    if (counts.hashtags > LIMITS.hashtags) errors.push(`${counts.hashtags} hashtags in caption + first comment - Instagram allows ${LIMITS.hashtags} in total.`);
    if (counts.mentions > LIMITS.mentions) errors.push(`${counts.mentions} @mentions in the caption - Instagram allows ${LIMITS.mentions}.`);
    if (counts.comment > LIMITS.comment) errors.push(`First comment is ${counts.comment} characters - Instagram allows ${LIMITS.comment}.`);
  }
  if (needsAlt(type) && hasPhoto) {
    if (!a) errors.push("Alt text is required for photo and carousel posts.");
    else if (!/[\p{L}\p{N}]/u.test(a)) errors.push("Alt text must describe the photo in words.");
    if (counts.alt > LIMITS.alt) errors.push(`Alt text is ${counts.alt} characters - Instagram allows ${LIMITS.alt}.`);
  }
  return { errors, counts };
}
