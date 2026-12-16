import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ImageOff, Heart } from 'lucide-react';
import { assetUrl } from '@/lib/api';

export type ShopMode = 'feed' | 'grid';
export const readShopMode = (search: string): ShopMode =>
  new URLSearchParams(search).get('view') === 'grid' ? 'grid' : 'feed';

export function ShopModePicker({ mode, onChange }: { mode: ShopMode; onChange: (mode: ShopMode) => void }) {
  return <div role="group" aria-label="Shop view" className="mx-auto flex w-fit items-center gap-1 rounded-full border border-slate-400/40 bg-slate-950 p-1 text-sm font-semibold text-white">
    {(['feed', 'grid'] as const).map(option => <button key={option} type="button" aria-pressed={mode === option}
      className="min-h-10 rounded-full px-5 aria-pressed:bg-white aria-pressed:text-slate-950 focus-visible:ring-2 focus-visible:ring-sky-300"
      onClick={() => onChange(option)}>{option === 'feed' ? 'Discover' : 'Grid'}</button>)}
  </div>;
}

type FeedProduct = { id: string; name: string; category?: string; price: number; currency: string; stock: number; imageUrl?: string | null };

export function StoreDiscover<T extends FeedProduct>({ products, onOpen, onBuy, onAdd, onLike, likes, header, footer, emptyText, live, compact }: {
  products: T[]; onOpen?: (product: T) => void; onBuy?: (product: T) => void; onAdd?: (product: T) => void; onLike?: (product: T) => void; likes?: string[]; header?: React.ReactNode; compact?: boolean; footer: React.ReactNode; emptyText: string; live?: React.ReactNode;
}) {
  const feed = useRef<HTMLDivElement>(null);
  const [category, setCategory] = useState('');
  const categories = onBuy ? ['', ...new Set(products.map(product => product.category?.trim()).filter((value): value is string => !!value))] : [''];
  const active = categories.includes(category) ? category : '';
  const visible = active ? products.filter(product => product.category?.trim() === active) : products;
  const origin = useRef<{ x: number; y: number } | null>(null);
  const changeCategory = (offset: number) => {
    const next = categories[categories.indexOf(active) + offset];
    if (next !== undefined) setCategory(next);
  };
  useEffect(() => { if (feed.current) feed.current.scrollTop = 0; }, [active]);
  const step = (direction: number) => feed.current?.scrollBy({ top: direction * feed.current.clientHeight });
  return <div className="fixed inset-x-0 top-0 z-30 h-dvh overflow-hidden bg-slate-950">
    <div ref={feed} tabIndex={0} role="region" aria-label="Swipe to discover products"
      onKeyDown={e => {
        if (e.target !== e.currentTarget) return;
        if (['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1); }
        if (['ArrowLeft', 'ArrowRight'].includes(e.key)) { e.preventDefault(); changeCategory(e.key === 'ArrowRight' ? 1 : -1); }
      }}
      onTouchStart={e => {
        origin.current = e.touches.length === 1 && !(e.target as HTMLElement).closest('button, a, input, select')
          ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
      }}
      onTouchCancel={() => { origin.current = null; }}
      onTouchEnd={e => {
        const start = origin.current; origin.current = null;
        const touch = e.changedTouches[0];
        if (!start || !touch) return;
        const x = touch.clientX - start.x;
        const y = touch.clientY - start.y;
        if (Math.abs(x) > 55 && Math.abs(x) > Math.abs(y) * 1.5) changeCategory(x < 0 ? 1 : -1);
      }}
      className="h-full touch-pan-y snap-y snap-mandatory overflow-y-auto overscroll-y-contain bg-slate-950 text-white [scrollbar-width:none] focus-visible:outline focus-visible:outline-sky-400">
      {visible.length === 0 && <p className="grid h-full place-items-center text-slate-300">{emptyText}</p>}
      {visible.map((product, index) => <article key={product.id} aria-label={product.name}
        className="relative isolate flex h-full snap-start snap-always items-end overflow-hidden">
        {product.imageUrl
          ? <img src={assetUrl(product.imageUrl)} alt="" loading={index < 2 ? 'eager' : 'lazy'} className="absolute inset-0 -z-20 h-full w-full object-contain" />
          : <div className="absolute inset-0 -z-20 grid place-content-center gap-2 bg-slate-900 text-center text-slate-400"><ImageOff aria-hidden className="mx-auto" />No photo yet</div>}
        <div className="absolute inset-x-0 bottom-0 -z-10 h-1/2 bg-gradient-to-t from-black via-black/80 to-transparent" />
        <div className={`mx-auto w-full max-w-5xl px-4 pr-14 sm:px-12 sm:pr-20 ${compact ? 'pb-[calc(7.5rem+env(safe-area-inset-bottom))]' : 'pb-[calc(12rem+env(safe-area-inset-bottom))]'}`}>
          <p className="text-xs font-semibold text-white/80">{index + 1} / {visible.length}{product.category ? ` · ${product.category}` : ''}</p>
          <h2 className="mt-2 text-2xl font-black sm:text-3xl">{product.name}</h2>
          <p className="mt-2 font-semibold">{product.currency || 'TZS'} {Number(product.price).toLocaleString('en-TZ', { maximumFractionDigits: 2 })}</p>
        </div>
        {!onBuy && <div className="absolute left-[max(1rem,calc((100%-65rem)/2))] bottom-[calc(4.5rem+env(safe-area-inset-bottom))] flex gap-2">
          {onOpen && <button type="button" onClick={() => onOpen(product)} className="rounded-full border border-white bg-black/70 px-4 py-2 text-sm">View product</button>}
          {onAdd && <button type="button" aria-label={product.stock > 0 ? `Add ${product.name} to cart` : undefined} disabled={product.stock <= 0}
            className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-slate-950 disabled:bg-slate-400" onClick={() => onAdd(product)}>
            {product.stock > 0 ? 'Add to cart' : 'Out of stock'}
          </button>}
        </div>}
        {onBuy && <div aria-label="Product actions" className="absolute right-3 top-1/2 flex -translate-y-1/2 flex-col items-end gap-3 sm:right-8">
          {onLike && <button type="button" aria-label={`Like ${product.name}`} aria-pressed={likes?.includes(product.id) ?? false}
            className="grid h-11 w-11 place-items-center rounded-full border border-white/70 bg-slate-950/90 text-white aria-pressed:bg-rose-700"
            onClick={() => onLike(product)}><Heart aria-hidden size={20} /></button>}
          {onBuy && <button type="button" aria-label={`Buy ${product.name}`}
            className="min-h-11 min-w-14 rounded-full border border-red-300/50 bg-[#b91c1c] px-4 py-2 text-sm font-bold text-white hover:bg-red-800 focus-visible:ring-2 focus-visible:ring-white"
            onClick={() => onBuy(product)}>Buy</button>}
          {onOpen && <button type="button" className="rounded-full border border-white/60 bg-black/60 px-4 py-2 text-sm font-semibold" onClick={() => onOpen(product)}>View product</button>}
        </div>}
      </article>)}
    </div>
    {visible.length > 1 && <div className={`absolute right-2 flex flex-col gap-2 sm:right-5 ${compact ? 'bottom-[calc(7rem+env(safe-area-inset-bottom))]' : 'bottom-[calc(13rem+env(safe-area-inset-bottom))]'}`}>
      <button type="button" aria-label="Previous product" className="grid h-10 w-10 place-items-center rounded-full bg-black/80 text-white" onClick={() => step(-1)}><ArrowUp aria-hidden size={18} /></button>
      <button type="button" aria-label="Next product" className="grid h-10 w-10 place-items-center rounded-full bg-black/80 text-white" onClick={() => step(1)}><ArrowDown aria-hidden size={18} /></button>
    </div>}
    <div className="pointer-events-none absolute inset-x-2 bottom-[calc(7rem+env(safe-area-inset-bottom))] mx-auto max-w-xl [&>*]:pointer-events-auto">
      {live}
    </div>
    {header}
    <div data-discover-bottom className="absolute inset-x-0 bottom-0 flex flex-col items-center justify-center gap-1 bg-slate-950/90 px-3 pt-2 pb-[calc(.65rem+env(safe-area-inset-bottom))] text-white backdrop-blur">
      {categories.length > 1 && <label className="flex items-center gap-2 text-xs">Category
        <select className="min-h-8 rounded-lg border border-white/40 bg-slate-950 px-2" value={active} onChange={e => setCategory(e.target.value)}>
          {categories.map(value => <option key={value || 'all'} value={value}>{value || 'All categories'}</option>)}
        </select>
      </label>}
      {footer}
    </div>
  </div>;
}
