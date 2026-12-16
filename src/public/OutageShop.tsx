import { useEffect, useState, type ReactNode } from 'react';
import { StoreDiscover } from '@/apps/erp-shop/StoreDiscover';

interface Snapshot {
  slug: string;
  name: string;
  publishedAt: number;
  products: { id: string; name: string; price: number; currency: string; category: string; imageUrl?: string }[];
}

/** Render a publication from the public edge, never the device/browser cache. */
export function OutageShop({ slug, fallback }: { slug: string; fallback: ReactNode }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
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

  if (!snapshot || snapshot.slug !== slug) return fallback;
  return <StoreDiscover products={snapshot.products.map(product => ({ ...product, stock: 0 }))}
    emptyText="No products in the last published catalogue."
    footer={<div className="grid w-full max-w-xl gap-2 text-center text-xs sm:text-sm">
      <div><strong>{snapshot.name} · Browse only</strong><br />Live checkout is temporarily unavailable. Prices shown are from the last publication; stock is unconfirmed.</div>
      <button type="button" className="mx-auto min-h-9 rounded-full border border-white/40 px-4 font-semibold" onClick={() => window.location.reload()}>Check if checkout is back</button>
    </div>} />;
}
