// Spareglass service worker. It exists so Chrome offers "Install app" instead of a
// plain shortcut (older Chrome versions require a fetch handler). It caches
// nothing: every request goes to the Mac, so screens always show live data.
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET' || e.request.url.indexOf('/api/stream') !== -1) return;
  e.respondWith(fetch(e.request));
});
