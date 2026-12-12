import { useEffect, useState } from 'react';
import { ArrowUpRight, CreditCard, RefreshCw, Smartphone, Store, Wallet } from 'lucide-react';
import { api } from '@/lib/api';
import { useOSStore } from '@/os/store';

type PaymentState = 'configured' | 'unavailable' | 'test';
type ModuleStatus = 'none' | 'trial' | 'active' | 'expired' | 'pending' | 'failed';
type Load<T> = { state: 'loading' | 'unavailable' } | { state: 'ready'; data: T };

interface MarketplaceBilling {
  trialDays: number;
  periodDays: number;
  priceTzs: number;
  priceUsd: number;
  paymentMethods: { palmPesa: PaymentState; paypal: PaymentState };
}
interface ModuleSummary {
  moduleId: string;
  name: string;
  access: ModuleStatus;
  daysRemaining: number;
}
interface LicenseBilling {
  introductoryTrialDays: number;
  periodDays: number;
  priceTzs: { trial: number; pro: number };
  paymentMethod: PaymentState;
  current: null | {
    plan: 'trial' | 'pro';
    status: 'active' | 'expired' | 'pending' | 'failed';
    introductoryTrial: boolean;
    expiresAt: number | null;
  };
}

const statusLabels: Record<ModuleStatus, string> = {
  none: 'Not installed',
  trial: 'Trial',
  active: 'Active',
  expired: 'Expired',
  pending: 'Payment pending',
  failed: 'Payment failed',
};
const statusTone: Record<ModuleStatus, string> = {
  none: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  trial: 'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-200',
  active: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200',
  expired: 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200',
  pending: 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200',
  failed: 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200',
};
const number = new Intl.NumberFormat('en-TZ');
const date = new Intl.DateTimeFormat('en-TZ', { dateStyle: 'medium' });
const numeric = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const provider = (value: unknown): value is PaymentState =>
  value === 'configured' || value === 'unavailable' || value === 'test';
const statuses = new Set(Object.keys(statusLabels));

function isMarketplace(data: MarketplaceBilling | null | undefined): data is MarketplaceBilling {
  return !!data && numeric(data.trialDays) && numeric(data.periodDays) &&
    numeric(data.priceTzs) && numeric(data.priceUsd) &&
    provider(data.paymentMethods?.palmPesa) && provider(data.paymentMethods?.paypal);
}
function isLicense(data: LicenseBilling | null | undefined): data is LicenseBilling {
  return !!data && numeric(data.introductoryTrialDays) && numeric(data.periodDays) &&
    numeric(data.priceTzs?.trial) && numeric(data.priceTzs?.pro) &&
    provider(data.paymentMethod) && (data.current === null ||
      (!!data.current && ['trial', 'pro'].includes(data.current.plan) &&
        ['active', 'expired', 'pending', 'failed'].includes(data.current.status) &&
        typeof data.current.introductoryTrial === 'boolean' &&
        (data.current.expiresAt === null || numeric(data.current.expiresAt))));
}
function isModules(data: ModuleSummary[] | null | undefined): data is ModuleSummary[] {
  return Array.isArray(data) && data.every((row) =>
    !!row && typeof row.moduleId === 'string' && typeof row.name === 'string' &&
    statuses.has(row.access) && numeric(row.daysRemaining));
}

