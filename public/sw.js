// Arivo web app (iPhone PWA): opens offline once visited.
// Pages: network first, cached copy when offline. Hashed bundles, assets and the OCR engine: cache first.
// Exchange rate requests (other sites, /app/mcb-rates) are never cached here.
const CACHE = 'arivo-web-v1';
const SHELL = '/app/';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.add(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function networkFirst(request, fallback) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(fallback || request, response.clone());
    return response;
  } catch (e) {
    const cached = await cache.match(fallback || request);
    if (cached) return cached;
    throw e;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith('/app/')) return;
  if (url.pathname.startsWith('/app/mcb-rates')) return;
  if (request.mode === 'navigate') {
    // Every route is the same single page.
    event.respondWith(networkFirst(request, SHELL));
  } else if (
    url.pathname.startsWith('/app/_expo/static/') ||
    url.pathname.startsWith('/app/assets/') ||
    // Invoice scanning engine (Tesseract): fetched once, then read from the cache offline.
    url.pathname.startsWith('/app/ocr/')
  ) {
    event.respondWith(cacheFirst(request));
  } else {
    event.respondWith(networkFirst(request));
  }
});
