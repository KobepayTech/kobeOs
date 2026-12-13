import { ArrowUpRight, Building2, CreditCard, Hotel, Settings2, ShoppingBag, Store, Truck } from 'lucide-react';
import { useKobeCopy } from '@/lib/kobe-language';
import { openBusinessSetup } from './GuidedBusinessSetup';

const starters = [
  { app: 'property', icon: Building2, en: 'Manage properties', sw: 'Simamia majengo', detail: 'Add a property, a tenant and their rent.', detailSw: 'Ongeza jengo, mpangaji na kodi yake.' },
  { app: 'erp-dashboard', icon: ShoppingBag, en: 'Run a shop', sw: 'Simamia duka', detail: 'Open sales, products and stock.', detailSw: 'Fungua mauzo, bidhaa na bidhaa zilizopo.' },
  { app: 'kobe-hotel', icon: Hotel, en: 'Run a hotel', sw: 'Simamia hoteli', detail: 'Set up rooms and manage reservations.', detailSw: 'Weka vyumba na simamia nafasi zilizowekwa.' },
  { app: 'cargo-tz-ops', icon: Truck, en: 'Manage cargo', sw: 'Simamia mizigo', detail: 'Open shipments and track handoffs.', detailSw: 'Fungua shehena na fuatilia makabidhiano.' },
] as const;

export function DesktopStarter({ onLaunch }: { onLaunch: (app: string) => void }) {
  const t = useKobeCopy();
  return (
    <section aria-labelledby="desktop-starter" className="w-full mb-6 p-4 rounded-2xl glass text-left"
      style={{ color: 'var(--os-text-primary)', background: 'var(--os-widget-bg)' }}>
      <h2 id="desktop-starter" className="text-base font-semibold">{t('Start here', 'Anzia hapa')}</h2>
      <p className="mt-1 text-xs" style={{ color: 'var(--os-text-secondary)' }}>
        {t('Pick the work you want to do. You can set up or pay for apps later.', 'Chagua kazi unayotaka kufanya. Unaweza kuandaa au kulipia programu baadaye.')}
      </p>
      <ul className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
        {starters.map(({ app, icon: Icon, en, sw, detail, detailSw }) => (
          <li key={app}>
            <button type="button" onClick={() => onLaunch(app)}
              className="w-full h-full flex items-start gap-2 rounded-xl border border-current/15 p-2.5 text-left hover:bg-black/5 dark:hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-indigo-500">
              <Icon aria-hidden className="mt-0.5 w-4 h-4 shrink-0 text-indigo-500" />
              <span className="min-w-0 grow">
                <span className="block text-xs font-semibold">{t(en, sw)}</span>
                <span className="block mt-0.5 text-[11px]" style={{ color: 'var(--os-text-secondary)' }}>{t(detail, detailSw)}</span>
              </span>
              <ArrowUpRight aria-hidden className="w-3 h-3 shrink-0 opacity-70" />
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={openBusinessSetup} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/10">
          <Settings2 aria-hidden size={14} />{t('Business setup', 'Maandalizi ya biashara')}
        </button>
        <button type="button" onClick={() => onLaunch('subscriptions')} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/10">
          <CreditCard aria-hidden size={14} />{t('Plans & payments', 'Vifurushi na malipo')}
        </button>
        <button type="button" onClick={() => onLaunch('package-manager')} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/10">
          <Store aria-hidden size={14} />{t('All apps', 'Programu zote')}
        </button>
      </div>
    </section>
  );
}
