const ttl = 48 * 60 * 60;
const minimumRefreshMs = 10 * 60 * 1000;
const mediaPath = /^\/api\/(?:media-public|commerce-public\/media)\/[a-zA-Z0-9_-]{12,100}$/;
const maxImageBytes = 256 * 1024;
const maxProducts = 100;
const maxJsonBytes = 2 * 1024 * 1024;
const pattern = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
export const shopRoute = new RegExp(`^/api/store/(${pattern})/?$`);
export const snapshotRoute = new RegExp(`^/api/public-shop-snapshot/(${pattern})/?$`);
const unavailable = new Set([502, 503, 504]);
const keyFor = slug => `public-shop-v1:${slug}`;
const response = (body, status) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
export function snapshotEnabled(env, slug) {
  return !!env.PUBLIC_SHOP_SNAPSHOTS && String(env.PUBLIC_SHOP_SNAPSHOT_SLUGS || '').split(',').some(allowed => allowed.trim() === slug);
}
// The production API worker's legacy fallback uses the Request hostname to
// select the DNS-backed origin. The storefront hostname is static-only;
// approved Johsport snapshot reads must carry the canonical API hostname.
export function publicSnapshotRequest(env, slug, path, timeout) {
  const url = new URL(path);
  if (slug === 'johsport' && snapshotEnabled(env, slug)) {
    url.protocol = 'https:';
    url.host = 'api.kobeapptz.com';
    url.port = '';
  }
  return new Request(url, { method: 'GET', headers: { accept: '*/*' }, redirect: 'manual',
    signal: AbortSignal.timeout(timeout) });
}
const text = (value, length) => typeof value === 'string' ? value.trim().slice(0, length) : '';
// Forward only public, selected option labels; never copy an entire variant row.
const publicOptionLabels = /^(size|sizes|color|colors|colour|colours|uk size|eu size|us size|talla|rangi|ukubwa)$/i;
function publicVariants(value) {
  if (!Array.isArray(value) || value.length > 100) return undefined;
  const ids = new Set();
  const variants = [];
  for (const row of value) {
    if (!row || typeof row !== 'object' || typeof row.id !== 'string' ||
        row.id !== row.id.trim() || !row.id || row.id.length > 128 || ids.has(row.id) ||
        typeof row.name !== 'string' || !row.name.trim() || row.name.trim().length > 160) return undefined;
    ids.add(row.id);
    const optionLabels = Object.entries(row.attributes || {})
      .filter(([label, value]) => publicOptionLabels.test(label.trim()) &&
        typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 80)
      .map(([label, value]) => [label.trim(), value.trim()]);
    const price = typeof row.price === 'number' || (typeof row.price === 'string' && row.price.trim()) ? Number(row.price) : NaN;
    variants.push({
      id: row.id, name: row.name.trim(),
      ...(optionLabels.length ? { attributes: Object.fromEntries(optionLabels) } : {}),
      ...(Number.isFinite(price) && price >= 0 ? { price } : {}),
    });
  }
  return variants;
}

export function projectPublicShop(slug, payload, now = Date.now()) {
  if (payload?.settings?.isPublished !== true || payload.settings.domainSlug !== slug ||
      payload.settings.template === 'site' || !Array.isArray(payload.products) || !text(payload.settings.storeName, 120)) return null;
  const ids = new Set();
  const products = payload.products.slice(0, maxProducts).flatMap(row => {
    if (!row || row.active === false) return [];
    const id = text(row.id, 80);
    const name = text(row.name, 160);
    const currency = text(row.currency, 3).toUpperCase();
    const price = typeof row.price === 'number' || (typeof row.price === 'string' && row.price.trim()) ? Number(row.price) : NaN;
    if (!id || ids.has(id) || !name || !/^[A-Z]{3}$/.test(currency) || !Number.isFinite(price) || price < 0) return [];
    ids.add(id);
    const variants = slug === 'johsport' ? publicVariants(row.variants) : undefined;
    return [{ id, name, currency, price, category: text(row.category, 80), ...(variants !== undefined ? { variants } : {}) }];
  });
  return { slug, name: text(payload.settings.storeName, 120), publishedAt: now, products };
}

