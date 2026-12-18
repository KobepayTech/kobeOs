import { useEffect, useState } from 'react';
import { cloudApi } from '@/lib/api';

type Pending = {
  status: 'PENDING_SHOP_CONFIRMATION' | 'SHOP_CONFIRMED';
  reference: string; createdAt: string; customerName: string; customerPhone: string;
  fulfillmentMethod?: 'PICKUP' | 'DELIVERY';
  deliveryAddress?: string;
  lines: Array<{ productId: string; variantId?: string; quantity: number }>;
  titles: Array<{ id: string; variantId?: string; name: string }>;
};

export default function PendingStorefrontRequests() {
  const [state, setState] = useState<{kind:'loading' | 'unavailable'} | {kind:'loaded'; rows: Pending[]}>({kind:'loading'});
  const [confirming, setConfirming] = useState<string | null>(null);
  const [confirmationError, setConfirmationError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    cloudApi<Pending[]>('/storefront-requests', { signal: abort.signal, cache: 'no-store' })
      .then(rows => { if (!abort.signal.aborted) setState(Array.isArray(rows) ? {kind:'loaded',rows} : {kind:'unavailable'}); })
      .catch(() => { if (!abort.signal.aborted) setState({kind:'unavailable'}); });
    return () => abort.abort();
  }, [refresh]);
  async function confirm(reference: string) {
    if (confirming) return;
    setConfirming(reference); setConfirmationError('');
    try {
      const receipt = await cloudApi<{ status: Pending['status'] }>(`/storefront-requests/${encodeURIComponent(reference)}/confirm`, { method: 'POST' });
      setState(current => current.kind === 'loaded' ? { kind: 'loaded', rows: current.rows.map(row => row.reference === reference ? { ...row, status: receipt.status } : row) } : current);
    } catch { setConfirmationError('Could not confirm the request. Refresh and try again.'); }
    finally { setConfirming(null); }
  }
  return <section className="my-4 rounded-xl border bg-white p-3 text-slate-900">
    <div className="flex items-center justify-between"><h3 className="font-bold">Online order requests</h3>
      <button className="underline" onClick={() => { setState({kind:'loading'}); setRefresh(value => value + 1); }}>Refresh</button></div>
    <p className="text-sm text-slate-600">These requests are unpaid and stock is not reserved. Check availability before confirming.</p>
    {confirmationError && <p role="alert">{confirmationError}</p>}
    {state.kind === 'loading' && <p>Checking Kobe Cloud…</p>}
    {state.kind === 'unavailable' && <p role="alert">Cloud requests unavailable. Check your Kobe Cloud sign-in and connection.</p>}
    {state.kind === 'loaded' && (state.rows.length ? <ul className="mt-2 space-y-2">
      {state.rows.map(row => <li key={row.reference} className="rounded-lg border p-2">
        <b>{row.customerName}</b> <span>{row.customerPhone}</span>
        <p className="text-xs">{row.status === 'SHOP_CONFIRMED' ? 'Shop confirmed · unpaid' : 'Pending shop confirmation'} · {new Date(row.createdAt).toLocaleString()}</p>
        <p className="text-sm">{row.lines.map(line => `${line.quantity} × ${row.titles.find(title => title.id === line.productId && title.variantId === line.variantId)?.name || 'Item'}`).join(', ')}</p>
        <p className="text-sm">{row.fulfillmentMethod === 'DELIVERY' ? `Delivery requested · ${row.deliveryAddress ?? ''}` : 'Pickup requested'}</p>
        <p className="text-xs">Reference: {row.reference}</p>
        {row.status === 'PENDING_SHOP_CONFIRMATION' && <button type="button" disabled={!!confirming} className="mt-2 underline" onClick={() => void confirm(row.reference)}>Confirm request (no charge)</button>}
      </li>)}
    </ul> : <p>No pending cloud requests.</p>)}
  </section>;
}
