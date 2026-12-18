import { useState } from 'react';
import { ShoppingBag } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { assetUrl } from '@/lib/api';

export type ShopVariant = { id: string; name: string; attributes?: Record<string, string>; price?: number };
export type BuyerProduct = { id: string; name: string; category?: string; stock?: number; currency: string; price: number; imageUrl?: string | null; variants?: ShopVariant[] };
export type Selection = { productId: string; variantId?: string; quantity: number };
const button = 'min-h-10 rounded-full border border-white/40 px-4 text-sm font-semibold disabled:opacity-50';
const limit = 20;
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
  const saved = memo.key === key ? memo.value : read(key);
  const update = (mutate: (items: Saved) => Saved) => {
    const value = mutate(memo.key === key ? memo.value : read(key));
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* keep it in this page */ }
    setMemo({ key, value });
  };
  return {
    ...saved,
    toggleLike: (id: string) => update(old => ({ ...old, likes: old.likes.includes(id) ? old.likes.filter(item => item !== id) : [...old.likes, id] })),
    add: (item: Selection) => update(old => {
      const matching = old.bag.find(row => row.productId === item.productId && row.variantId === item.variantId);
      return { ...old, bag: matching ? old.bag.map(row => row === matching ? { ...row, quantity: Math.min(limit, row.quantity + item.quantity) } : row) : [...old.bag, item] };
    }),
    remove: (item: Selection) => update(old => ({ ...old, bag: old.bag.filter(row => row.productId !== item.productId || row.variantId !== item.variantId) })),
    removeStandard: (ids: string[]) => update(old => ({ ...old, bag: old.bag.filter(row => row.variantId || !ids.includes(row.productId)) })),
  };
}
function variantLabel(variant: ShopVariant) {
  const attributes = Object.entries(variant.attributes ?? {}).map(([name, value]) => `${name}: ${value}`);
  return [variant.name, ...attributes].filter(Boolean).join(' · ');
}

export function TopShopCart({ count, onOpen }: { count: number; onOpen: () => void }) {
  return <button type="button" aria-label={`Shopping bag, ${count} items`} onClick={onOpen}
    className="absolute right-[max(.75rem,env(safe-area-inset-right))] top-[calc(.75rem+env(safe-area-inset-top))] z-40 flex h-11 items-center gap-2 rounded-full border border-white/45 bg-slate-950/95 px-4 text-sm font-semibold text-white">
    <ShoppingBag aria-hidden size={18} /> Cart · {count}
  </button>;
}
export function BuySelection({ product, offline, onClose, onAdd, onLike }: {
  product: BuyerProduct; offline?: boolean; onClose: () => void; onAdd: (selection: Selection) => void; onLike: () => void;
}) {
  const [variantId, setVariantId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const variants = Array.isArray(product.variants) ? product.variants : undefined;
  const chosen = variants?.find(variant => variant.id === variantId);
  const max = offline ? limit : Math.max(0, Math.min(limit, product.stock ?? 0));
  const canAdd = !!variants && (!variants.length || !!chosen) && Number.isInteger(quantity) && quantity >= 1 && quantity <= max;
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90dvh] min-w-0 max-w-[calc(100%-2rem)] overflow-x-hidden overflow-y-auto [overflow-wrap:anywhere] bg-slate-900 text-white sm:max-w-md">
      <DialogTitle className="pr-6">{product.name}</DialogTitle>
      <DialogDescription className="text-slate-300">{offline ? 'Saved listing. Live stock and price may change.' : 'Choose your product options and quantity.'}</DialogDescription>
      {product.imageUrl && <img src={assetUrl(product.imageUrl)} alt={product.name} className="max-h-[35dvh] w-full rounded-xl object-contain" />}
      <p>{offline && <span>Last published price</span>}{offline ? ': ' : ''}{product.currency} {Number(chosen?.price ?? product.price).toLocaleString('en-TZ')}</p>
      {product.category && <p className="text-sm text-slate-300">{product.category}</p>}
      {!variants ? <div><p className="mb-3 text-sm">Product options haven’t been verified. Like it to save it for later.</p><button type="button" className={button} onClick={() => { onLike(); onClose(); }}>Save for later</button></div> : <>
        {variants.length === 0 && <p className="text-sm text-slate-300">No size or colour options are published for this item.</p>}
        {variants.length > 0 && <label>Size / colour or option<select className="mt-1 block w-full min-w-0 max-w-full rounded-lg border border-white/35 bg-slate-950 p-2" value={variantId} onChange={e => setVariantId(e.target.value)}>
          <option value="">Choose the exact option</option>
          {variants.map(variant => <option key={variant.id} value={variant.id}>{variantLabel(variant)}</option>)}
        </select></label>}
        <label>Quantity <input type="number" className="ml-2 w-24 rounded-lg border border-white/35 bg-slate-950 p-2" min={1} max={Math.max(1, max)} value={quantity} onChange={e => setQuantity(Number(e.target.value))} /></label>
        <button type="button" className={button} disabled={!canAdd} onClick={() => { onAdd({ productId: product.id, quantity, ...(chosen ? { variantId: chosen.id } : {}) }); onClose(); }}>Add to cart</button>
      </>}
    </DialogContent>
  </Dialog>;
}

export function SavedShopCart({ products, bag, likes, onRemove, onClose, onCheckout, notice, onStandardCheckout }: {
  products: BuyerProduct[]; bag: Selection[]; likes: string[]; onRemove: (row: Selection) => void; onClose: () => void;
  onCheckout?: () => void; onStandardCheckout?: () => void; notice: string;
}) {
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90dvh] min-w-0 max-w-[calc(100%-2rem)] overflow-x-hidden overflow-y-auto [overflow-wrap:anywhere] bg-slate-900 text-white sm:max-w-md">
      <DialogTitle>Shopping cart</DialogTitle>
      <DialogDescription className="text-slate-300">{notice}</DialogDescription>
      {!bag.length && <p>Your cart is empty.</p>}
      <ul className="space-y-2">{bag.map(row => {
        const product = products.find(p => p.id === row.productId);
        const variant = product?.variants?.find(item => item.id === row.variantId);
        return <li key={`${row.productId}:${row.variantId ?? ''}`} className="flex items-start justify-between gap-3 border-b border-white/15 pb-2">
          <span className="min-w-0">{row.quantity} × {product?.name ?? 'Saved item no longer in this catalogue'}{row.variantId && <small className="block text-slate-300">{variant ? variantLabel(variant) : 'Saved option not currently verified'}</small>}</span>
          <button type="button" className="shrink-0 underline" onClick={() => onRemove(row)}>Remove</button>
        </li>;
      })}</ul>
      {onCheckout && <button type="button" className={button} onClick={onCheckout}>Checkout</button>}
      {onStandardCheckout && <button type="button" className={button} onClick={onStandardCheckout}>Open current checkout</button>}
      {likes.length > 0 && <div><h3 className="font-semibold">Liked items</h3><ul className="text-sm text-slate-300">{products.filter(p => likes.includes(p.id)).map(product => <li key={product.id}>{product.name}</li>)}</ul></div>}
    </DialogContent>
  </Dialog>;
}
