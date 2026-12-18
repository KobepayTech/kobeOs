import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, getToken } from '@/lib/api';
import { login } from '@/lib/auth';
import { blankPricing, JohsportPhotoPricing, pricingError, type PhotoPricing } from './JohsportPhotoPricing';

export interface ShopGalleryPhoto {
  id: string;
  src: string;
  width: number;
  height: number;
  title?: string;
  sellingPrice?: number | null;
}

const endpoint = '/store-gallery/johsport';
const photoLimit = 6;
const action = 'min-h-11 touch-manipulation rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-50';
type Prepared = { file: Blob; preview: string; pricing: PhotoPricing };

export function galleryPhotos(value: unknown): ShopGalleryPhoto[] {
  if (!value || typeof value !== 'object' || !Array.isArray((value as { photos?: unknown }).photos)) return [];
  return (value as { photos: ShopGalleryPhoto[] }).photos.filter(p => p && typeof p.id === 'string' &&
    /^[0-9a-f-]{36}$/i.test(p.id) && p.src === `/api/store-gallery/johsport/image/${p.id}` &&
    Number.isInteger(p.width) && p.width > 0 && p.width <= 840 &&
    Number.isInteger(p.height) && p.height > 0 && p.height <= 840).slice(0, 120);
}

async function fromGallery(file: File): Promise<Blob> {
  if (!file.size || file.size > 25 * 1024 * 1024 || (file.type && !file.type.startsWith('image/'))) {
    throw new Error('Choose photos under 25 MB.');
  }
  const inputUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = inputUrl;
    await image.decode().catch(() => { throw new Error('One photo couldn’t be opened. Try saving it as JPEG or choosing another photo.'); });
    const canvas = document.createElement('canvas');
    const ratio = Math.min(1, 840 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Image conversion is unavailable in this browser.');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const compressed = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    if (!compressed || compressed.size > 1024 * 1024) throw new Error('This photo could not be resized.');
    return compressed;
  } finally {
    URL.revokeObjectURL(inputUrl);
  }
}

function message(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status >= 500) return 'The shop server is unavailable. Try again when it reconnects.';
    if (error.status === 403) return 'Only the Johsport shop owner can post photos.';
    if (error.status === 401) return 'Sign in with your Johsport owner account.';
    return error.message;
  }
  return 'Could not confirm the post. Your selected photos are still here. Try again to check the same post.';
}

