export type PhotoPricing = {
  title: string;
  buying: string;
  selling: string;
  advanced: boolean;
  yen: string;
  jpyPerUsd: string;
  tzsPerUsd: string;
  extras: string;
};
export const blankPricing = (): PhotoPricing => ({
  title: '', buying: '', selling: '', advanced: false, yen: '', jpyPerUsd: '', tzsPerUsd: '', extras: '',
});
const valid = (value: string, min: number, max = 1_000_000_000) =>
  /^\d{1,10}(\.\d{1,6})?$/.test(value) && Number(value) >= min && Number(value) <= max;
const fmt = (value: number) => new Intl.NumberFormat('en-TZ', { maximumFractionDigits: 0 }).format(value);
export function photoCost(p: PhotoPricing) {
  if (!p.advanced) return valid(p.buying, 0) ? Number(p.buying) : null;
  if (!valid(p.yen, 0) || !valid(p.jpyPerUsd, 0.000001, 1_000_000) || !valid(p.tzsPerUsd, 0.000001, 1_000_000) ||
    (p.extras !== '' && !valid(p.extras, 0))) return null;
  const value = Math.round(Number(p.yen) / Number(p.jpyPerUsd) * Number(p.tzsPerUsd) + Number(p.extras));
  return Number.isSafeInteger(value) && value <= 1_000_000_000 ? value : null;
}
export function pricingError(p: PhotoPricing) {
  if (p.selling && (!p.title.trim() || !valid(p.selling, 1) || !Number.isInteger(Number(p.selling)))) return 'Add a product name and a whole-shilling selling price.';
  if ((p.advanced || p.buying !== '') && photoCost(p) === null) return 'Check the buying cost and, if using yen, enter both exchange rates.';
  return '';
}
const field = 'mt-1 min-h-11 w-full rounded-lg border border-white/30 bg-slate-950 px-3 text-base';
export function JohsportPhotoPricing({ value: p, onChange, onClose }: {
  value: PhotoPricing; onChange: (next: PhotoPricing) => void; onClose: () => void;
}) {
  const set = (key: keyof PhotoPricing, value: string | boolean) => onChange({ ...p, [key]: value });
  const numeric = (key: 'buying' | 'selling' | 'yen' | 'jpyPerUsd' | 'tzsPerUsd' | 'extras', title: string, placeholder?: string) =>
    <label className="min-w-0 text-sm">{title}<input inputMode="decimal" className={field} value={p[key]} maxLength={17}
      placeholder={placeholder} onChange={event => set(key, event.target.value)} /></label>;
  const cost = photoCost(p);
  const sale = valid(p.selling, 1) ? Number(p.selling) : null;
  return <div role="region" aria-label="Photo price details" className="space-y-3 rounded-xl border border-white/20 bg-slate-950/60 p-3">
    <h4 className="font-semibold">Photo price details</h4>
    <label className="block text-sm">Product name
      <input className={field} value={p.title} maxLength={120} onChange={event => set('title', event.target.value)} />
    </label>
    <div className="grid gap-2 sm:grid-cols-2">
      {!p.advanced && numeric('buying', 'Buying price (TZS)')}
      {numeric('selling', 'Selling price (TZS)')}
    </div>
    <button type="button" aria-expanded={p.advanced} onClick={() => set('advanced', !p.advanced)}
      className="min-h-11 rounded-lg border border-white/30 px-3 text-sm">Advanced: buy in yen</button>
    {p.advanced && <div className="grid gap-2">
      {numeric('yen', 'Buying price (JPY)')}
      {numeric('jpyPerUsd', 'JPY for 1 USD')}
      {numeric('tzsPerUsd', 'TZS for 1 USD')}
      {numeric('extras', 'Extra cost per item (TZS)', 'Shipping, duty, or fees')}
    </div>}
    {cost !== null && <p className="text-sm">Total buying cost: <strong>TZS {fmt(cost)}</strong></p>}
    {cost !== null && sale !== null && <p className="text-sm">
      {sale < cost ? 'Estimated loss' : 'Estimated gross profit'}: <strong>TZS {fmt(Math.abs(sale - cost))}</strong>
      {' · '}{((sale - cost) / sale * 100).toFixed(1)}% margin
    </p>}
    <p className="text-xs text-slate-300">Only the name and selling price appear publicly. Posting a photo does not change stock.</p>
    {pricingError(p) && <p className="text-xs text-rose-300">{pricingError(p)}</p>}
    <button type="button" className="min-h-11 rounded-lg bg-white px-4 text-sm font-semibold text-slate-950" onClick={onClose}>Done</button>
  </div>;
}
