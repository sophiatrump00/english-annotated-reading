const CACHE_NAME = "ear-pwa-v1";
const STATIC_ASSETS = ["/", "/manifest.json", "/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => undefined)
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Cache current reading EPUBs & audio & static assets for offline reading
  const isOfflineReadable =
    url.pathname.startsWith("/assets/") ||
    url.pathname === "/" ||
    /\/api\/books\/[^/]+\/(epub|study-pack)$/.test(url.pathname) ||
    /^\/api\/books\/[^/]+\/reader\/chapters\/\d+$/.test(url.pathname) ||
    url.pathname.startsWith("/api/tts/audio/");

  if (!isOfflineReadable) return;

  event.respondWith(
    fetch(request)
      .then((res) => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return res;
      })
      .catch(() => caches.match(request))
  );
});
