import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { BadgeCheck, BedDouble, Globe2, Loader2, RefreshCw, Save, Star, Tags } from 'lucide-react';
import { api } from '@/lib/api';
import { LalaWhatsAppSetup } from './LalaWhatsAppSetup';
import KobeAccountant from '@/apps/kobe-accountant';

interface HotelRow {
  hotel: { id: string; name: string; slug: string; location?: string };
  profile: null | { listed: boolean; hiddenFromLala?: boolean; description: string; starRating: number; amenities: string[]; images: string[]; lastMinuteEnabled: boolean; reverseOffersEnabled: boolean; guestRating: number; verifiedReviewCount: number; policies?: Record<string, unknown> };
  rooms: Array<{ id: string; roomNumber: string; type: string; status: string }>;
  allotments: Array<{ id: string; roomId: string; fromDate: string; toDate: string }>;
  pendingCloudBookings: Array<{ id: string; roomId: string; checkIn: string; checkOut: string; guestCount: number }>;
  roomTypes: Array<{ id: string; name: string; description: string; capacity: number; baseRate: number | string; currency: string; images: string[]; active: boolean }>;
  loyalty: null | { name: string; active: boolean; programType: string; pointsPerCurrencyUnit: number | string; welcomePoints: number; expiryDays: number; tiers: Array<{ name: string; minimumPoints: number; benefits: string[] }>; rewards: Array<{ name: string; points: number; description: string }> };
}

const inputClass = 'mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900';

