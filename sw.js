// Service Worker：アプリ本体と大きなライブラリをキャッシュし、圏外でも動かす
const SHELL_CACHE = "meiban-shell-v1";
const VENDOR_CACHE = "meiban-vendor-v1"; // js/offline.js と同じ名前
const SHELL = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "css/app.css",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "js/app.js",
  "js/autocapture.js",
  "js/camera.js",
  "js/cv-worker.js",
  "js/db.js",
  "js/detector.js",
  "js/export.js",
  "js/extract.js",
  "js/fields.js",
  "js/motion.js",
  "js/ocr.js",
  "js/offline.js",
  "js/pipeline.js",
  "js/settings.js",
  "js/sound.js",
  "js/text.js",
  "js/viewer.js",
  "js/vote.js",
  "vendor/tesseract/tesseract.min.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("meiban-") && k !== SHELL_CACHE && k !== VENDOR_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  e.respondWith((async () => {
    const hit = await caches.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === "navigate") {
      const idx = await caches.match("index.html", { ignoreSearch: true });
      try {
        return await fetch(req);
      } catch (_) {
        if (idx) return idx;
        throw _;
      }
    }
    const res = await fetch(req);
    // 大きなライブラリは取得した時点で保存
    if (res.ok && url.pathname.includes("/vendor/")) {
      const c = await caches.open(VENDOR_CACHE);
      c.put(req, res.clone());
    }
    return res;
  })());
});
