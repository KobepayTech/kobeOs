// Historical cache names from KobeOS's raw and generated workers.
const obsoleteKobeCaches = new Set(['kobe-os-v1', 'api-cache']);
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => obsoleteKobeCaches.has(key)).map(key => caches.delete(key))
  )));
});

// Web Push — payload is JSON sent by PushService:
//   { title, body, url?, tag? }
// The OS shows a system notification; clicking it focuses an open
// tab pointing at `url` or opens a new one.
self.addEventListener('push', (event) => {
  let data = { title: 'KobeOS', body: '' };
  try { if (event.data) data = Object.assign(data, event.data.json()); } catch (_) { /* malformed payload — fall through with defaults */ }
  event.waitUntil(self.registration.showNotification(data.title, {
    body: data.body,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: data.tag,
    data: { url: data.url || '/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Focus an existing tab pointing at the same path if there is one.
    for (const client of all) {
      try {
        const url = new URL(client.url);
        if (url.pathname === target || url.pathname.startsWith(target.split('?')[0])) {
          await client.focus();
          return;
        }
      } catch (_) { /* invalid URL — skip */ }
    }
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});

