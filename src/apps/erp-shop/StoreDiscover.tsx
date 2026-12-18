import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ImageOff, Heart, Layers3 } from 'lucide-react';
import { assetUrl } from '@/lib/api';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

export type ShopMode = 'feed' | 'grid';
export const readShopMode = (search: string): ShopMode =>
  new URLSearchParams(search).get('view') === 'grid' ? 'grid' : 'feed';

export function ShopModePicker({ mode, onChange }: { mode: ShopMode; onChange: (mode: ShopMode) => void }) {
  return <div role="group" aria-label="Shop view" className="mx-auto flex min-w-0 w-fit max-w-full flex-wrap items-center justify-center gap-0.5 rounded-full border border-slate-400/40 bg-slate-950 p-1 text-sm font-semibold text-white">
    {(['feed', 'grid'] as const).map(option => <button key={option} type="button" aria-pressed={mode === option}
      className="min-h-10 rounded-full px-3 sm:px-5 aria-pressed:bg-white aria-pressed:text-slate-950 focus-visible:ring-2 focus-visible:ring-sky-300"
      onClick={() => onChange(option)}>{option === 'feed' ? 'Discover' : 'Grid'}</button>)}
  </div>;
}

type FeedProduct = { id: string; name: string; category?: string; price: number; currency: string; stock: number; imageUrl?: string | null };

