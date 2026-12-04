// Минимальный service worker: делает сайт устанавливаемым как приложение; данные всегда берутся с сервера.
self.addEventListener('install', (e) => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).pathname.startsWith('/api')) return;
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open('gm1').then((x) => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
