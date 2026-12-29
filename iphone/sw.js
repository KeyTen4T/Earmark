// Keeps a copy of the app itself, so books on the phone open without a connection. Nothing else: no audio, no requests
// to a service and nothing a person stored ever passes through here.
const NAME = 'earmark-__BUILD__';
const FILES = __FILES__;
self.addEventListener('install', (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((all) => Promise.all(all.filter((n) => n.startsWith('earmark-') && n !== NAME).map((n) => caches.delete(n))))
  .then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // The page comes from the server when it can, so a new version is seen; a named build file never changes.
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).then((r) => (r.ok ? r : Promise.reject())).catch(() => caches.match('/')));
  } else if (FILES.includes(url.pathname)) {
    e.respondWith(caches.open(NAME).then((c) => c.match(url.pathname)).then((r) => r ?? fetch(e.request)));
  }
});
