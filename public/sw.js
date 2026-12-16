importScripts('/kobe-sw-maintenance.js');
const OFFLINE_CACHE = 'kobe-os-offline-v2';
const OFFLINE_URL = '/kobe-offline.html';

self.addEventListener('install', event => {
  event.waitUntil(caches.open(OFFLINE_CACHE).then(cache =>
    cache.add(new Request(OFFLINE_URL, { cache: 'reload' }))
  ).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

// Don't intercept API, uploads, or assets. Only a failed storefront
// navigation gets the self-contained offline notice, never an old app shell.
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || request.mode !== 'navigate' ||
      url.origin !== self.location.origin || /^\/api(?:\/|$)/.test(url.pathname)) return;
  event.respondWith(fetch(request, { cache: 'no-store' }).catch(async () => {
    const cache = await caches.open(OFFLINE_CACHE);
    return await cache.match(OFFLINE_URL) || Response.error();
  }));
});
