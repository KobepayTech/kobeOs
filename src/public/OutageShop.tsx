import { JohsportPhotos } from '@/apps/erp-shop/JohsportPhotos';
import { BuySelection, SavedShopCart, TopShopCart, useShopBuyer, type ShopVariant } from '@/apps/erp-shop/ShopBuyer';
import { visiblePublicShopProducts } from '@/apps/erp-shop/catalogue-visibility';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ImageOff, Search } from 'lucide-react';
import { readShopMode, StoreDiscover, type ShopMode } from '@/apps/erp-shop/StoreDiscover';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

type SavedProduct = { id: string; name: string; price: number; currency: string; category: string; imageUrl?: string; variants?: ShopVariant[] };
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
  const buyer = useShopBuyer(slug);
  const [cartOpen, setCartOpen] = useState(false);
  const [selected, setSelected] = useState<SavedProduct | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setSnapshot(null);
    fetch(`/api/public-shop-snapshot/${encodeURIComponent(slug)}`, { cache: 'no-store', signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then((result: Snapshot | null) => {
        if (!controller.signal.aborted && result?.slug === slug && Array.isArray(result.products) && Number.isFinite(result.publishedAt)) setSnapshot({ ...result, products: visiblePublicShopProducts(slug, result.products) });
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

  const empty = query.trim() ? 'No saved products match your search.' : 'No saved products available to browse.';
  const footer = <div className="grid w-full min-w-0 max-w-xl justify-items-center gap-2 px-1 text-center text-xs sm:text-sm">
    <div className="min-w-0 [overflow-wrap:anywhere]"><strong>{snapshot.name} · Browse only</strong>
      <span className="sr-only"> Live checkout is temporarily unavailable. Stock and prices are not live.</span>
      <button type="button" aria-label="Check if checkout is back" className="ml-2 min-h-8 underline" onClick={() => window.location.reload()}>Retry</button>
    </div>
    {query.trim() && <button type="button" className="underline" onClick={() => setQuery('')}>Clear search ({products.length} results)</button>}
    <div role="group" aria-label="Browse options" className="flex flex-wrap justify-center gap-2">
      <button type="button" className={button} aria-pressed={mode === 'feed'} onClick={() => changeMode('feed')}>Discover</button>
      <button type="button" className={button} aria-pressed={mode === 'grid'} onClick={() => changeMode('grid')}>Grid</button>
      <button type="button" className={button} onClick={() => setSearchOpen(true)}><Search aria-hidden className="mr-1 inline-block h-4 w-4" />Search</button>
    </div>
  </div>;
  const pilot = slug === 'johsport';
  const shopControls = pilot && <><JohsportPhotos overlay /><TopShopCart count={buyer.bag.reduce((n, item) => n + item.quantity, 0)} onOpen={() => setCartOpen(true)} /></>;
  return <>
    {mode === 'feed' ? (
      <StoreDiscover key={query} products={products} emptyText={empty} onBuy={pilot ? setSelected : undefined} onOpen={pilot ? undefined : setSelected} onLike={pilot ? product => buyer.toggleLike(product.id) : undefined} likes={buyer.likes} header={shopControls} footer={footer} />
    ) : (
      <div className="fixed inset-x-0 top-0 z-30 h-dvh overflow-hidden bg-slate-950 text-white">
        {shopControls}
        <section aria-label="Saved product grid" className="h-full overflow-y-auto px-3 pt-16 pb-[calc(13rem+env(safe-area-inset-bottom))] sm:px-6">
          {products.length ? <div className="mx-auto grid max-w-6xl grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
            {products.map(product => <button type="button" key={product.id} onClick={() => setSelected(product)}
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
              className="mt-1 h-11 w-full rounded-lg border border-white/40 bg-slate-950 px-3 text-base" />
          </label>
          <button type="submit" className={button}>Show {products.length} results</button>
        </form>
      </DialogContent>
    </Dialog>
    {selected && pilot && <BuySelection key={selected.id} product={selected} bag={buyer.bag} offline onClose={() => setSelected(null)}
      onAdd={buyer.add} onLike={() => { if (!buyer.likes.includes(selected.id)) buyer.toggleLike(selected.id); }} />}
    {selected && !pilot && <Dialog open onOpenChange={open => { if (!open) setSelected(null); }}>
      <DialogContent className="max-w-[calc(100%-2rem)] bg-slate-900 text-white sm:max-w-md">
        <DialogTitle>{selected.name}</DialogTitle><DialogDescription>Saved product details · not available to order right now</DialogDescription>
        {selected.imageUrl && <img className="max-h-[42dvh] w-full rounded-xl object-contain" src={selected.imageUrl} alt={selected.name} />}
        <p>Last published price: {priceLabel(selected)}</p>{selected.category && <p>{selected.category}</p>}
      </DialogContent>
    </Dialog>}
    {cartOpen && pilot && <SavedShopCart products={snapshot.products} bag={buyer.bag} likes={buyer.likes} onAdjust={buyer.adjust} onRemove={buyer.remove} offline
      notice="This cart is saved on this device. Checkout is unavailable until the shop can confirm your selection. No order was sent."
      onClose={() => setCartOpen(false)} />}
  </>;
}
