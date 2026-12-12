import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { api } from '@/lib/api';

interface BackendRule { id: string; name: string; type: 'Percentage' | 'Fixed' | 'BOGO'; value: string; productScope: string; startDate: string | null; endDate: string | null; status: Status; }
interface BackendCampaign { id: string; name: string; description: string; startDate: string; endDate: string; status: Status; budget: string; }
interface BackendCoupon { id: string; code: string; type: 'Percentage' | 'Fixed'; value: string; usageLimit: number; usageCount: number; expiresAt: string | null; active: boolean; }

function toMoneyOrPct(type: string, raw: string | number): string {
  const n = typeof raw === 'string' ? parseFloat(raw) : raw;
  if (type === 'Percentage') return `${Math.round(n)}%`;
  if (type === 'Fixed') return `TSh ${n.toLocaleString()}`;
  return String(raw);
}

function deriveStatus(startDate: string | null, endDate: string | null): Status {
  const now = Date.now();
  if (startDate && now < new Date(startDate).getTime()) return 'Scheduled';
  if (endDate && now > new Date(endDate).getTime()) return 'Expired';
  return 'Active';
}
import {
  Percent, Tag, ShoppingBag, Ticket, Plus, Search, Copy, CheckCircle2,
  Clock, Gift, TrendingUp, X, Zap
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

type Status = 'Active' | 'Scheduled' | 'Expired';
type DiscountType = 'Percentage' | 'Fixed' | 'BuyXGetY';

interface Rule { id: number; name: string; type: DiscountType; value: string; products: string; startDate: string; endDate: string; status: Status; usageCount: number | null; }
interface Campaign { id: number; name: string; description: string; productsCount: number; startDate: string; endDate: string; status: Status; salesLift: string; redemptions: number; gradient: string; }
interface Coupon { id: number; code: string; type: string; discount: string; usage: number; limit: number; expiry: string; status: Status; }

const statusStyles: Record<Status, string> = {
  Active: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/20',
  Scheduled: 'bg-blue-500/15 text-blue-400 border-blue-500/20',
  Expired: 'bg-slate-500/15 text-slate-400 border-slate-500/20',
};

function StatusBadge({ status }: { status: Status }) {
  return (
    <Badge variant="outline" className={`${statusStyles[status]} text-xs font-medium`}>
      {status === 'Active' && <Zap className="w-3 h-3 mr-1" />}
      {status === 'Scheduled' && <Clock className="w-3 h-3 mr-1" />}
      {status === 'Expired' && <X className="w-3 h-3 mr-1" />}
      {status}
    </Badge>
  );
}

function KPICard({ icon: Icon, label, value, sub }: { icon: React.ComponentType<{ className?: string }>; label: string; value: string; sub?: string }) {
  return (
    <Card className="bg-[#13131f] border-white/[0.06]">
      <CardContent className="p-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-slate-400 text-sm">{label}</p>
            <p className="text-white text-xl font-bold mt-1">{value}</p>
            {sub && <p className="text-slate-500 text-xs mt-1">{sub}</p>}
          </div>
          <div className="w-10 h-10 rounded-lg bg-violet-500/15 flex items-center justify-center">
            <Icon className="w-5 h-5 text-violet-400" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

const ruleHeaders = ['Rule Name', 'Type', 'Value', 'Products', 'Start Date', 'End Date', 'Status'];
const couponHeaders = ['Code', 'Type', 'Discount', 'Usage / Limit', 'Expiry', 'Status', ''];

function TableCard({ children, height = 'h-[500px]' }: { children: React.ReactNode; height?: string }) {
  return (
    <Card className="bg-[#13131f] border-white/[0.06]">
      <CardContent className="p-0">
        <ScrollArea className={height}>
          <table className="w-full text-sm">{children}</table>
        </ScrollArea>
      </CardContent>
    </Card>
  );
}

function Thead({ headers }: { headers: string[] }) {
  return (
    <thead className="sticky top-0 z-10">
      <tr className="border-b border-white/[0.06] bg-[#1a1a2e]">
        {headers.map(h => <th key={h} className="text-left py-3 px-4 text-slate-400 font-medium text-xs uppercase tracking-wider">{h}</th>)}
      </tr>
    </thead>
  );
}

function Row({ children, i }: { children: React.ReactNode; i: number }) {
  return (
    <tr className={`border-b border-white/[0.04] ${i % 2 === 0 ? 'bg-[#13131f]' : 'bg-[#161625]'} hover:bg-white/[0.02] transition-colors`}>
      {children}
    </tr>
  );
}

export default function DiscountsPromotions() {
  const [activeTab, setActiveTab] = useState('rules');
  const [showCreateCampaign, setShowCreateCampaign] = useState(false);
  const [couponSearch, setCouponSearch] = useState('');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Production data comes only from the persisted discount APIs.
  const [liveRules, setLiveRules] = useState<Rule[]>([]);
  const [liveCampaigns, setLiveCampaigns] = useState<Campaign[]>([]);
  const [liveCoupons, setLiveCoupons] = useState<Coupon[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [campaign, setCampaign] = useState({ name: '', description: '', start: '', end: '' });

  const reloadAll = useCallback(async () => {
    setLoadState('loading');
    try {
      const [rules, cps, cmps] = await Promise.all([
        api<BackendRule[]>('/discounts/rules', { offlineFallback: false }),
        api<BackendCoupon[]>('/discounts/coupons', { offlineFallback: false }),
        api<BackendCampaign[]>('/discounts/campaigns', { offlineFallback: false }),
      ]);
      if (![rules, cps, cmps].every(Array.isArray)) throw new Error('The discounts service returned an unexpected response.');
      setLiveRules(rules.map((r, i) => ({
        id: i + 1,
        name: r.name,
        type: r.type === 'BOGO' ? 'BuyXGetY' : (r.type as DiscountType),
        value: toMoneyOrPct(r.type, r.value),
        products: r.productScope || 'All',
        startDate: r.startDate ? r.startDate.slice(0, 10) : '',
        endDate: r.endDate ? r.endDate.slice(0, 10) : '',
        status: r.status === 'Expired' ? 'Expired' : deriveStatus(r.startDate, r.endDate),
        usageCount: null,
      })));
      setLiveCoupons(cps.map((c, i) => ({
        id: i + 1,
        code: c.code,
        type: c.type,
        discount: toMoneyOrPct(c.type, c.value),
        usage: c.usageCount,
        limit: c.usageLimit,
        expiry: c.expiresAt ? c.expiresAt.slice(0, 10) : '',
        status: c.active ? deriveStatus(null, c.expiresAt) : 'Expired',
      })));
      setLiveCampaigns(cmps.map((c, i) => ({
        id: i + 1,
        name: c.name,
        description: c.description,
        productsCount: 0,
        startDate: c.startDate.slice(0, 10),
        endDate: c.endDate.slice(0, 10),
        status: c.status === 'Expired' ? 'Expired' : deriveStatus(c.startDate, c.endDate),
        salesLift: '—',
        redemptions: 0,
        gradient: ['from-orange-500 to-red-600', 'from-blue-500 to-indigo-600', 'from-violet-500 to-purple-600', 'from-emerald-500 to-teal-600', 'from-amber-500 to-orange-600'][i % 5],
      })));
      setLoadState('ready');
    } catch (reason) {
      setLoadState('unavailable');
      setLiveRules([]);
      setLiveCampaigns([]);
      setLiveCoupons([]);
      setSaveError(reason instanceof Error ? reason.message : 'Could not load discounts and promotions.');
    }
  }, []);

  useEffect(() => {
    void reloadAll();
  }, [reloadAll]);

  // Form states
  const [discountName, setDiscountName] = useState('');
  const [discountType, setDiscountType] = useState<DiscountType>('Percentage');
  const [discountValue, setDiscountValue] = useState('');
  const [productScope, setProductScope] = useState('All');
  const [customerScope, setCustomerScope] = useState('All');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [maxPerCustomer, setMaxPerCustomer] = useState('');
  const [totalMax, setTotalMax] = useState('');
  const [minOrder, setMinOrder] = useState('');
  const [stackable, setStackable] = useState(false);

  // Coupon generator state
  const [couponCode, setCouponCode] = useState('');
  const [couponLimit, setCouponLimit] = useState('1');
  const [couponType, setCouponType] = useState('Percentage');
  const [couponValue, setCouponValue] = useState('');
  const [couponExpiry, setCouponExpiry] = useState('');

  const filteredCoupons = useMemo(() => {
    if (!couponSearch) return liveCoupons;
    return liveCoupons.filter(c => c.code.toLowerCase().includes(couponSearch.toLowerCase()));
  }, [couponSearch, liveCoupons]);

  const handleSaveDiscount = useCallback(async () => {
    setSaveError(null);
    if (loadState !== 'ready') { setSaveError('Reconnect before saving prices.'); return; }
    if (startDate && endDate && endDate < startDate) { setSaveError('The end date must be on or after the start date.'); return; }
    if (!discountName.trim()) { setSaveError('Discount name is required'); return; }
    const value = discountValue.trim() ? Number(discountValue) : NaN;
    if (!Number.isFinite(value) || value < 0 || (discountType === 'Percentage' && value > 100)) { setSaveError('Enter a valid discount value (percentage from 0 to 100).'); return; }
    setSaving(true);
    try {
      await api('/discounts/rules', {
        method: 'POST', offlineFallback: false,
        body: JSON.stringify({
          name: discountName.trim(),
          type: discountType === 'Fixed' ? 'Fixed' : discountType === 'BuyXGetY' ? 'BOGO' : 'Percentage',
          value,
          productScope: productScope || 'All',
          customerScope: customerScope || 'All',
          startDate: startDate ? `${startDate}T00:00:00Z` : undefined,
          endDate: endDate ? `${endDate}T23:59:59Z` : undefined,
        }),
      });
      setDiscountName(''); setDiscountValue(''); setStartDate(''); setEndDate('');
      await reloadAll();
      setActiveTab('rules');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [discountName, discountType, discountValue, productScope, customerScope, startDate, endDate, reloadAll, loadState]);

  const createCoupon = async () => {
    const value = couponValue.trim() ? Number(couponValue) : NaN;
    const usageLimit = Number(couponLimit);
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(couponCode.trim()) || !Number.isFinite(value) || value < 0
      || (couponType === 'Percentage' && value > 100) || !Number.isSafeInteger(usageLimit) || usageLimit < 1) {
      setSaveError('Enter a coupon code, valid discount, and a usage limit of at least one.');
      return;
    }
    setSaving(true); setSaveError(null);
    try {
      await api('/discounts/coupons', { method: 'POST', offlineFallback: false,
        body: JSON.stringify({ code: couponCode.trim().toUpperCase(), type: couponType, value, usageLimit,
          expiresAt: couponExpiry ? `${couponExpiry}T23:59:59Z` : undefined }) });
      setCouponCode(''); setCouponValue(''); setCouponExpiry('');
      await reloadAll();
    } catch (error) { setSaveError(error instanceof Error ? error.message : 'Could not create the coupon.'); }
    finally { setSaving(false); }
  };

  const createCampaign = async () => {
    if (!campaign.name.trim() || !campaign.start || !campaign.end || campaign.end < campaign.start) {
      setSaveError('Enter a campaign name and a valid date range.');
      return;
    }
    setSaving(true); setSaveError(null);
    try {
      await api('/discounts/campaigns', { method: 'POST', offlineFallback: false,
        body: JSON.stringify({ name: campaign.name.trim(), description: campaign.description.trim(),
          startDate: `${campaign.start}T00:00:00Z`, endDate: `${campaign.end}T23:59:59Z` }) });
      setShowCreateCampaign(false); setCampaign({ name: '', description: '', start: '', end: '' });
      await reloadAll();
    } catch (error) { setSaveError(error instanceof Error ? error.message : 'Could not create the campaign.'); }
    finally { setSaving(false); }
  };

  const handleCopy = (code: string) => {
    navigator.clipboard?.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  const [now] = useState(() => Date.now());
  const reported = (n: number) => loadState === 'ready' ? n.toLocaleString() : '—';
  const campaignProgress = (c: Campaign) => {
    if (c.status === 'Scheduled') return 0;
    const p = Math.min(100, Math.max(0, ((now - new Date(c.startDate).getTime()) / (new Date(c.endDate).getTime() - new Date(c.startDate).getTime())) * 100));
    return Math.round(p);
  };

  const previewSavings = () => {
    if (!discountValue) return '—';
    const val = parseFloat(discountValue);
    if (discountType === 'Percentage') return `TSh ${Math.round(50000 * val / 100).toLocaleString()}`;
    return `TSh ${(isNaN(val) ? 0 : val).toLocaleString()}`;
  };


  return (
    <div className="min-h-screen bg-[#0a0a1a] text-white p-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold">Discounts & Promotions</h1>
          <p className="text-slate-400 text-sm mt-1">Manage pricing rules, campaigns, and coupon codes</p>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" disabled={loadState === 'loading'} onClick={() => { setSaveError(null); void reloadAll(); }}>Refresh</Button>
          <Button onClick={() => setActiveTab('create')} disabled={loadState !== 'ready'} className="bg-violet-600 hover:bg-violet-700 text-white">
            <Plus className="w-4 h-4 mr-2" /> Add Rule
          </Button>
        </div>
      </div>

      {saveError && !showCreateCampaign && <p role="alert" className="mb-3 text-sm text-rose-300">{saveError}</p>}
      {/* KPI Cards */}
      <div className="grid grid-cols-5 gap-4 mb-6">
        <KPICard icon={Tag} label="Active Discounts" value={reported(liveRules.filter(r => r.status === 'Active').length)} sub="rules running" />
        <KPICard icon={ShoppingBag} label="Active Campaigns" value={reported(liveCampaigns.filter(c => c.status === 'Active').length)} sub="promotions live" />
        <KPICard icon={Ticket} label="Coupon Codes" value={reported(liveCoupons.length)} sub={loadState === 'ready' ? `${reported(liveCoupons.reduce((total, c) => total + c.usage, 0))} reported redemptions` : 'Not available'} />
        <KPICard icon={Percent} label="Revenue Impact" value="—" sub="Not reported by this service" />
        <KPICard icon={TrendingUp} label="Sales Lift" value="—" sub="Not reported by this service" />
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="bg-[#13131f] border border-white/[0.06] mb-4">
          {[
            { v: 'rules', l: 'Discount Rules', i: Tag },
            { v: 'campaigns', l: 'Campaigns', i: ShoppingBag },
            { v: 'coupons', l: 'Coupon Codes', i: Ticket },
            { v: 'create', l: 'Create Discount', i: Gift },
          ].map(t => (
            <TabsTrigger key={t.v} value={t.v} className="data-[state=active]:bg-violet-600 data-[state=active]:text-white">
              <t.i className="w-4 h-4 mr-2" /> {t.l}
            </TabsTrigger>
          ))}
        </TabsList>

        {/* Tab 1: Discount Rules */}
        <TabsContent value="rules">
          <TableCard>
            <Thead headers={ruleHeaders} />
            <tbody>
              {liveRules.map((rule, i) => (
                <Row key={rule.id} i={i}>
                  <td className="py-3 px-4 font-medium text-white">{rule.name}</td>
                  <td className="py-3 px-4 text-slate-300">{rule.type}</td>
                  <td className="py-3 px-4 text-violet-400 font-medium">{rule.value}</td>
                  <td className="py-3 px-4 text-slate-400">{rule.products}</td>
                  <td className="py-3 px-4 text-slate-400">{rule.startDate}</td>
                  <td className="py-3 px-4 text-slate-400">{rule.endDate}</td>
                  <td className="py-3 px-4"><StatusBadge status={rule.status} /></td>
                  </Row>
              ))}
            </tbody>
          </TableCard>
        </TabsContent>

        {/* Tab 2: Campaigns */}
        <TabsContent value="campaigns">
          <div className="flex justify-between items-center mb-4">
            <p className="text-slate-400 text-sm">{reported(liveCampaigns.length)} campaigns total</p>
            <Button onClick={() => { setSaveError(null); setShowCreateCampaign(true); }} disabled={loadState !== 'ready'} size="sm" className="bg-violet-600 hover:bg-violet-700"><Plus className="w-4 h-4 mr-2" /> Create Campaign</Button>
          </div>
          <div className="space-y-4">
            {liveCampaigns.map(c => (
              <Card key={c.id} className="bg-[#13131f] border-white/[0.06] overflow-hidden">
                <CardContent className="p-0">
                  <div className={`h-24 bg-gradient-to-r ${c.gradient} relative flex items-center px-6`}>
                    <div className="relative z-10">
                      <h3 className="text-lg font-bold text-white">{c.name}</h3>
                      <p className="text-white/80 text-sm mt-1">{c.description}</p>
                    </div>
                    <div className="absolute right-4 top-4"><StatusBadge status={c.status} /></div>
                  </div>
                  <div className="p-4">
                    <div className="grid grid-cols-4 gap-4 mb-4">
                      {[
                                                ['Duration', `${c.startDate} — ${c.endDate}`],
                                                                      ].map(([label, val, cls]) => (
                        <div key={label}>
                          <p className="text-slate-500 text-xs uppercase">{label}</p>
                          <p className={`font-semibold text-sm mt-0.5 ${cls || 'text-white'}`}>{val}</p>
                        </div>
                      ))}
                    </div>
                    {c.status !== 'Scheduled' && (
                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-slate-400">Progress</span>
                          <span className="text-slate-300">{campaignProgress(c)}%</span>
                        </div>
                        <div className="h-2 bg-white/[0.06] rounded-full overflow-hidden">
                          <div className="h-full bg-violet-500 rounded-full transition-all" style={{ width: `${campaignProgress(c)}%` }} />
                        </div>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        {/* Tab 3: Coupon Codes */}
        <TabsContent value="coupons">
          <div className="relative mb-4">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
            <Input placeholder="Search coupons by code..." value={couponSearch} onChange={e => setCouponSearch(e.target.value)}
              className="pl-10 bg-[#13131f] border-white/[0.06] text-white placeholder:text-slate-500" />
          </div>
          <TableCard height="h-[400px]">
            <Thead headers={couponHeaders} />
            <tbody>
              {filteredCoupons.map((c, i) => (
                <Row key={c.id} i={i}>
                  <td className="py-3 px-4">
                    <span className="font-mono text-xs bg-violet-500/15 text-violet-300 px-2 py-1 rounded border border-violet-500/20">{c.code}</span>
                  </td>
                  <td className="py-3 px-4 text-slate-300">{c.type}</td>
                  <td className="py-3 px-4 text-emerald-400 font-medium">{c.discount}</td>
                  <td className="py-3 px-4 text-slate-300">{c.usage} / {c.limit}</td>
                  <td className="py-3 px-4 text-slate-400">{c.expiry}</td>
                  <td className="py-3 px-4"><StatusBadge status={c.status} /></td>
                  <td className="py-3 px-4">
                    <Button size="sm" variant="ghost" className="h-7 text-slate-400 hover:text-white" onClick={() => handleCopy(c.code)}>
                      {copiedCode === c.code ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    </Button>
                  </td>
                </Row>
              ))}
            </tbody>
          </TableCard>

          {/* Generate Coupon Form */}
          <Card className="bg-[#13131f] border-white/[0.06] mt-4">
            <CardContent className="p-4">
              <h3 className="text-sm font-semibold text-white mb-4 flex items-center gap-2"><Plus className="w-4 h-4 text-violet-400" /> Create a coupon</h3>
              <div className="grid grid-cols-5 gap-3 items-end">
                {([
                  { label: 'Code', value: couponCode, onChange: setCouponCode, placeholder: 'e.g. SALE10' },
                  { label: 'Usage limit', value: couponLimit, onChange: setCouponLimit, type: 'number' },
                  { label: 'Value', value: couponValue, onChange: setCouponValue, placeholder: 'e.g. 15' },
                ] as Array<{ label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string }>).map(f => (
                  <div key={f.label}>
                    <label className="text-xs text-slate-400 block mb-1">{f.label}</label>
                    <Input value={f.value} onChange={e => f.onChange(e.target.value)} type={f.type || 'text'} placeholder={f.placeholder}
                      className="bg-[#0a0a1a] border-white/[0.06] text-white" />
                  </div>
                ))}
                <div>
                  <label className="text-xs text-slate-400 block mb-1">Type</label>
                  <Select value={couponType} onValueChange={setCouponType}>
                    <SelectTrigger className="bg-[#0a0a1a] border-white/[0.06] text-white"><SelectValue /></SelectTrigger>
                    <SelectContent className="bg-[#1a1a2e] border-white/[0.06]">
                      <SelectItem value="Percentage">Percentage</SelectItem>
                      <SelectItem value="Fixed">Fixed Amount</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex gap-2">
                  <div className="flex-1">
                    <label className="text-xs text-slate-400 block mb-1">Expiry</label>
                    <Input value={couponExpiry} onChange={e => setCouponExpiry(e.target.value)} type="date" className="bg-[#0a0a1a] border-white/[0.06] text-white" />
                  </div>
                  <Button type="button" disabled={saving || loadState !== 'ready'} onClick={() => void createCoupon()}
                    className="bg-violet-600 hover:bg-violet-700">Create coupon</Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 4: Create Discount */}
        <TabsContent value="create">
          <div className="grid grid-cols-3 gap-6">
            <div className="col-span-2 space-y-4">
              {[
                { title: 'Discount Details', content: (
                  <div className="space-y-4">
                    <div>
                      <label className="text-xs text-slate-400 block mb-1">Discount Name</label>
                      <Input value={discountName} onChange={e => setDiscountName(e.target.value)} placeholder="e.g. Summer Sale 2024" className="bg-[#0a0a1a] border-white/[0.06] text-white" />
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="text-xs text-slate-400 block mb-1">Type</label>
                        <Select value={discountType} onValueChange={v => setDiscountType(v as DiscountType)}>
                          <SelectTrigger className="bg-[#0a0a1a] border-white/[0.06] text-white"><SelectValue /></SelectTrigger>
                          <SelectContent className="bg-[#1a1a2e] border-white/[0.06]">
                            {['Percentage', 'Fixed', 'BuyXGetY'].map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <label className="text-xs text-slate-400 block mb-1">{discountType === 'Percentage' ? 'Percentage Off' : discountType === 'Fixed' ? 'Amount Off (TSh)' : 'Value'}</label>
                        <Input value={discountValue} onChange={e => setDiscountValue(e.target.value)} placeholder="e.g. 15" className="bg-[#0a0a1a] border-white/[0.06] text-white" />
                      </div>
                    </div>
                  </div>
                )},
                { title: 'Scope & Eligibility', content: (
                  <div className="grid grid-cols-2 gap-4">
                    {[
                      { label: 'Product Scope', val: productScope, set: setProductScope, opts: ['All Products', 'Categories', 'Specific Products'] },
                      { label: 'Customer Scope', val: customerScope, set: setCustomerScope, opts: ['All Customers', 'New Customers', 'Loyalty Members', 'Staff Only'] },
                    ].map(f => (
                      <div key={f.label}>
                        <label className="text-xs text-slate-400 block mb-1">{f.label}</label>
                        <Select value={f.val} onValueChange={f.set}>
                          <SelectTrigger className="bg-[#0a0a1a] border-white/[0.06] text-white"><SelectValue /></SelectTrigger>
                          <SelectContent className="bg-[#1a1a2e] border-white/[0.06]">
                            {f.opts.map(o => <SelectItem key={o} value={o.split(' ')[0]}>{o}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                    ))}
                  </div>
                )},
                { title: 'Duration & Limits', content: (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-4">
                      {[{ l: 'Start Date', v: startDate, s: setStartDate }, { l: 'End Date', v: endDate, s: setEndDate }].map(f => (
                        <div key={f.l}>
                          <label className="text-xs text-slate-400 block mb-1">{f.l}</label>
                          <Input value={f.v} onChange={e => f.s(e.target.value)} type="date" className="bg-[#0a0a1a] border-white/[0.06] text-white" />
                        </div>
                      ))}
                    </div>
                    <div className="grid grid-cols-3 gap-4">
                      {[{ l: 'Max per Customer', v: maxPerCustomer, s: setMaxPerCustomer, p: 'Unlimited' }, { l: 'Total Max Uses', v: totalMax, s: setTotalMax, p: 'Unlimited' }, { l: 'Min Order (TSh)', v: minOrder, s: setMinOrder, p: '0' }].map(f => (
                        <div key={f.l}>
                          <label className="text-xs text-slate-400 block mb-1">{f.l}</label>
                          <Input value={f.v} onChange={e => f.s(e.target.value)} type="number" placeholder={f.p} className="bg-[#0a0a1a] border-white/[0.06] text-white" />
                        </div>
                      ))}
                    </div>
                    <div className="flex items-center gap-3 pt-2">
                      <button onClick={() => setStackable(!stackable)} className={`w-10 h-5 rounded-full transition-colors relative ${stackable ? 'bg-violet-600' : 'bg-slate-600'}`}>
                        <span className={`absolute top-0.5 w-4 h-4 bg-white rounded-full transition-transform ${stackable ? 'translate-x-5' : 'translate-x-0.5'}`} />
                      </button>
                      <span className="text-sm text-slate-300">Stackable (can combine with other discounts)</span>
                    </div>
                  </div>
                )},
              ].map(card => (
                <Card key={card.title} className="bg-[#13131f] border-white/[0.06]">
                  <CardContent className="p-4 space-y-4">
                    <h3 className="text-sm font-semibold text-white mb-2">{card.title}</h3>
                    {card.content}
                  </CardContent>
                </Card>
              ))}
              <div className="flex gap-3 items-center">
                <Button onClick={handleSaveDiscount} disabled={saving || loadState !== 'ready'} className="bg-violet-600 hover:bg-violet-700 text-white px-6">
                  {saving ? 'Saving…' : 'Save Discount'}
                </Button>
                <Button variant="ghost" className="text-slate-400 hover:text-white" onClick={() => { setDiscountName(''); setDiscountValue(''); setStartDate(''); setEndDate(''); }}>Cancel</Button>
              </div>
            </div>

            {/* Preview Panel */}
            <div>
              <Card className="bg-[#13131f] border-white/[0.06] sticky top-4">
                <CardContent className="p-4">
                  <h3 className="text-sm font-semibold text-white mb-4 flex items-center gap-2"><Gift className="w-4 h-4 text-violet-400" /> Preview</h3>
                  <div className="bg-[#0a0a1a] rounded-lg p-4 border border-white/[0.06] space-y-3">
                    {[
                      ['Discount', discountName || '—'],
                      ['Type', discountType, 'text-violet-400'],
                      ['Value', previewSavings(), 'text-emerald-400'],
                    ].map(([label, val, cls]) => (
                      <div key={label} className="flex justify-between">
                        <span className="text-slate-400 text-xs">{label}</span>
                        <span className={`text-sm font-medium ${cls || 'text-white'}`}>{val}</span>
                      </div>
                    ))}
                    <div className="border-t border-white/[0.06] pt-3">
                      <p className="text-slate-500 text-xs mb-2">Customer Preview</p>
                      <div className="bg-white/[0.02] rounded p-3">
                        <p className="text-slate-300 text-sm">
                          {discountValue && discountName ? (
                            <>If customer buys <span className="text-white font-medium">items worth TSh 50,000</span>, they save <span className="text-emerald-400 font-bold">{previewSavings()}</span></>
                          ) : 'Fill in discount details to see preview'}
                        </p>
                      </div>
                    </div>
                    <div className="border-t border-white/[0.06] pt-3 space-y-2">
                      {[
                        ['Products', productScope === 'All' ? 'All Products' : productScope],
                        ['Customers', customerScope === 'All' ? 'All' : customerScope],
                        ['Stackable', stackable ? 'Yes' : 'No'],
                        ['Period', `${startDate || '—'} to ${endDate || '—'}`],
                      ].map(([label, val]) => (
                        <div key={label} className="flex justify-between">
                          <span className="text-slate-400 text-xs">{label}</span>
                          <span className="text-slate-300 text-xs">{val}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>
      </Tabs>

      {/* Create Campaign Dialog */}
      <Dialog open={showCreateCampaign} onOpenChange={setShowCreateCampaign}>
        <DialogContent className="bg-[#13131f] border-white/[0.06] text-white max-w-lg">
          <DialogHeader><DialogTitle className="flex items-center gap-2"><ShoppingBag className="w-5 h-5 text-violet-400" /> Create Campaign</DialogTitle></DialogHeader>
          <div className="space-y-4 pt-2">
            <label className="block text-xs text-slate-300">
              Campaign name
              <Input value={campaign.name} maxLength={120} onChange={e => setCampaign({ ...campaign, name: e.target.value })} />
            </label>
            <label className="block text-xs text-slate-300">
              Description
              <Input value={campaign.description} onChange={e => setCampaign({ ...campaign, description: e.target.value })} />
            </label>
            <div className="grid grid-cols-2 gap-4">
              <label className="text-xs text-slate-300">Start date
                <Input type="date" value={campaign.start} onChange={e => setCampaign({ ...campaign, start: e.target.value })} />
              </label>
              <label className="text-xs text-slate-300">End date
                <Input type="date" value={campaign.end} onChange={e => setCampaign({ ...campaign, end: e.target.value })} />
              </label>
            </div>
            {saveError && <p role="alert" className="text-xs text-rose-300">{saveError}</p>}
            <div className="flex gap-3 pt-2">
              <Button type="button" disabled={saving || loadState !== 'ready'} onClick={() => void createCampaign()}
                className="bg-violet-600 hover:bg-violet-700 flex-1">Create Campaign</Button>
              <Button variant="ghost" onClick={() => setShowCreateCampaign(false)} className="text-slate-400">Cancel</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
