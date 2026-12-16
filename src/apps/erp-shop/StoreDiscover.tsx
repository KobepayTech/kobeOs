import { useRef } from 'react';
import { ArrowDown, ArrowUp, ImageOff, ShoppingBag } from 'lucide-react';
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

export function StoreDiscover<T extends FeedProduct>({ products, onOpen, onAdd }: {
  products: T[]; onOpen: (product: T) => void; onAdd: (product: T) => void;
}) {
  const feed = useRef<HTMLDivElement>(null);
  const step = (direction: number) => feed.current?.scrollBy({ top: direction * feed.current.clientHeight });
  return <div className="relative mx-auto max-w-xl">
    <div ref={feed} tabIndex={0} role="region" aria-label="Swipe to discover products"
      onKeyDown={e => { if (e.target !== e.currentTarget || !['ArrowDown', 'ArrowUp'].includes(e.key)) return; e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1); }}
      className="h-[78dvh] min-h-80 snap-y snap-mandatory overflow-y-auto overscroll-y-contain rounded-3xl bg-slate-950 text-white outline-offset-2 focus-visible:outline focus-visible:outline-sky-400">
      {products.map((product, index) => <article key={product.id} aria-label={product.name}
        className="relative isolate flex h-full snap-start snap-always items-end overflow-hidden">
        {product.imageUrl
          ? <img src={assetUrl(product.imageUrl)} alt="" loading={index < 2 ? 'eager' : 'lazy'} className="absolute inset-0 -z-20 h-full w-full object-cover" />
          : <div className="absolute inset-0 -z-20 grid place-content-center gap-2 bg-slate-900 text-center text-slate-400"><ImageOff aria-hidden className="mx-auto" />No photo yet</div>}
        <div className="absolute inset-x-0 bottom-0 -z-10 h-3/5 bg-gradient-to-t from-black via-black/80 to-transparent" />
        <div className="w-full p-5 pr-16 sm:p-8 sm:pr-20">
          <p className="text-xs font-semibold text-white/80">{index + 1} / {products.length}{product.category ? ` · ${product.category}` : ''}</p>
          <h2 className="mt-2 text-2xl font-black sm:text-3xl">{product.name}</h2>
          <p className="mt-2 font-semibold">{product.currency || 'TZS'} {Number(product.price).toLocaleString('en-TZ', { maximumFractionDigits: 2 })}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="rounded-full border border-white/60 bg-black/60 px-4 py-2 text-sm font-semibold" onClick={() => onOpen(product)}>View product</button>
            <button type="button" aria-label={product.stock > 0 ? `Add ${product.name} to cart` : undefined}
              className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-bold text-slate-950 disabled:bg-slate-500 disabled:text-white"
              disabled={product.stock <= 0} onClick={() => onAdd(product)}>
              <ShoppingBag aria-hidden size={16} />{product.stock > 0 ? 'Add to cart' : 'Out of stock'}
            </button>
          </div>
        </div>
      </article>)}
    </div>
    {products.length > 1 && <div className="absolute bottom-6 right-3 flex flex-col gap-2">
      <button type="button" aria-label="Previous product" className="grid h-10 w-10 place-items-center rounded-full bg-black/80 text-white" onClick={() => step(-1)}><ArrowUp aria-hidden size={18} /></button>
      <button type="button" aria-label="Next product" className="grid h-10 w-10 place-items-center rounded-full bg-black/80 text-white" onClick={() => step(1)}><ArrowDown aria-hidden size={18} /></button>
    </div>}
  </div>;
}
