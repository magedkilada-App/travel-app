// Bump VERSION on every change to an app file so devices pick up the update
// (they show a "new version ready" banner with a Reload button).
const VERSION = 'trips-v117';
const SHELL = [
  './', 'index.html', 'app.css', 'app.js', 'sec-money.js', 'sec-docs.js', 'sec-mydocs.js', 'sec-places.js', 'sec-extra.js', 'sec-pics.js', 'approvals.js', 'sec-suggest.js', 'sec-lock.js', 'clean.js', 'main.js', 'db.js', 'merge.js', 'sync.js', 'importer.js', 'i18n.js', 'i18n-th.js', 'thai-en.js',
  'vendor/supabase.js', 'vendor/leaflet.js', 'vendor/leaflet.css', 'manifest.webmanifest',
  'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-192.png', 'icons/icon-maskable-512.png', 'icons/favicon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('message', (e) => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
  // the page asks which version a waiting worker is, so it only offers a Reload for a NEWER one
  if (e.data === 'VERSION') e.ports[0]?.postMessage(VERSION);
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return; // Supabase, exchange rates: straight to network
  if (url.pathname.endsWith('/sw.js')) return; // Settings asks the website which version is newest
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    if (req.mode === 'navigate') {
      return (await cache.match('index.html')) || fetch(req);
    }
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch {
      return new Response('', { status: 504 });
    }
  })());
});
