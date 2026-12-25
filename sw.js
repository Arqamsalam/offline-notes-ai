// Service worker: keeps the app itself (not the AI model) available with no internet.
// The model files are cached separately by the AI library in the browser's Cache Storage.
const CACHE = "ona-shell-v4"; // bump this number if you edit the app files
const SHELL = [
  "./", "./index.html", "./app.js", "./lib.js", "./style.css",
  "./manifest.webmanifest", "./icon.svg", "./icon-192.png", "./icon-512.png",
  "./vendor/web-llm.js", "./vendor/pdf.min.mjs", "./vendor/pdf.worker.min.mjs"
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("ona-shell-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Stale-while-revalidate for our own files; everything else is left alone.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      const net = fetch(e.request).then((res) => {
        if (res && res.ok) cache.put(e.request, res.clone());
        return res;
      }).catch(() => null);
      return hit || (await net) || new Response("Offline and not cached yet.", { status: 503 });
    })
  );
});
