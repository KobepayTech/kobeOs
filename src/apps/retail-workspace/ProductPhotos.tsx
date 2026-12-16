import { useEffect, useState, type FormEvent } from 'react';
import { assetUrl, uploadFile } from '@/lib/api';
import { action, field, retailApi, tile } from './ShopPanels';

type Product = { id: string; name: string; sku: string; active: boolean; imageUrl?: string | null };
type Uploaded = { id: string; imageUrl: string };

export default function ProductPhotos({ slug, storeUrl }: { slug: string; storeUrl: string }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [draftName, setDraftName] = useState('');
  const [draftPrice, setDraftPrice] = useState('');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [fileInputKey, resetFileInput] = useState(0);
  const selected = products.find(product => product.id === selectedId);

  useEffect(() => {
    const abort = new AbortController();
    setLoadState('loading');
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ slug, search: search.trim() });
      retailApi<Product[]>(`/product-photos?${params}`, '', { signal: abort.signal }).then(rows => {
        if (abort.signal.aborted) return;
        setProducts(rows);
        setLoadState('ready');
      }).catch(() => {
        if (!abort.signal.aborted) setLoadState('error');
      });
    }, 200);
    return () => { window.clearTimeout(timer); abort.abort(); };
  }, [slug, search, retry]);

  const createDraft = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const item = await retailApi<Product>('/catalogue-items', slug, {
        method: 'POST', body: JSON.stringify({ name: draftName, price: Number(draftPrice) }),
      });
      setProducts(rows => [item, ...rows.filter(row => row.id !== item.id)]);
      setSelectedId(item.id); setSearch(''); setDraftName(''); setDraftPrice('');
      setNotice('Draft created. Add a photo, then publish when ready.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not create the draft.'); }
    finally { setBusy(false); }
  };

  const publish = async () => {
    if (busy || !selected || selected.active) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const item = await retailApi<{ id: string; active: boolean }>(
        `/catalogue-items/${encodeURIComponent(selected.id)}/publish`, slug, { method: 'POST' },
      );
      setProducts(rows => rows.map(row => row.id === item.id ? { ...row, active: item.active } : row));
      setNotice('Item published. It will appear if your shop is published. Stock is still managed in KobeOS.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not publish this item.'); }
    finally { setBusy(false); }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || !file || busy || loadState !== 'ready') return;
    if (file.size > 10 * 1024 * 1024 || !/\.(jpe?g|png|webp)$/i.test(file.name)) {
      setError('Choose a JPEG, PNG or WebP image no larger than 10 MB.');
      return;
    }
    setBusy(true); setError(''); setNotice('');
    try {
      const { id, imageUrl } = await uploadFile<Uploaded>(
        `/retail-workspace/product-photos/${encodeURIComponent(selected.id)}?slug=${encodeURIComponent(slug)}`, file,
      );
      setProducts(rows => rows.map(row => row.id === id ? { ...row, imageUrl } : row));
      setNotice(`Cover photo saved for ${selected.name}.`);
      setFile(null); resetFileInput(key => key + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Upload failed. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return <section className={`${tile} max-w-3xl`}>
    <h2 className="text-xl font-bold">Shop catalogue</h2>
    <p className="mt-2 text-sm text-slate-600">Photos are compressed before storage. Free upload limit: 1 GB per account.</p>
    <form className="mt-4 grid gap-3 rounded-xl border p-4" onSubmit={createDraft}>
      <h3 className="font-semibold">Add an item to your catalogue</h3>
      <label className="grid gap-1 text-sm">Product name
        <input className={field} value={draftName} onChange={e => setDraftName(e.target.value)} maxLength={120} required /></label>
      <label className="grid gap-1 text-sm">Price (TZS)
        <input className={field} type="number" min="1" max="1000000000" step="0.01" value={draftPrice} onChange={e => setDraftPrice(e.target.value)} required /></label>
      <button className={action} disabled={busy}>Create catalogue draft</button>
    </form>
    <p className="mt-2 text-sm text-slate-600">Choose an existing product and upload its new cover photo. Previous photos stay in the gallery. Product prices and stock do not change.</p>
    <form className="mt-6 grid gap-4" onSubmit={submit}>
      <label className="grid gap-1 text-sm font-semibold">Search by product or SKU
        <input className={field} value={search} maxLength={120} disabled={busy} onChange={event => {
          setSearch(event.target.value); setSelectedId(''); setFile(null); resetFileInput(key => key + 1); setError(''); setNotice('');
        }} />
      </label>
      {loadState === 'loading' && <p role="status" className="text-sm">Loading products…</p>}
      {loadState === 'error' && <div role="alert" className="text-sm">Unable to load products. <button className="underline" type="button" onClick={() => setRetry(n => n + 1)}>Retry</button></div>}
      {loadState === 'ready' && products.length === 0 && <p className="text-sm text-slate-600">No matching products. Create a draft above or add products in KobeOS first.</p>}
      {loadState === 'ready' && products.length > 0 && <label className="grid gap-1 text-sm font-semibold">Product
        <select className={field} value={selectedId} disabled={busy} onChange={event => {
          setSelectedId(event.target.value); setFile(null); resetFileInput(key => key + 1); setError(''); setNotice('');
        }}>
          <option value="">Choose a product</option>
          {products.map(product => <option key={product.id} value={product.id}>{product.name}{product.active ? '' : ' (draft)'} · {product.sku}</option>)}
        </select>
      </label>}
      {selected && !selected.active && <button className={action} type="button" disabled={busy} onClick={() => void publish()}>Publish item</button>}
      {selected?.imageUrl && <img className="h-24 w-24 rounded-lg border bg-slate-100 object-cover" src={assetUrl(selected.imageUrl)} alt={`${selected.name} cover photo`} />}
      <label className="grid gap-1 text-sm font-semibold">Product photo
        <span className="text-xs font-normal text-slate-600">JPEG, PNG or WebP, up to 10 MB.</span>
        <input key={fileInputKey} className="max-w-full rounded-lg border border-slate-300 p-2" type="file"
          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" disabled={!selected || busy}
          onChange={event => { setFile(event.target.files?.[0] ?? null); setError(''); setNotice(''); }} />
      </label>
      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" className={action} disabled={!file || !selected || busy || loadState !== 'ready'}>
          {busy ? 'Uploading…' : 'Upload cover photo'}
        </button>
        {storeUrl && <a className="text-sm font-semibold text-indigo-700 underline" href={storeUrl}>View storefront</a>}
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
    </form>
  </section>;
}
