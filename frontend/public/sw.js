const CACHE_NAME = "ear-pwa-v2";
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

  // Explicitly NEVER cache online dictionary requests in Service Worker
  if (url.pathname.startsWith("/api/dictionary")) return;

  const isOfflineReadable =
    url.pathname.startsWith("/assets/") ||
    url.pathname === "/" ||
    url.pathname === "/api/books" ||
    /\/api\/books\/[^/]+\/(epub|reader\/meta|study-pack)$/.test(url.pathname) ||
    /^\/api\/books\/[^/]+\/study-pack\/chapters\/\d+$/.test(url.pathname) ||
    /^\/api\/books\/[^/]+\/reader\/chapters\/\d+$/.test(url.pathname) ||
    url.pathname.startsWith("/api/tts/audio/");

  if (!isOfflineReadable) return;

  event.respondWith(
    fetch(request)
      .then(async (res) => {
        if (res.status === 200) {
          try {
            const cache = await caches.open(CACHE_NAME);
            await cache.put(request, res.clone());
          } catch {
            // ignore cache quota errors
          }
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached && cached.ok) return cached;
        return new Response(
          JSON.stringify({ detail: "当前离线且本章尚未缓存，联网后可加载。" }),
          { status: 503, headers: { "Content-Type": "application/json" } }
        );
      })
  );
});
