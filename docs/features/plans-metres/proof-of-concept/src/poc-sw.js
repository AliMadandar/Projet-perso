const shellPrefix = 'rivqo-poc-offline-shell-';
const cacheName = shellPrefix + 'v2';
const shell = new Set([
  '/offline/', '/offline/offline.mjs', '/offline/offline.css',
  '/sketch/sketch.css', '/src/local-session.mjs', '/src/replay.mjs', '/src/sync-contract.mjs'
]);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll([...shell].map(path => new Request(path, { cache: 'reload', credentials: 'omit' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(shellPrefix) && name !== cacheName) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  // Aucun accès à CacheStorage pour les API et les autres réponses privées.
  if (request.method !== 'GET' || url.origin !== self.location.origin ||
      url.search || !shell.has(url.pathname)) return;
  // Une requête en cours d'un ancien worker ne doit pas recréer son cache après l'activation.
  event.respondWith((async () => await caches.match(url.pathname, { cacheName }) ?? fetch(request))());
});
