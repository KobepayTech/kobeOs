import { useKobeCopy } from '@/lib/kobe-language';
import PropertyListings from './PropertyListings';
import { useState } from 'react';
import { Building2, CheckCircle2, Plus, Receipt } from 'lucide-react';
import { useOSStore } from '@/os/store';
import PropEasy from './PropEasy';
import PropertyOnboardingWizard from './PropertyOnboardingWizard';

export default function PropertyApp() {
  const t = useKobeCopy();
  const [mode, setMode] = useState<'portfolio' | 'onboard' | 'listings'>('portfolio');
  const [created, setCreated] = useState<string | null>(null);
  const launchApp = useOSStore(state => state.launchApp);

  if (mode === 'onboard') {
    return (
      <PropertyOnboardingWizard
        onCancel={() => setMode('portfolio')}
        onCreated={(result) => {
          setCreated(`${result.property.name} created with ${result.units.length} rooms.`);
          setMode('portfolio');
        }}
      />
    );
  }

  return (
    <div data-surface="light" data-theme="light" className="flex h-full min-h-0 flex-col bg-slate-100">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-2.5">
        <div className="grid h-9 w-9 place-items-center rounded-xl bg-blue-50 text-blue-600">
          <Building2 className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-extrabold text-slate-900">{t("Property Manager", "Usimamizi wa majengo")}</div>
          <div className="text-[11px] text-slate-500">{t("Owner workspace", "Eneo la kazi la mmiliki")}</div>
        </div>
        <button type="button" aria-pressed={mode === 'listings'} onClick={() => setMode(mode === 'listings' ? 'portfolio' : 'listings')} className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-800">
          {mode === 'listings' ? t('Back to portfolio', 'Rudi kwenye majengo') : t('Online listings', 'Matangazo mtandaoni')}
        </button>
        <button
          onClick={() => launchApp('property-payments')}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
        >
          <Receipt aria-hidden="true" className="h-3.5 w-3.5" /> {t("Cashier desk", "Dawati la malipo")}
        </button>
        <button
          onClick={() => setMode('onboard')}
          className="property-primary"
        >
          <Plus className="h-3.5 w-3.5" /> {t("Set up property", "Andaa jengo")}
        </button>
      </div>
      {created && (
        <button
          onClick={() => setCreated(null)}
          className="flex shrink-0 items-center justify-center gap-2 border-b border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700"
        >
          <CheckCircle2 className="h-4 w-4" /> {created}
        </button>
      )}
      <div className="min-h-0 flex-1">
        {mode === 'listings' ? <PropertyListings /> : <PropEasy onSetup={() => setMode('onboard')} />}
      </div>
    </div>
  );
}
