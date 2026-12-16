import { clearAfterHoursPending, getAfterHoursRequestId, saveAfterHoursReference } from './after-hours-request-session';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { publicApi } from './api';
import { checkAfterHoursOrder, requestAfterHoursOrder, type AfterHoursReceipt } from './after-hours-order';

export type Option = { id: string; name: string; attributes: Record<string, string> };
type Eligible = { productId: string; variants: Option[] };
export type RequestItem = { productId: string; title: string; variantId?: string; quantity: number };
type RequestPayload = Parameters<typeof requestAfterHoursOrder>[1];
const action = 'min-h-10 rounded-lg border border-white/40 px-3 py-2 text-sm font-semibold disabled:opacity-50';
const field = 'mt-1 block w-full rounded-lg border border-white/40 bg-slate-950 p-2 text-white';

function explicitCloudBase() {
  try {
    const url = new URL(import.meta.env.VITE_AFTER_HOURS_CLOUD_API_BASE || '');
    if (url.username || url.password || url.search || url.hash) return '';
    if (url.protocol === 'https:' || (import.meta.env.DEV && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
      return url.href.replace(/\/$/, '');
    }
  } catch { /* Not provisioned. */ }
  return '';
}
export function useAfterHoursAvailability(slug: string) {
  const base = explicitCloudBase();
  const [availability, setAvailability] = useState<{ slug: string; products: Map<string, Option[]> } | null>(null);
  useEffect(() => {
    if (!base) return;
    const stop = new AbortController();
    void publicApi<{ ready: boolean; products: Eligible[] }>(`/storefront-requests/availability/${encodeURIComponent(slug)}`,
      { cache: 'no-store', signal: stop.signal }, base).then(result => {
      if (stop.signal.aborted || result?.ready !== true || !Array.isArray(result.products)) return;
      const products = new Map<string, Option[]>();
      for (const row of result.products) {
        if (typeof row?.productId !== 'string' || !Array.isArray(row.variants) ||
          row.variants.some(v => typeof v?.id !== 'string' || typeof v?.name !== 'string')) continue;
        products.set(row.productId, row.variants);
      }
      setAvailability({ slug, products });
    }).catch(() => {});
    return () => stop.abort();
  }, [slug, base]);
  return { base, products: availability?.slug === slug ? availability.products : null };
}

export function AfterHoursBuyer({ slug, base, open, onOpenChange, items, onRemove, onLocked, onUnlocked, reference, onReference }: {
  slug: string; base: string; open: boolean; onOpenChange: (open: boolean) => void; items: RequestItem[]; onRemove: (item: RequestItem) => void; onLocked: () => void; onUnlocked: () => void; reference: string; onReference: (reference: string) => void;
}) {
  const submitting = useRef(false);
  const frozen = useRef<RequestPayload | null>(null);
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [customerName, setName] = useState('');
  const [customerPhone, setPhone] = useState('');
  const [fulfillmentMethod, setFulfillment] = useState<'PICKUP' | 'DELIVERY'>('PICKUP');
  const [deliveryAddress, setAddress] = useState('');
  const [receipt, setReceipt] = useState<AfterHoursReceipt>();
  const [error, setError] = useState('');
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting.current || busy || !items.length) return;
    submitting.current = true;
    setBusy(true); setError('');
    const draft = { customerName, customerPhone, fulfillmentMethod,
      ...(fulfillmentMethod === 'DELIVERY' ? { deliveryAddress } : {}),
      lines: items.map(({ title: _title, ...item }) => item),
    };
    let payload: RequestPayload;
    try {
      payload = frozen.current ?? { ...draft, requestId: await getAfterHoursRequestId(slug, base, draft) };
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Safe retries are unavailable.');
      setBusy(false); submitting.current = false;
      return;
    }
    frozen.current = payload;
    setLocked(true); onLocked();
    try {
      const saved = await requestAfterHoursOrder(slug, payload, base);
      if (typeof saved?.reference !== 'string' || !['PENDING_SHOP_CONFIRMATION', 'SHOP_CONFIRMED'].includes(saved.status) ||
          saved.paymentTaken !== false || saved.stockReserved !== false) throw new Error('Unexpected receipt');
      setReceipt(saved);
      saveAfterHoursReference(slug, base, saved.reference);
      onReference(saved.reference);
    } catch (cause) {
      if ((cause as { status?: number } | null)?.status === 400) {
        clearAfterHoursPending(slug, base);
        frozen.current = null; setLocked(false); onUnlocked();
        setError('The shop rejected these details. Check your phone, delivery address and selected products before trying again.');
      } else setError('We could not confirm the request. Retry to check the same request without sending a new one.');
    } finally { setBusy(false); submitting.current = false; }
  };

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[90dvh] max-w-[calc(100%-2rem)] overflow-y-auto bg-slate-900 text-white sm:max-w-md">
      <DialogTitle>{receipt ? 'Order request received' : reference ? 'Track order request' : 'Request an order'}</DialogTitle>
      <DialogDescription className="text-slate-300">The shop will confirm availability and final price. No payment is taken and no stock is reserved.</DialogDescription>
      {(receipt || reference) ? <div className="space-y-3">
        {receipt && <p role="status">{receipt.status === 'SHOP_CONFIRMED' ? 'Shop acknowledged your request' : 'Waiting for the shop to confirm'}</p>}
        <p className="break-all text-sm">Your reference: <strong>{receipt?.reference ?? reference}</strong></p>
        <button type="button" className={action} disabled={busy} onClick={async () => {
          if (busy) return;
          setBusy(true); setError('');
          try { setReceipt(await checkAfterHoursOrder(receipt?.reference ?? reference, base)); }
          catch { setError('Status is unavailable. Keep your reference and try again.'); }
          finally { setBusy(false); }
        }}>Check request status</button>
      </div> : <form onSubmit={save} className="space-y-3">
        <ul aria-label="Items in this request" className="space-y-1 text-sm">{items.map(item => <li key={`${item.productId}:${item.variantId ?? ''}`}>{item.quantity} × {item.title} {!locked && <button type="button" className="ml-2 underline" onClick={() => onRemove(item)}>Remove</button>}</li>)}</ul>
        <label className="block text-sm">Name<input className={field} autoComplete="name" required maxLength={80} value={customerName} disabled={locked} onChange={event => setName(event.target.value)} /></label>
        <label className="block text-sm">Phone<input className={field} autoComplete="tel" type="tel" required maxLength={24} value={customerPhone} disabled={locked} onChange={event => setPhone(event.target.value)} /></label>
        <label className="block text-sm">Fulfillment<select className={field} value={fulfillmentMethod} disabled={locked} onChange={event => setFulfillment(event.target.value === 'DELIVERY' ? 'DELIVERY' : 'PICKUP')}>
          <option value="PICKUP">Pickup</option><option value="DELIVERY">Delivery</option>
        </select></label>
        {fulfillmentMethod === 'DELIVERY' && <label className="block text-sm">Delivery address<input className={field} autoComplete="street-address" required maxLength={240} value={deliveryAddress} disabled={locked} onChange={event => setAddress(event.target.value)} /></label>}
        <button type="submit" className={action} disabled={busy || !items.length}>{locked ? 'Retry same request' : 'Send order request'}</button>
      </form>}
      {error && <p role="alert" className="text-sm text-amber-200">{error}</p>}
    </DialogContent>
  </Dialog>;
}
