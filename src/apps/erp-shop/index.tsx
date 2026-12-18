import { JohsportPhotos } from './JohsportPhotos';
import { useRef } from 'react';
import { BuySelection, SavedShopCart, TopShopCart, useShopBuyer, type ShopVariant } from './ShopBuyer';
import { visiblePublicShopProducts } from './catalogue-visibility';
import { OutageShop } from '@/public/OutageShop';
import { readShopMode, ShopModePicker, StoreDiscover, type ShopMode } from './StoreDiscover';
import { socialPaymentMessage, type SocialCheckoutPayment } from '../../public/social-checkout-payment';
import { ApiError, assetUrl } from '@/lib/api';
import { useState, useMemo, useEffect } from 'react';
import {
  ShoppingBag, Search, Plus, Minus, Trash2, Package,
  ShoppingCart, CreditCard, CheckCircle2,
  Smartphone, Building2, Banknote, Loader2, AlertCircle, Pencil,
  Gift,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { api } from '@/lib/api';
import HandwrittenQuantityOverlay from '@/components/handwriting/HandwrittenQuantityOverlay';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Card, CardContent } from '@/components/ui/card';
import { type StorefrontView } from './StorefrontNav';
import {
  BnplPage,
  BrandsPage,
  CollectionPage,
  LoyaltyPage,
  TrackOrderPage,
  WishlistPage,
} from './StorefrontPages';
import { JerseyShopChrome, JerseyProductCard, type JerseyConfig } from './JerseyShopLayout';
import { ModernStorefront, ModernProductCard } from './ModernStorefront';
import SimpleSite from './SimpleSite';
import LiveShoppingBanner from './LiveShoppingBanner';

/* ------------------------------------------------------------------ */
/*  TYPES                                                               */
/* ------------------------------------------------------------------ */

interface StoreSettings {
  storeName: string;
  tagline: string;
  logoUrl: string;
  bannerHeadline: string;
  bannerSubtext: string;
  bannerCta: string;
  bannerBg: string;
  bannerHeight: string;
  bannerVisible: boolean;
  /** Jersey-editor config (top promo, hero, trust strip, footer). */
  jerseyConfig?: JerseyConfig;
  primaryColor: string;
  accentColor: string;
  bgStyle: string;
  cardStyle: string;
  gridColumns: number;
  showStock: boolean;
  showCategoryBadge: boolean;
  showQuickAdd: boolean;
  productsPerPage: number;
  showSearch: boolean;
  showCategoryNav: boolean;
  showCartIcon: boolean;
  footerText: string;
  headingSize: string;
  /** 'generic'/'jerseys' = shop; 'site' = simple one-page website. */
  template?: 'generic' | 'jerseys' | 'site';
  /** Simple-website content (template='site'). */
  siteConfig?: SiteConfig;
}

export interface SiteConfig {
  heroImageUrl?: string;
  about?: string;
  services?: Array<{ title: string; desc?: string; icon?: string }>;
  amenities?: string[];
  hours?: Array<{ day: string; open: string }>;
  phone?: string;
  whatsapp?: string;
  email?: string;
  address?: string;
  mapQuery?: string;
  socials?: { facebook?: string; instagram?: string; tiktok?: string; x?: string };
  ctaLabel?: string;
  ctaHref?: string;
  cargoTracking?: boolean;
}

interface Product {
  id: string;
  name: string;
  sku: string;
  price: number;
  stock: number;
  category: string;
  imageUrl?: string | null;
  currency: string;
  variants?: ShopVariant[];
}

interface CartItem {
  product: Product;
  quantity: number;
}

interface CheckoutForm {
  name: string;
  phone: string;
  address: string;
  paymentMethod: 'cod' | 'mobile' | 'bank' | 'bnpl';
}

interface BnplEligibility {
  eligible: boolean;
  availableCredit: number;
  creditLimit: number;
  currency: string;
  reason?: 'no_profile' | 'inactive' | 'no_phone';
}

interface LiveReservationCheckout {
  payment?: SocialCheckoutPayment | null;
  token: string;
  status: string;
  expired: boolean;
  reservedUntil: string | null;
  qty: number;
  unitPrice: number;
  currency: string;
  sessionTitle: string;
  sessionId: string;
  platform: string;
  reservationCode: string;
  product: { id: string; sku: string; name: string; imageUrl: string | null } | null;
}

interface LiveReservationStart {
  checkoutToken: string;
  reservationCode: string;
  storefrontPath: string;
}

export interface StoreCustomerProfile {
  id: string;
  name: string;
  phone: string;
  address?: string;
  loyaltyCode: string;
  points: number;
  visits: number;
  purchaseCount: number;
  freeJerseyCredits: number;
  couponCode?: string | null;
  joinedAt?: string;
}

interface TrackedOrder {
  orderNumber: string;
  status: string;
  total: string | number;
  currency: string;
  paymentMethod: string;
  paymentState?: SocialCheckoutPayment['paymentState'] | null;
  customerName?: string | null;
  placedAt: string;
  items: Array<{ productName: string; quantity: number; unitPrice: string | number; lineTotal: string | number }>;
  pickTicket: { ticketNumber: string; status: string } | null;
}

/* ------------------------------------------------------------------ */
/*  HELPERS                                                             */
/* ------------------------------------------------------------------ */

// Same-origin '/api' in production: the store at {slug}.kobeapptz.com calls its
// OWN backend through the same tunnel (no cross-origin, no CORS). Previously
// this hit https://api.kobeapptz.com which failed cross-origin ("failed to
// fetch"). Override with VITE_API_BASE for a central/split deployment.
const API =
  (import.meta.env.VITE_API_BASE as string | undefined) ??
  (import.meta.env.DEV ? 'http://localhost:3000/api' : '/api');

function formatPrice(price: number, currency = 'TZS'): string {
  return `${currency} ${Number(price).toLocaleString('en-US')}`;
}

function getStockColor(stock: number): string {
  if (stock <= 3) return 'bg-red-500';
  if (stock <= 10) return 'bg-yellow-500';
  return 'bg-emerald-500';
}

function getStockLabel(stock: number): string {
  if (stock <= 3) return 'Low Stock';
  if (stock <= 10) return 'Limited';
  return 'In Stock';
}

function generateOrderNumber(): string {
  return 'KOBE-' + Math.random().toString(36).substring(2, 8).toUpperCase();
}

const CATEGORY_GRADIENTS: Record<string, string> = {
  Electronics: 'from-blue-600 to-indigo-700',
  Clothing: 'from-emerald-600 to-green-700',
  Food: 'from-amber-600 to-yellow-700',
  Household: 'from-rose-600 to-pink-700',
  Beauty: 'from-pink-400 to-rose-500',
};
function productGradient(category: string): string {
  return CATEGORY_GRADIENTS[category] ?? 'from-slate-600 to-slate-700';
}

const CATEGORY_ALIASES: Record<string, string[]> = {
  'clubjerseys': ['club', 'clubs', 'clubjersey', 'clubjerseys'],
  'kids': ['kid', 'kids', 'children', 'child', 'youth'],
  'nationalteams': ['national', 'nationalteam', 'nationalteams', 'country', 'countries'],
  'retro': ['retro', 'classic', 'vintage'],
  'training': ['training', 'trainingwear', 'tracksuit', 'tracksuits', 'trainingkit'],
};

