import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from './src/index.mjs';
import { readOutageSnapshot } from './src/shop-snapshot.mjs';

test('edge persists only approved public products and bounded image bytes; no ordering during an outage', async () => {
  const store = new Map();
  const tasks = [];
  let state = 200;
  let writes = 0;
  const media = new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,1,0,0,0,0]);
  const env = {
    PUBLIC_SHOP_SNAPSHOT_SLUGS: 'johsport',
    PUBLIC_SHOP_SNAPSHOTS: {
      async get(key) { return store.get(key); },
      async put(key, value, { expirationTtl }) { assert.equal(expirationTtl, 48 * 3600); writes++; store.set(key, JSON.parse(value)); },
      async delete(key) { store.delete(key); },
    },
    API: { async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path.includes('media-public') && state === 200) return new Response(media, { headers: { 'content-type': 'image/png' } });
      if (state !== 200) return new Response(null, { status: state });
      return Response.json({ settings: { domainSlug: 'johsport', storeName: 'Public shop', isPublished: true, ownerId: 'PRIVATE-ID' }, products: [
        { id: 'public', name: 'Jersey', price: 15000, currency: 'TZS', stock: 22, cost: 5000, active: true, imageUrl: '/api/media-public/testPhotoToken123' },
        { id: 'hidden', name: 'Hidden item', active: false, price: 2, currency: 'TZS' },
      ] });
    } },
  };
  const context = { waitUntil(promise) { tasks.push(promise); } };
  const call = (path, method = 'GET') => handleRequest(new Request(`https://johsport.kobeapptz.com${path}`, { method }), env, fetch, context);
  await call('/api/store/johsport?page=1&limit=100');
  await Promise.all(tasks);
  await call('/api/store/johsport?limit=100');
  await Promise.all(tasks);
  assert.equal(writes, 1);
  const projection = store.values().next().value;
  assert.deepEqual(projection.products.map(product => product.id), ['public']);
  assert.equal(projection.products[0].price, 15000);
  assert.match(projection.products[0].imageUrl, /^data:image\/png;base64,/);
  assert.doesNotMatch(JSON.stringify(projection), /stock|cost|PRIVATE-ID|Hidden item|testPhotoToken123/);
  assert.equal((await call('/api/public-shop-snapshot/johsport')).status, 404);
  state = 503;
  const outage = await call('/api/public-shop-snapshot/johsport');
  assert.equal(outage.status, 200);
  assert.equal(outage.headers.get('cache-control'), 'no-store');
  assert.equal((await call('/api/store/johsport/orders', 'POST')).status, 503);
  assert.equal((await call('/api/public-shop-snapshot/another-owner')).status, 404);
  assert.equal((await readOutageSnapshot(env, 'johsport', 'https://kobeapptz.com', projection.publishedAt + 48 * 3600 * 1000)).status, 404);
  state = 404;
  assert.equal((await call('/api/public-shop-snapshot/johsport')).status, 404);
  assert.equal(store.size, 0);
  state = 503;
  assert.equal((await call('/api/public-shop-snapshot/johsport')).status, 404);
});

test('provisioning job writes only for explicit Johsport dispatch and reuses the dedicated namespace', async () => {
  const { configureSnapshots } = await import('./release-snapshots.mjs');
  const config = () => ({ vars: {} });
  const env = { CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_API_TOKEN: 'fake-fixture-only' };
  const id = 'b'.repeat(32);
  let created = false;
  let writes = 0;
  const cloud = async (_url, options) => {
    if (options.method === 'POST') {
      writes++;
      assert.deepEqual(JSON.parse(options.body), { title: 'kobeos-public-shop-snapshots-johsport-v1' });
      created = true;
      return Response.json({ success: true, result: { id } });
    }
    return Response.json({ success: true, result: created ? [{ title: 'kobeos-public-shop-snapshots-johsport-v1', id }] : [] });
  };
  assert.equal((await configureSnapshots(config(), env, cloud)).kv_namespaces, undefined);
  assert.equal(writes, 0);
  assert.equal((await configureSnapshots(config(), { ...env, PROVISION_JOHSPORT: 'true' }, cloud)).vars.PUBLIC_SHOP_SNAPSHOT_SLUGS, 'johsport');
  assert.equal((await configureSnapshots(config(), env, cloud)).kv_namespaces[0].id, id);
  assert.equal((await configureSnapshots(config(), { ...env, SNAPSHOT_SLUGS: 'disabled' }, cloud)).kv_namespaces, undefined);
  assert.equal(writes, 1);
});
