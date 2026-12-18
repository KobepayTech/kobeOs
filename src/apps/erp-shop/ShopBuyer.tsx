import { useId, useRef, useState } from 'react';
import { Minus, Plus, ShoppingBag } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { assetUrl } from '@/lib/api';

export type ShopVariant = { id: string; name: string; attributes?: Record<string, string>; price?: number };
export type BuyerProduct = { id: string; name: string; category?: string; stock?: number; currency: string; price: number; imageUrl?: string | null; variants?: ShopVariant[] };
export type Selection = { productId: string; variantId?: string; quantity: number };
const button = 'min-h-10 rounded-full border border-white/40 px-4 text-sm font-semibold disabled:opacity-50';
const limit = 20;
const sameLine = (a: Pick<Selection, 'productId' | 'variantId'>, b: Pick<Selection, 'productId' | 'variantId'>) =>
  a.productId === b.productId && a.variantId === b.variantId;
const maxQuantity = (product: BuyerProduct | undefined, offline = false) => product
  ? offline ? limit : Math.max(0, Math.min(limit, Math.floor(product.stock || 0)))
  : 0;
type Saved = { likes: string[]; bag: Selection[] };
const blank: Saved = { likes: [], bag: [] };

function read(key: string): Saved {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '{}');
    return {
      likes: Array.isArray(parsed.likes) ? parsed.likes.filter((id: unknown) => typeof id === 'string').slice(0, 1000) : [],
      bag: Array.isArray(parsed.bag) ? parsed.bag.filter((item: Selection) => typeof item?.productId === 'string' &&
        (item.variantId === undefined || typeof item.variantId === 'string') && Number.isInteger(item.quantity) && item.quantity >= 1 && item.quantity <= limit)
        .map(({ productId, variantId, quantity }: Selection) => ({ productId, variantId, quantity })).slice(0, 100) : [],
    };
  } catch { return blank; }
}
export function useShopBuyer(slug: string) {
  const key = `kobe-shop-buyer-v1:${encodeURIComponent(slug)}`;
  const [memo, setMemo] = useState(() => ({ key, value: read(key) }));
  const current = useRef(memo);
  const saved = memo.key === key ? memo.value : read(key);
  const update = (mutate: (items: Saved) => Saved) => {
    const value = mutate(current.current.key === key ? current.current.value : read(key));
    current.current = { key, value };
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* keep it in this page */ }
    setMemo({ key, value });
  };
  return {
    ...saved,
    toggleLike: (id: string) => update(old => ({ ...old, likes: old.likes.includes(id) ? old.likes.filter(item => item !== id) : [...old.likes, id] })),
    add: (item: Selection, max: number) => update(old => {
      const matching = old.bag.find(row => sameLine(row, item));
      const previous = matching?.quantity ?? 0;
      const quantity = Math.min(limit, max, previous + item.quantity);
      if (quantity <= previous || (!matching && old.bag.length >= 100)) return old;
      return { ...old, bag: matching ? old.bag.map(row => sameLine(row, item) ? { ...row, quantity } : row) : [...old.bag, { ...item, quantity }] };
    }),
    adjust: (item: Selection, delta: -1 | 1, max: number) => update(old => ({
      ...old,
      bag: old.bag.map(row => sameLine(row, item) && (delta < 0 ? row.quantity > 1 : row.quantity < Math.min(limit, max))
        ? { ...row, quantity: row.quantity + delta } : row),
    })),
    remove: (item: Selection) => update(old => ({ ...old, bag: old.bag.filter(row => !sameLine(row, item)) })),
    removeStandard: (ids: string[]) => update(old => ({ ...old, bag: old.bag.filter(row => row.variantId || !ids.includes(row.productId)) })),
  };
}
function variantLabel(variant: ShopVariant) {
  const attributes = Object.entries(variant.attributes ?? {}).map(([name, value]) => `${name}: ${value}`);
  return [variant.name, ...attributes].filter(Boolean).join(' · ');
}

function QuantityStepper({ label, quantity, max, onStep }: {
  label: string; quantity: number; max: number; onStep: (delta: -1 | 1) => void;
}) {
  const id = useId();
  const control = 'grid h-11 w-11 touch-manipulation select-none place-items-center rounded-lg hover:bg-white/10 focus-visible:outline focus-visible:outline-sky-300 disabled:opacity-35';
  return <div role="group" aria-label={label} className="inline-flex w-fit items-center rounded-xl border border-white/35 bg-slate-950/60 text-white">
    <button type="button" className={control} aria-label="Decrease quantity" aria-controls={id} disabled={quantity <= 1}
      onClick={() => onStep(-1)}><Minus aria-hidden size={18} /></button>
    <output id={id} aria-label="Quantity" className="min-w-8 px-1 text-center text-base font-semibold tabular-nums">{quantity}</output>
    <button type="button" className={control} aria-label="Increase quantity" aria-controls={id} disabled={quantity >= max}
      onClick={() => onStep(1)}><Plus aria-hidden size={18} /></button>
  </div>;
}

