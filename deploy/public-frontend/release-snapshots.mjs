import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const idPattern = /^[a-f0-9]{32}$/;
const pilotTitle = 'kobeos-public-shop-snapshots-johsport-v1';
const slugPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export async function configureSnapshots(config, env, call = fetch) {
  let id = env.SNAPSHOT_NAMESPACE?.trim() || '';
  let slugs = (env.SNAPSHOT_SLUGS || '').split(',').map(value => value.trim()).filter(Boolean);
  if (!id && !slugs.length && idPattern.test(env.CLOUDFLARE_ACCOUNT_ID || '') && env.CLOUDFLARE_API_TOKEN) {
    const api = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/storage/kv/namespaces`;
    const headers = { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, 'Content-Type': 'application/json' };
    try {
      let canCreate = false;
      for (let page = 1; page <= 10; page++) {
        const res = await call(`${api}?page=${page}&per_page=100`, { headers, signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw new Error('Namespace listing unavailable');
        const result = await res.json();
        if (!result.success || !Array.isArray(result.result)) throw new Error('Namespace list invalid');
        const found = result.result.find(row => row.title === pilotTitle);
        if (found) { id = found.id; break; }
        if (result.result.length < 100) { canCreate = true; break; }
      }
      if (!id && canCreate && env.PROVISION_JOHSPORT === 'true') {
        const res = await call(api, { method: 'POST', headers, body: JSON.stringify({ title: pilotTitle }), signal: AbortSignal.timeout(10000) });
        if (!res.ok) throw new Error('Namespace creation unavailable');
        const result = await res.json();
        if (!result.success) throw new Error('Namespace creation unavailable');
        id = result.result?.id;
      }
      if (idPattern.test(id || '')) slugs = ['johsport'];
    } catch {
      console.warn('::warning::No access to the optional Johsport snapshot namespace. Normal deployment continues.');
    }
  }
  if (idPattern.test(id || '') && slugs.length > 0 && slugs.length <= 5 && slugs.every(slug => slugPattern.test(slug))) {
    config.kv_namespaces = [{ binding: 'PUBLIC_SHOP_SNAPSHOTS', id }];
    config.vars.PUBLIC_SHOP_SNAPSHOT_SLUGS = slugs.join(',');
  } else if (id || slugs.length) {
    console.warn('::warning::Shop snapshot configuration disabled or incomplete; normal deployment continues.');
  }
  return config;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = 'deploy/public-frontend/wrangler';
  const config = JSON.parse(readFileSync(base + '.jsonc', 'utf8'));
  writeFileSync(base + '.release.json', JSON.stringify(await configureSnapshots(config, process.env)));
}