function normalizedCategory(value: string): string {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function productMatchesCategory(actual: string, selected: string): boolean {
  if (selected === 'All') return true;
  const actualKey = normalizedCategory(actual);
  const selectedKey = normalizedCategory(selected);
  const aliases = CATEGORY_ALIASES[selectedKey] ?? [selectedKey];
  return aliases.some((alias) => actualKey === alias || actualKey.includes(alias));
}

function isJerseyProduct(product: Product): boolean {
  return /jersey|shirt|kit|retro|national|club/i.test(`${product.name} ${product.category}`);
}

function isPublicCatalogueProduct(product: Product): boolean {
  // Bulk-import mistakes in the current Johsport data created active rows
  // named only after UUIDs, with no price/stock/image. Do not let those
  // internal placeholders crowd out real sellable products on the public shop.
  const compactName = product.name.replace(/[()\s-]/g, '');
  const looksLikeRawId = /^[0-9a-f]{30,}\d*$/i.test(compactName);
  return !looksLikeRawId;
}

/* ------------------------------------------------------------------ */
/*  SLUG PICKER                                                         */
/* ------------------------------------------------------------------ */

function SlugPicker({ onSelect }: { onSelect: (slug: string) => void }) {
  const [value, setValue] = useState('');
  return (
    <div className="flex flex-col items-center justify-center h-full gap-4 p-8 bg-slate-900">
      <ShoppingBag className="w-12 h-12 text-blue-400" />
      <h2 className="text-xl font-semibold text-white">Open a Store</h2>
      <p className="text-sm text-slate-400 text-center max-w-xs">
        Enter a store subdomain to browse its catalogue.
      </p>
      <div className="flex gap-2 w-full max-w-sm">
        <Input
          placeholder="e.g. kelvinfashion"
          value={value}
          onChange={(e) => setValue(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
          onKeyDown={(e) => e.key === 'Enter' && value && onSelect(value)}
          className="bg-white/10 border-white/20 text-white placeholder:text-slate-500"
        />
        <Button
          onClick={() => value && onSelect(value)}
          className="bg-blue-600 hover:bg-blue-700"
        >
          Open
        </Button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  MAIN COMPONENT                                                      */
/* ------------------------------------------------------------------ */

/**
 * Detect the store slug from the current hostname.
 * When accessed via kelvinfashion.kobeapptz.com the first label is the slug.
 * Returns empty string when running inside the OS shell (localhost / Electron).
 */
function detectSubdomainSlug(): string {
  try {
    const host = window.location.hostname; // e.g. "kelvinfashion.kobeapptz.com"
    const parts = host.split('.');
    // Must have at least 3 parts (slug.domain.tld) and not be localhost/IP
    if (parts.length >= 3 && !/^\d+$/.test(parts[0]) && parts[0] !== 'www') {
      return parts[0]; // "kelvinfashion"
    }
  } catch {
    // window not available (SSR / test env)
  }
  return '';
}

interface StoreReview { id: string; rating: number; title?: string; comment?: string; customerName?: string; createdAt?: string }

/** Real product reviews + submit, backed by /store/:slug/products/:id/reviews. */
function ProductReviews({
  slug,
  productId,
  defaultName = '',
  defaultPhone = '',
}: {
  slug: string;
  productId: string;
  defaultName?: string;
  defaultPhone?: string;
}) {
  const [reviews, setReviews] = useState<StoreReview[]>([]);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [name, setName] = useState(defaultName);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try { const r = await api<StoreReview[]>(`/store/${encodeURIComponent(slug)}/products/${productId}/reviews`, { auth: false }); setReviews(Array.isArray(r) ? r : []); }
    catch { /* none */ }
  };
  useEffect(() => { if (slug && productId) load(); }, [slug, productId]);

  const avg = reviews.length ? reviews.reduce((s, r) => s + (r.rating || 0), 0) / reviews.length : 0;
  const submit = async () => {
    if (!comment.trim()) return;
    setBusy(true);
    try {
      await api(`/store/${encodeURIComponent(slug)}/products/${productId}/reviews`, { method: 'POST', auth: false, body: JSON.stringify({ rating, comment: comment.trim(), customerName: name.trim() || 'Customer', customerPhone: defaultPhone || undefined }) });
      setComment('');
      await load();
    } catch { /* ignore */ } finally { setBusy(false); }
  };
  const stars = (n: number) => '★★★★★'.slice(0, Math.round(n)) + '☆☆☆☆☆'.slice(0, 5 - Math.round(n));

  return (
    <div id="product-reviews" className="mt-4 border-t border-white/10 pt-3 scroll-mt-4">
      <div className="flex items-center justify-between mb-2">
        <span className="text-sm font-semibold">Reviews</span>
        {reviews.length > 0 && <span className="text-xs text-amber-400">{stars(avg)} {avg.toFixed(1)} · {reviews.length}</span>}
      </div>
      <div className="space-y-2 max-h-32 overflow-y-auto mb-3">
        {reviews.length === 0 ? (
          <p className="text-xs text-slate-400">No reviews yet — be the first.</p>
        ) : reviews.slice(0, 20).map((r) => (
          <div key={r.id} className="text-xs">
            <div className="text-amber-400">{stars(r.rating)} <span className="text-slate-300 font-medium">{r.customerName || 'Customer'}</span></div>
            {r.comment && <div className="text-slate-400">{r.comment}</div>}
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2 mb-2">
        <select value={rating} onChange={(e) => setRating(Number(e.target.value))} className="h-8 px-2 rounded bg-white/5 border border-white/10 text-xs text-white">
          {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n} className="bg-slate-800">{n} ★</option>)}
        </select>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" className="h-8 px-2 rounded bg-white/5 border border-white/10 text-xs text-white flex-1 min-w-0" />
      </div>
      <div className="flex items-center gap-2">
        <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Write a review…" className="h-8 px-2 rounded bg-white/5 border border-white/10 text-xs text-white flex-1 min-w-0" />
        <Button size="sm" className="h-8 text-xs bg-blue-600 hover:bg-blue-700 shrink-0" onClick={submit} disabled={busy || !comment.trim()}>{busy ? '…' : 'Post'}</Button>
      </div>
    </div>
  );
}

/** Placeholder product card shown when the catalogue is empty (or loading) —
 *  the "shadow box" where a product image, title, price and Add button go. */
export default function ErpShop({ data }: { data?: Record<string, unknown> }) {
  // Priority: prop > subdomain auto-detect > empty (shows SlugPicker)
  const initialSlug =
    (data?.slug as string | undefined) ||
    detectSubdomainSlug() ||
    '';

  const [mode, setMode] = useState<ShopMode>(() => {
    return data?.publicStore ? readShopMode(window.location.search) : 'grid';
  });
  const chooseMode = (next: ShopMode) => {
    setMode(next);
    if (!data?.publicStore) return;
    const url = new URL(window.location.href);
    url.searchParams.set('view', next);
    window.history.replaceState(window.history.state, '', url);
  };
  const [slug, setSlug] = useState(initialSlug);
  const [settings, setSettings] = useState<StoreSettings | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [cart, setCart] = useState<CartItem[]>([]);
  const buyer = useShopBuyer(slug);
  const [buyerProduct, setBuyerProduct] = useState<Product | null>(null);
  const [buyerCartOpen, setBuyerCartOpen] = useState(false);
  const [buyerSearchOpen, setBuyerSearchOpen] = useState(false);
  const transferred = useRef<string[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [reviewsRequested, setReviewsRequested] = useState(false);
  const [isCheckout, setIsCheckout] = useState(false);
  const checkoutInFlight = useRef(false);
  const [isSignupOpen, setIsSignupOpen] = useState(false);
  const [signupForm, setSignupForm] = useState({ name: '', phone: '' });
  const [signupBusy, setSignupBusy] = useState(false);
  const [signupError, setSignupError] = useState<string | null>(null);
  const [customerProfile, setCustomerProfile] = useState<StoreCustomerProfile | null>(null);
  const [redeemFreeJerseyProductId, setRedeemFreeJerseyProductId] = useState('');
  const [loyaltyMessage, setLoyaltyMessage] = useState<string | null>(null);
  const [checkoutPayment, setCheckoutPayment] = useState<SocialCheckoutPayment | null>(null);
  const [orderConfirmed, setOrderConfirmed] = useState(false);
  const [orderNumber, setOrderNumber] = useState('');
  const [orderReceipt, setOrderReceipt] = useState<string | null>(null);
  const [orderDiscount, setOrderDiscount] = useState<{ discountAmount: number; breakdown: Array<{ source: string; label: string; amount: number }> } | null>(null);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [placingOrder, setPlacingOrder] = useState(false);
  const [couponCode, setCouponCode] = useState('');
  const [checkoutForm, setCheckoutForm] = useState<CheckoutForm>({
    name: '', phone: '', address: '', paymentMethod: 'cod',
  });
  const [fulfillmentMethod, setFulfillmentMethod] = useState<'PICKUP' | 'DELIVERY'>('DELIVERY');
  const [pickupLocation, setPickupLocation] = useState('');
  const [liveCheckoutToken, setLiveCheckoutToken] = useState(() => {
    try { return new URLSearchParams(window.location.search).get('live')?.trim() || ''; }
    catch { return ''; }
  });
  const [liveReservation, setLiveReservation] = useState<LiveReservationCheckout | null>(null);
  const [liveReservationApplied, setLiveReservationApplied] = useState(false);
  const [liveReservationError, setLiveReservationError] = useState<string | null>(null);
  // Top-level storefront view (home / collection / portal pages).
  const [view, setView] = useState<StorefrontView>('home');
  const [wishlistIds, setWishlistIds] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem('kobeshop:wishlist');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [loyaltyPhone, setLoyaltyPhone] = useState('');

  useEffect(() => {
    try {
      window.localStorage.setItem('kobeshop:wishlist', JSON.stringify(wishlistIds));
    } catch {
      /* storage disabled */
    }
  }, [wishlistIds]);

  const toggleWishlist = (id: string) =>
    setWishlistIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const publicJohsport = data?.publicStore === true && slug === 'johsport';
  const catalogueProducts = useMemo(() => publicJohsport ? visiblePublicShopProducts(slug, products) : products.filter(isPublicCatalogueProduct), [products, slug, publicJohsport]);
  const wishlistProducts = useMemo(() => catalogueProducts.filter((p) => wishlistIds.includes(p.id)), [catalogueProducts, wishlistIds]);

  const rememberCustomer = (profile: StoreCustomerProfile) => {
    setCustomerProfile(profile);
    setSignupForm({ name: profile.name, phone: profile.phone });
    setLoyaltyPhone(profile.phone);
    setCheckoutForm((current) => ({
      ...current,
      name: profile.name,
      phone: profile.phone,
      address: profile.address || current.address,
    }));
    if (profile.couponCode) setCouponCode(profile.couponCode);
    try { window.localStorage.setItem(`kobeshop:customer:${slug}`, profile.phone); } catch { /* storage disabled */ }
  };

  const lookupCustomer = async (phone: string): Promise<StoreCustomerProfile | null> => {
    if (!slug || phone.replace(/\D/g, '').length < 9) return null;
    try {
      const profile = await api<StoreCustomerProfile>(
        `/store/${encodeURIComponent(slug)}/customers/profile?phone=${encodeURIComponent(phone.trim())}`,
        { auth: false },
      );
      rememberCustomer(profile);
      return profile;
    } catch {
      return null;
    }
  };

  const handleCustomerSignup = async () => {
    if (!signupForm.name.trim() || signupForm.phone.replace(/\D/g, '').length < 9) {
      setSignupError('Enter your name and a valid phone number.');
      return;
    }
    setSignupBusy(true);
    setSignupError(null);
    try {
      const profile = await api<StoreCustomerProfile>(
        `/store/${encodeURIComponent(slug)}/customers/signup`,
        { method: 'POST', auth: false, body: JSON.stringify({ name: signupForm.name.trim(), phone: signupForm.phone.trim() }) },
      );
      rememberCustomer(profile);
    } catch (error) {
      setSignupError(error instanceof Error ? error.message : 'Could not create your membership.');
    } finally {
      setSignupBusy(false);
    }
  };

  // Restore a returning customer's name, phone and available coupon on the
  // same device. Signup itself remains only name + phone.
  useEffect(() => {
    if (!slug) return;
    try {
      const savedPhone = window.localStorage.getItem(`kobeshop:customer:${slug}`);
      if (savedPhone) void lookupCustomer(savedPhone);
    } catch { /* storage disabled */ }
  }, [slug]);

  // A comment/DM reservation opens the normal storefront with ?live={token}.
  // Validate it with the backend, preload the held item at its Live price, and
  // leave the buyer on the full catalogue to add anything else they want.
  useEffect(() => {
    if (!slug || !liveCheckoutToken || liveReservationApplied || loading) return;
    let cancelled = false;
    api<LiveReservationCheckout>(`/live-sales/public/checkout/${encodeURIComponent(liveCheckoutToken)}`, { auth: false })
      .then((reservation) => {
        if (cancelled) return;
        if (reservation.payment) {
          setCheckoutPayment(reservation.payment);
          setOrderNumber(reservation.payment.orderNumber);
          setOrderConfirmed(true);
          setLiveReservationApplied(true);
          return;
        }
        if (reservation.expired || reservation.status !== 'RESERVED') {
          setLiveReservationError('This Live reservation has expired. Return to the Live and reserve again.');
          setLiveReservationApplied(true);
          return;
        }
        const product = reservation.product
          ? products.find((candidate) => candidate.id === reservation.product!.id)
          : null;
        if (!product) {
          if (products.length === 0) return;
          setLiveReservationError('The reserved Live product is no longer available in this store.');
          setLiveReservationApplied(true);
          return;
        }
        const liveProduct: Product = {
          ...product,
          price: Number(reservation.unitPrice || product.price),
          imageUrl: reservation.product?.imageUrl || product.imageUrl,
        };
        setCart((current) => {
          const existing = current.find((item) => item.product.id === liveProduct.id);
          if (existing) {
            return current.map((item) => item.product.id === liveProduct.id
              ? { product: liveProduct, quantity: Math.max(item.quantity, reservation.qty) }
              : item);
          }
          return [{ product: liveProduct, quantity: Math.min(reservation.qty, liveProduct.stock) }, ...current];
        });
        setLiveReservation(reservation);
        setLiveReservationApplied(true);
      })
      .catch((error) => {
        if (!cancelled) {
          setLiveReservationError(error instanceof Error ? error.message : 'Could not open the Live reservation.');
          setLiveReservationApplied(true);
        }
      });
    return () => { cancelled = true; };
  }, [slug, products, liveCheckoutToken, liveReservationApplied, loading]);

  useEffect(() => {
    if (!liveCheckoutToken || (checkoutPayment?.paymentState !== 'PENDING' && checkoutPayment?.paymentState !== 'EXPIRED')) return;
    let active = true;
    const refresh = async () => {
      const reservation = await api<LiveReservationCheckout>(
        `/live-sales/public/checkout/${encodeURIComponent(liveCheckoutToken)}`, { auth: false },
      ).catch(() => null);
      if (active && reservation?.payment) setCheckoutPayment(reservation.payment);
    };
    const timer = setInterval(() => void refresh(), 7000);
    return () => { active = false; clearInterval(timer); };
  }, [liveCheckoutToken, checkoutPayment?.paymentState]);

  // If a returning buyer types their registered phone during checkout, fill
  // their name and coupon automatically after a short debounce.
  useEffect(() => {
    if (!isCheckout) return;
    const phone = checkoutForm.phone.trim();
    if (phone.replace(/\D/g, '').length < 9) return;
    if (customerProfile && normalizedCategory(customerProfile.phone) === normalizedCategory(phone)) return;
    const timer = setTimeout(() => { void lookupCustomer(phone); }, 450);
    return () => clearTimeout(timer);
  }, [isCheckout, checkoutForm.phone]);

  useEffect(() => {
    if (!selectedProduct || !reviewsRequested) return;
    const timer = window.setTimeout(() => {
      document.getElementById('product-reviews')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [selectedProduct, reviewsRequested]);

  // BNPL eligibility — fetched whenever the buyer picks BNPL + has a phone.
  const [bnplEligibility, setBnplEligibility] = useState<BnplEligibility | null>(null);
  const [bnplLoading, setBnplLoading] = useState(false);
  const [installmentMonths, setInstallmentMonths] = useState<number>(3);
  // Track-order dialog
  const [trackOpen, setTrackOpen] = useState(false);
  const [trackOrderNumber, setTrackOrderNumber] = useState('');
  const [trackPhone, setTrackPhone] = useState('');
  const [trackResult, setTrackResult] = useState<TrackedOrder | null>(null);
  const [trackError, setTrackError] = useState<string | null>(null);
  const [tracking, setTracking] = useState(false);

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSettings(null);
    setProducts([]);
    fetch(`${API}/store/${encodeURIComponent(slug)}?limit=100`)
      .then((r) => {
        if (!r.ok) throw new Error(r.status === 404 || r.status === 410 ? 'Store not found' : 'Failed to load store');
        return r.json();
      })
      .then((body: { settings: StoreSettings; products: Product[] }) => {
        if (cancelled) return;
        setSettings(body.settings);
        if (!body.settings || !Array.isArray(body.products)) throw new Error('Store catalogue is temporarily unavailable.');
        setProducts(body.products);
      })
      .catch((e: Error) => { if (!cancelled) setError(e.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [slug]);

  const categories = useMemo(() => {
    const cats = [...new Set(catalogueProducts.map((p) => p.category))].filter(Boolean).sort();
    return ['All', ...cats];
  }, [catalogueProducts]);

  useEffect(() => {
    try {
      const requested = new URLSearchParams(window.location.search).get('category');
      if (requested) setSelectedCategory(requested);
    } catch { /* malformed URL is harmless */ }
  }, []);

  const selectShopCategory = (category: string) => {
    setView('home');
    setSelectedCategory(category);
    try {
      const url = new URL(window.location.href);
      if (category === 'All') url.searchParams.delete('category');
      else url.searchParams.set('category', category);
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    } catch { /* embedded webview may reject history updates */ }
    window.setTimeout(() => document.getElementById('store-product-grid')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  };

  const filteredProducts = useMemo(() => {
    return catalogueProducts.filter((p) => {
      const matchCat = productMatchesCategory(p.category, selectedCategory);
      const q = searchQuery.toLowerCase();
      const matchSearch = !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q);
      return matchCat && matchSearch;
    });
  }, [catalogueProducts, searchQuery, selectedCategory]);

  const cartTotal = useMemo(() => cart.reduce((s, i) => s + i.product.price * i.quantity, 0), [cart]);
  const cartCount = useMemo(() => cart.reduce((s, i) => s + i.quantity, 0), [cart]);
  const rewardJerseys = useMemo(() => cart.filter((item) => isJerseyProduct(item.product)), [cart]);

  useEffect(() => {
    if ((customerProfile?.freeJerseyCredits ?? 0) > 0 && rewardJerseys.length > 0) {
      setRedeemFreeJerseyProductId((current) => current || rewardJerseys[0].product.id);
    } else {
      setRedeemFreeJerseyProductId('');
    }
  }, [customerProfile?.freeJerseyCredits, rewardJerseys]);

  const addToCart = (product: Product) => {
    if (publicJohsport && (!Array.isArray(product.variants) || product.variants.length)) { setBuyerProduct(product); return; }
    setCart((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) {
        return prev.map((i) =>
          i.product.id === product.id
            ? { ...i, quantity: Math.min(i.quantity + 1, product.stock) }
            : i,
        );
      }
      return [...prev, { product, quantity: 1 }];
    });
  };

  // Handwritten quantity → SET the cart line to an exact quantity (2 → 5),
  // clamped to stock. A quantity of 0 removes the line.
  const setCartQuantity = (product: Product, writtenQuantity: number) => {
    const quantity = Math.max(0, Math.min(writtenQuantity, product.stock));
    if (quantity === 0) { removeFromCart(product.id); return; }
    setCart((current) => {
      const existing = current.find((item) => item.product.id === product.id);
      if (existing) return current.map((item) => (item.product.id === product.id ? { ...item, quantity } : item));
      return [...current, { product, quantity }];
    });
  };
  // Product whose quantity is being handwritten (null = overlay closed).
  const [writeQtyProduct, setWriteQtyProduct] = useState<Product | null>(null);

  const removeFromCart = (id: string) => setCart((p) => p.filter((i) => i.product.id !== id));

  const updateQuantity = (id: string, delta: number) => {
    setCart((prev) =>
      prev.map((i) =>
        i.product.id === id
          ? { ...i, quantity: Math.max(1, Math.min(i.quantity + delta, i.product.stock)) }
          : i,
      ),
    );
  };

  const clearCart = () => { setCart([]); if (transferred.current.length) buyer.removeStandard(transferred.current.filter(id => cart.some(line => line.product.id === id))); transferred.current = []; };

  const handleCheckout = () => {
    if (cart.length) {
      if (customerProfile?.couponCode) setCouponCode(customerProfile.couponCode);
      setIsCartOpen(false);
      setIsCheckout(true);
    }
  };

  const reserveFromLiveBanner = async (product: { code: string }) => {
    const reservation = await api<LiveReservationStart>(
      `/live-sales/public/${encodeURIComponent(slug)}/reserve`,
      {
        method: 'POST',
        auth: false,
        body: JSON.stringify({ code: product.code, qty: 1 }),
      },
    );
    setLiveReservation(null);
    setLiveReservationError(null);
    setLiveReservationApplied(false);
    setLiveCheckoutToken(reservation.checkoutToken);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('live', reservation.checkoutToken);
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    } catch { /* embedded webview may reject history updates */ }
  };

  // Pre-flight BNPL check: whenever the buyer is on the BNPL payment
  // option AND has typed a phone, ask the backend if they're eligible.
  // Debounced so each keystroke doesn't spam the credit lookup.
  useEffect(() => {
    if (!slug) return;
    if (checkoutForm.paymentMethod !== 'bnpl') {
      setBnplEligibility(null);
      return;
    }
    const phone = checkoutForm.phone.trim();
    if (!phone) {
      setBnplEligibility(null);
      return;
    }
    let cancelled = false;
    setBnplLoading(true);
    const timer = setTimeout(async () => {
      try {
        const r = await api<BnplEligibility>(
          `/store/${encodeURIComponent(slug)}/credit/eligibility?phone=${encodeURIComponent(phone)}`,
          { auth: false },
        );
        if (!cancelled) setBnplEligibility(r);
      } catch {
        if (!cancelled) setBnplEligibility({ eligible: false, availableCredit: 0, creditLimit: 0, currency: 'TZS' });
      } finally {
        if (!cancelled) setBnplLoading(false);
      }
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [slug, checkoutForm.paymentMethod, checkoutForm.phone]);

  const handleTrackOrder = async () => {
    if (!slug || !trackOrderNumber.trim() || !trackPhone.trim()) return;
    setTrackError(null);
    setTrackResult(null);
    setTracking(true);
    try {
      const r = await api<TrackedOrder>(
        `/store/${encodeURIComponent(slug)}/orders/${encodeURIComponent(trackOrderNumber.trim())}?phone=${encodeURIComponent(trackPhone.trim())}`,
        { auth: false },
      );
      setTrackResult(r);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setTrackError(msg.includes('404') || /not found/i.test(msg)
        ? 'Order not found. Check the order number and phone you used at checkout.'
        : msg);
    } finally {
      setTracking(false);
    }
  };

  const fulfillmentLocation = (fulfillmentMethod === 'PICKUP' ? pickupLocation : checkoutForm.address).trim();
  const handlePlaceOrder = async () => {
    if (checkoutInFlight.current || !checkoutForm.name.trim() || !checkoutForm.phone.trim() || !fulfillmentLocation) return;
    if (publicJohsport && cart.some(({ product }) => !Array.isArray(product.variants) || product.variants.length > 0)) {
      setOrderError('These product options cannot be submitted through this checkout. No order was sent.');
      return;
    }
    if (!slug || cart.length === 0) return;
    setOrderError(null);
    setLoyaltyMessage(null);
    checkoutInFlight.current = true;
    setPlacingOrder(true);
    // Map UI payment method codes to POS service's vocabulary.
    const paymentMethod =
      checkoutForm.paymentMethod === 'cod' ? 'CASH'
      : checkoutForm.paymentMethod === 'mobile' ? 'MOBILE'
      : checkoutForm.paymentMethod === 'bnpl' ? 'BNPL'
      : 'BANK';
    const isBnpl = paymentMethod === 'BNPL';
    const orderDto: Record<string, unknown> = {
      orderNumber: `SHOP-${Date.now().toString(36).toUpperCase()}`,
      lines: cart.map((i) => ({ productId: i.product.id, quantity: i.quantity })),
      paymentMethod,
      couponCode: couponCode.trim() || undefined,
      customerName: checkoutForm.name,
      customerPhone: checkoutForm.phone,
      customerAddress: fulfillmentMethod === 'DELIVERY' ? fulfillmentLocation : undefined,
      fulfillmentMethod,
      fulfillmentLocation,
      loyaltyCode: customerProfile?.loyaltyCode,
      redeemFreeJerseyProductId: redeemFreeJerseyProductId || undefined,
      liveCheckoutToken: liveCheckoutToken || undefined,
    };
    if (isBnpl) orderDto.installmentMonths = installmentMonths;
    try {
      const sale = await api<{
        orderNumber: string;
        paymentState?: SocialCheckoutPayment['paymentState'];
        amount?: number;
        currency?: string;
        receipt?: { text: string };
        pickTicket?: { ticketNumber: string };
        discount?: { discountAmount: number; breakdown: Array<{ source: string; label: string; amount: number }> };
        loyalty?: StoreCustomerProfile | null;
        rewardRedeemed?: boolean;
      }>(`/store/${slug}/orders`, {
        method: 'POST',
        auth: false,
        offlineFallback: false,
        body: JSON.stringify(orderDto),
      });
      if (typeof sale?.orderNumber !== 'string' || !sale.orderNumber.trim()) {
        setOrderError(`No order confirmation received. Your cart is still saved. Check Track Your Order with reference ${orderDto.orderNumber} before trying again.`);
        return;
      }
      setOrderNumber(sale.orderNumber);
      setOrderReceipt(sale.receipt?.text ?? null);
      if (sale.paymentState) {
        setCheckoutPayment({ orderNumber: sale.orderNumber, paymentState: sale.paymentState, amount: sale.amount ?? cartTotal, currency: sale.currency ?? 'TZS' });
        setIsCheckout(false);
        setOrderConfirmed(true);
        clearCart();
        return;
      }
      setCheckoutPayment(null);
      setOrderDiscount(sale.discount ?? null);
      if (sale.loyalty) {
        const previousCredits = customerProfile?.freeJerseyCredits ?? 0;
        rememberCustomer(sale.loyalty);
        if (!sale.rewardRedeemed && previousCredits === 0 && sale.loyalty.freeJerseyCredits > 0) {
          setLoyaltyMessage('Your first purchase unlocked one free jersey. It is ready in your loyalty account.');
        } else if (sale.rewardRedeemed) {
          setLoyaltyMessage('Your free-jersey reward was applied to this order.');
        }
      }
      setIsCheckout(false);
      setOrderConfirmed(true);
      clearCart();
      setCheckoutForm((current) => ({
        name: sale.loyalty?.name ?? current.name,
        phone: sale.loyalty?.phone ?? current.phone,
        address: sale.loyalty?.address ?? current.address,
        paymentMethod: 'cod',
      }));
      setCouponCode(sale.loyalty?.couponCode ?? '');
      setRedeemFreeJerseyProductId('');
      if (liveCheckoutToken) {
        setLiveCheckoutToken('');
        setLiveReservation(null);
        try {
          const url = new URL(window.location.href);
          url.searchParams.delete('live');
          window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
        } catch { /* embedded webview may reject history updates */ }
      }
    } catch (err) {
      const rejected = err instanceof ApiError && err.status >= 400 && err.status < 500;
      setOrderError(rejected ? err.message :
        `We couldn’t confirm this order. Your cart is still saved. Check Track Your Order with reference ${orderDto.orderNumber} before trying again.`);
    } finally {
      checkoutInFlight.current = false;
      setPlacingOrder(false);
    }
  };


  if (!slug) return <SlugPicker onSelect={setSlug} />;

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full gap-3 text-slate-400 bg-slate-900">
        <Loader2 className="w-6 h-6 animate-spin" />
        <span>Loading store…</span>
      </div>
    );
  }

  if (error) {
    const fallback = (
      <div className="flex flex-col items-center justify-center h-full gap-4 bg-slate-900">
        <AlertCircle className="w-10 h-10 text-red-400" />
        <p className="text-red-300 font-medium">{error}</p>
        <Button variant="outline" onClick={() => setSlug('')} className="border-white/20 text-white">
          Try another store
        </Button>
      </div>
    );
    return data?.publicStore && error !== 'Store not found' ? <OutageShop key={slug} slug={slug} fallback={fallback} /> : fallback;
  }

  if (!settings) return null;

  // Simple one-page business website — no catalogue, no cart.
  if (settings.template === 'site') {
    return <SimpleSite settings={settings} />;
  }

  const cols = settings.gridColumns ?? 3;
  const modernStore = settings.template !== 'jerseys';
  const ShopChrome = modernStore ? ModernStorefront : JerseyShopChrome;
  const ShopProductCard = modernStore ? ModernProductCard : JerseyProductCard;
  const gridClass = cols === 2
    ? 'grid-cols-1 sm:grid-cols-2'
    : cols >= 4
      ? 'grid-cols-2 md:grid-cols-3 lg:grid-cols-4'
      : 'grid-cols-2 md:grid-cols-3';

  const emptyCatalogueCopy = publicJohsport && products.length && !catalogueProducts.length ? 'No products available to browse' : 'No products yet';
  const publicCartCount = buyer.bag.reduce((n, row) => n + row.quantity, 0) + cart.filter(line => !transferred.current.includes(line.product.id)).reduce((n, line) => n + line.quantity, 0);
  const standardSelections = buyer.bag.flatMap(row => {
    const product = catalogueProducts.find(p => p.id === row.productId);
    return !row.variantId && product && Array.isArray(product.variants) && product.variants.length === 0 &&
      product.stock >= row.quantity ? [{ product, quantity: row.quantity }] : [];
  });
  const fullscreenFeed = !!data?.publicStore && mode === 'feed' && view === 'home';
  return (
    <div className="h-full overflow-auto">
      {fullscreenFeed ? (
        <StoreDiscover key={`${slug}:${selectedCategory}:${searchQuery}`} products={filteredProducts}
          emptyText={searchQuery || selectedCategory !== 'All' ? 'No products match these filters' : emptyCatalogueCopy}
          compact onBuy={publicJohsport ? setBuyerProduct : undefined} onLike={publicJohsport ? product => buyer.toggleLike(product.id) : undefined} likes={buyer.likes}
          onOpen={!publicJohsport ? product => { setReviewsRequested(false); setSelectedProduct(product); } : undefined}
          onAdd={!publicJohsport ? addToCart : undefined}
          header={publicJohsport && <><JohsportPhotos overlay /><TopShopCart count={publicCartCount} onOpen={() => setBuyerCartOpen(true)} /></>}
          live={<>
            {liveReservation && <p role="status" className="mb-1 rounded-lg bg-fuchsia-950 px-3 py-2 text-sm font-semibold text-white">
              {liveReservation.platform.toUpperCase()} LIVE reservation added to your cart · {liveReservation.reservationCode}
            </p>}
            {liveReservationError && <p role="alert" className="mb-1 rounded-lg bg-amber-900 px-3 py-2 text-xs font-semibold text-white">{liveReservationError}</p>}
            <LiveShoppingBanner compact slug={slug} onReserve={reserveFromLiveBanner} />
          </>}
          footer={<div className="flex min-w-0 flex-wrap items-center justify-center gap-1.5"><ShopModePicker mode={mode} onChange={chooseMode} />
            {publicJohsport ? <button type="button" className="min-h-10 rounded-full px-2.5 text-sm font-semibold hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white" onClick={() => setBuyerSearchOpen(true)}>Search</button>
              : <button type="button" aria-label={`Shopping bag, ${cartCount} items`} className="min-h-10 rounded-full border border-white/40 px-4 text-sm font-semibold" onClick={() => setIsCartOpen(true)}>Bag · {cartCount}</button>}</div>
          } />
      ) : <>
      {liveReservation && (
        <div className="bg-gradient-to-r from-fuchsia-700 to-indigo-700 text-white">
          <div className="max-w-6xl mx-auto px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
            <div className="font-extrabold">{liveReservation.platform.toUpperCase()} LIVE reservation added to your cart</div>
            <div className="text-xs text-white/80">Code {liveReservation.reservationCode} · Add more products—this complete order will be tracked to {liveReservation.sessionTitle}.</div>
          </div>
        </div>
      )}
      {liveReservationError && (
        <div className="bg-amber-600 text-white text-center text-sm font-semibold px-4 py-2">{liveReservationError}</div>
      )}
      {/* Live shopping — shows when the shop is live-selling (opt-in per session) */}
      <LiveShoppingBanner slug={slug} onReserve={reserveFromLiveBanner} />
      <ShopChrome
        {...(modernStore ? { heroProducts: publicJohsport ? catalogueProducts : products, accent: settings.primaryColor } : {})}
        storeName={settings.storeName}
        tagline={settings.tagline}
        logoUrl={settings.logoUrl}
        bannerHeadline={settings.bannerHeadline}
        bannerSubtext={settings.bannerSubtext}
        bannerCta={settings.bannerCta}
        bannerVisible={view === 'home' && mode === 'grid' && settings.bannerVisible}
        categories={categories}
        selectedCategory={selectedCategory}
        onSelectCategory={selectShopCategory}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        cartCount={publicJohsport ? publicCartCount : cartCount}
        onOpenCart={() => publicJohsport ? setBuyerCartOpen(true) : setIsCartOpen(true)}
        onGoStores={() => setSlug('')}
        onPickNav={(v) => setView(v as StorefrontView)}
        onSignup={() => setIsSignupOpen(true)}
        customerName={customerProfile?.name}
        config={settings.jerseyConfig}
      >
      {/* ----- The dark "header" block below is retained only for the
            cart/track/back-to-stores actions on legacy callers; the new
            JerseyShopChrome above renders the visible header. Wrapped in
            `hidden` so it never appears. ----- */}
      <div className="hidden">
        <div className="flex items-center gap-2">
          {settings.showSearch && (
            <div className="relative hidden sm:block">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
              <Input
                placeholder="Search…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-7 h-7 w-40 text-xs bg-white/10 border-white/20 text-white placeholder:text-slate-500"
              />
            </div>
          )}
          {settings.showCartIcon && (
            <Button
              variant="ghost" size="sm"
              onClick={() => setIsCartOpen(true)}
              className="relative h-8 w-8 p-0 hover:bg-white/10"
            >
              <ShoppingCart className="w-4 h-4" />
              {cartCount > 0 && (
                <span className="absolute -top-1 -right-1 bg-blue-500 text-white text-xs rounded-full w-4 h-4 flex items-center justify-center font-bold">
                  {cartCount}
                </span>
              )}
            </Button>
          )}
          <Button
            variant="ghost" size="sm"
            onClick={() => { setTrackOpen(true); setTrackError(null); setTrackResult(null); }}
            className="h-8 px-2 text-xs hover:bg-white/10"
            title="Track an order"
          >
            <Package className="w-4 h-4 mr-1" />
            Track
          </Button>
          <Button
            variant="ghost" size="sm"
            onClick={() => setSlug('')}
            className="h-8 px-2 text-xs hover:bg-white/10"
          >
            Stores
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        <ScrollArea className="h-full">
          {view === 'wishlist' ? (
            <WishlistPage
              products={wishlistProducts}
              onAddToCart={(p) => addToCart(p)}
              onRemove={(id) => toggleWishlist(id)}
            />
          ) : view === 'track-order' ? (
            <TrackOrderPage slug={slug} />
          ) : view === 'bnpl' ? (
            <BnplPage slug={slug} />
          ) : view === 'brands' ? (
            <BrandsPage slug={slug} onPickBrand={(brand) => setSelectedCategory(brand)} />
          ) : view === 'loyalty' ? (
            <LoyaltyPage
              slug={slug}
              phone={loyaltyPhone}
              setPhone={setLoyaltyPhone}
              profile={customerProfile}
              onProfile={rememberCustomer}
              onSignup={() => setIsSignupOpen(true)}
            />
          ) : (view === 'new-arrivals' || view === 'best-sellers' || view === 'offers') ? (
            <CollectionPage
              slug={slug}
              collectionSlug={view}
              title={view === 'new-arrivals' ? 'New Arrivals' : view === 'best-sellers' ? 'Best Sellers' : 'Offers'}
              empty={view === 'new-arrivals' ? 'No new arrivals yet.' : view === 'best-sellers' ? 'No best sellers yet.' : 'No offers yet.'}
              onAddToCart={(p) => addToCart(p)}
              onAddToWishlist={(p) => toggleWishlist(p.id)}
              wishlist={wishlistIds}
            />
          ) : (
            <>
              <section id="store-product-grid" className="scroll-mt-4 px-3 pb-6 sm:px-5">
                {!!data?.publicStore && <div className="flex flex-wrap items-center justify-center gap-2 py-4"><ShopModePicker mode={mode} onChange={chooseMode} />{publicJohsport && <JohsportPhotos />}</div>}
                {filteredProducts.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-12 text-slate-500">
                    <ShoppingBag aria-hidden className="mb-2 h-8 w-8 opacity-40" />
                    <p className="text-sm font-semibold">{searchQuery || selectedCategory !== 'All' ? 'No products match these filters' : emptyCatalogueCopy}</p>
                  </div>
                ) : (
                  <div className={`grid gap-4 ${gridClass}`}>
                    {filteredProducts.map(product => <ShopProductCard key={product.id} product={product}
                      wished={wishlistIds.includes(product.id)}
                      onOpen={prod => { setReviewsRequested(false); setSelectedProduct(prod); }}
                      onOpenReviews={prod => { setReviewsRequested(true); setSelectedProduct(prod); }}
                      onAddToCart={publicJohsport ? setBuyerProduct : addToCart} onAddToWishlist={prod => toggleWishlist(prod.id)} />)}
                  </div>
                )}
              </section>
            </>
          )}
        </ScrollArea>
      </div>
      </ShopChrome>
      </>}

      {buyerProduct && <BuySelection key={buyerProduct.id} product={buyerProduct} bag={buyer.bag}
        onClose={() => setBuyerProduct(null)} onAdd={buyer.add}
        onLike={() => { if (!buyer.likes.includes(buyerProduct.id)) buyer.toggleLike(buyerProduct.id); }} />}
      {buyerCartOpen && <SavedShopCart products={catalogueProducts} bag={buyer.bag} likes={buyer.likes} onAdjust={buyer.adjust} onRemove={buyer.remove}
        onClose={() => setBuyerCartOpen(false)}
        notice={standardSelections.length === buyer.bag.length ? 'Review your saved selections.' : 'Some selections need variant-aware checkout or new stock confirmation. Remove unavailable selections to use ordinary checkout. No variant selection will be sent through it.'}
        onStandardCheckout={cart.length > 0 ? () => { setBuyerCartOpen(false); setIsCartOpen(true); } : undefined}
        onCheckout={standardSelections.length && standardSelections.length === buyer.bag.length ? () => {
          transferred.current = standardSelections.map(line => line.product.id);
          setCart(current => [...current.filter(line => !transferred.current.includes(line.product.id)), ...standardSelections]);
          setBuyerCartOpen(false); setIsCartOpen(true);
        } : undefined} />}
      <Dialog open={buyerSearchOpen} onOpenChange={setBuyerSearchOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] bg-slate-900 text-white sm:max-w-md">
          <DialogTitle>Search products</DialogTitle>
          <label>Product or SKU <input type="search" className="block w-full rounded-lg border border-white/40 bg-slate-950 p-2 text-base" value={searchQuery} onChange={event => setSearchQuery(event.target.value)} /></label>
          <button type="button" onClick={() => setBuyerSearchOpen(false)}>Show products</button>
        </DialogContent>
      </Dialog>
      {/* Product Detail Dialog */}
      <Dialog open={!!selectedProduct} onOpenChange={(open) => { if (!open) { setSelectedProduct(null); setReviewsRequested(false); } }}>
        <DialogContent className={`${modernStore ? 'sf-dialog ' : ''}bg-slate-900 border-slate-700 text-white max-w-md max-h-[90vh] overflow-y-auto`}>
          {selectedProduct && (
            <>
              <DialogHeader><DialogTitle>{selectedProduct.name}</DialogTitle></DialogHeader>
              <div className={`h-40 rounded-lg bg-gradient-to-br ${productGradient(selectedProduct.category)} flex items-center justify-center mb-4`}>
                {selectedProduct.imageUrl ? <img src={assetUrl(selectedProduct.imageUrl)} alt="" className="h-full w-full object-cover rounded-lg" /> : <Package className="w-16 h-16 text-white/50" />}
              </div>
              <div className="space-y-2 text-sm">
                <p><span className="text-slate-400">SKU:</span> {selectedProduct.sku}</p>
                <p><span className="text-slate-400">Category:</span> {selectedProduct.category}</p>
                <p className="text-2xl font-bold text-blue-400">{formatPrice(selectedProduct.price, selectedProduct.currency)}</p>
                <div className="flex items-center gap-2">
                  <span className={`w-2 h-2 rounded-full ${getStockColor(selectedProduct.stock)}`} />
                  <span>{getStockLabel(selectedProduct.stock)} ({selectedProduct.stock} available)</span>
                </div>
              </div>
              <div className="flex gap-2 mt-4">
                <Button
                  onClick={() => { addToCart(selectedProduct); setSelectedProduct(null); }}
                  disabled={selectedProduct.stock <= 0}
                  className="flex-1 bg-blue-600 hover:bg-blue-700"
                >
                  Add to Cart
                </Button>
                <Button
                  variant="outline"
                  onClick={() => { if (publicJohsport) { setBuyerProduct(selectedProduct); setSelectedProduct(null); } else setWriteQtyProduct(selectedProduct); }}
                  disabled={selectedProduct.stock <= 0}
                  title="Write a quantity"
                  className="px-3 border-white/20 bg-white/5 hover:bg-white/10"
                >
                  <Pencil className="w-4 h-4" />
                </Button>
              </div>
              {slug && (
                <ProductReviews
                  slug={slug}
                  productId={selectedProduct.id}
                  defaultName={customerProfile?.name}
                  defaultPhone={customerProfile?.phone}
                />
              )}
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Handwritten quantity overlay */}
      {writeQtyProduct && (
        <HandwrittenQuantityOverlay
          productName={writeQtyProduct.name}
          stock={writeQtyProduct.stock}
          currentQuantity={cart.find((i) => i.product.id === writeQtyProduct.id)?.quantity ?? 0}
          imageUrl={writeQtyProduct.imageUrl}
          onSet={(quantity) => setCartQuantity(writeQtyProduct, quantity)}
          onClose={() => { setWriteQtyProduct(null); setSelectedProduct(null); }}
        />
      )}

      {/* Simple customer membership — name + phone only. */}
      <Dialog open={isSignupOpen} onOpenChange={setIsSignupOpen}>
        <DialogContent className={`${modernStore ? 'sf-dialog ' : ''}bg-slate-900 border-slate-700 text-white max-w-md max-h-[90vh] overflow-y-auto`}>
          <DialogHeader><DialogTitle>{customerProfile ? 'Your loyalty membership' : 'Sign up in seconds'}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-slate-400">Use only your name and phone. We will remember them for faster checkout on this device.</p>
            <Input
              placeholder="Full name"
              value={signupForm.name}
              onChange={(e) => setSignupForm({ ...signupForm, name: e.target.value })}
              className="bg-white/10 border-white/20 text-white"
            />
            <Input
              placeholder="Phone number"
              value={signupForm.phone}
              onChange={(e) => setSignupForm({ ...signupForm, phone: e.target.value })}
              className="bg-white/10 border-white/20 text-white"
            />
            {signupError && <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded p-2">{signupError}</div>}
            <Button onClick={handleCustomerSignup} disabled={signupBusy} className="w-full bg-[#c8102e] hover:bg-[#a00d24]">
              {signupBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : customerProfile ? 'Update my details' : 'Create my membership'}
            </Button>
            {customerProfile && (
              <div className="rounded-xl border border-amber-400/30 bg-gradient-to-br from-amber-500/15 to-orange-500/10 p-4">
                <div className="flex gap-4 items-center">
                  <div className="bg-white p-2 rounded-lg shrink-0">
                    <QRCodeSVG value={`KOBE-LOYALTY:${slug}:${customerProfile.loyaltyCode}`} size={92} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-amber-300 uppercase tracking-wide">Your unique code</p>
                    <p className="font-mono font-black text-xl text-white break-all">{customerProfile.loyaltyCode}</p>
                    <p className="text-xs text-slate-300 mt-1">{customerProfile.points.toLocaleString()} points · {customerProfile.freeJerseyCredits} free jersey credit</p>
                    {customerProfile.couponCode && <p className="text-xs text-emerald-300 mt-1">15% coupon ready: {customerProfile.couponCode}</p>}
                  </div>
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Cart Dialog */}
      <Dialog open={isCartOpen} onOpenChange={setIsCartOpen}>
        <DialogContent className={`${modernStore ? 'sf-dialog ' : ''}bg-slate-900 border-slate-700 text-white max-w-md`}>
          <DialogHeader><DialogTitle>Shopping Cart</DialogTitle></DialogHeader>
          {cart.length === 0 ? (
            <div className="py-8 text-center text-slate-400">
              <ShoppingCart className="w-10 h-10 mx-auto mb-2 opacity-40" />
              Your cart is empty
            </div>
          ) : (
            <div className="space-y-3 max-h-80 overflow-y-auto">
              {cart.map((item) => (
                <Card key={item.product.id} className="bg-white/5 border-white/10">
                  <CardContent className="p-3 flex items-center gap-3">
                    <div className="w-16 h-16 rounded-lg overflow-hidden bg-slate-800 shrink-0 grid place-items-center">
                      {item.product.imageUrl ? (
                        <img src={assetUrl(item.product.imageUrl)} alt={item.product.name} className="w-full h-full object-cover" />
                      ) : (
                        <Package className="w-6 h-6 text-slate-500" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-white truncate">{item.product.name}</p>
                      <p className="text-sm text-blue-400">{formatPrice(item.product.price, item.product.currency)}</p>
                      {liveReservation?.product?.id === item.product.id && <p className="text-[10px] font-bold text-fuchsia-300">LIVE RESERVED PRICE</p>}
                    </div>
                    <div className="flex items-center gap-1">
                      <Button size="icon" variant="ghost" onClick={() => updateQuantity(item.product.id, -1)} className="h-7 w-7">
                        <Minus className="w-3 h-3" />
                      </Button>
                      <span className="w-6 text-center text-sm">{item.quantity}</span>
                      <Button size="icon" variant="ghost" onClick={() => updateQuantity(item.product.id, 1)} className="h-7 w-7">
                        <Plus className="w-3 h-3" />
                      </Button>
                      <Button size="icon" variant="ghost" onClick={() => removeFromCart(item.product.id)} className="h-7 w-7 text-red-400">
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
          {cart.length > 0 && (
            <div className="border-t border-white/10 pt-4 space-y-3">
              <div className="flex justify-between text-sm"><span>Subtotal</span><span>{formatPrice(cartTotal, products[0]?.currency ?? 'TZS')}</span></div>
              <div className="flex justify-between text-sm"><span>Delivery</span><span>Arrange with store</span></div>
              <div className="flex justify-between text-lg font-bold"><span>Items total</span><span>{formatPrice(cartTotal, products[0]?.currency ?? 'TZS')}</span></div>
              <Button onClick={handleCheckout} className="w-full bg-blue-600 hover:bg-blue-700">Checkout</Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Checkout Dialog */}
      <Dialog open={isCheckout} onOpenChange={open => { if (!checkoutInFlight.current) setIsCheckout(open); }}>
        <DialogContent className={`${modernStore ? 'sf-dialog ' : ''}bg-slate-900 border-slate-700 text-white max-w-md max-h-[90vh] overflow-y-auto`}>
          <DialogHeader><DialogTitle>Checkout</DialogTitle></DialogHeader>
          <div className="space-y-4">
            {liveReservation && (
              <div className="rounded-lg border border-fuchsia-500/30 bg-fuchsia-500/10 p-3 text-sm text-fuchsia-100">
                This complete basket is attributed to {liveReservation.platform} Live · {liveReservation.sessionTitle}.
              </div>
            )}
            <Input placeholder="Full Name" value={checkoutForm.name} onChange={(e) => setCheckoutForm({ ...checkoutForm, name: e.target.value })} className="bg-white/10 border-white/20 text-white text-base" />
            <Input placeholder="Phone Number" value={checkoutForm.phone} onChange={(e) => setCheckoutForm({ ...checkoutForm, phone: e.target.value })} className="bg-white/10 border-white/20 text-white text-base" />
            <fieldset className="space-y-2 text-sm">
              <legend className="text-slate-400 mb-1">Pickup or delivery</legend>
              <div className="flex gap-4">
                <label className="flex gap-2"><input type="radio" name="fulfillment" checked={fulfillmentMethod === 'DELIVERY'} onChange={() => setFulfillmentMethod('DELIVERY')} /> Delivery</label>
                <label className="flex gap-2"><input type="radio" name="fulfillment" checked={fulfillmentMethod === 'PICKUP'} onChange={() => setFulfillmentMethod('PICKUP')} /> Pickup</label>
              </div>
              {fulfillmentMethod === 'PICKUP'
                ? <Input aria-label="Preferred pickup location" placeholder="Preferred pickup location" maxLength={500} value={pickupLocation} onChange={(e) => setPickupLocation(e.target.value)} className="bg-white/10 border-white/20 text-white text-base" />
                : <Input aria-label="Delivery address" placeholder="Delivery address" maxLength={500} value={checkoutForm.address} onChange={(e) => setCheckoutForm({ ...checkoutForm, address: e.target.value })} className="bg-white/10 border-white/20 text-white text-base" />}
            </fieldset>
            <Input placeholder="Coupon code (optional)" value={couponCode} onChange={(e) => setCouponCode(e.target.value)} className="bg-white/10 border-white/20 text-white text-base" />
            {customerProfile?.couponCode && couponCode === customerProfile.couponCode && (
              <div className="flex items-center gap-2 text-xs text-emerald-300 rounded-lg border border-emerald-500/25 bg-emerald-500/10 p-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" /> Your available 15% member coupon was entered automatically.
              </div>
            )}
            {(customerProfile?.freeJerseyCredits ?? 0) > 0 && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 space-y-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-amber-200">
                  <Gift className="w-4 h-4" /> Free jersey reward available
                </div>
                {rewardJerseys.length > 0 ? (
                  <>
                    <label className="flex items-center gap-2 text-xs text-slate-200">
                      <input
                        type="checkbox"
                        checked={!!redeemFreeJerseyProductId}
                        onChange={(e) => setRedeemFreeJerseyProductId(e.target.checked ? rewardJerseys[0].product.id : '')}
                      />
                      Apply one free-jersey credit to this order
                    </label>
                    {redeemFreeJerseyProductId && rewardJerseys.length > 1 && (
                      <select
                        value={redeemFreeJerseyProductId}
                        onChange={(e) => setRedeemFreeJerseyProductId(e.target.value)}
                        className="w-full rounded bg-slate-800 border border-white/10 p-2 text-xs text-white"
                      >
                        {rewardJerseys.map((item) => <option key={item.product.id} value={item.product.id}>{item.product.name}</option>)}
                      </select>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-slate-300">Add an eligible jersey to the cart to use this reward.</p>
                )}
              </div>
            )}
            <div>
              <p className="text-sm text-slate-400 mb-2">Payment Method</p>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { id: 'cod', label: fulfillmentMethod === 'PICKUP' ? 'Cash at Pickup' : 'Cash on Delivery', icon: Banknote },
                  { id: 'mobile', label: 'Mobile Money', icon: Smartphone },
                  { id: 'bank', label: 'Bank Transfer', icon: Building2 },
                  { id: 'bnpl', label: 'Buy Now Pay Later', icon: CreditCard },
                ].filter((m) => !liveCheckoutToken || m.id !== 'bank').map((m) => (
                  <Button
                    key={m.id}
                    variant={checkoutForm.paymentMethod === m.id ? 'default' : 'outline'}
                    onClick={() => setCheckoutForm({ ...checkoutForm, paymentMethod: m.id as CheckoutForm['paymentMethod'] })}
                    className={checkoutForm.paymentMethod === m.id ? 'bg-blue-600' : 'border-white/20 text-white'}
                  >
                    <m.icon className="w-4 h-4 mr-1" />
                    <span className="text-xs">{m.label}</span>
                  </Button>
                ))}
              </div>
            </div>

            {checkoutForm.paymentMethod === 'bnpl' && (
              <div className="rounded-lg border border-white/10 bg-white/5 p-3 space-y-2 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-slate-300 font-medium">BNPL eligibility</span>
                  {bnplLoading && <Loader2 className="w-4 h-4 animate-spin text-blue-300" />}
                </div>
                {!checkoutForm.phone.trim() ? (
                  <p className="text-slate-400">Enter buyer phone to check available credit.</p>
                ) : bnplEligibility?.eligible ? (
                  <div className="text-emerald-300 flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 mt-0.5" />
                    <span>Eligible — available credit {formatPrice(Number(bnplEligibility.availableCredit), bnplEligibility.currency)}</span>
                  </div>
                ) : (
                  <div className="text-amber-300 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 mt-0.5" />
                    <span>Not eligible yet{bnplEligibility?.reason ? ` (${bnplEligibility.reason})` : ''}. Choose another payment method or create a credit profile.</span>
                  </div>
                )}
                <label className="block text-xs text-slate-400">
                  Installment months
                  <select
                    value={installmentMonths}
                    onChange={(e) => setInstallmentMonths(Number(e.target.value))}
                    className="mt-1 w-full rounded bg-slate-800 border border-white/10 p-2 text-white"
                  >
                    {[1, 2, 3, 6, 12].map((m) => <option key={m} value={m}>{m} month{m > 1 ? 's' : ''}</option>)}
                  </select>
                </label>
              </div>
            )}

            <div className="border-t border-white/10 pt-3">
              <div className="flex justify-between font-bold"><span>Items total</span><span>{formatPrice(cartTotal, products[0]?.currency ?? 'TZS')}</span></div>
              <p className="text-xs text-slate-400 mt-2">The store will confirm your pickup or delivery details. Eligible discounts are applied when the order is confirmed.</p>
              {orderDiscount && orderDiscount.discountAmount > 0 && (
                <div className="text-xs text-emerald-300 mt-1">Discount applied: {formatPrice(orderDiscount.discountAmount, products[0]?.currency ?? 'TZS')}</div>
              )}
              {orderError && <div role="alert" className="text-sm text-red-300 mt-2">{orderError}</div>}
            </div>
            <Button
              onClick={handlePlaceOrder}
              disabled={!checkoutForm.name.trim() || !checkoutForm.phone.trim() || !fulfillmentLocation || placingOrder || (checkoutForm.paymentMethod === 'bnpl' && bnplEligibility?.eligible === false)}
              className="w-full bg-green-600 hover:bg-green-700 disabled:opacity-50"
            >
              {placingOrder && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Place Order
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {checkoutPayment && !orderConfirmed && (
        <button className="fixed bottom-4 right-4 z-30 rounded-lg bg-indigo-700 px-4 py-2 text-sm text-white" onClick={() => setOrderConfirmed(true)}>
          View payment for {checkoutPayment.orderNumber}
        </button>
      )}

      {/* Order and payment status */}

      <Dialog open={orderConfirmed} onOpenChange={setOrderConfirmed}>
        <DialogContent className={`${modernStore ? 'sf-dialog ' : ''}bg-slate-900 border-slate-700 text-white max-w-md`}>
          <div className="text-center py-6">
            {(!checkoutPayment || checkoutPayment.paymentState === 'PAID') && <CheckCircle2 className="w-16 h-16 text-green-400 mx-auto mb-4" />}
            <h2 className="text-xl font-bold mb-2">
              {checkoutPayment?.paymentState === 'PENDING' ? 'Awaiting payment'
                : checkoutPayment?.paymentState === 'PAID' ? 'Payment verified'
                  : checkoutPayment ? 'Payment update' : 'Order Confirmed!'}
            </h2>
            <p className="text-slate-400 mb-2">Your order number is</p>
            <p className="text-2xl font-mono font-bold text-blue-400 mb-4">{orderNumber}</p>
            {orderReceipt && (
              <pre className="text-left text-xs bg-black/40 rounded-lg p-3 overflow-auto max-h-40 whitespace-pre-wrap mb-4">{orderReceipt}</pre>
            )}
            {loyaltyMessage && (
              <div className="text-left text-sm text-amber-100 bg-amber-500/10 border border-amber-500/30 rounded-lg p-3 mb-4 flex items-start gap-2">
                <Gift className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{loyaltyMessage}</span>
              </div>
            )}
            <p className="text-sm text-slate-300">{checkoutPayment ? socialPaymentMessage[checkoutPayment.paymentState]
              : 'The store will contact you to confirm your pickup or delivery details.'}</p>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