export function TopShopCart({ count, onOpen }: { count: number; onOpen: () => void }) {
  return <button type="button" aria-label={`Shopping bag, ${count} items`} onClick={onOpen}
    className="absolute right-[max(.75rem,env(safe-area-inset-right))] top-[calc(.75rem+env(safe-area-inset-top))] z-40 flex h-11 touch-manipulation items-center gap-2 rounded-full border border-white/45 bg-slate-950/95 px-4 text-sm font-semibold text-white">
    <ShoppingBag aria-hidden size={18} /> Cart · {count}
  </button>;
}
export function BuySelection({ product, bag, offline, onClose, onAdd, onLike }: {
  product: BuyerProduct; bag: Selection[]; offline?: boolean; onClose: () => void; onAdd: (selection: Selection, max: number) => void; onLike: () => void;
}) {
  const [variantId, setVariantId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const variants = Array.isArray(product.variants) ? product.variants : undefined;
  const chosen = variants?.find(variant => variant.id === variantId);
  const cap = maxQuantity(product, offline);
  const previous = bag.find(row => sameLine(row, { productId: product.id, variantId: chosen?.id }))?.quantity ?? 0;
  const max = Math.max(0, cap - previous);
  const selectedQuantity = Math.min(quantity, Math.max(1, max));
  const canAdd = !!variants && (!variants.length || !!chosen) && selectedQuantity <= max;
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90dvh] min-w-0 max-w-[calc(100%-2rem)] overflow-x-hidden overflow-y-auto touch-manipulation [overflow-wrap:anywhere] bg-slate-900 text-white sm:max-w-md">
      <DialogTitle className="pr-6">{product.name}</DialogTitle>
      <DialogDescription className="text-slate-300">{offline ? 'Saved listing. Live stock and price may change.' : 'Choose your product options and quantity.'}</DialogDescription>
      {product.imageUrl && <img src={assetUrl(product.imageUrl)} alt={product.name} className="max-h-[35dvh] w-full rounded-xl object-contain" />}
      <p>{offline && <span>Last published price</span>}{offline ? ': ' : ''}{product.currency} {Number(chosen?.price ?? product.price).toLocaleString('en-TZ')}</p>
      {product.category && <p className="text-sm text-slate-300">{product.category}</p>}
      {!variants ? <div><p className="mb-3 text-sm">Product options haven’t been verified. Like it to save it for later.</p><button type="button" className={button} onClick={() => { onLike(); onClose(); }}>Save for later</button></div> : <>
        {variants.length === 0 && <p className="text-sm text-slate-300">No size or colour options are published for this item.</p>}
        {variants.length > 0 && <label>Size / colour or option<select className="mt-1 block w-full min-w-0 max-w-full rounded-lg border border-white/35 bg-slate-950 p-2 text-base" value={variantId} onChange={e => { setVariantId(e.target.value); setQuantity(1); }}>
          <option value="">Choose the exact option</option>
          {variants.map(variant => <option key={variant.id} value={variant.id}>{variantLabel(variant)}</option>)}
        </select></label>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium">Quantity</span>
          <QuantityStepper label="Quantity" quantity={selectedQuantity} max={max}
            onStep={delta => setQuantity(current => Math.max(1, Math.min(max, current + delta)))} />
        </div>
        {max === 0 && (!variants?.length || chosen) && <p className="text-sm text-slate-300">
          {cap > 0 ? 'You already have the maximum quantity in your cart.' : 'This item is out of stock.'}
        </p>}
        <button type="button" className="min-h-11 touch-manipulation rounded-xl bg-white px-4 text-sm font-semibold text-slate-950 disabled:opacity-50"
          disabled={!canAdd} onClick={() => { onAdd({ productId: product.id, quantity: selectedQuantity, ...(chosen ? { variantId: chosen.id } : {}) }, cap); onClose(); }}>Add to cart</button>
      </>}
    </DialogContent>
  </Dialog>;
}

export function SavedShopCart({ products, bag, likes, offline, onAdjust, onRemove, onClose, onCheckout, notice, onStandardCheckout }: {
  products: BuyerProduct[]; bag: Selection[]; likes: string[]; offline?: boolean; onAdjust: (row: Selection, delta: -1 | 1, max: number) => void; onRemove: (row: Selection) => void; onClose: () => void;
  onCheckout?: () => void; onStandardCheckout?: () => void; notice: string;
}) {
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90dvh] min-w-0 max-w-[calc(100%-2rem)] overflow-x-hidden overflow-y-auto touch-manipulation [overflow-wrap:anywhere] bg-slate-900 text-white sm:max-w-md">
      <DialogTitle>Shopping cart</DialogTitle>
      <DialogDescription className="text-slate-300">{notice}</DialogDescription>
      {!bag.length && <p>Your cart is empty.</p>}
      <ul className="space-y-2">{bag.map(row => {
        const product = products.find(p => p.id === row.productId);
        const variant = product?.variants?.find(item => item.id === row.variantId);
        const name = product?.name ?? 'Saved item no longer in this catalogue';
        const label = variant ? variantLabel(variant) : 'Saved option not currently verified';
        const max = row.variantId && !variant ? 0 : maxQuantity(product, offline);
        return <li key={`${row.productId}:${row.variantId ?? ''}`} className="grid min-w-0 gap-2 border-b border-white/15 pb-3">
          <div><span className="font-medium">{row.quantity} × {name}</span>{row.variantId && <small className="block text-slate-300">{label}</small>}</div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <QuantityStepper label={`Quantity for ${name}${row.variantId ? ` · ${label}` : ''}`} quantity={row.quantity} max={max}
              onStep={delta => onAdjust(row, delta, max)} />
            <button type="button" className="min-h-11 shrink-0 touch-manipulation px-2 text-sm text-slate-300 underline" onClick={() => onRemove(row)}>Remove</button>
          </div>
        </li>;
      })}</ul>
      {onCheckout && <button type="button" className={button} onClick={onCheckout}>Checkout</button>}
      {onStandardCheckout && <button type="button" className={button} onClick={onStandardCheckout}>Open current checkout</button>}
      {likes.length > 0 && <div><h3 className="font-semibold">Liked items</h3><ul className="text-sm text-slate-300">{products.filter(p => likes.includes(p.id)).map(product => <li key={product.id}>{product.name}</li>)}</ul></div>}
    </DialogContent>
  </Dialog>;
}