function useLiveBilling<T>(path: string | null, valid: (data: T | null | undefined) => data is T): Load<T> {
  const [result, setResult] = useState<Load<T>>({ state: 'loading' });
  useEffect(() => {
    if (!path) return;
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    api<T | null | undefined>(path, { cache: 'no-store', offlineFallback: false, signal: controller.signal })
      .then((data) => {
        if (active) setResult(valid(data) ? { state: 'ready', data } : { state: 'unavailable' });
      })
      .catch(() => { if (active) setResult({ state: 'unavailable' }); })
      .finally(() => window.clearTimeout(timer));
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [path, valid]);
  return result;
}

const card = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900';
const action = 'inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-600 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800';

function AccessBadge({ status }: { status: ModuleStatus }) {
  return <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${statusTone[status]}`}>{statusLabels[status]}</span>;
}

function PaymentMethod({ label, detail, state, mobile }: {
  label: string; detail: string; state?: PaymentState; mobile?: boolean;
}) {
  const Icon = mobile ? Smartphone : CreditCard;
  const text = state === 'configured' ? 'Configured'
    : state === 'test' ? 'Test mode'
    : state === 'unavailable' ? 'Unavailable'
    : 'Not verified';
  const tone = state === 'configured' ? statusTone.active : state === 'test' ? statusTone.pending : statusTone.none;
  return (
    <li className="flex items-start gap-3 py-2.5">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-sky-700 dark:text-sky-300" aria-hidden="true" />
      <div className="min-w-0 flex-1"><p className="font-medium">{label}</p><p className="text-xs text-slate-600 dark:text-slate-300">{detail}</p></div>
      <span className={`shrink-0 rounded-full px-2 py-1 text-xs font-semibold ${tone}`}>{text}</span>
    </li>
  );
}

export default function SubscriptionsWindow() {
  const [refresh, setRefresh] = useState(0);
  const launchApp = useOSStore((state) => state.launchApp);
  const desktop = Boolean(window.kobeOS?.runtime);
  return (
    <main className="h-full overflow-y-auto bg-slate-50 px-4 py-5 text-sm text-slate-900 dark:bg-slate-950 dark:text-slate-100 sm:px-6">
      <div className="mx-auto max-w-4xl space-y-5">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="mb-1 flex items-center gap-2 text-xs font-semibold text-sky-700 dark:text-sky-300"><Wallet className="h-4 w-4" aria-hidden="true" /> KOBEOS</p>
            <h1 className="text-2xl font-semibold tracking-tight">Subscriptions &amp; payments</h1>
            <p className="mt-1 text-slate-600 dark:text-slate-300">See your access and how to pay. Nothing is charged here.</p>
          </div>
          <button type="button" className={action} onClick={() => setRefresh((version) => version + 1)}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" /> Refresh
          </button>
        </header>
        <BillingContent key={refresh} desktop={desktop} launchApp={launchApp} />
      </div>
    </main>
  );
}

function BillingContent({ desktop, launchApp }: { desktop: boolean; launchApp: (appId: string) => unknown }) {
  const market = useLiveBilling('/app-marketplace/billing', isMarketplace);
  const modules = useLiveBilling('/app-marketplace/modules', isModules);
  const license = useLiveBilling(desktop ? null : '/license/billing', isLicense);
  const marketData = market.state === 'ready' ? market.data : undefined;
  const licenseData = license.state === 'ready' ? license.data : undefined;
  const current = licenseData?.current;
  const installed = modules.state === 'ready' ? modules.data.filter((row) => row.access !== 'none') : [];
  const waiting = market.state === 'loading' || modules.state === 'loading' || (!desktop && license.state === 'loading');
  const missing = market.state === 'unavailable' || modules.state === 'unavailable' || (!desktop && license.state === 'unavailable');

  return (
    <>
      {waiting && <p role="status" className="text-slate-600 dark:text-slate-300">Checking billing information…</p>}
      {missing && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">Some billing information couldn’t be verified. Check your connection and try Refresh.</p>}
      <div className="grid gap-4 md:grid-cols-2">
        <section className={card} aria-labelledby="os-plan">
          <h2 id="os-plan" className="mb-2 text-base font-semibold">KobeOS plan</h2>
          {desktop ? (
            <>
              <p className="font-medium">Desktop edition</p>
              <p className="mt-1 text-slate-600 dark:text-slate-300">No separate OS license is required on this desktop. App Store module access is shown separately.</p>
            </>
          ) : (
            <>
              {licenseData ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium">{current
                      ? current.introductoryTrial ? 'KobeOS introductory trial' : current.plan === 'pro' ? 'KobeOS Pro' : 'KobeOS Trial plan'
                      : 'No current OS subscription'}</p>
                    {current && <AccessBadge status={current.status === 'active' && current.introductoryTrial ? 'trial' : current.status} />}
                  </div>
                  {current?.expiresAt != null && <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{current.status === 'expired' ? 'Ended' : 'Ends'} {date.format(current.expiresAt)}</p>}
                  <ul className="mt-3 space-y-1 text-slate-600 dark:text-slate-300">
                    <li>{licenseData.introductoryTrialDays}-day free introductory trial for eligible accounts</li>
                    <li>Trial plan: {number.format(licenseData.priceTzs.trial)} TZS / {licenseData.periodDays} days</li>
                    <li>Pro plan: {number.format(licenseData.priceTzs.pro)} TZS / {licenseData.periodDays} days</li>
                  </ul>
                </>
              ) : <p className="text-slate-600 dark:text-slate-300">Hosted plan details {license.state === 'loading' ? 'are loading.' : 'could not be verified.'}</p>}
              <p className="mt-3 text-xs text-slate-600 dark:text-slate-300">For an OS license purchase, use Settings → Subscription.</p>
            </>
          )}
        </section>
        <section className={card} aria-labelledby="payment-methods">
          <h2 id="payment-methods" className="mb-1 text-base font-semibold">Payment methods</h2>
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            <PaymentMethod label="PalmPesa" detail="Mobile money in TZS for App Store modules" state={marketData?.paymentMethods.palmPesa} mobile />
            <PaymentMethod label="PayPal" detail="PayPal checkout in USD for App Store modules" state={marketData?.paymentMethods.paypal} />
            {!desktop && <PaymentMethod label="PalmPesa USSD" detail="Mobile money in TZS for the hosted KobeOS license" state={licenseData?.paymentMethod} mobile />}
          </ul>
          <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">Configured means the server has enabled the method. It does not confirm a successful charge.</p>
        </section>
      </div>
      <section className={card} aria-labelledby="module-billing">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="module-billing" className="text-base font-semibold">App Store modules</h2>
            {marketData && <p className="mt-1 text-slate-600 dark:text-slate-300">
              {marketData.trialDays}-day trial, then {number.format(marketData.priceTzs)} TZS or {number.format(marketData.priceUsd)} USD per module / {marketData.periodDays} days.
            </p>}
          </div>
          <button type="button" className={action} onClick={() => launchApp('package-manager')}>
            <Store className="h-4 w-4" aria-hidden="true" /> Open App Store <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
        {installed.length > 0 && <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-800" aria-label="Installed modules">
          {installed.map((row) => <li key={row.moduleId} className="flex items-center justify-between gap-3 py-2.5">
            <div><span className="font-medium">{row.name}</span>
              {row.daysRemaining > 0 && <span className="ml-2 text-xs text-slate-600 dark:text-slate-300">{row.daysRemaining} {row.daysRemaining === 1 ? 'day' : 'days'} left</span>}
            </div>
            <AccessBadge status={row.access} />
          </li>)}
        </ul>}
        {modules.state === 'ready' && installed.length === 0 && <p className="mt-3 text-slate-600 dark:text-slate-300">No App Store modules are on this account yet.</p>}
        {modules.state === 'unavailable' && <p className="mt-3 text-slate-600 dark:text-slate-300">Current module access could not be verified.</p>}
      </section>
    </>
  );
}