export default function LalaAndStatementsBoard() {
  const [tab, setTab] = useState<'lala' | 'statements'>('lala');
  const [rows, setRows] = useState<HotelRow[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [profile, setProfile] = useState({ listed: false, description: '', starRating: '0', amenities: '', images: '', lastMinuteEnabled: true, reverseOffersEnabled: true });
  const [cloudRequests, setCloudRequests] = useState(false);
  const [freeCancellation, setFreeCancellation] = useState(false);
  const [cancellationTerms, setCancellationTerms] = useState('');
  const [allocation, setAllocation] = useState({ roomId: '', fromDate: '', toDate: '' });
  const [roomType, setRoomType] = useState({ name: '', description: '', capacity: '2', baseRate: '', images: '' });
  const [inventory, setInventory] = useState({ roomTypeId: '', from: new Date().toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10), availableRooms: '1', rate: '' });
  const [loyalty, setLoyalty] = useState({ name: 'Hotel Loyalty', active: true, programType: 'POINTS', pointsPerCurrencyUnit: '1', welcomePoints: '0', expiryDays: '365', tiers: '', rewards: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api<HotelRow[]>('/lala/hotels', { offlineFallback: false });
      setRows(data);
      setSelectedId((current) => current || data[0]?.hotel.id || '');
    } catch (error) { setNotice((error as Error).message); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const selected = useMemo(() => rows.find((row) => row.hotel.id === selectedId), [rows, selectedId]);
  useEffect(() => {
    if (!selected) return;
    const p = selected.profile;
    setCloudRequests(p?.policies?.allowCloudRequests === true);
    setFreeCancellation(p?.policies?.freeCancellation === true);
    setCancellationTerms(typeof p?.policies?.cancellationTerms === 'string' ? p.policies.cancellationTerms : '');
    setAllocation(current => ({ ...current, roomId: selected.rooms?.find(room => room.status !== 'maintenance' && room.id === current.roomId)?.id ?? '' }));
    setProfile({ listed: p?.hiddenFromLala !== true, description: p?.description ?? '', starRating: String(p?.starRating ?? 0), amenities: p?.amenities?.join(', ') ?? '', images: p?.images?.join('\n') ?? '', lastMinuteEnabled: p?.lastMinuteEnabled ?? true, reverseOffersEnabled: p?.reverseOffersEnabled ?? true });
    setInventory((value) => ({ ...value, roomTypeId: selected.roomTypes[0]?.id ?? '', rate: String(selected.roomTypes[0]?.baseRate ?? '') }));
    const l = selected.loyalty;
    setLoyalty({ name: l?.name ?? `${selected.hotel.name} Loyalty`, active: l?.active ?? true, programType: l?.programType ?? 'POINTS', pointsPerCurrencyUnit: String(l?.pointsPerCurrencyUnit ?? 1), welcomePoints: String(l?.welcomePoints ?? 0), expiryDays: String(l?.expiryDays ?? 365), tiers: l?.tiers?.map((tier) => `${tier.name}:${tier.minimumPoints}:${tier.benefits.join('|')}`).join('\n') ?? '', rewards: l?.rewards?.map((reward) => `${reward.name}:${reward.points}:${reward.description}`).join('\n') ?? '' });
  }, [selected]);

  const run = async (action: () => Promise<unknown>, message: string) => {
    setBusy(true); setNotice('');
    try { await action(); setNotice(message); await load(); }
    catch (error) { setNotice((error as Error).message); }
    finally { setBusy(false); }
  };

  return <div className="-m-6 h-[calc(100%+3rem)] min-h-0 flex flex-col bg-slate-50 text-slate-900" data-surface="light">
    <header className="shrink-0 bg-[#102b46] text-white px-5 pt-4">
      <div className="flex items-center gap-3"><div className="h-10 w-10 rounded-xl bg-cyan-300 text-[#102b46] grid place-items-center"><Globe2 className="h-5 w-5" /></div><div><h1 className="font-black">Lala Distribution & Hotel Statements</h1><p className="text-xs text-white/60">Publish live rooms, rates and automatic owner statements from Kobe Hotel.</p></div><button onClick={() => void load()} className="ml-auto h-9 w-9 rounded-xl bg-white/10 grid place-items-center" aria-label="Refresh"><RefreshCw className="h-4 w-4" /></button></div>
      <nav className="mt-3 flex gap-1">{(['lala', 'statements'] as const).map((id) => <button key={id} onClick={() => setTab(id)} className={`h-10 px-4 capitalize text-xs font-black border-b-2 ${tab === id ? 'text-cyan-300 border-cyan-300' : 'text-white/55 border-transparent'}`}>{id === 'lala' ? 'Lala marketplace' : 'Statements & accountant'}</button>)}</nav>
    </header>
    <main className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
      {tab === 'statements' ? <div className="h-full min-h-[620px] overflow-hidden rounded-2xl border bg-white"><KobeAccountant /></div> : loading ? <div className="h-64 grid place-items-center"><Loader2 className="animate-spin" /></div> : !rows.length ? <div className="max-w-xl mx-auto mt-16 rounded-3xl border bg-white p-8 text-center"><BedDouble className="mx-auto h-10 w-10 text-cyan-600" /><h2 className="mt-3 text-xl font-black">Add a hotel first</h2><p className="mt-2 text-sm text-slate-500">Open the Hotels tab, create the property and its rooms, then return here to publish it on Lala.</p></div> : <div className="max-w-6xl mx-auto space-y-5">
        {notice && <div className="rounded-xl bg-cyan-50 text-cyan-900 p-3 text-sm">{notice}</div>}
        <div className="flex flex-wrap items-end gap-3"><label className="text-xs font-bold flex-1 min-w-56">Hotel<select className={inputClass} value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>{rows.map((row) => <option key={row.hotel.id} value={row.hotel.id}>{row.hotel.name} · {row.hotel.location || row.hotel.slug}</option>)}</select></label>{selected?.profile?.listed && <span className="h-11 px-4 rounded-xl bg-emerald-50 text-emerald-700 inline-flex items-center gap-2 text-xs font-black"><BadgeCheck className="h-4 w-4" /> LIVE ON LALA</span>}</div>
        {selected && <div className="grid xl:grid-cols-2 gap-5">
          <LalaWhatsAppSetup key={selected.hotel.id} hotelId={selected.hotel.id} />
          <section className="rounded-2xl border bg-white p-5"><div className="flex items-center gap-2"><Globe2 className="h-5 w-5 text-cyan-700" /><h2 className="font-black">Public hotel profile</h2></div><div className="mt-4 space-y-3"><label className="flex items-center justify-between rounded-xl bg-slate-50 p-3 text-sm font-bold">Listed in Lala search<input type="checkbox" checked={profile.listed} onChange={(e) => setProfile({ ...profile, listed: e.target.checked })} /></label><label className="text-xs font-bold block">Description<textarea className="mt-1 min-h-24 w-full rounded-xl border p-3 text-sm" value={profile.description} onChange={(e) => setProfile({ ...profile, description: e.target.value })} /></label><div className="grid sm:grid-cols-2 gap-3"><Field label="Official star rating" type="number" value={profile.starRating} onChange={(v) => setProfile({ ...profile, starRating: v })} /><Field label="Amenities (comma separated)" value={profile.amenities} onChange={(v) => setProfile({ ...profile, amenities: v })} /></div><label className="text-xs font-bold block">Hotel image URLs, one per line<textarea className="mt-1 min-h-20 w-full rounded-xl border p-3 text-sm" value={profile.images} onChange={(e) => setProfile({ ...profile, images: e.target.value })} /></label><div className="grid sm:grid-cols-2 gap-2"><Toggle label="Last-minute booking" checked={profile.lastMinuteEnabled} onChange={(v) => setProfile({ ...profile, lastMinuteEnabled: v })} /><Toggle label="Reverse offers" checked={profile.reverseOffersEnabled} onChange={(v) => setProfile({ ...profile, reverseOffersEnabled: v })} /></div><button disabled={busy} onClick={() => void run(() => api(`/lala/hotels/${selected.hotel.id}/profile`, { method: 'PATCH', body: JSON.stringify({ ...profile, hiddenFromLala: !profile.listed, starRating: Number(profile.starRating), amenities: profile.amenities.split(',').map((v) => v.trim()).filter(Boolean), images: profile.images.split('\n').map((v) => v.trim()).filter(Boolean) }), offlineFallback: false }), 'Lala profile saved and live availability refreshed.')} className="h-11 px-5 rounded-xl bg-[#102b46] text-white font-black inline-flex items-center gap-2 disabled:opacity-50"><Save className="h-4 w-4" /> Save profile</button><div className="grid grid-cols-2 gap-3 pt-2"><Metric label="Verified rating" value={`${selected.profile?.guestRating ?? 0} / 5`} icon={<Star className="h-4 w-4" />} /><Metric label="Verified reviews" value={String(selected.profile?.verifiedReviewCount ?? 0)} icon={<BadgeCheck className="h-4 w-4" />} /></div></div></section>
          <section className="space-y-5"><div className="rounded-2xl border bg-white p-5"><div className="flex items-center gap-2"><Tags className="h-5 w-5 text-cyan-700" /><h2 className="font-black">Room types and photos</h2></div><div className="mt-4 grid sm:grid-cols-2 gap-3"><Field label="Room type" value={roomType.name} onChange={(v) => setRoomType({ ...roomType, name: v })} /><Field label="Guests" type="number" value={roomType.capacity} onChange={(v) => setRoomType({ ...roomType, capacity: v })} /><Field label="Base rate TZS" type="number" value={roomType.baseRate} onChange={(v) => setRoomType({ ...roomType, baseRate: v })} /><Field label="Photo URLs (comma separated)" value={roomType.images} onChange={(v) => setRoomType({ ...roomType, images: v })} /></div><label className="text-xs font-bold block mt-3">Description<textarea className="mt-1 min-h-20 w-full rounded-xl border p-3 text-sm" value={roomType.description} onChange={(e) => setRoomType({ ...roomType, description: e.target.value })} /></label><button disabled={busy || !roomType.name.trim()} onClick={() => void run(() => api(`/lala/hotels/${selected.hotel.id}/room-types`, { method: 'POST', body: JSON.stringify({ ...roomType, capacity: Number(roomType.capacity), baseRate: Number(roomType.baseRate), currency: 'TZS', images: roomType.images.split(',').map((v) => v.trim()).filter(Boolean), active: true }), offlineFallback: false }), 'Room type and photos saved.')} className="mt-3 h-11 px-5 rounded-xl bg-cyan-700 text-white font-black disabled:opacity-50">Save room type</button><div className="mt-4 space-y-2">{selected.roomTypes.map((type) => <div key={type.id} className="rounded-xl bg-slate-50 p-3 flex justify-between"><span><b>{type.name}</b><small className="block text-slate-500">{type.capacity} guests · {type.images.length} photos</small></span><b>TZS {Number(type.baseRate).toLocaleString()}</b></div>)}</div></div>
          <div className="rounded-2xl border bg-white p-5"><div className="flex items-center gap-2"><BedDouble className="h-5 w-5 text-cyan-700" /><h2 className="font-black">Live room inventory</h2></div><div className="mt-4 grid sm:grid-cols-2 gap-3"><label className="text-xs font-bold">Room type<select className={inputClass} value={inventory.roomTypeId} onChange={(e) => setInventory({ ...inventory, roomTypeId: e.target.value })}><option value="">Choose type</option>{selected.roomTypes.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}</select></label><Field label="Rooms available" type="number" value={inventory.availableRooms} onChange={(v) => setInventory({ ...inventory, availableRooms: v })} /><Field label="From" type="date" value={inventory.from} onChange={(v) => setInventory({ ...inventory, from: v })} /><Field label="To" type="date" value={inventory.to} onChange={(v) => setInventory({ ...inventory, to: v })} /><Field label="Nightly rate TZS" type="number" value={inventory.rate} onChange={(v) => setInventory({ ...inventory, rate: v })} /></div><button disabled={busy || !inventory.roomTypeId} onClick={() => void run(() => api(`/lala/hotels/${selected.hotel.id}/inventory`, { method: 'POST', body: JSON.stringify({ ...inventory, availableRooms: Number(inventory.availableRooms), rate: Number(inventory.rate), currency: 'TZS' }), offlineFallback: false }), 'Live room inventory and rates updated.')} className="mt-3 h-11 px-5 rounded-xl bg-cyan-700 text-white font-black disabled:opacity-50">Publish availability</button></div></section>
          <section className="xl:col-span-2 rounded-2xl border bg-white p-5 space-y-4">
            <h2 className="font-black">Cloud booking</h2>
            <div className="grid gap-2 sm:grid-cols-2">
              <Toggle label="Accept booking requests while this server is down" checked={cloudRequests} onChange={setCloudRequests} />
              <Toggle label="Offer free cancellation" checked={freeCancellation} onChange={setFreeCancellation} />
            </div>
            <Field label="Cancellation terms shown to guests" value={cancellationTerms} onChange={setCancellationTerms} />
            <button className="rounded-lg bg-cyan-700 px-4 py-2 font-bold text-white" disabled={busy}
              onClick={() => void run(() => api(`/lala/hotels/${selected.hotel.id}/profile`, {
                method: 'PATCH', offlineFallback: false,
                body: JSON.stringify({ policies: { ...selected.profile?.policies,
                  allowCloudRequests: cloudRequests, freeCancellation, cancellationTerms: cancellationTerms.trim() } }),
              }), 'Cloud booking settings saved.')}>Save booking settings</button>
            <form className="grid items-end gap-3 sm:grid-cols-4" onSubmit={event => {
              event.preventDefault();
              void run(() => api(`/lala/hotels/${selected.hotel.id}/allotments`, {
                method: 'POST', offlineFallback: false, body: JSON.stringify(allocation),
              }), 'Room allocated to Lala. Availability updates on the next sync.');
            }}>
              <label className="text-xs font-bold">Room<select className={inputClass} required value={allocation.roomId}
                onChange={event => setAllocation({ ...allocation, roomId: event.target.value })}>
                <option value="">Choose a room</option>
                {(selected.rooms ?? []).filter(room => room.status !== 'maintenance').map(room =>
                  <option key={room.id} value={room.id}>{room.roomNumber} · {room.type}</option>)}
              </select></label>
              <Field label="From (first night)" type="date" value={allocation.fromDate} onChange={fromDate => setAllocation({ ...allocation, fromDate })} />
              <Field label="Until (checkout)" type="date" value={allocation.toDate} onChange={toDate => setAllocation({ ...allocation, toDate })} />
              <button className="h-11 rounded-lg bg-cyan-700 px-4 font-bold text-white disabled:opacity-50"
                disabled={busy || !allocation.roomId || !allocation.fromDate || allocation.toDate <= allocation.fromDate}>Allocate room</button>
            </form>
            {!!selected.allotments?.length && <ul className="space-y-1 text-sm">
              {selected.allotments.map(item => <li key={item.id}>Room {selected.rooms?.find(room => room.id === item.roomId)?.roomNumber ?? '—'} · {item.fromDate} to {item.toDate}</li>)}
            </ul>}
            <h3 className="font-bold">Booking requests awaiting a decision</h3>
            {selected.pendingCloudBookings?.length ? selected.pendingCloudBookings.map(booking => (
              <div className="flex flex-wrap items-center gap-2 border-t py-2 text-sm" key={booking.id}>
                <span className="mr-auto">Room {selected.rooms?.find(room => room.id === booking.roomId)?.roomNumber ?? '—'} · {booking.checkIn.slice(0, 10)} to {booking.checkOut.slice(0, 10)} · {booking.guestCount} guests</span>
                {(['CONFIRMED', 'CANCELLED'] as const).map(status => <button key={status} type="button"
                  className="rounded border px-3 py-1" disabled={busy}
                  onClick={() => void run(() => api(`/lala/hotels/${selected.hotel.id}/cloud-requests/${booking.id}`, {
                    method: 'PATCH', offlineFallback: false, body: JSON.stringify({ status }),
                  }), status === 'CONFIRMED' ? 'Booking confirmed.' : 'Booking declined.')}>
                  {status === 'CONFIRMED' ? 'Confirm' : 'Decline'}
                </button>)}
              </div>
            )) : <p className="text-sm text-slate-600">No pending requests.</p>}
          </section>
          <section className="xl:col-span-2 rounded-2xl border bg-white p-5"><div className="flex items-center gap-2"><Star className="h-5 w-5 text-cyan-700" /><div><h2 className="font-black">This hotel’s loyalty program</h2><p className="text-xs text-slate-500">Separate from platform-wide Lala Rewards.</p></div></div><div className="mt-4 grid sm:grid-cols-2 lg:grid-cols-4 gap-3"><Field label="Program name" value={loyalty.name} onChange={(v) => setLoyalty({ ...loyalty, name: v })} /><label className="text-xs font-bold">Program type<select className={inputClass} value={loyalty.programType} onChange={(event) => setLoyalty({ ...loyalty, programType: event.target.value })}>{['POINTS','STAMP_CARD','MEMBERSHIP_TIERS','CASHBACK','FREE_NIGHTS','PAID_VIP','CORPORATE'].map((type) => <option key={type}>{type.replace(/_/g, ' ')}</option>)}</select></label><Field label="Points per TZS 1,000" type="number" value={loyalty.pointsPerCurrencyUnit} onChange={(v) => setLoyalty({ ...loyalty, pointsPerCurrencyUnit: v })} /><Field label="Welcome points" type="number" value={loyalty.welcomePoints} onChange={(v) => setLoyalty({ ...loyalty, welcomePoints: v })} /><Field label="Points expire after days" type="number" value={loyalty.expiryDays} onChange={(v) => setLoyalty({ ...loyalty, expiryDays: v })} /></div><div className="mt-3 grid md:grid-cols-2 gap-3"><label className="text-xs font-bold">Tiers — one per line: Name:Minimum points:Benefit|Benefit<textarea className="mt-1 min-h-28 w-full rounded-xl border p-3 text-sm" value={loyalty.tiers} onChange={(event) => setLoyalty({ ...loyalty, tiers: event.target.value })} /></label><label className="text-xs font-bold">Rewards — one per line: Name:Points:Description<textarea className="mt-1 min-h-28 w-full rounded-xl border p-3 text-sm" value={loyalty.rewards} onChange={(event) => setLoyalty({ ...loyalty, rewards: event.target.value })} /></label></div><div className="mt-3 flex items-center gap-3"><Toggle label="Program active" checked={loyalty.active} onChange={(active) => setLoyalty({ ...loyalty, active })} /><button disabled={busy || !loyalty.name.trim()} onClick={() => { const tiers = loyalty.tiers.split('\n').filter(Boolean).map((line) => { const [name, minimumPoints, benefits = ''] = line.split(':'); return { name: name.trim(), minimumPoints: Number(minimumPoints), benefits: benefits.split('|').map((value) => value.trim()).filter(Boolean) }; }); const rewards = loyalty.rewards.split('\n').filter(Boolean).map((line) => { const [name, points, description = ''] = line.split(':'); return { name: name.trim(), points: Number(points), description: description.trim() }; }); void run(() => api(`/lala/hotels/${selected.hotel.id}/loyalty`, { method: 'PATCH', body: JSON.stringify({ ...loyalty, pointsPerCurrencyUnit: Number(loyalty.pointsPerCurrencyUnit), welcomePoints: Number(loyalty.welcomePoints), expiryDays: Number(loyalty.expiryDays), tiers, rewards }), offlineFallback: false }), 'Hotel loyalty program saved. Lala Rewards remain separate.'); }} className="h-11 px-5 rounded-xl bg-[#102b46] text-white font-black disabled:opacity-50">Save loyalty program</button></div></section>
        </div>}
      </div>}
    </main>
  </div>;
}

function Field({ label, value, onChange, type = 'text' }: { label: string; value: string; onChange: (value: string) => void; type?: string }) { return <label className="text-xs font-bold block">{label}<input className={inputClass} type={type} value={value} onChange={(event) => onChange(event.target.value)} /></label>; }
function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) { return <label className="rounded-xl bg-slate-50 p-3 text-xs font-bold flex justify-between">{label}<input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} /></label>; }
function Metric({ label, value, icon }: { label: string; value: string; icon: ReactNode }) { return <div className="rounded-xl bg-slate-50 p-3 text-cyan-800">{icon}<small className="block mt-2 text-slate-500">{label}</small><b>{value}</b></div>; }
