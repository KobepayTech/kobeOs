import { readAfterHoursReference } from './after-hours-request-session';
import { AfterHoursBuyer, useAfterHoursAvailability, type RequestItem } from './AfterHoursBuyer';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ImageOff, Search } from 'lucide-react';
import { readShopMode, StoreDiscover, type ShopMode } from '@/apps/erp-shop/StoreDiscover';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

type SavedProduct = { id: string; name: string; price: number; currency: string; category: string; imageUrl?: string };
interface Snapshot {
  slug: string;
  name: string;
  publishedAt: number;
  products: SavedProduct[];
}
const button = 'min-h-10 rounded-full border border-white/40 px-3 text-sm font-semibold aria-pressed:bg-white aria-pressed:text-slate-950 focus-visible:outline focus-visible:outline-sky-300';
const priceLabel = (product: SavedProduct) =>
  `${product.currency} ${Number(product.price).toLocaleString('en-TZ', { maximumFractionDigits: 2 })}`;

/** Render a publication from the public edge, never the device/browser cache. */
export function OutageShop({ slug, fallback }: { slug: string; fallback: ReactNode }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [mode, setMode] = useState(() => readShopMode(window.location.search));
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [requestLocked, setRequestLocked] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const [items, setItems] = useState<RequestItem[]>([]);
  const [variant, setVariant] = useState('');
  const [quantity, setQuantity] = useState(1);
  const { base, products: eligible } = useAfterHoursAvailability(slug);
  const [knownReference, setKnownReference] = useState(() => readAfterHoursReference(slug, base));
  const [selected, setSelected] = useState<SavedProduct | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setSnapshot(null);
    fetch(`/api/public-shop-snapshot/${encodeURIComponent(slug)}`, { cache: 'no-store', signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then((result: Snapshot | null) => {
        if (!controller.signal.aborted && result?.slug === slug && Array.isArray(result.products) && Number.isFinite(result.publishedAt)) setSnapshot(result);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [slug]);

  const products = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return (snapshot?.products ?? []).filter(product => !needle ||
      product.name.toLocaleLowerCase().includes(needle) || product.category.toLocaleLowerCase().includes(needle))
      .map(product => ({ ...product, stock: 0 }));
  }, [query, snapshot]);
  const changeMode = (next: ShopMode) => {
    setMode(next);
    const url = new URL(window.location.href);
    url.searchParams.set('view', next);
    window.history.replaceState(window.history.state, '', url);
  };

  if (!snapshot || snapshot.slug !== slug) return fallback;

  const openProduct = (product: SavedProduct) => { setVariant(''); setQuantity(1); setSelected(product); };
  const selectedOptions = selected && !requestLocked && !knownReference ? eligible?.get(selected.id) : undefined;
  const requestsAvailable = !!eligible && snapshot.products.some(product => eligible.has(product.id));
  const lineCount = items.reduce((total, item) => total + item.quantity, 0);
  const empty = query.trim() ? 'No saved products match your search.' : 'No products in the last published catalogue.';
  const footer = <div className="grid w-full max-w-xl justify-items-center gap-2 px-1 text-center text-xs sm:text-sm">
    <div><strong>{snapshot.name} · {requestsAvailable ? 'Order requests available' : 'Browse only'}</strong><br />{requestsAvailable ? 'Request for the shop to confirm. No stock reserved or payment taken.' : 'Live checkout is temporarily unavailable. Prices shown are from the last publication; stock is unconfirmed.'}</div>
    {query.trim() && <button type="button" className="underline" onClick={() => setQuery('')}>Clear search ({products.length} results)</button>}
    <div role="group" aria-label="Browse options" className="flex flex-wrap justify-center gap-2">
      <button type="button" className={button} aria-pressed={mode === 'feed'} onClick={() => changeMode('feed')}>Discover</button>
      <button type="button" className={button} aria-pressed={mode === 'grid'} onClick={() => changeMode('grid')}>Grid</button>
      <button type="button" className={button} onClick={() => setSearchOpen(true)}><Search aria-hidden className="mr-1 inline-block h-4 w-4" />Search</button>
    </div>
    {knownReference ? <button type="button" className={button} onClick={() => setRequestOpen(true)}>Track order request</button>
      : eligible && lineCount > 0 ? <button type="button" className={button} onClick={() => setRequestOpen(true)}>Review request · {lineCount}</button>
      : <button type="button" className="underline" onClick={() => window.location.reload()}>Check if checkout is back</button>}
  </div>;
  return <>
    {mode === 'feed' ? (
      <StoreDiscover key={query} products={products} emptyText={empty} onOpen={openProduct} footer={footer} />
    ) : (
      <div className="fixed inset-x-0 top-0 z-30 h-dvh overflow-hidden bg-slate-950 text-white">
        <section aria-label="Saved product grid" className="h-full overflow-y-auto px-3 pt-4 pb-[calc(13rem+env(safe-area-inset-bottom))] sm:px-6">
          {products.length ? <div className="mx-auto grid max-w-6xl grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
            {products.map(product => <button type="button" key={product.id} onClick={() => openProduct(product)}
              className="min-w-0 overflow-hidden rounded-2xl border border-white/15 bg-slate-900 text-left focus-visible:outline focus-visible:outline-sky-300">
              <div className="grid aspect-square place-items-center bg-black/35 text-xs text-slate-400">
                {product.imageUrl ? <img className="h-full w-full object-contain" src={product.imageUrl} alt="" loading="lazy" /> : <span><ImageOff aria-hidden className="mx-auto mb-1 h-5 w-5" />No photo saved</span>}
              </div>
              <div className="p-3"><h2 className="break-words text-sm font-semibold">{product.name}</h2><p className="mt-1 text-xs text-slate-300">{priceLabel(product)}</p></div>
            </button>)}
          </div> : <p role="status" className="px-4 py-10 text-center text-slate-300">{empty}</p>}
        </section>
        <div className="absolute inset-x-0 bottom-0 flex justify-center bg-slate-950/95 px-3 pt-2 pb-[calc(.65rem+env(safe-area-inset-bottom))]">{footer}</div>
      </div>
    )}
    <Dialog open={searchOpen} onOpenChange={setSearchOpen}>
      <DialogContent className="max-w-[calc(100%-2rem)] bg-slate-900 text-white sm:max-w-md">
        <DialogTitle>Search saved catalogue</DialogTitle>
        <DialogDescription className="text-slate-300">Search the last publication by product name or category.</DialogDescription>
        <form onSubmit={event => { event.preventDefault(); setSearchOpen(false); }} className="space-y-3">
          <label className="block text-sm">Product or category
            <input type="search" value={query} maxLength={100} onChange={event => setQuery(event.target.value)}
              className="mt-1 h-11 w-full rounded-lg border border-white/40 bg-slate-950 px-3" />
          </label>
          <button type="submit" className={button}>Show {products.length} results</button>
        </form>
      </DialogContent>
    </Dialog>
    <Dialog open={!!selected} onOpenChange={open => { if (!open) setSelected(null); }}>
      {selected && <DialogContent className="max-w-[calc(100%-2rem)] bg-slate-900 text-white sm:max-w-md">
        <DialogTitle className="break-words">{selected.name}</DialogTitle>
        <DialogDescription className="text-slate-300">Saved product details · {selectedOptions ? 'Request for the shop to confirm' : 'not available to order right now'}</DialogDescription>
        {selected.imageUrl && <img className="max-h-[42dvh] w-full rounded-xl bg-black/40 object-contain" src={selected.imageUrl} alt={selected.name} />}
        <dl className="space-y-2 text-sm">
          <div><dt className="text-slate-300">Last published price</dt><dd className="font-semibold">{priceLabel(selected)}</dd></div>
          {selected.category && <div><dt className="text-slate-300">Category</dt><dd>{selected.category}</dd></div>}
        </dl>
        <p className="text-xs text-slate-300">Live stock may differ. No stock is reserved.</p>
        {selectedOptions && <div className="grid gap-3">
          {selectedOptions.length > 0 && <label className="text-sm">Variant
            <select className="ml-2 rounded-lg border border-white/40 bg-slate-950 p-2" value={variant} onChange={event => setVariant(event.target.value)}>
              <option value="">Choose an option</option>
              {selectedOptions.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
            </select>
          </label>}
          <label className="text-sm">Quantity <input className="ml-2 w-20 rounded-lg border border-white/40 bg-slate-950 p-2" type="number" min={1} max={20} value={quantity} onChange={event => setQuantity(Number(event.target.value))} /></label>
          <button type="button" className={button} disabled={(!variant && selectedOptions.length > 0) || quantity < 1 || quantity > 20 || !Number.isInteger(quantity)}
            onClick={() => {
              const option = selectedOptions.find(item => item.id === variant);
              if (selectedOptions.length && !option) return;
              const next: RequestItem = { productId: selected.id, title: option ? `${selected.name} · ${option.name}` : selected.name,
                ...(option ? { variantId: option.id } : {}), quantity };
              setItems(current => {
                const previous = current.find(item => item.productId === next.productId && item.variantId === next.variantId);
                return previous ? current.map(item => item === previous ? { ...item, quantity: Math.min(20, item.quantity + next.quantity) } : item)
                  : [...current, next].slice(0, 20);
              });
              setSelected(null);
            }}>Add to order request</button>
        </div>}
      </DialogContent>}
    </Dialog>
    {(eligible || knownReference) && base && <AfterHoursBuyer slug={slug} base={base} open={requestOpen} onOpenChange={setRequestOpen} items={items} reference={knownReference} onReference={setKnownReference} onLocked={() => setRequestLocked(true)} onUnlocked={() => setRequestLocked(false)} onRemove={item => setItems(current => current.filter(row => row !== item))} />}
  </>;
}