export function JohsportPhotoPost({ onPosted, direct }: { onPosted: (photos: ShopGalleryPhoto[]) => void; direct: boolean }) {
  const [show, setShow] = useState(direct);
  const [allowed, setAllowed] = useState(false);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [prepared, setPrepared] = useState<Prepared[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const selected = useRef<Prepared[]>([]);
  const batch = useRef('');
  const locked = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      selected.current.forEach(img => URL.revokeObjectURL(img.preview));
      selected.current = [];
    };
  }, []);

  const perform = async (work: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true); setError(''); setNotice('');
    try { await work(); }
    catch (err) { if (mounted.current) setError(message(err)); }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  };

  const check = async () => {
    try {
      const res = await api<{ allowed: boolean }>(`${endpoint}/access`, { offlineFallback: false });
      if (res?.allowed === true) { setAllowed(true); setNeedsLogin(false); }
      else setError('Could not verify ownership with the shop server.');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setNeedsLogin(true);
      throw err;
    }
  };

  useEffect(() => {
    if (direct) {
      if (getToken()) void perform(check);
      else setNeedsLogin(true);
    }
    // The deep link initializes the editor when this dialog mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [direct]);

  async function choose(files: File[]) {
    if (locked.current || !files.length) return;
    if (files.length > photoLimit) { setError('Choose up to six photos per post.'); return; }
    locked.current = true; setBusy(true); setError(''); setNotice('');
    const next: Prepared[] = [];
    try {
      for (const image of files) {
        const file = await fromGallery(image);
        next.push({ file, preview: URL.createObjectURL(file), pricing: blankPricing() });
      }
      if (!mounted.current) { next.forEach(row => URL.revokeObjectURL(row.preview)); return; }
      selected.current.forEach(row => URL.revokeObjectURL(row.preview));
      selected.current = next;
      batch.current = crypto.randomUUID();
      setPrepared(next);
      setEditing(next[0]?.preview ?? null);
    } catch (err) {
      next.forEach(row => URL.revokeObjectURL(row.preview));
      if (mounted.current) setError(err instanceof Error ? err.message : 'Could not open the photos.');
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const signIn = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    void perform(async () => {
      await login(String(fields.get('email')), String(fields.get('password')));
      form.reset();
      await check();
    });
  };
  const post = () => void perform(async () => {
    const rows = selected.current;
    if (!rows.length || !batch.current) return;
    const form = new FormData();
    if (rows.some(row => pricingError(row.pricing))) { setError('Check the price details on each photo before posting.'); return; }
    form.set('batchId', batch.current);
    form.set('details', JSON.stringify(rows.map(row => row.pricing)));
    rows.forEach(({ file }, i) => form.append('photos', file, `photo-${i + 1}.jpg`));
    try {
      const response = await api<unknown>(`${endpoint}/photos`, { method: 'POST', body: form, offlineFallback: false });
      const photos = galleryPhotos(response);
      if (photos.length !== rows.length || new Set(photos.map(photo => photo.id)).size !== rows.length) throw new Error('No complete receipt');
      if (!mounted.current) return;
      rows.forEach(row => URL.revokeObjectURL(row.preview));
      selected.current = []; batch.current = ''; setPrepared([]); setEditing(null);
      onPosted(photos);
      setNotice(`${photos.length} ${photos.length === 1 ? 'photo' : 'photos'} posted.`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) { setAllowed(false); setNeedsLogin(true); }
      throw err;
    }
  });

  if (!show) return <button type="button" className="w-fit text-sm text-slate-300 underline" onClick={() => {
    setShow(true);
    if (getToken()) void perform(check);
    else setNeedsLogin(true);
  }}>Owner: Post photos</button>;

  return <section className="space-y-3 rounded-xl border border-white/20 p-3" aria-label="Post Johsport photos">
    <h3 className="font-semibold">Post photos</h3>
    {needsLogin && <form onSubmit={signIn} className="grid gap-2">
      <label className="text-sm">Email or phone
        <input required name="email" autoComplete="username" className="mt-1 min-h-11 w-full rounded-lg border border-white/30 bg-slate-950 px-3 text-base" />
      </label>
      <label className="text-sm">Password
        <input required type="password" name="password" autoComplete="current-password" className="mt-1 min-h-11 w-full rounded-lg border border-white/30 bg-slate-950 px-3 text-base" />
      </label>
      <button className={`${action} bg-white text-slate-950`} disabled={busy}>Sign in as owner</button>
    </form>}
    {!allowed && !needsLogin && <button type="button" className={`${action} border border-white/30`} disabled={busy} onClick={() => void perform(check)}>
      {busy ? 'Checking shop access…' : 'Check shop access'}
    </button>}
    {allowed && <>
      <label className="block text-sm">Choose photos
        <input aria-label="Choose photos" type="file" multiple accept="image/*" disabled={busy}
          className="mt-1 block min-h-11 w-full rounded-lg border border-white/30 bg-slate-950 text-base file:mr-2 file:min-h-11 file:border-0 file:bg-slate-700 file:px-3 file:text-sm file:text-white"
          onChange={event => { const files = Array.from(event.target.files ?? []); event.currentTarget.value = ''; void choose(files); }} />
      </label>
      {prepared.length > 0 && <ul className="grid grid-cols-3 gap-2">
        {prepared.map(({ preview }, i) => <li key={preview} className="min-w-0">
          <button type="button" aria-label={`Edit prices for photo ${i + 1}`} disabled={busy} onClick={() => setEditing(preview)} className="block w-full">
            <img src={preview} alt={`Selected photo ${i + 1}`} className="aspect-square w-full rounded-lg bg-slate-800 object-contain" />
          </button>
          <button type="button" aria-label={`Remove selected photo ${i + 1}`} disabled={busy} className="min-h-11 text-sm underline" onClick={() => {
            URL.revokeObjectURL(preview);
            const remaining = selected.current.filter(row => row.preview !== preview);
            selected.current = remaining; batch.current = crypto.randomUUID(); setPrepared(remaining);
            if (editing === preview) setEditing(null);
          }}>Remove</button>
        </li>)}
      </ul>}
      {prepared.filter(row => row.preview === editing).map(row => <JohsportPhotoPricing key={row.preview}
        value={row.pricing} onChange={pricing => {
          const next = selected.current.map(existing => existing.preview === row.preview ? { ...existing, pricing } : existing);
          selected.current = next; setPrepared(next); batch.current = crypto.randomUUID();
        }} onClose={() => setEditing(null)} />)}
      <p className="text-xs text-slate-300">Up to six photos per post. Photos are compressed before publishing.</p>
      <button type="button" className={`${action} w-full bg-white text-slate-950`} onClick={post} disabled={busy || !prepared.length || prepared.some(row => !!pricingError(row.pricing))}>
        {busy ? 'Working…' : 'Post photos'}
      </button>
    </>}
    {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    {notice && <p role="status" className="text-sm text-emerald-300">{notice}</p>}
  </section>;
}
