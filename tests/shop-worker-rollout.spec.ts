import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

for (const kind of ['raw', 'generated'] as const) {
  test(`${kind} worker replaces an old shop shell online and uses a safe offline notice`, async ({ browser }) => {
    const root = resolve(process.cwd(), kind === 'generated' ? 'dist' : 'public');
    if (kind === 'generated') expect(existsSync(resolve(root, 'sw.js'))).toBe(true);
    let released = false;
    let apiHits = 0;
    const html = (title: string, script = '') => `<!doctype html><title>${title}</title><h1>${title}</h1>${script}`;
    const previous = `
      self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
      self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
      self.addEventListener('fetch', event => {
        if (event.request.mode === 'navigate') event.respondWith(caches.open('kobe-os-v1').then(cache => cache.match('/shop/johsport')).then(hit => hit || fetch(event.request)));
      });`;
    const server = createServer((req, res) => {
      const pathname = new URL(req.url!, 'http://localhost').pathname;
      res.setHeader('Cache-Control', 'no-store');
      if (pathname === '/sw.js' && !released) {
        res.setHeader('Content-Type', 'application/javascript'); res.end(previous); return;
      }
      if (pathname.startsWith('/api/')) {
        res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ hit: ++apiHits })); return;
      }
      if (pathname === '/shop/johsport') {
        res.setHeader('Content-Type', 'text/html');
        res.end(released ? html('New shop shell') : html('Old shop shell')); return;
      }
      const filename = resolve(root, '.' + pathname);
      if (filename.startsWith(root + '/') && existsSync(filename) && !pathname.endsWith('/')) {
        if (pathname.endsWith('.js')) res.setHeader('Content-Type', 'application/javascript');
        if (pathname.endsWith('.html')) res.setHeader('Content-Type', 'text/html');
        res.end(readFileSync(filename)); return;
      }
      res.statusCode = 404; res.end();
    });
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as { port: number };
    const context = await browser.newContext({ serviceWorkers: 'allow' });
    try {
      const page = await context.newPage();
      const shop = `http://127.0.0.1:${port}/shop/johsport`;
      await page.goto(shop);
      await page.evaluate(async () => {
        const old = await caches.open('kobe-os-v1');
        await old.put('/shop/johsport', new Response('<h1>Old cached shop shell</h1>', { headers: { 'Content-Type': 'text/html' } }));
        await (await caches.open('api-cache')).put('/api/catalogue', new Response('old API'));
        await (await caches.open('unrelated-app-cache')).put('/unrelated', new Response('retain'));
        await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
        await navigator.serviceWorker.ready;
      });
      await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
      released = true;
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Old cached shop shell' })).toBeVisible();
      await page.evaluate(async () => {
        const changed = new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
        await (await navigator.serviceWorker.ready).update();
        await changed;
      });
      await page.reload();
      await expect(page.getByRole('heading', { name: 'New shop shell' })).toBeVisible();
      expect(await page.evaluate(async () => (await fetch('/api/catalogue')).json())).toEqual({ hit: 1 });
      expect(await page.evaluate(async () => (await fetch('/api/catalogue')).json())).toEqual({ hit: 2 });
      const keys = await page.evaluate(() => caches.keys());
      expect(keys).toContain('unrelated-app-cache');
      expect(keys).not.toContain('api-cache');
      expect(keys).not.toContain('kobe-os-v1');

      await context.setOffline(true);
      await page.reload();
      await expect(page.getByRole('heading', { name: 'You’re offline' })).toBeVisible();
      expect(await page.evaluate(() => fetch('/api/catalogue').then(() => true, () => false))).toBe(false);
      await context.setOffline(false);
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(page.getByRole('heading', { name: 'New shop shell' })).toBeVisible();
    } finally {
      await context.close();
      await new Promise<void>(done => server.close(() => done()));
    }
  });
}