export function StoreDiscover<T extends FeedProduct>({ products, onOpen, onBuy, onAdd, onLike, likes, header, footer, emptyText, live, compact }: {
  products: T[]; onOpen?: (product: T) => void; onBuy?: (product: T) => void; onAdd?: (product: T) => void; onLike?: (product: T) => void; likes?: string[]; header?: React.ReactNode; compact?: boolean; footer: React.ReactNode; emptyText: string; live?: React.ReactNode;
}) {
  const feed = useRef<HTMLDivElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const [category, setCategory] = useState('');
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  useEffect(() => {
    const footer = controls.current;
    const root = shell.current;
    if (!root || !footer) return;
    const measure = () => root.style.setProperty('--shop-controls-height', `${footer.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(footer);
    return () => observer.disconnect();
  }, []);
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
  return <div ref={shell} className="fixed inset-x-0 top-0 z-30 h-dvh min-w-0 overflow-hidden bg-slate-950">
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
      className="h-full [touch-action:pan-y_pinch-zoom] snap-y snap-mandatory overflow-x-hidden overflow-y-auto overscroll-y-contain bg-slate-950 text-white [scrollbar-width:none] focus-visible:outline focus-visible:outline-sky-400">
      {visible.length === 0 && <p className="grid h-full place-items-center px-6 text-center text-slate-300">{emptyText}</p>}
      {visible.map((product, index) => <article key={product.id} aria-label={product.name}
        className="relative isolate flex h-full snap-start snap-always items-end overflow-hidden">
        {product.imageUrl
          ? <img src={assetUrl(product.imageUrl)} alt="" loading={index < 2 ? 'eager' : 'lazy'} className="absolute inset-0 -z-20 h-full w-full object-contain" />
          : <div className="absolute inset-0 -z-20 grid place-content-center gap-2 bg-slate-900 text-center text-slate-400"><ImageOff aria-hidden className="mx-auto" />No photo yet</div>}
        <div className="absolute inset-x-0 bottom-0 -z-10 h-1/2 bg-gradient-to-t from-black via-black/80 to-transparent" />
        <div data-product-caption className={`mx-auto w-full min-w-0 max-w-5xl pl-[max(1rem,env(safe-area-inset-left))] pr-[calc(max(.75rem,env(safe-area-inset-right))+4.5rem)] sm:pl-12 sm:pr-28 [overflow-wrap:anywhere] ${onBuy ? 'pb-[calc(var(--shop-controls-height,5rem)+.85rem)]' : compact ? 'pb-[calc(7.5rem+env(safe-area-inset-bottom))]' : 'pb-[calc(12rem+env(safe-area-inset-bottom))]'}`}>
          {(product.category || !onBuy) && <p className="text-xs font-semibold text-white/85">{onBuy ? product.category : `${index + 1} / ${visible.length}${product.category ? ` · ${product.category}` : ''}`}</p>}
          <h2 className="mt-1 text-[clamp(1.125rem,4.9vw,1.75rem)] font-bold leading-tight">{product.name}</h2>
          <p className="mt-1 text-sm font-semibold sm:text-base">{product.currency || 'TZS'} {Number(product.price).toLocaleString('en-TZ', { maximumFractionDigits: 2 })}</p>
        </div>
        {!onBuy && <div className="absolute left-[max(1rem,calc((100%-65rem)/2))] bottom-[calc(4.5rem+env(safe-area-inset-bottom))] flex gap-2">
          {onOpen && <button type="button" onClick={() => onOpen(product)} className="rounded-full border border-white bg-black/70 px-4 py-2 text-sm">View product</button>}
          {onAdd && <button type="button" aria-label={product.stock > 0 ? `Add ${product.name} to cart` : undefined} disabled={product.stock <= 0}
            className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-slate-950 disabled:bg-slate-400" onClick={() => onAdd(product)}>
            {product.stock > 0 ? 'Add to cart' : 'Out of stock'}
          </button>}
        </div>}
        {onBuy && <div aria-label="Product actions" className="absolute bottom-[calc(var(--shop-controls-height,5rem)+1rem)] right-[max(.75rem,env(safe-area-inset-right))] flex flex-col items-center gap-2 sm:right-8">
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
    {visible.length > 1 && <div className={`absolute right-[max(.75rem,env(safe-area-inset-right))] flex-col gap-2 sm:right-8 ${onBuy ? 'top-[calc(env(safe-area-inset-top)+4.5rem)] !hidden lg:!flex' : compact ? 'flex bottom-[calc(7rem+env(safe-area-inset-bottom))]' : 'flex bottom-[calc(13rem+env(safe-area-inset-bottom))]'}`}>
      <button type="button" aria-label="Previous product" className="grid h-10 w-10 place-items-center rounded-full bg-black/80 text-white" onClick={() => step(-1)}><ArrowUp aria-hidden size={18} /></button>
      <button type="button" aria-label="Next product" className="grid h-10 w-10 place-items-center rounded-full bg-black/80 text-white" onClick={() => step(1)}><ArrowDown aria-hidden size={18} /></button>
    </div>}
    {header}
    <div ref={controls} data-discover-bottom className="touch-manipulation absolute inset-x-0 bottom-0 grid min-w-0 justify-items-stretch gap-1.5 bg-slate-950/95 pl-[max(.6rem,env(safe-area-inset-left))] pr-[max(.6rem,env(safe-area-inset-right))] pt-2 pb-[calc(.5rem+env(safe-area-inset-bottom))] text-white backdrop-blur">
      {live && <div className="mx-auto w-full min-w-0 max-w-xl empty:hidden">{live}</div>}
      <div className="mx-auto flex w-full min-w-0 max-w-xl flex-wrap items-center justify-center gap-1.5">
        {footer}
        {categories.length > 1 && <Dialog open={categoriesOpen} onOpenChange={setCategoriesOpen}>
          <DialogTrigger asChild><button type="button" className="flex min-h-10 items-center gap-1 rounded-full px-2.5 text-sm font-semibold hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white">
            <Layers3 aria-hidden size={16} /> Categories
          </button></DialogTrigger>
          <DialogContent className="max-h-[min(85dvh,34rem)] touch-manipulation min-w-0 overflow-x-hidden overflow-y-auto bg-slate-900 text-white sm:max-w-md">
            <DialogTitle>Categories</DialogTitle>
            <DialogDescription className="text-slate-300">Choose a category, or swipe sideways in Discover.</DialogDescription>
            <ul className="min-w-0 space-y-1.5">
              {categories.map(value => <li key={value || 'all'}><button type="button" aria-pressed={value === active}
                className="w-full rounded-xl border border-white/20 px-3 py-2.5 text-left text-sm font-medium [overflow-wrap:anywhere] aria-pressed:border-sky-300 aria-pressed:bg-sky-900"
                onClick={() => { setCategory(value); setCategoriesOpen(false); }}>{value || 'All categories'}</button></li>)}
            </ul>
          </DialogContent>
        </Dialog>}
      </div>
    </div>
  </div>;
}
