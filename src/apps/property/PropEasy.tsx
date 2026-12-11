import { useKobeCopy } from '@/lib/kobe-language';
import PrintRentOrderControl from '../property-payments/PrintRentOrderControl';
import PropertyIntelligence from './PropertyIntelligence';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2, CheckCircle2, ExternalLink, FileText, Globe2, Home, Loader2, Plus, QrCode, Receipt, RefreshCw,
  Search, ShieldCheck, Users, Wallet, X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { LeasesTab, ArrearsTab, ScreeningTab } from './PropertyOps';
import { QRCodeSVG } from 'qrcode.react';
import PropertyKds from './PropertyKds';
import './property-workspace.css';

type PropertyType = 'residential' | 'commercial' | 'mixed';
type UnitStatus = 'vacant' | 'occupied' | 'turnover' | 'unavailable' | 'maintenance';
type TenantStatus = 'active' | 'past' | 'pending' | 'late' | 'moving_out';

interface PropertyRow {
  id: string;
  name: string;
  address?: string;
  city?: string;
  plotNo?: string;
  blockNo?: string;
  type?: PropertyType;
  totalUnits?: number;
  imageUrl?: string;
  notes?: string;
  publicSlug?: string | null;
  marketplaceEnabled?: boolean;
  marketplaceTagline?: string;
  marketplaceBrandColor?: string;
}

interface UnitRow {
  id: string;
  propertyId: string;
  unitNumber: string;
  type?: string;
  bedrooms?: number;
  bathrooms?: number;
  floor?: string;
  rentAmount?: number | string;
  currency?: string;
  status?: UnitStatus;
}

interface TenantRow {
  id: string;
  unitId?: string | null;
  name: string;
  phone: string;
  email?: string;
  leaseStart?: string;
  leaseEnd?: string;
  status?: TenantStatus;
  notes?: string;
}

interface PaymentRow {
  id: string;
  tenantId: string;
  unitId: string;
  amount: number | string;
  currency: string;
  forMonth: string;
  paidAt: string;
  method?: string;
  reference?: string;
}

interface MarketplaceMap {
  property: PropertyRow;
  floors: Array<{ id: string; name: string; code: string; level: number; shopCount: number }>;
  shops: Array<{ id: string; floorId: string; unitNumber: string; publicCode: string; status: 'AVAILABLE' | 'CLAIMED' | 'INACTIVE'; businessId?: string | null; categoryId?: string }>;
  businesses: Array<{ id: string; name: string; publicSlug: string; phone?: string; tier?: string }>;
}

