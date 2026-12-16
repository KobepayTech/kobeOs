import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './styles/global.css';
import App from './App';
import { detectAppSubdomain, detectTenantSubdomain } from './public/api';
import { hydrateTokens } from './lib/api';

/**
 * Routing for the standalone web bundle.
 *
 * Apps are reachable two ways:
 *
 *   Path form (works on the apex)        Subdomain form (wildcard DNS)
 *   ��������������������������������     ������������������������������
 *   /tuma                                tuma.kobeapptz.com
 *   /mzigo                               mzigo.kobeapptz.com  (alias: cargo.)
 *   /mzigo/track/{waybill}               mzigo.kobeapptz.com/track/{waybill}
 *   /me                                  me.kobeapptz.com
 *   /track/{ref}                         track.kobeapptz.com/{ref}
 *   /posys                               posys.kobeapptz.com
 *   /cargotz                             cargotz.kobeapptz.com
 *   /shop/{slug}                         {slug}.kobeapptz.com
 *
 * Special routes that don't follow the pattern:
 *   /sports/overlay         standalone OBS browser source
 *   /print/qr-card          printable room/table QR card
 *   /print/cargo-receipt    printable cargo receipt
 *   /p/{slug}/(room|table)  guest portal (also reached as {slug}.{base}/.)
 *   /m/{slug}               mobile webapp shell
 *   /display/orders         kitchen display system
 *
 * Everything else mounts the full OS shell.
 */
const publicPathPrefix = ((import.meta.env.VITE_PUBLIC_PATH_PREFIX as string | undefined) || '')
  .replace(/\/$/, '');
const browserPathname = window.location.pathname;
const pathname =
  publicPathPrefix && browserPathname.startsWith(publicPathPrefix)
    ? (browserPathname.slice(publicPathPrefix.length) || '/')
    : browserPathname;

// One-time provider setup page opened from the admin QR pairing flow.
const metaSetupToken = pathname === '/setup/meta' || pathname === '/setup/meta/'
  ? new URLSearchParams(window.location.search).get('token') || undefined
  : undefined;

// OAuth redirect landing. The dedicated screen stores provider tokens, verifies
// /users/me, and persists the user profile before opening the app.
const oauthMatch = pathname.match(/^\/oauth\/(google|tiktok|meta)\/?$/);
const oauthProvider = oauthMatch?.[1] as 'google' | 'tiktok' | 'meta' | undefined;

const tenantSub = detectTenantSubdomain();
const appSub = detectAppSubdomain();

// Subdomain-mapped routes - these short-circuit the path checks below
// so e.g. https://tuma.kobeapptz.com/anything renders Tuma.
const subTuma  = appSub === 'tuma';
const subMzigo = appSub === 'mzigo';
const subMe    = appSub === 'me';
const subTrack = appSub === 'track';
const subPosys = appSub === 'posys';
const subCargoTz = appSub === 'cargotz';
// Property module subdomains (#9)
const subProperty = appSub === 'property';
const subEstate   = appSub === 'estate';
const subPay      = appSub === 'pay';
const subContract = appSub === 'contract';

// Path helper - match a URL segment exactly (either the whole path is
// the segment, or the segment is followed by `/`). Prevents /me from
// eating /menu, /medical, /membership etc.
const seg = (p: string) => pathname === p || pathname.startsWith(p + '/');

