// Offline support: the first visit stores every file of the app on the phone; after that the app
// opens and works with no internet at all. Bump VERSION whenever any app file changes.
const VERSION = "aitr-v55";
const FILES = [
  "./", "./index.html", "./app.js", "./meta.js", "./logo.js", "./video.js", "./tag.js", "./insta.js", "./replies.js", "./filters.js", "./learnfilter.js", "./rules.js", "./composer.js", "./ai-ui.js", "./aiup.js", "./ai/esrgan-x4v3.bin", "./ai/esrgan-x4v3.json",
  "./lib/opencv.js", "./lib/mediabunny.min.mjs",
  "./assets/brand.png", "./assets/templates.json", "./manifest.webmanifest",
  "./icons/apple-touch-icon.png", "./icons/icon-192.png", "./icons/icon-512.png", "./icons/icon-maskable-512.png",
];

self.addEventListener("install", (e) => {
  // cache: "reload" = always the fresh file from the server, never a copy the phone kept for a few minutes
  // (03/12/2026: v39 was stored with some v38 files right after a release, and the app thought it was up to date)
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== "aitr-push").map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// cache first (works offline); fall back to the network only for anything not stored
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});

// ---- phone notifications: the helper sends an empty push; we fetch the text from it and show it
self.addEventListener("push", (e) => {
  e.waitUntil((async () => {
    let msg = { title: "AI Tag Remover", body: "Open the app to see what's new.", url: "./" };
    try {
      const cfg = await (await caches.open("aitr-push")).match("push-config");
      if (cfg) { const { helper, id } = await cfg.json(); const r = await fetch(`${helper}/push/inbox/${id}`, { cache: "no-store" }); if (r.ok) msg = { ...msg, ...(await r.json()) }; }
    } catch (err) { /* show the default text */ }
    await self.registration.showNotification(msg.title, { body: msg.body, icon: "icons/icon-192.png", badge: "icons/icon-192.png", data: { url: msg.url || "./" }, tag: msg.tag || undefined });
  })());
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "./";
  e.waitUntil((async () => {
    const target = /^https?:/.test(url) && !url.startsWith(self.registration.scope) ? url : new URL(url.replace(/^\//, ""), self.registration.scope).href;
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) if (c.url.startsWith(self.registration.scope) && !/^https?:/.test(url.replace(/^\//, "")) && "focus" in c) { await c.navigate(target).catch(() => {}); return c.focus(); }
    return self.clients.openWindow(target);
  })());
});