async function copyPublicPhoto(env, slug, path, base) {
  if (!mediaPath.test(path || '')) return undefined;
  try {
    const image = await env.API.fetch(publicSnapshotRequest(env, slug, new URL(path, base), 2500));
    if (!image.ok) return undefined;
    const type = image.headers.get('Content-Type')?.split(';')[0]?.trim();
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) return undefined;
    const reader = image.body?.getReader();
    if (!reader) return undefined;
    const bytes = new Uint8Array(maxImageBytes);
    let count = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (count + value.byteLength > maxImageBytes) { void reader.cancel(); return undefined; }
      bytes.set(value, count);
      count += value.byteLength;
    }
    const detected = count > 12 && (
      (type === 'image/png' && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) ||
      (type === 'image/jpeg' && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) ||
      (type === 'image/webp' && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
        String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP')
    );
    if (!detected) return undefined;
    let binary = '';
    for (let i = 0; i < count; i += 4096) binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 4096, count)));
    return `data:${type};base64,${btoa(binary)}`;
  } catch { return undefined; }
}

export async function refreshSnapshot(env, slug, requestUrl, originResponse, now = Date.now()) {
  if (!snapshotEnabled(env, slug)) return;
  const store = env.PUBLIC_SHOP_SNAPSHOTS;
  const key = keyFor(slug);
  // A live 404 is authoritative, even for visitors requesting catalogue page 2.
  if (originResponse.status === 404 || originResponse.status === 410) { await store.delete(key); return; }
  if (!originResponse.ok || !originResponse.headers.get('Content-Type')?.includes('application/json')) return;
  const url = new URL(requestUrl);
  // The regular shop requests up to 100 items. Don't replace page 1 with a
  // partial page or a differently paginated read.
  if (url.searchParams.get('page') && url.searchParams.get('page') !== '1') return;
  if (url.searchParams.get('limit') !== '100') return;
  const previous = await store.get(key, { type: 'json' });
  if (previous && now - previous.publishedAt < minimumRefreshMs) return;
  const reader = originResponse.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let bytes = 0;
  let json = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxJsonBytes) { void reader.cancel(); return; }
    json += decoder.decode(value, { stream: true });
  }
  json += decoder.decode();
  let payload;
  try { payload = JSON.parse(json); } catch { return; }
  const snapshot = projectPublicShop(slug, payload, now);
  if (!snapshot) { await store.delete(key); return; }
  const publicPaths = new Map(payload.products.slice(0, maxProducts).flatMap(row => {
    if (mediaPath.test(row?.imageUrl || '')) return [[row.id, row.imageUrl]];
    if (slug !== 'johsport' || !Array.isArray(row?.imageUrls)) return [];
    const photo = row.imageUrls.slice(0, 12).find(path => typeof path === 'string' && mediaPath.test(path));
    return photo ? [[row.id, photo]] : [];
  }));
  // One KV write per refresh, including bounded independently readable photos.
  await Promise.all(snapshot.products.filter(product => publicPaths.has(product.id)).slice(0, 12).map(async product => {
    const imageUrl = await copyPublicPhoto(env, slug, publicPaths.get(product.id), requestUrl);
    if (imageUrl) product.imageUrl = imageUrl;
  }));
  await store.put(key, JSON.stringify(snapshot), { expirationTtl: ttl });
}

export async function readOutageSnapshot(env, slug, requestUrl, now = Date.now()) {
  const missing = () => response({ error: 'No outage catalogue is available for this shop.' }, 404);
  if (!snapshotEnabled(env, slug)) return missing();
  const store = env.PUBLIC_SHOP_SNAPSHOTS;
  const key = keyFor(slug);
  const probe = new URL(`/api/store/${slug}?limit=100`, requestUrl);
  let live;
  try { live = await env.API.fetch(publicSnapshotRequest(env, slug, probe, 3500)); }
  catch { /* A transport outage is also eligible. */ }
  if (live?.status === 404 || live?.status === 410) { await store.delete(key); return missing(); }
  if (live && !unavailable.has(live.status)) return missing();
  const snapshot = await store.get(key, { type: 'json' });
  if (snapshot?.slug !== slug || !Number.isFinite(snapshot.publishedAt) || now < snapshot.publishedAt ||
      now - snapshot.publishedAt >= ttl * 1000 || !Array.isArray(snapshot.products)) return missing();
  return response(snapshot, 200);
}
