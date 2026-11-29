import { useEffect, useRef, useState } from 'react';
import { Maximize, Monitor } from 'lucide-react';
import { api } from '@/lib/api';

type Unit = { id: string; propertyId: string; unitNumber: string; status?: string };
type Due = { id: string; unitId: string; dueDate: string; status: string };
type Lease = { id: string; unitId: string; endDate: string; status: string };
type Work = { id: string; propertyId?: string | null; unitId?: string | null; status: string };

export default function PropertyKds({ propertyId }: { propertyId: string }) {
  const board = useRef<HTMLElement>(null);
  const [snapshot, setSnapshot] = useState<{ units: Unit[]; charges: Due[]; leases: Lease[]; work: Work[]; at: Date }>();
  const [failed, setFailed] = useState(false);
  const [displayError, setDisplayError] = useState(false);

  useEffect(() => {
    let active = true;
    let timer: number;
    async function refresh() {
      try {
        const options = { offlineFallback: false };
        const [units, charges, leases, work] = await Promise.all([
          api<Unit[]>('/property/units', options),
          api<Due[]>('/property/rent-charges', options),
          api<Lease[]>('/property/leases', options),
          api<Work[]>('/property/work-orders', options),
        ]);
        if (active) {
          setSnapshot({ units, charges, leases, work, at: new Date() });
          setFailed(false);
        }
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) timer = window.setTimeout(() => void refresh(), 30_000);
      }
    }
    void refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  const today = new Date();
  const deadline = new Date(today);
  deadline.setDate(today.getDate() + 30);
  const dateKey = (date: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Dar_es_Salaam' }).format(date);
  const todayKey = dateKey(today);
  const deadlineKey = dateKey(deadline);
  const visibleUnits = (snapshot?.units ?? []).filter(unit => !propertyId || unit.propertyId === propertyId);
  const unitLabels = new Map(visibleUnits.map(unit => [unit.id, unit.unitNumber]));
  const lanes = snapshot && [
    { title: 'Overdue rent', color: 'text-rose-300', rows: snapshot.charges
      .filter(charge => unitLabels.has(charge.unitId) && (charge.status === 'overdue'
        || (['open', 'partial'].includes(charge.status) && charge.dueDate < todayKey)))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .map(charge => ({ id: charge.id, label: unitLabels.get(charge.unitId), detail: charge.dueDate })) },
    { title: 'Leases ending in 30 days', color: 'text-amber-300', rows: snapshot.leases
      .filter(lease => unitLabels.has(lease.unitId) && lease.status === 'active' && lease.endDate >= todayKey && lease.endDate <= deadlineKey)
      .sort((a, b) => a.endDate.localeCompare(b.endDate))
      .map(lease => ({ id: lease.id, label: unitLabels.get(lease.unitId), detail: lease.endDate })) },
    { title: 'Maintenance', color: 'text-sky-300', rows: snapshot.work
      .filter(work => !['completed', 'cancelled', 'closed'].includes(work.status)
        && (!propertyId || work.propertyId === propertyId || (work.unitId && unitLabels.has(work.unitId))))
      .map(work => ({ id: work.id, label: (work.unitId && unitLabels.get(work.unitId)) || 'Property-wide', detail: work.status.replaceAll('_', ' ') })) },
    { title: 'Vacant units', color: 'text-emerald-300', rows: visibleUnits
      .filter(unit => unit.status === 'vacant')
      .map(unit => ({ id: unit.id, label: unit.unitNumber, detail: 'Vacant' })) },
  ];

  return (
    <section ref={board} className="overflow-auto rounded-2xl bg-slate-950 p-5 text-white fullscreen:rounded-none">
      <header className="mb-5 flex items-center gap-3">
        <Monitor className="text-sky-300" aria-hidden />
        <div className="flex-1">
          <h2 className="text-xl font-bold">Property KDS</h2>
          <p role="status" className="text-sm text-slate-300">
            {failed ? snapshot ? 'Refresh failed. Displaying last available data.' : 'Could not load property activity.' : snapshot
              ? `Updated ${snapshot.at.toLocaleTimeString('en-TZ', { timeZone: 'Africa/Dar_es_Salaam' })} EAT`
              : 'Loading property activity.'}
          </p>
        </div>
        <button type="button" onClick={() => {
          setDisplayError(false);
          const change = document.fullscreenElement ? document.exitFullscreen() : board.current?.requestFullscreen();
          void change?.catch(() => setDisplayError(true));
        }} className="inline-flex items-center gap-2 rounded-lg border border-slate-600 px-3 py-2 text-sm font-semibold">
          <Maximize className="h-4 w-4" aria-hidden /> Full screen
        </button>
      </header>
      {displayError && <p role="alert" className="mb-3 text-sm text-amber-300">Full screen is unavailable in this window.</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {lanes?.map(lane => (
          <section key={lane.title} className="rounded-xl border border-slate-700 bg-slate-900 p-4">
            <h3 className={`text-base font-bold ${lane.color}`}>{lane.title} ({lane.rows.length})</h3>
            {lane.rows.length === 0 ? <p className="mt-3 text-sm text-slate-400">No items</p> : (
              <ul className="mt-2 divide-y divide-slate-700">
                {lane.rows.map(row => <li key={row.id} className="flex justify-between gap-2 py-2">
                  <span className="font-semibold">{row.label}</span>
                  <span className="text-sm text-slate-300">{row.detail}</span>
                </li>)}
              </ul>
            )}
          </section>
        ))}
      </div>
    </section>
  );
}
