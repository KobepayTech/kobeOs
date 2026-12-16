import { useEffect, useState } from 'react';
import { cloudApi } from '@/lib/api';

type Pending = {
  reference: string; createdAt: string; customerName: string; customerPhone: string;
  lines: Array<{ productId: string; quantity: number }>;
  titles: Array<{ id: string; name: string }>;
};

export default function PendingStorefrontRequests() {
  const [state, setState] = useState<{kind:'loading' | 'unavailable'} | {kind:'loaded'; rows: Pending[]}>({kind:'loading'});
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    cloudApi<Pending[]>('/storefront-requests', { signal: abort.signal, cache: 'no-store' })
      .then(rows => { if (!abort.signal.aborted) setState(Array.isArray(rows) ? {kind:'loaded',rows} : {kind:'unavailable'}); })
      .catch(() => { if (!abort.signal.aborted) setState({kind:'unavailable'}); });
    return () => abort.abort();
  }, [refresh]);
  return <section className="my-4 rounded-xl border bg-white p-3 text-slate-900">
    <div className="flex items-center justify-between"><h3 className="font-bold">Online order requests</h3>
      <button className="underline" onClick={() => { setState({kind:'loading'}); setRefresh(value => value + 1); }}>Refresh</button></div>
    <p className="text-sm text-slate-600">These requests are unpaid and stock is not reserved. Check availability before confirming.</p>
    {state.kind === 'loading' && <p>Checking Kobe Cloud…</p>}
    {state.kind === 'unavailable' && <p role="alert">Cloud requests unavailable. Check your Kobe Cloud sign-in and connection.</p>}
    {state.kind === 'loaded' && (state.rows.length ? <ul className="mt-2 space-y-2">
      {state.rows.map(row => <li key={row.reference} className="rounded-lg border p-2">
        <b>{row.customerName}</b> <span>{row.customerPhone}</span>
        <p className="text-xs">Pending shop confirmation · {new Date(row.createdAt).toLocaleString()}</p>
        <p className="text-sm">{row.lines.map(line => `${line.quantity} × ${row.titles.find(title => title.id === line.productId)?.name || 'Item'}`).join(', ')}</p>
        <p className="text-xs">Reference: {row.reference}</p>
      </li>)}
    </ul> : <p>No pending cloud requests.</p>)}
  </section>;
}
