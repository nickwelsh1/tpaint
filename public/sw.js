// Service worker: network-first for EVERYTHING except hashed build assets.
//
// Why: cache-first for module requests is fatal in dev — the worker freezes
// the app at whatever build was cached first, and because a controlled tab
// keeps the zombie worker alive forever, users end up running increasingly
// stale code while the source moves on (the 2026-12 flip-bug wild goose
// chase was exactly this). Even in production only hashed /assets/ files
// are truly immutable, so they are the only cache-first candidates.
//
// Self-healing: browsers fetch sw.js updates bypassing the old worker, so
// clients stuck on the poisonous cache-first version recover automatically
// on their next navigation — no manual cache clearing needed.
const CACHE = 'tpaint-v3';
const CORE = ['./', './index.html', './manifest.webmanifest'];

// True only for vite-build immutable assets: /assets/index-B8xq2.js etc.
function isHashedAsset(url) {
  return /\/assets\/.+-[0-9A-Za-z_-]{6,}\.(js|css|png|jpg|webp|svg|woff2?)$/.test(url.pathname);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(CORE)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function networkFirst(request) {
  return fetch(request).then((response) => {
    if (response.ok && new URL(request.url).origin === location.origin) {
      const copy = response.clone();
      caches.open(CACHE).then((cache) => cache.put(request, copy));
    }
    return response;
  }).catch(() => caches.match(request).then((hit) => hit || caches.match(request, { ignoreSearch: true })));
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Immutable build output: cache-first, network fallback.
  if (isHashedAsset(url)) {
    event.respondWith(
      caches.match(request).then((hit) => {
        if (hit) return hit;
        return fetch(request).then((response) => {
          if (response.ok && url.origin === location.origin) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      }),
    );
    return;
  }

  // Everything else — HTML, dev modules, manifest, icons — network-first so
  // fresh code always wins online; cache is strictly an offline fallback.
  event.respondWith(networkFirst(request));
});
