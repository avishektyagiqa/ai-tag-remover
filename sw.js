// Offline support: the first visit stores every file of the app on the phone; after that the app
// opens and works with no internet at all. Bump VERSION whenever any app file changes.
const VERSION = "aitr-v15";
const FILES = [
  "./", "./index.html", "./app.js", "./meta.js", "./logo.js", "./video.js", "./tag.js", "./insta.js", "./replies.js", "./filters.js",
  "./lib/opencv.js", "./lib/mediabunny.min.mjs",
  "./assets/brand.png", "./assets/templates.json", "./manifest.webmanifest",
  "./icons/apple-touch-icon.png", "./icons/icon-192.png", "./icons/icon-512.png", "./icons/icon-maskable-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// cache first (works offline); fall back to the network only for anything not stored
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
