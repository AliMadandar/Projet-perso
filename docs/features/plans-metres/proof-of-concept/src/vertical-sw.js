const shell = new Set([
  '/essai/', '/essai/essai.mjs', '/essai/essai.css',
  '/sketch/', '/sketch/sketch.css', '/sketch/atelier.css', '/sketch/sketch.mjs', '/sketch/capture.mjs',
  '/src/local-session.mjs', '/src/replay.mjs', '/src/sync-contract.mjs', '/src/vertical-model.mjs',
  '/src/geometry.mjs', '/src/sketch.mjs', '/src/acquisition-contract.mjs', '/src/units.mjs',
  '/src/quantities.mjs', '/src/fractions.mjs', '/datasets/DS-02.json', '/datasets/DS-04.json', '/datasets/DS-05.json'
]);
const prefix = 'rivqo-exp015-shell-';
const name = prefix + '5';
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(name);
  await cache.addAll([...shell].map(path => new Request(path, { cache: 'reload', credentials: 'omit' })));
  await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  const versions = await caches.keys();
  await Promise.all(versions.filter(key => key.startsWith(prefix) && key !== name).map(key => caches.delete(key)));
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method === 'GET' && url.origin === self.location.origin && !url.search && shell.has(url.pathname)) {
    event.respondWith((async () => await caches.match(url.pathname, { cacheName: name }) ?? fetch(event.request))());
  }
});
