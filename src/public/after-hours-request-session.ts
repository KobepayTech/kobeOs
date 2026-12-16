import type { requestAfterHoursOrder } from './after-hours-order';

type Draft = Omit<Parameters<typeof requestAfterHoursOrder>[1], 'requestId'>;
type Pending = { id: string; salt: string; fingerprint: string; expiresAt: number };
const pendingTtl = 2 * 60 * 60 * 1000;
const receiptTtl = 7 * 24 * 60 * 60 * 1000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function key(kind: 'pending' | 'receipt', slug: string, cloudBase: string) {
  return `kobe-after-hours-v1:${kind}:${encodeURIComponent(cloudBase)}:${encodeURIComponent(slug)}`;
}
function read<T extends { expiresAt: number }>(id: string): T | null {
  try {
    const raw = sessionStorage.getItem(id);
    if (!raw) return null;
    const value = JSON.parse(raw) as T;
    if (Number.isFinite(value?.expiresAt) && value.expiresAt > Date.now()) return value;
    sessionStorage.removeItem(id);
  } catch { /* No read-through, no untrusted stored data. */ }
  return null;
}
async function fingerprint(salt: string, draft: Draft) {
  const lines = draft.lines.map(({ productId, variantId, quantity }) =>
    [productId, variantId ?? '', quantity] as const).sort((a, b) => `${a[0]}:${a[1]}`.localeCompare(`${b[0]}:${b[1]}`));
  const bytes = new TextEncoder().encode(JSON.stringify([
    salt, draft.customerName.trim(), draft.customerPhone.trim(), draft.fulfillmentMethod ?? 'PICKUP',
    draft.fulfillmentMethod === 'DELIVERY' ? (draft.deliveryAddress ?? '').trim() : '', lines,
  ]));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function getAfterHoursRequestId(slug: string, cloudBase: string, draft: Draft) {
  const storageKey = key('pending', slug, cloudBase);
  const pending = read<Pending>(storageKey);
  const salt = pending?.salt || crypto.randomUUID();
  const hash = await fingerprint(salt, draft);
  if (pending && uuid.test(pending.id)) {
    if (pending.fingerprint !== hash) throw new Error('An earlier request may already have been saved. Re-enter the same items and details to check it without sending a duplicate.');
    return pending.id;
  }
  const next = { id: crypto.randomUUID(), salt, fingerprint: hash, expiresAt: Date.now() + pendingTtl };
  try { sessionStorage.setItem(storageKey, JSON.stringify(next)); }
  catch { throw new Error('This browser is blocking safe retries. Allow session storage before sending the request.'); }
  return next.id;
}

export function clearAfterHoursPending(slug: string, cloudBase: string) {
  try { sessionStorage.removeItem(key('pending', slug, cloudBase)); } catch { /* Unavailable storage. */ }
}
export function saveAfterHoursReference(slug: string, cloudBase: string, reference: string) {
  if (!uuid.test(reference)) return;
  try {
    sessionStorage.setItem(key('receipt', slug, cloudBase), JSON.stringify({ reference, expiresAt: Date.now() + receiptTtl }));
    clearAfterHoursPending(slug, cloudBase);
  } catch { /* Keep pending ID if receipt persistence fails. */ }
}
export function readAfterHoursReference(slug: string, cloudBase: string) {
  const reference = read<{ reference: string; expiresAt: number }>(key('receipt', slug, cloudBase))?.reference;
  return reference && uuid.test(reference) ? reference : '';
}