type Tab = 'intelligence' | 'portfolio' | 'properties' | 'units' | 'tenants' | 'leases' | 'arrears' | 'screening' | 'payments' | 'marketplace' | 'kds';
const money = (n: number | string, c = 'TZS') => `${c === 'TZS' ? 'TSh ' : `${c} `}${Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const shortDate = (v?: string) => v ? new Date(v).toLocaleDateString() : '—';

const primaryTabs = [
  ['portfolio', 'Overview', Building2], ['properties', 'Properties', Home],
  ['tenants', 'Tenants', Users], ['payments', 'Collections', Receipt],
] as const;
const secondaryTabs = [
  ['units', 'Units', Home], ['leases', 'Leases', FileText], ['arrears', 'Arrears', Receipt],
  ['kds', 'Owner KDS', Building2], ['intelligence', 'Intelligence', Wallet],
  ['screening', 'Screening', ShieldCheck], ['marketplace', 'Marketplace', Globe2],
] as const;

const tabName = Object.fromEntries([...primaryTabs, ...secondaryTabs].map(([id, label]) => [id, label])) as Record<Tab, string>;

const swTabName: Record<Tab, string> = {
  portfolio: 'Muhtasari', properties: 'Majengo', units: 'Vitengo', tenants: 'Wapangaji',
  leases: 'Mikataba', arrears: 'Madeni ya kodi', payments: 'Makusanyo', kds: 'Ubao wa mmiliki',
  intelligence: 'Uchambuzi', screening: 'Uhakiki', marketplace: 'Soko',
};

export default function PropEasyApp({ onSetup }: { onSetup?: () => void }) {
  const t = useKobeCopy();
  const title = (id: Tab) => t(tabName[id], swTabName[id]);
  const [tab, setTab] = useState<Tab>('portfolio');
  const [properties, setProperties] = useState<PropertyRow[]>([]);
  const [units, setUnits] = useState<UnitRow[]>([]);
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [selectedPropertyId, setSelectedPropertyId] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modal, setModal] = useState<'property' | 'unit' | 'tenant' | 'payment' | null>(null);
  const [marketplaceMap, setMarketplaceMap] = useState<MarketplaceMap | null>(null);
  const [marketplaceLoading, setMarketplaceLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [p, u, t, pay] = await Promise.all([
        api<PropertyRow[]>('/property/properties', { offlineFallback: false }),
        api<UnitRow[]>('/property/units', { offlineFallback: false }),
        api<TenantRow[]>('/property/tenants', { offlineFallback: false }),
        api<PaymentRow[]>('/property/payments', { offlineFallback: false }),
      ]);
      const props = Array.isArray(p) ? p : [];
      setProperties(props);
      setUnits(Array.isArray(u) ? u : []);
      setTenants(Array.isArray(t) ? t : []);
      setPayments(Array.isArray(pay) ? pay : []);
      setSelectedPropertyId((current) => props.some((p) => p.id === current) ? current : '');
    } catch (e) {
      setProperties([]); setUnits([]); setTenants([]); setPayments([]);
      setError((e as Error).message || 'Could not load Property.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (tab !== 'marketplace' || !selectedPropertyId) { setMarketplaceMap(null); return; }
    let active = true;
    setMarketplaceLoading(true);
    api<MarketplaceMap>(`/commerce/properties/${selectedPropertyId}/map`, { offlineFallback: false })
      .then((value) => { if (active) setMarketplaceMap(value); })
      .catch((reason) => { if (active) setError((reason as Error).message || 'Could not load marketplace.'); })
      .finally(() => { if (active) setMarketplaceLoading(false); });
    return () => { active = false; };
  }, [tab, selectedPropertyId]);

  const unitById = useMemo(() => new Map(units.map((u) => [u.id, u])), [units]);
  const propertyById = useMemo(() => new Map(properties.map((p) => [p.id, p])), [properties]);
  const tenantById = useMemo(() => new Map(tenants.map((t) => [t.id, t])), [tenants]);
  const visibleUnits = selectedPropertyId ? units.filter((u) => u.propertyId === selectedPropertyId) : units;
  const visibleTenantIds = new Set(visibleUnits.map((u) => u.id));
  const visibleTenants = selectedPropertyId ? tenants.filter((t) => !t.unitId || visibleTenantIds.has(t.unitId)) : tenants;
  const q = search.trim().toLowerCase();

  const scopedProperties = selectedPropertyId ? properties.filter((p) => p.id === selectedPropertyId) : properties;
  const scopedPayments = selectedPropertyId ? payments.filter((p) => unitById.get(p.unitId)?.propertyId === selectedPropertyId) : payments;
  const occupied = visibleUnits.filter((u) => u.status === 'occupied').length;
  const currency = visibleUnits.find((u) => u.currency)?.currency ?? scopedPayments.find((p) => p.currency)?.currency ?? 'TZS';
  const rentCurrencies = new Set(visibleUnits.map((u) => u.currency || currency));
  const paymentCurrencies = new Set(scopedPayments.map((p) => p.currency || currency));
  const rentRoll = visibleUnits.reduce((sum, u) => sum + Number(u.rentAmount || 0), 0);
  const paidTotal = scopedPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const hasData = Boolean(properties.length || units.length || tenants.length || payments.length);
  const showsSearch = ['portfolio', 'properties', 'units', 'tenants', 'payments'].includes(tab);
  const switchTo = (next: Tab) => { setTab(next); setSearch(''); };
  const tabs = (items: typeof primaryTabs | typeof secondaryTabs) => items.map(([id, , Icon]) =>
    <button type="button" key={id} onClick={() => switchTo(id)} aria-current={tab === id ? 'page' : undefined}>
      <Icon aria-hidden="true" className="h-4 w-4" />{title(id)}
    </button>,
  );

  return (
    <div className="property-workspace" data-surface="light">
      <aside className="property-rail">
        <nav aria-label={t("Property workspace", "Eneo la usimamizi wa majengo")}>{tabs(primaryTabs)}</nav>
        <nav aria-label={t("Property tools", "Zana za majengo")}>{tabs(secondaryTabs)}</nav>
      </aside>
      <div className="property-content">
      <header className="property-section-heading">
        <div className="min-w-0">
          <h1>{title(tab)}</h1>
          <p>{tab === 'portfolio' ? t('Occupancy, rent and collections from your saved records.', 'Ujazaji wa vitengo, kodi na makusanyo kutoka kwenye rekodi zako.') : tab === 'payments' ? t('Review and record rent collections.', 'Kagua na rekodi makusanyo ya kodi.') : null}</p>
        </div>
        <div className="property-section-controls">
          {!!properties.length && <label className="property-scope"><span>{t("Show", "Onyesha")}</span><select aria-label={t("Filter by property", "Chuja kwa jengo")} value={selectedPropertyId} onChange={(e) => setSelectedPropertyId(e.target.value)} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold">
            <option value="">{t("All properties", "Majengo yote")}</option>{properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>}
          <button type="button" aria-label={t("Refresh property data", "Sasisha taarifa za majengo")} onClick={() => void load()} disabled={loading}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50">
            <RefreshCw aria-hidden="true" className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      {tab === 'kds' ? (
        <main className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
          <PropertyKds propertyId={selectedPropertyId} />
        </main>
      ) : <main className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4">
        {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"><b>Could not refresh property records.</b> {error}</div>}
        {tab === 'portfolio' && !loading && !error && hasData && <div className="property-metrics">
          <Metric label={t("Properties", "Majengo")} value={String(scopedProperties.length)} icon={<Building2 />} />
          <Metric label={t("Units occupied", "Vitengo vilivyokaliwa")} value={`${occupied} / ${visibleUnits.length}`} icon={<Home />} />
          <Metric label={t("Rent roll", "Kodi inayotarajiwa")} value={rentCurrencies.size > 1 ? 'Multiple currencies' : money(rentRoll, currency)} icon={<Wallet />} />
          <Metric label={t("Payments recorded", "Malipo yaliyorekodiwa")} value={paymentCurrencies.size > 1 ? 'Multiple currencies' : money(paidTotal, scopedPayments[0]?.currency ?? currency)} icon={<Receipt />} />
        </div>}
        {tab === 'portfolio' && !loading && !error && !hasData && <section className="property-start">
          <div><p>{t("GET STARTED", "ANZA")}</p><h2>{t("Set up your first property", "Ongeza jengo lako la kwanza")}</h2><span>{t("Add a building and its units. Your rent and occupancy totals will appear once you save records.", "Ongeza jengo na vitengo vyake. Muhtasari wa kodi na vitengo utaonekana baada ya kuhifadhi taarifa.")}</span></div>
          <button type="button" onClick={() => onSetup ? onSetup() : setModal('property')} className="property-primary"><Plus aria-hidden="true" className="h-4 w-4" /> {t("Set up property", "Andaa jengo")}</button>
        </section>}
        {showsSearch && !error && (tab !== 'portfolio' || hasData) && <div className="property-list-toolbar">
          <div className="relative flex-1 max-w-lg"><Search aria-hidden="true" className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input aria-label={t(`Search ${tabName[tab].toLowerCase()}`, `Tafuta ${swTabName[tab].toLowerCase()}`)} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tab === 'portfolio' || tab === 'properties' ? t('Search properties', 'Tafuta majengo') : t(`Search ${tabName[tab].toLowerCase()}`, `Tafuta ${swTabName[tab].toLowerCase()}`)} className="w-full h-10 rounded-xl bg-white border border-slate-200 pl-9 pr-3 text-sm outline-none focus:border-blue-400" /></div>
          {tab === 'properties' && <button type="button" onClick={() => setModal('property')} className="property-primary"><Plus aria-hidden="true" className="h-4 w-4" /> Add property</button>}
          {(tab === 'units' || tab === 'tenants' || tab === 'payments') && <button type="button" onClick={() => setModal(tab === 'units' ? 'unit' : tab === 'tenants' ? 'tenant' : 'payment')} className="property-primary"><Plus aria-hidden="true" className="h-4 w-4" /> {tab === 'units' ? 'Add unit' : tab === 'tenants' ? 'Add tenant' : 'Record payment'}</button>}
        </div>}

        {error && showsSearch ? null : loading && !hasData ? <div role="status" aria-label="Loading property records" className="py-24 grid place-items-center text-slate-400"><Loader2 className="h-6 w-6 animate-spin" /></div> : tab === 'portfolio' || tab === 'properties' ? (
          tab === 'portfolio' && !hasData ? null : <Portfolio rows={scopedProperties.filter((p) => !q || `${p.name} ${p.address ?? ''} ${p.city ?? ''}`.toLowerCase().includes(q))} units={units} tenants={tenants} payments={payments} onSelect={(id) => { setSelectedPropertyId(id); switchTo('units'); }} />
        ) : tab === 'intelligence' ? (
          <PropertyIntelligence propertyId={selectedPropertyId} onChanged={load} />
        ) : tab === 'units' ? (
          <Units rows={visibleUnits.filter((u) => !q || `${u.unitNumber} ${u.type ?? ''} ${u.floor ?? ''}`.toLowerCase().includes(q))} propertyById={propertyById} />
        ) : tab === 'tenants' ? (
          <Tenants rows={visibleTenants.filter((t) => !q || `${t.name} ${t.phone} ${t.email ?? ''}`.toLowerCase().includes(q))} unitById={unitById} propertyById={propertyById} payments={payments} />
        ) : tab === 'leases' ? (
          <LeasesTab tenants={tenants} units={units} currency={currency} />
        ) : tab === 'arrears' ? (
          <ArrearsTab tenants={tenants} units={units} currency={currency} />
        ) : tab === 'screening' ? (
          <ScreeningTab tenants={tenants} units={units} />
        ) : tab === 'marketplace' ? (
          <MarketplaceAdmin map={marketplaceMap} loading={marketplaceLoading} property={propertyById.get(selectedPropertyId)} />
        ) : (
          <Payments rows={payments.filter((p) => {
            const t = tenantById.get(p.tenantId); const u = unitById.get(p.unitId);
            const inProperty = !selectedPropertyId || u?.propertyId === selectedPropertyId;
            return inProperty && (!q || `${t?.name ?? ''} ${p.reference ?? ''} ${p.method ?? ''}`.toLowerCase().includes(q));
          })} tenantById={tenantById} unitById={unitById} />
        )}
      </main>}
      </div>

      {modal && <CreateModal mode={modal} properties={properties} units={units} tenants={tenants} selectedPropertyId={selectedPropertyId} onClose={() => setModal(null)} onSaved={async () => { setModal(null); await load(); }} />}
    </div>
  );
}

function Portfolio({ rows, units, tenants, payments, onSelect }: { rows: PropertyRow[]; units: UnitRow[]; tenants: TenantRow[]; payments: PaymentRow[]; onSelect: (id: string) => void }) {
  if (!rows.length) return <Panel><Empty title="No properties yet" body="Add the first property, then add its units and tenants." /></Panel>;
  return <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">{rows.map((p) => { const pu = units.filter((u) => u.propertyId === p.id); const unitIds = new Set(pu.map((u) => u.id)); const pt = tenants.filter((t) => t.unitId && unitIds.has(t.unitId)); const pp = payments.filter((pay) => unitIds.has(pay.unitId)); const cur = pu.find((u) => u.currency)?.currency ?? pp[0]?.currency ?? 'TZS'; return <button key={p.id} onClick={() => onSelect(p.id)} className="text-left rounded-2xl bg-white border border-slate-200 p-5 hover:border-blue-300 hover:shadow-sm"><div className="flex items-start"><div className="h-11 w-11 rounded-xl bg-blue-50 text-blue-700 grid place-items-center"><Building2 className="h-5 w-5" /></div><span className="ml-auto text-[10px] uppercase font-black text-slate-400">{p.type ?? 'property'}</span></div><h3 className="font-black mt-4">{p.name}</h3><p className="text-xs text-slate-500 mt-1">{[p.address, p.city].filter(Boolean).join(', ') || 'No address saved'}</p><div className="grid grid-cols-3 gap-2 mt-4"><Mini label="Units" value={String(pu.length)} /><Mini label="Tenants" value={String(pt.length)} /><Mini label="Collected" value={money(pp.reduce((s, x) => s + Number(x.amount || 0), 0), cur)} /></div>{p.marketplaceEnabled && p.publicSlug && <div className="mt-3 rounded-xl border border-emerald-100 bg-emerald-50 px-3 py-2"><span className="inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-wide text-emerald-700"><Globe2 className="h-3 w-3" /> Marketplace live</span><span className="mt-1 block truncate text-[10px] font-bold text-emerald-900">https://{p.publicSlug}.kobeapptz.com</span></div>}</button>; })}</div>;
}

function MarketplaceAdmin({ map, loading, property }: { map: MarketplaceMap | null; loading: boolean; property?: PropertyRow }) {
  if (!property) return <Panel><Empty title="Select a property" body="Choose a property to manage its public marketplace." /></Panel>;
  if (property.type === 'residential') return <Panel><Empty title="Residential property" body="Automatic storefronts and Shop IDs are created for commercial and mixed properties." /></Panel>;
  if (loading && !map) return <Panel><div className="py-20 grid place-items-center text-slate-400"><Loader2 className="h-6 w-6 animate-spin" /></div></Panel>;
  const slug = map?.property.publicSlug || property.publicSlug;
  if (!map || !slug) return <Panel><Empty title="Marketplace is being provisioned" body="Save or refresh the property and KobeOS will assign its public domain and Shop IDs automatically." /></Panel>;
  const businessById = new Map(map.businesses.map((business) => [business.id, business]));
  const floorById = new Map(map.floors.map((floor) => [floor.id, floor]));
  const publicUrl = `https://${slug}.kobeapptz.com`;
  return <div className="space-y-4">
    <section className="overflow-hidden rounded-3xl bg-[#10223f] text-white shadow-sm">
      <div className="p-5 sm:p-6 flex flex-col gap-5 sm:flex-row sm:items-center">
        <div className="grid h-14 w-14 place-items-center rounded-2xl bg-emerald-300 text-[#10223f]"><Globe2 className="h-7 w-7" /></div>
        <div className="min-w-0 flex-1"><span className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-300">Public marketplace</span><h2 className="mt-1 text-2xl font-black">{map.property.name}</h2><p className="mt-1 truncate text-xs text-white/55">{publicUrl}</p></div>
        <a href={publicUrl} target="_blank" rel="noreferrer" className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-white px-4 text-xs font-black text-[#10223f]">Open marketplace <ExternalLink className="h-4 w-4" /></a>
      </div>
      <div className="grid grid-cols-3 border-t border-white/10"><MiniDark label="Permanent shops" value={String(map.shops.filter((shop) => shop.status !== 'INACTIVE').length)} /><MiniDark label="Claimed" value={String(map.shops.filter((shop) => shop.status === 'CLAIMED').length)} /><MiniDark label="Available" value={String(map.shops.filter((shop) => shop.status === 'AVAILABLE').length)} /></div>
    </section>
    <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="flex items-center gap-2"><QrCode className="h-5 w-5 text-emerald-700" /><div><h3 className="font-black">Permanent Shop IDs & QR codes</h3><p className="text-xs text-slate-500">The QR belongs to the physical unit. When tenants change, the QR stays the same and KobeOS changes the business behind it.</p></div></div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{map.shops.filter((shop) => shop.status !== 'INACTIVE').map((shop) => {
        const business = shop.businessId ? businessById.get(shop.businessId) : undefined;
        const floor = floorById.get(shop.floorId);
        const url = `${publicUrl}/shop/${shop.publicCode}`;
        return <article key={shop.id} className="rounded-2xl border border-slate-200 p-4">
          <div className="flex gap-4"><div className="shrink-0 rounded-xl border bg-white p-2"><QRCodeSVG value={url} size={82} level="M" /></div><div className="min-w-0 flex-1"><span className={`inline-block rounded-full px-2 py-1 text-[9px] font-black ${shop.status === 'CLAIMED' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{shop.status}</span><b className="mt-2 block font-mono text-sm">{shop.publicCode}</b><span className="block text-[10px] text-slate-500">{floor?.name || 'Ground'} · Unit {shop.unitNumber}</span><span className="mt-2 block truncate text-xs font-bold text-slate-800">{business?.name || 'Ready for tenant claim'}</span></div></div>
          <div className="mt-3 flex gap-2"><a href={url} target="_blank" rel="noreferrer" className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-xl border text-[10px] font-black">Open <ExternalLink className="h-3 w-3" /></a>{shop.status === 'AVAILABLE' && <button onClick={async () => { try { const invite = await api<{ invitationToken: string }>(`/commerce/shops/${shop.id}/invitation`, { method: 'POST', body: '{}', offlineFallback: false }); window.prompt('Private invitation - share only with this tenant. Expires in 7 days; replaces any previous invitation.', `${publicUrl}/claim-shop?shop=${encodeURIComponent(shop.publicCode)}#invite=${encodeURIComponent(invite.invitationToken)}`); } catch (e) { window.alert((e as Error).message); } }} className="inline-flex h-9 flex-1 items-center justify-center rounded-xl bg-emerald-600 text-[10px] font-black text-white">Invite tenant</button>}</div>
        </article>;
      })}</div>
    </section>
  </div>;
}

function MiniDark({ label, value }: { label: string; value: string }) { return <div className="p-4 text-center"><span className="text-[9px] uppercase tracking-wide text-white/40">{label}</span><b className="mt-1 block text-lg">{value}</b></div>; }

function Units({ rows, propertyById }: { rows: UnitRow[]; propertyById: Map<string, PropertyRow> }) {
  if (!rows.length) return <Panel><Empty title="No units" body="Add the first unit to the selected property." /></Panel>;
  return <Panel><div className="divide-y divide-slate-100">{rows.map((u) => <div key={u.id} className="py-3 flex items-center gap-3"><div className="h-10 w-10 rounded-xl bg-slate-100 grid place-items-center"><Home className="h-5 w-5 text-slate-500" /></div><div className="flex-1 min-w-0"><b className="block">Unit {u.unitNumber}</b><span className="text-xs text-slate-500">{propertyById.get(u.propertyId)?.name}{u.type ? ` · ${u.type}` : ''}{u.floor ? ` · floor ${u.floor}` : ''}</span></div><div className="text-right"><b className="text-sm">{money(u.rentAmount ?? 0, u.currency ?? 'TZS')}</b><span className="block"><UnitPill status={u.status ?? 'vacant'} /></span></div></div>)}</div></Panel>;
}

function Tenants({ rows, unitById, propertyById, payments }: { rows: TenantRow[]; unitById: Map<string, UnitRow>; propertyById: Map<string, PropertyRow>; payments: PaymentRow[] }) {
  if (!rows.length) return <Panel><Empty title="No tenants" body="Add a tenant and assign them to a unit." /></Panel>;
  return <Panel><div className="divide-y divide-slate-100">{rows.map((t) => { const u = t.unitId ? unitById.get(t.unitId) : undefined; const paid = payments.filter((p) => p.tenantId === t.id).reduce((s, p) => s + Number(p.amount || 0), 0); return <div key={t.id} className="py-3 flex items-center gap-3"><div className="h-10 w-10 rounded-full bg-blue-50 text-blue-700 grid place-items-center font-black text-xs">{t.name.split(/\s+/).map((x) => x[0]).join('').slice(0, 2).toUpperCase()}</div><div className="min-w-0 flex-1"><b className="block truncate">{t.name}</b><span className="text-xs text-slate-500">{t.phone}{u ? ` · ${propertyById.get(u.propertyId)?.name ?? ''} / ${u.unitNumber}` : ' · Unassigned'}</span><span className="block text-[10px] text-slate-400">Lease {shortDate(t.leaseStart)}  {shortDate(t.leaseEnd)}</span></div><div className="text-right"><span className={`text-[10px] font-black ${t.status === 'late' ? 'text-rose-600' : 'text-emerald-600'}`}>{(t.status ?? 'active').replace('_', ' ').toUpperCase()}</span><span className="block text-xs text-slate-500 mt-1">Paid {money(paid, u?.currency ?? 'TZS')}</span></div></div>; })}</div></Panel>;
}

function Payments({ rows, tenantById, unitById }: { rows: PaymentRow[]; tenantById: Map<string, TenantRow>; unitById: Map<string, UnitRow> }) {
  if (!rows.length) return <Panel><Empty title="No rent payments" body="Record a real payment when rent is received." /></Panel>;
  return <Panel><div className="divide-y divide-slate-100">{rows.slice().sort((a, b) => new Date(b.paidAt).getTime() - new Date(a.paidAt).getTime()).map((p) => <div key={p.id} className="py-3 flex items-center gap-3"><div className="h-10 w-10 rounded-xl bg-emerald-50 text-emerald-700 grid place-items-center"><Receipt className="h-5 w-5" /></div><div className="flex-1"><b>{tenantById.get(p.tenantId)?.name ?? 'Tenant'}</b><span className="block text-xs text-slate-500">Unit {unitById.get(p.unitId)?.unitNumber ?? '-'} · {p.method || 'Payment'} · {p.reference || 'no reference'}</span><span className="block text-[10px] text-slate-400">For {shortDate(p.forMonth)} · paid {shortDate(p.paidAt)}</span></div><b>{money(p.amount, p.currency)}</b></div>)}</div></Panel>;
}

function CreateModal({ mode, properties, units, tenants, selectedPropertyId, onClose, onSaved }: { mode: 'property' | 'unit' | 'tenant' | 'payment'; properties: PropertyRow[]; units: UnitRow[]; tenants: TenantRow[]; selectedPropertyId: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [paymentKey] = useState(() => crypto.randomUUID());
  const [slip, setSlip] = useState<{ id: string; code: string; status: string; invoiceReference: string; chargeId: string } | null>(null);
  const [slipError, setSlipError] = useState('');
  const [charges, setCharges] = useState<Array<{ id: string; tenantId: string; unitId: string; period: string; amount: number; amountPaid: number; status: string }>>([]);
  useEffect(() => {
    if (mode === 'payment') void api<typeof charges>('/property/rent-charges', { offlineFallback: false }).then(setCharges).catch((e) => setError(e.message));
  }, [mode]);
  const [form, setForm] = useState<Record<string, string>>({ propertyId: selectedPropertyId || properties[0]?.id || '', currency: 'TZS', status: 'vacant', tenantStatus: 'active', paidAt: new Date().toISOString().slice(0, 10), forMonth: new Date().toISOString().slice(0, 10), method: 'Cash' });
  const save = async () => {
    setBusy(true); setError('');
    try {
      if (mode === 'property') await api('/property/properties', { method: 'POST', offlineFallback: false, body: JSON.stringify({ name: form.name, address: form.address || undefined, city: form.city || undefined, type: (form.type || 'residential') as PropertyType }) });
      if (mode === 'unit') await api('/property/units', { method: 'POST', offlineFallback: false, body: JSON.stringify({ propertyId: form.propertyId, unitNumber: form.unitNumber, type: form.unitType || undefined, floor: form.floor || undefined, rentAmount: Number(form.rentAmount || 0), currency: form.currency || 'TZS', status: (form.status || 'vacant') as UnitStatus }) });
      if (mode === 'tenant') await api('/property/tenants', { method: 'POST', offlineFallback: false, body: JSON.stringify({ unitId: form.unitId || undefined, name: form.name, phone: form.phone, email: form.email || undefined, leaseStart: form.leaseStart || undefined, leaseEnd: form.leaseEnd || undefined, status: (form.tenantStatus || 'active') as TenantStatus }) });
      if (mode === 'payment') {
        const unit = units.find((u) => u.id === form.unitId); if (!unit) throw new Error('Select a unit.');
        if (!form.chargeId) throw new Error('Select the rent charge this payment covers.');
        await api('/property/payments', { method: 'POST', offlineFallback: false, body: JSON.stringify({ chargeId: form.chargeId, idempotencyKey: paymentKey, tenantId: form.tenantId, unitId: form.unitId, amount: Number(form.amount || 0), currency: unit.currency || 'TZS', forMonth: new Date(form.forMonth).toISOString(), paidAt: new Date(form.paidAt).toISOString(), method: form.method || undefined, reference: form.reference || undefined }) });
      }
      await onSaved();
    } catch (e) { setError((e as Error).message || `Could not create ${mode}.`); } finally { setBusy(false); }
  };
  const set = (key: string, value: string) => setForm((f) => ({ ...f, [key]: value }));
  const openCharges = charges.filter(charge => !['paid', 'waived'].includes(charge.status));
  const selectedCharge = openCharges.find(charge => charge.id === form.chargeId);
  const selectedChargeId = selectedCharge?.id;
  useEffect(() => {
    setSlip(null); setSlipError('');
    if (mode !== 'payment' || !selectedChargeId) return;
    const controller = new AbortController();
    void api<NonNullable<typeof slip>>(`/property/payment-orders/prepare/${selectedChargeId}`, {
      method: 'POST', offlineFallback: false, signal: controller.signal,
    }).then(order => { if (!controller.signal.aborted) setSlip(order); }).catch(reason => {
      if (!controller.signal.aborted) setSlipError(reason instanceof Error ? reason.message : 'Could not prepare collection slip.');
    });
    return () => controller.abort();
  }, [mode, selectedChargeId]);

  return <div className="fixed inset-0 z-50 bg-black/45 grid place-items-center p-4" onMouseDown={onClose}><div onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={mode === 'payment' ? 'Record payment' : `Add ${mode}`} className="property-editor w-full max-w-md rounded-2xl bg-white border border-slate-200 p-5 shadow-xl"><div className="flex items-center"><h2 className="font-black capitalize">Add {mode}</h2><button type="button" aria-label="Close form" onClick={onClose} className="ml-auto"><X aria-hidden="true" className="h-5 w-5" /></button></div><div className="mt-4 grid gap-3">{mode === 'property' && <><Field label="Property name"><input className="control-light" value={form.name || ''} onChange={(e) => set('name', e.target.value)} /></Field><Field label="Address"><input className="control-light" value={form.address || ''} onChange={(e) => set('address', e.target.value)} /></Field><div className="grid grid-cols-2 gap-3"><Field label="City"><input className="control-light" value={form.city || ''} onChange={(e) => set('city', e.target.value)} /></Field><Field label="Type"><select className="control-light" value={form.type || 'residential'} onChange={(e) => set('type', e.target.value)}><option value="residential">Residential</option><option value="commercial">Commercial</option><option value="mixed">Mixed</option></select></Field></div>{(form.type === 'commercial' || form.type === 'mixed') && <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-3 text-[11px] leading-relaxed text-emerald-800"><b>Marketplace included.</b> KobeOS will automatically create a public property website, permanent Shop IDs and claimable storefronts as you add units.</div>}</>}{mode === 'unit' && <><Field label="Property"><select className="control-light" value={form.propertyId || ''} onChange={(e) => set('propertyId', e.target.value)}>{properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><div className="grid grid-cols-2 gap-3"><Field label="Unit number"><input className="control-light" value={form.unitNumber || ''} onChange={(e) => set('unitNumber', e.target.value)} /></Field><Field label="Type"><input className="control-light" value={form.unitType || ''} onChange={(e) => set('unitType', e.target.value)} /></Field></div><div className="grid grid-cols-2 gap-3"><Field label="Rent amount"><input type="number" className="control-light" value={form.rentAmount || ''} onChange={(e) => set('rentAmount', e.target.value)} /></Field><Field label="Currency"><input className="control-light" value={form.currency || 'TZS'} onChange={(e) => set('currency', e.target.value.toUpperCase())} /></Field></div><div className="grid grid-cols-2 gap-3"><Field label="Floor"><input className="control-light" value={form.floor || ''} onChange={(e) => set('floor', e.target.value)} /></Field><Field label="Status"><select className="control-light" value={form.status || 'vacant'} onChange={(e) => set('status', e.target.value)}>{['vacant','occupied','turnover','maintenance','unavailable'].map((v) => <option key={v}>{v}</option>)}</select></Field></div></>}{mode === 'tenant' && <><Field label="Unit"><select className="control-light" value={form.unitId || ''} onChange={(e) => set('unitId', e.target.value)}><option value="">Unassigned</option>{units.map((u) => <option key={u.id} value={u.id}>{properties.find((p) => p.id === u.propertyId)?.name} · {u.unitNumber}</option>)}</select></Field><Field label="Tenant name"><input className="control-light" value={form.name || ''} onChange={(e) => set('name', e.target.value)} /></Field><div className="grid grid-cols-2 gap-3"><Field label="Phone"><input className="control-light" value={form.phone || ''} onChange={(e) => set('phone', e.target.value)} /></Field><Field label="Email"><input className="control-light" value={form.email || ''} onChange={(e) => set('email', e.target.value)} /></Field></div><div className="grid grid-cols-2 gap-3"><Field label="Lease start"><input type="date" className="control-light" value={form.leaseStart || ''} onChange={(e) => set('leaseStart', e.target.value)} /></Field><Field label="Lease end"><input type="date" className="control-light" value={form.leaseEnd || ''} onChange={(e) => set('leaseEnd', e.target.value)} /></Field></div></>}{mode === 'payment' && <>
  <Field label="Rent charge">
    <select className="control-light" value={form.chargeId || ''} onChange={event => {
      const charge = openCharges.find(row => row.id === event.target.value);
      setForm(current => ({ ...current, chargeId: charge?.id || '', tenantId: charge?.tenantId || '',
        unitId: charge?.unitId || '', forMonth: charge ? charge.period + '-01' : '',
        amount: charge ? String(Number(charge.amount) - Number(charge.amountPaid)) : '' }));
    }}>
      <option value="">Select charge</option>
      {openCharges.map(charge => <option key={charge.id} value={charge.id}>
        {tenants.find(tenant => tenant.id === charge.tenantId)?.name} · {units.find(unit => unit.id === charge.unitId)?.unitNumber} · {charge.period} · {money(Number(charge.amount) - Number(charge.amountPaid), units.find(unit => unit.id === charge.unitId)?.currency)}
      </option>)}
    </select>
  </Field>
  {!openCharges.length && <p className="text-xs text-slate-600">Create a lease, then generate rent charges in Arrears.</p>}
  {selectedCharge && <>
    {slipError && <p role="status" className="text-xs text-amber-800">{slipError}</p>}
    {slip && slip.chargeId === selectedCharge.id && (slip.status === 'CREATED' || slip.status === 'ACTIVE') && <PrintRentOrderControl
      key={slip.id} code={slip.code} tenant={tenants.find(t => t.id === selectedCharge.tenantId)?.name || ''}
      unit={units.find(u => u.id === selectedCharge.unitId)?.unitNumber || ''} invoiceReference={slip.invoiceReference}
      active={slip.status === 'ACTIVE'} qrValue={`https://pay.kobeapptz.com/${encodeURIComponent(slip.code)}`}
      onConfirm={async () => {
        const updated = await api<NonNullable<typeof slip>>(`/property/payment-orders/${slip.id}/printed`, { method: 'POST', offlineFallback: false });
        setSlip(current => current?.id === slip.id ? updated : current);
      }} />}
    <div className="grid grid-cols-2 gap-3">
      <Field label="Amount"><input type="number" min="0.01" step="0.01" className="control-light" value={form.amount || ''} onChange={event => set('amount', event.target.value)} /></Field>
      <Field label="Paid date"><input type="date" className="control-light" value={form.paidAt || ''} onChange={event => set('paidAt', event.target.value)} /></Field>
    </div>
    <Field label="Method"><input className="control-light" value={form.method} onChange={event => set('method', event.target.value)} /></Field>
    <Field label="Reference"><input className="control-light" value={form.reference || ''} onChange={event => set('reference', event.target.value)} /></Field>
  </>}
</>}{error && <p className="text-xs text-rose-600">{error}</p>}<button onClick={() => void save()} disabled={busy || (mode === 'payment' && !selectedCharge)} className="h-10 rounded-xl bg-blue-600 text-white font-black disabled:opacity-50">{busy ? 'Saving.' : `Save ${mode}`}</button></div></div></div>;
}

function Panel({ children }: { children: React.ReactNode }) { return <section className="rounded-2xl bg-white border border-slate-200 p-4">{children}</section>; }
function Metric({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) { return <div className="rounded-2xl bg-white border border-slate-200 p-4"><div className="h-8 w-8 rounded-lg bg-slate-100 text-slate-500 grid place-items-center">{icon}</div><span className="block mt-3 text-xs text-slate-500">{label}</span><b className="block mt-1 truncate">{value}</b></div>; }
function Mini({ label, value }: { label: string; value: string }) { return <div className="rounded-xl bg-slate-50 p-2"><span className="text-[9px] uppercase text-slate-400">{label}</span><b className="block text-xs truncate">{value}</b></div>; }
function Empty({ title, body }: { title: string; body: string }) { return <div className="py-14 text-center"><CheckCircle2 className="h-9 w-9 mx-auto text-slate-300" /><b className="block mt-3">{title}</b><p className="text-sm text-slate-500 mt-1">{body}</p></div>; }
function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="grid gap-1 text-xs text-slate-500">{label}{children}</label>; }
function UnitPill({ status }: { status: UnitStatus }) { const cls = status === 'occupied' ? 'text-emerald-600' : status === 'maintenance' || status === 'unavailable' ? 'text-rose-600' : 'text-blue-600'; return <span className={`text-[10px] font-black uppercase ${cls}`}>{status}</span>; }