const isOverlay           = pathname.startsWith('/sports/overlay');
const isPrintCard         = pathname.startsWith('/print/qr-card');
const isPrintCargoReceipt = pathname.startsWith('/print/cargo-receipt');
const isPublicGuest =
  pathname.startsWith('/p/') ||
  (tenantSub !== null && /^\/(room|table)\//i.test(pathname));
const retailRoute = pathname.match(/^\/erp(?:\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))?(?:\/(admin))?\/?$/i);
const isMobileWebapp    = pathname.startsWith('/m/');
const isKdsDisplay      = pathname.startsWith('/display/orders');
// Mzigo subdomain hosts both the public Mzigo console AND the waybill
// tracker at /track/{waybill}. Compute isMzigoTrack FIRST so its
// dispatch order in the if/else chain wins on mzigo.kobeapptz.com/track/.
const isMzigoTrack = (subMzigo && /^\/track\//i.test(pathname)) ||
                     pathname.startsWith('/mzigo/track/');
// Cargo tracking - only on the track subdomain or the /track/ apex
// path. Explicitly NOT when we're already on the mzigo subdomain,
// so mzigo.kobeapptz.com/track/. falls through to MzigoTrack.
const isPublicTracking  = !isMzigoTrack && (subTrack || pathname.startsWith('/track/'));
// Use `seg(.)` (whole-segment match) so /me doesn't eat /menu / /medical
// / /membership etc., and same for /tuma  /tumar, /posys  /posyss.
const isCustomerPortal  = subMe    || seg('/me');
const isTuma            = subTuma  || seg('/tuma');
const isMzigo = !isMzigoTrack && (subMzigo || seg('/mzigo'));
const isPosys = subPosys || seg('/posys');
// Exclude the public /ctz parcel tracker so it isn't shadowed by the ops
// console on the cargotz subdomain (where subCargoTz matches every path).
const isCargoTz = (subCargoTz || seg('/cargotz')) && !/^\/ctz(\/|$)/.test(pathname);
const isCoach = seg('/coach');
const isTransit = seg('/transit');
const isJumla = appSub === 'jumla' || seg('/jumla');
const isLala = appSub === 'lala' || seg('/lala');
const lalaPassportMatch = pathname.match(/^\/lala\/passport\/([A-Za-z0-9_-]{16,})\/?$/) || (appSub === 'lala' ? pathname.match(/^\/passport\/([A-Za-z0-9_-]{16,})\/?$/) : null);
const isCommercialClaim = seg('/claim-shop');
const liteStoreMatch = pathname.match(/^\/lite-shop\/([a-z0-9][a-z0-9-]{0,61}[a-z0-9]|[a-z0-9])\/?$/i);
const liteManageMatch = pathname.match(/^\/lite-manage\/([0-9a-f-]{36})\/?$/i);
const transitBoardMatch = pathname.match(/^\/transit-board\/([0-9a-f-]{36})\/?$/i);
// Public tenant storefront: subdomain slug (kelvinfashion.kobeapptz.com)
// or apex fallback (/shop/kelvinfashion). Regex validates that the slug
// looks like a valid DNS label so a hand-crafted URL can't route
// arbitrary strings into the ErpShop query.
const shopPathMatch = pathname.match(/^\/shop\/([a-z0-9][a-z0-9-]{0,61}[a-z0-9]|[a-z0-9])\/?/i);
const marketPathMatch = pathname.match(/^\/market\/([a-z0-9][a-z0-9-]{0,61}[a-z0-9]|[a-z0-9])\/?/i);
const shopSlug = shopPathMatch?.[1]?.toLowerCase() ?? null;
const publicCommerceSlug = tenantSub ?? marketPathMatch?.[1]?.toLowerCase() ?? shopSlug;

// Public hotel booking site: {slug}.kobeapptz.com/book or /book/{slug}
const bookPathMatch = pathname.match(/^\/book\/([a-z0-9][a-z0-9-]{0,61}[a-z0-9]|[a-z0-9])\/?/i);
const bookingSlug = tenantSub ?? (bookPathMatch?.[1]?.toLowerCase() ?? null);
const isHotelBooking = seg('/book') && !!bookingSlug;

// Public payout-receipt view - the China Cashier receipt QR lands here.
// /r/{token} shows the receipt details + Pending/Paid status, no auth.
const receiptMatch = pathname.match(/^\/r\/([a-f0-9]{8,})\/?$/i);
const receiptToken = receiptMatch?.[1] ?? null;

// Public Cargo TZ parcel tracker - the parcel QR opens /ctz/{tracking}.
// Also reachable as bare /ctz to type a number.
const ctzMatch = pathname.match(/^\/ctz(?:\/([A-Za-z0-9-]+))?\/?$/);
const isCtzTrack = !!ctzMatch;
const ctzTracking = ctzMatch?.[1] ?? '';

// On a module subdomain (pay./estate./contract.) the token may be the first
// path segment, e.g. pay.kobeapptz.com/D8487KXS.
const bareCode = (pathname.match(/^\/([A-Za-z0-9]{8})\/?$/)?.[1] ?? '').toUpperCase();

// Public rent-collection panel for banks/agents: /pay, /pay/{CODE}, or pay.*
const payMatch = pathname.match(/^\/pay(?:\/([A-Za-z0-9]{8,16}))?\/?$/i);
const isRentPay = !!payMatch || subPay;
const rentPayCode = (payMatch?.[1] || (subPay ? pathname.match(/^\/([A-Za-z0-9]{8,16})\/?$/)?.[1] : '') || '').toUpperCase();

// Public tenant portal (scanned estate QR): /estate, /estate/{CODE}, or estate.*
const estateMatch = pathname.match(/^\/estate(?:\/([A-Za-z0-9]{1,8}))?\/?$/i);
const isEstate = !!estateMatch || subEstate;
const estateCode = (estateMatch?.[1]?.toUpperCase()) || (subEstate ? bareCode : '');

// Public lawyer/contract portal: /contract, /contract/{CODE}, or contract.*
const contractMatch = pathname.match(/^\/contract(?:\/([A-Za-z0-9]{1,8}))?\/?$/i);
const isContract = !!contractMatch || subContract;
const contractCode = (contractMatch?.[1]?.toUpperCase()) || (subContract ? bareCode : '');

// Public branded cargo landing: /cg/{slug}.
const cargoSiteMatch = pathname.match(/^\/cg\/([a-z0-9][a-z0-9-]{0,61}[a-z0-9]|[a-z0-9])\/?$/i);
const cargoSiteSlug = cargoSiteMatch?.[1] ?? '';
const isCargoSite = !!cargoSiteSlug;

// KobePay remittance: sender live portal /remit/{portalToken}; cashier scanner
// at /rc; a scanned claim opens directly at /rc/{CODE}.
const remitMatch = pathname.match(/^\/remit\/([A-Za-z0-9_-]{16,})\/?$/);
const remitPortalToken = remitMatch?.[1] ?? '';
const isRemitCashierScanner = /^\/rc\/?$/i.test(pathname);
const remitCashierMatch = pathname.match(/^\/rc\/([A-Za-z0-9]{8})\/?$/);
const remitCashierCode = (remitCashierMatch?.[1] ?? '').toUpperCase();

// Live-sale buyer checkout (from the BUY reservation link): /live/pay/{token}
const livePayMatch = pathname.match(/^\/live\/pay\/([A-Za-z0-9_-]{16,})\/?$/);
const livePayToken = livePayMatch?.[1] ?? '';

// Permanent Kobe Live Catalog: /live (uses the store subdomain) or /@seller
const liveHandleMatch = pathname.match(/^\/@([a-z0-9_.-]{1,63})\/?$/i);
const isLiveCatalog = !livePayToken && (pathname.replace(/\/$/, '') === '/live' || !!liveHandleMatch);
const liveCatalogSlug = liveHandleMatch?.[1] ?? (tenantSub ?? '');

// Kobepay Pro supplier portal (tokenised, no login): /kobepay/supplier/{token}
const supplierPortalMatch = pathname.match(/^\/kobepay\/supplier\/([A-Za-z0-9_-]{16,})\/?$/);
const supplierPortalToken = supplierPortalMatch?.[1] ?? '';

// Kobepay Pro parent/student wallet (tokenised, no login): /kobepay/me/{token}
const studentPortalMatch = pathname.match(/^\/kobepay\/me\/([A-Za-z0-9_-]{16,})\/?$/);
const studentPortalToken = studentPortalMatch?.[1] ?? '';

// Kobe Live Ads public surfaces. Live on the kobe.live domain at /@handle,
// /a/<code>, /overlay/<token>; on the main app they live under /kobelive/* so
// they never collide with the live-sales /@seller catalog.
const isKobeLiveHost = window.location.hostname === 'kobe.live' || window.location.hostname.startsWith('live.');
const liveAdsActive = isKobeLiveHost || pathname.startsWith('/kobelive');
const liveAdsPath = isKobeLiveHost ? pathname : (pathname.replace(/^\/kobelive/, '') || '/');
const liveOverlayMatch = liveAdsActive ? liveAdsPath.match(/^\/overlay\/([a-f0-9]{16,})\/?$/i) : null;
const liveQrMatch = liveAdsActive ? liveAdsPath.match(/^\/a\/([A-Za-z0-9]{4,})\/?$/) : null;
const liveSponsorMatch = liveAdsActive ? liveAdsPath.match(/^\/@([a-z0-9_.-]{2,40})\/?$/i) : null;

// Public AI Receptionist chat widget for a business: /reception/<slug>
const receptionMatch = pathname.match(/^\/reception\/([a-z0-9][a-z0-9-]{0,61}[a-z0-9]|[a-z0-9])\/?$/i);

const mount = (node: ReactNode) => {
  void hydrateTokens().finally(() => {
    createRoot(document.getElementById('root')!).render(node);
  });
};

if (pathname === '/kobetech-admin' || pathname === '/kobetech-admin/') {
  import('./apps/kobetech-admin').then(({ default: KobetechAdmin }) => mount(<KobetechAdmin />));
} else if (metaSetupToken) {
  import('./components/MetaSetupPage').then(({ default: MetaSetupPage }) => mount(<MetaSetupPage token={metaSetupToken} />));
} else if (oauthProvider) {
  import('./components/OAuthCallback').then(({ default: OAuthCallback }) => mount(<OAuthCallback provider={oauthProvider} />));
} else if (receptionMatch) {
  import('./public/ReceptionWidget').then(({ default: ReceptionWidget }) => mount(<ReceptionWidget slug={receptionMatch[1]} />));
} else if (liveOverlayMatch) {
  import('./public/LiveOverlay').then(({ default: LiveOverlay }) => mount(<LiveOverlay token={liveOverlayMatch[1]} />));
} else if (liveQrMatch) {
  import('./public/LiveSponsor').then(({ default: LiveSponsor }) => mount(<LiveSponsor code={liveQrMatch[1]} />));
} else if (liveSponsorMatch) {
  import('./public/LiveSponsor').then(({ default: LiveSponsor }) => mount(<LiveSponsor handle={liveSponsorMatch[1]} />));
} else if (isOverlay) {
  import('./apps/kobe-sports/OverlayPage').then(({ default: OverlayPage }) => mount(<OverlayPage />));
} else if (isPrintCard) {
  import('./public/QrCard').then(({ default: QrCard }) => mount(<QrCard />));
} else if (isPrintCargoReceipt) {
  import('./public/CargoReceipts').then(({ default: CargoReceipts }) => mount(<CargoReceipts />));
} else if (isPublicGuest) {
  import('./public/GuestPortal').then(({ default: GuestPortal }) => mount(<GuestPortal />));
} else if (retailRoute) {
  import('./apps/retail-workspace').then(({ default: RetailWorkspace }) =>
    mount(<RetailWorkspace slug={retailRoute[1]?.toLowerCase() ?? tenantSub ?? ''} basePath={browserPathname.replace(/\/admin\/?$/i, '')} admin={Boolean(retailRoute[2])} />));
} else if (pathname === '/apps' || pathname === '/apps/') {
  import('./public/OnlineApps').then(({ default: OnlineApps }) => mount(<OnlineApps store={tenantSub} />));
} else if (isMobileWebapp) {
  import('./mobile/MobileRoot').then(({ default: MobileRoot }) => mount(<MobileRoot />));
} else if (isKdsDisplay) {
  import('./apps/pos-kds/KdsDisplay').then(({ default: KdsDisplay }) => mount(<KdsDisplay />));
} else if (isPublicTracking) {
  import('./public/CargoTrack').then(({ default: CargoTrack }) => mount(<CargoTrack />));
} else if (isCustomerPortal) {
  import('./public/CustomerPortal').then(({ default: CustomerPortal }) => mount(<CustomerPortal />));
} else if (isTuma) {
  import('./public/Tuma').then(({ default: Tuma }) => mount(<Tuma />));
} else if (isMzigoTrack) {
  import('./public/MzigoTrack').then(({ default: MzigoTrack }) => mount(<MzigoTrack />));
} else if (isMzigo) {
  import('./public/Mzigo').then(({ default: Mzigo }) => mount(<Mzigo />));
} else if (isPosys) {
  // POSys lives as a desktop OS app but is also reachable standalone
  // via posys.kobeapptz.com / /posys. Same module, no wrapper needed.
  Promise.all([
    import('./apps/posys/index'),
    import('./components/KobeWebAppAssistant'),
  ]).then(([{ default: Posys }, { default: KobeWebAppAssistant }]) =>
    mount(<><Posys /><KobeWebAppAssistant appId="posys" contextLabel="POSys" /></>));
} else if (isCargoTz) {
  const base = `${publicPathPrefix}/cargotz`;
  const roleSeg = pathname.replace(/^\/cargotz(?=\/|$)/, '').split('/').filter(Boolean)[0];
  if (roleSeg === 'collect') {
    import('./apps/cargo-tz-ops/collector').then(({ default: CargoTzCollector }) =>
      mount(<CargoTzCollector startUrl={`${base}/collect`} />));
  } else {
    const roles = { receive: 'intake', dispatch: 'dispatch', load: 'loading', destination: 'destination', warehouse: 'warehouse', owner: 'dashboard', board: 'board' } as const;
    const role = roles[roleSeg as keyof typeof roles] ?? 'intake';
    const handoffReference = role === 'intake' ? new URLSearchParams(window.location.search).get('handoff') ?? undefined : undefined;
    Promise.all([
      import('./apps/cargo-tz-ops/index'),
      import('./components/KobeWebAppAssistant'),
    ]).then(([{ default: CargoTzOps }, { default: KobeWebAppAssistant }]) => mount(<>
      <div className="h-[100dvh] w-screen overflow-hidden"><CargoTzOps role={role} standaloneBase={base} handoffReference={handoffReference} /></div>
      <KobeWebAppAssistant appId="cargo" contextLabel="CargoTZ Operations" />
    </>));
  }
} else if (isCoach) {
  // Kobe Coach - installable coach/team-admin PWA (standalone at /coach).
  Promise.all([
    import('./apps/kobe-coach/index'),
    import('./components/KobeWebAppAssistant'),
  ]).then(([{ default: KobeCoach }, { default: KobeWebAppAssistant }]) =>
    mount(<>
      <div className="h-screen w-screen overflow-hidden"><KobeCoach /></div>
      <KobeWebAppAssistant appId="kobe-coach" contextLabel="Kobe Coach" />
    </>));
} else if (isTransit) {
  // KobeOS Transit - installable operations/compliance PWA.
  Promise.all([
    import('./apps/kobe-transit/index'),
    import('./components/KobeWebAppAssistant'),
  ]).then(([{ default: KobeTransit }, { default: KobeWebAppAssistant }]) =>
    mount(<>
      <div className="h-screen w-screen overflow-hidden"><KobeTransit /></div>
      <KobeWebAppAssistant appId="kobe-transit" contextLabel="KobeOS Transit" />
    </>));
} else if (isJumla) {
  import('./public/Jumla').then(({ default: Jumla }) => mount(<Jumla />));
} else if (lalaPassportMatch) {
  import('./public/LalaPassport').then(({ default: LalaPassport }) => mount(<LalaPassport token={lalaPassportMatch[1]} />));
} else if (isLala) {
  import('./public/Lala').then(({ default: Lala }) => mount(<Lala />));
} else if (isCommercialClaim) {
  import('./public/CommercialClaim').then(({ default: CommercialClaim }) => mount(<CommercialClaim />));
} else if (liteStoreMatch || liteManageMatch) {
  import('./public/LiteStore').then(({ default: LiteStore }) => mount(<LiteStore slug={liteStoreMatch?.[1]?.toLowerCase()} businessId={liteManageMatch?.[1]} />));
} else if (transitBoardMatch) {
  import('./public/TransitBoard').then(({ default: TransitBoard }) =>
    mount(<TransitBoard ownerId={transitBoardMatch[1]} />));
} else if (isHotelBooking && bookingSlug) {
  // Public hotel booking site: {slug}.kobeapptz.com/book or /book/{slug}
  import('./public/HotelBooking').then(({ default: HotelBooking }) => mount(<HotelBooking slug={bookingSlug} />));
} else if (receiptToken) {
  // Public payout-receipt view (scanned QR): /r/{token}
  import('./public/Receipt').then(({ default: Receipt }) => mount(<Receipt token={receiptToken} />));
} else if (isCtzTrack) {
  // Public Cargo TZ parcel tracker (scanned QR): /ctz/{tracking}
  import('./public/CargoTzTrack').then(({ default: CargoTzTrack }) => mount(<CargoTzTrack tracking={ctzTracking} />));
} else if (isRentPay) {
  // Public bank/agent rent-collection panel: /pay or /pay/{CODE}
  import('./public/RentPay').then(({ default: RentPay }) => mount(<RentPay code={rentPayCode} />));
} else if (isEstate) {
  // Public tenant portal (scanned estate QR): /estate or /estate/{CODE}
  import('./public/PropertyPortal').then(({ default: PropertyPortal }) => mount(<PropertyPortal code={estateCode} />));
} else if (isContract) {
  // Public lawyer/contract portal: /contract or /contract/{CODE}
  import('./public/LawyerPortal').then(({ default: LawyerPortal }) => mount(<LawyerPortal code={contractCode} />));
} else if (remitPortalToken) {
  // Sender's live remittance portal: /remit/{portalToken}
  import('./public/Remittance').then(({ default: Remittance }) => mount(<Remittance portalToken={remitPortalToken} />));
} else if (isRemitCashierScanner) {
  // Cashier opens this once, then only scans QR codes.
  import('./public/RemittanceCashierScanner').then(({ default: RemittanceCashierScanner }) => mount(<RemittanceCashierScanner />));
} else if (remitCashierCode) {
  // Cashier redeem page for a scanned remittance QR: /rc/{CODE}
  import('./public/RemittanceCashier').then(({ default: RemittanceCashier }) => mount(<RemittanceCashier code={remitCashierCode} />));
} else if (livePayToken) {
  // Live-sale buyer checkout from the BUY reservation link: /live/pay/{token}
  import('./public/LivePay').then(({ default: LivePay }) => mount(<LivePay token={livePayToken} />));
} else if (isLiveCatalog) {
  // Permanent Kobe Live Catalog: /live or /@seller
  import('./public/LiveCatalog').then(({ default: LiveCatalog }) => mount(<LiveCatalog slug={liveCatalogSlug} />));
} else if (supplierPortalToken) {
  // Kobepay Pro supplier portal: /kobepay/supplier/{token}
  import('./public/SupplierPortal').then(({ default: SupplierPortal }) => mount(<SupplierPortal token={supplierPortalToken} />));
} else if (studentPortalToken) {
  // Kobepay Pro parent/student wallet: /kobepay/me/{token}
  import('./public/StudentWallet').then(({ default: StudentWallet }) => mount(<StudentWallet token={studentPortalToken} />));
} else if (isCargoSite) {
  // Public branded cargo landing: /cg/{slug}
  import('./public/CargoSite').then(({ default: CargoSite }) => mount(<CargoSite slug={cargoSiteSlug} />));
} else if (subProperty) {
  // Property management app, standalone via property.kobeapptz.com (#9)
  Promise.all([
    import('./apps/property/PropEasy'),
    import('./components/KobeWebAppAssistant'),
  ]).then(([{ default: PropEasy }, { default: KobeWebAppAssistant }]) =>
    mount(<>
      <div className="h-screen w-screen overflow-hidden"><PropEasy /></div>
      <KobeWebAppAssistant appId="property" contextLabel="Kobe Properties" />
    </>));
} else if (publicCommerceSlug) {
  // Wildcard subdomains can represent either a merchant storefront or an
  // auto-generated commercial-property marketplace. Resolve the slug against
  // the API first so existing merchant domains keep working unchanged.
  // Path fallbacks: /shop/<business> and /market/<property>.
  import('./public/PublicCommerceSlug').then(({ default: PublicCommerceSlug }) =>
    mount(<PublicCommerceSlug slug={publicCommerceSlug} pathname={pathname} />));
} else {
  mount(<App />);
}
