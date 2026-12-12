import { setKobeLanguage, useKobeCopy, useKobeLanguage } from '@/lib/kobe-language';

export function LanguageChoices({ compact = false }: { compact?: boolean }) {
  const language = useKobeLanguage();
  const t = useKobeCopy();
  return <div className={compact ? 'inline-flex rounded-full border border-current/40 p-0.5' : 'flex flex-wrap gap-2'}
    role="group" aria-label={t('Language', 'Lugha')}>
    {(['en', 'sw'] as const).map((item) => <button key={item} type="button" aria-label={item === 'en' ? 'English' : 'Kiswahili'} aria-pressed={item === language}
      className={`${compact ? 'rounded-full px-2 py-1 text-xs leading-normal' : 'rounded-lg border px-4 py-2'} ${item === language ? 'font-bold underline underline-offset-2' : 'opacity-80'}`}
      onClick={() => setKobeLanguage(item)}>
      {compact ? item.toUpperCase() : item === 'en' ? 'English' : 'Kiswahili'}
    </button>)}
  </div>;
}

export function LanguageSettingsSection() {
  const t = useKobeCopy();
  return <section className="max-w-lg space-y-4" aria-labelledby="kobe-language-title">
    <div>
      <h3 id="kobe-language-title" className="text-base font-semibold">{t('Language', 'Lugha')}</h3>
      <p className="mt-1 text-sm opacity-80">{t(
        'Choose the language for supported KobeOS screens and the Kobe assistant on this device.',
        'Chagua lugha ya sehemu za KobeOS zinazoiunga mkono na ya msaidizi Kobe kwenye kifaa hiki.',
      )}</p>
    </div>
    <LanguageChoices />
    <p className="text-xs opacity-70">{t('Apps that have not been translated yet stay in English.',
      'Programu ambazo bado hazijatafsiriwa zitaendelea kutumia Kiingereza.')}</p>
  </section>;
}
