import { useEffect, useState } from 'react';
import { api, assetUrl } from '@/lib/api';
import { galleryPhotos, JohsportPhotoPost, type ShopGalleryPhoto } from './JohsportPhotoPost';
import { Images } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

const photos = [
  ['coral-v-neck', 'Coral V-neck jersey', 835],
  ['blue-yellow-pattern', 'Blue jersey with yellow pattern', 835],
  ['black-orange-stripes', 'Black jersey with orange stripes', 835],
  ['yellow-shirt-black-shorts', 'Yellow tee and black shorts', 840],
] as const;

export function JohsportPhotos({ overlay = false }: { overlay?: boolean }) {
  const direct = new URLSearchParams(window.location.search).get('photos') === 'post';
  const [open, setOpen] = useState(direct);
  const [posted, setPosted] = useState<ShopGalleryPhoto[]>([]);
  useEffect(() => {
    if (!open) return;
    const cancel = new AbortController();
    api<unknown>('/store-gallery/johsport/photos', { auth: false, offlineFallback: false, signal: cancel.signal })
      .then(result => {
        if (!cancel.signal.aborted) {
          const photos = galleryPhotos(result);
          setPosted(current => [...new Map([...current, ...photos].map(photo => [photo.id, photo])).values()].slice(0, 120));
        }
      })
      .catch(() => { /* Starter photos remain available if the shop API is down. */ });
    return () => cancel.abort();
  }, [open]);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <button type="button" aria-label="Johsport photos"
        className={`${overlay ? 'absolute left-[max(.75rem,env(safe-area-inset-left))] top-[calc(.75rem+env(safe-area-inset-top))] z-40' : ''} inline-flex min-h-11 touch-manipulation items-center gap-2 rounded-full border border-white/40 bg-slate-950/95 px-4 text-sm font-semibold text-white`}>
        <Images size={17} aria-hidden /> Photos
      </button>
    </DialogTrigger>
    <DialogContent className="max-h-[85dvh] min-w-0 touch-manipulation overflow-y-auto bg-slate-900 text-white sm:max-w-2xl">
      <DialogTitle className="pr-5">Johsport photos</DialogTitle>
      <DialogDescription className="text-slate-300">Photos from Johsport. Prices are shown where provided; stock and ordering are separate.</DialogDescription>
      <JohsportPhotoPost direct={direct} onPosted={photos => setPosted(current => [
        ...photos, ...current.filter(existing => !photos.some(photo => existing.id === photo.id)),
      ])} />
      <ul className="grid min-w-0 grid-cols-2 gap-2 sm:gap-4">
        {posted.map(({ id, width, height, src, title, sellingPrice }, index) => <li key={id} className="min-w-0">
          <img src={assetUrl(src)} alt={title || `Johsport shop photo ${index + 1}`} className="block h-auto w-full rounded-xl bg-white object-contain" width={width} height={height} loading={index > 3 ? 'lazy' : 'eager'} decoding="async" />
          {title && <p className="mt-1 break-words text-sm [overflow-wrap:anywhere]">{title}</p>}
          {sellingPrice != null && <p className="text-sm font-semibold">TZS {sellingPrice.toLocaleString('en-TZ')}</p>}
        </li>)}
        {photos.map(([file, label, height]) => <li key={file} className="min-w-0">
          <figure className="overflow-hidden rounded-xl bg-slate-800">
            <img src={`/johsport/photos/${file}.webp`} alt={label} className="block h-auto w-full bg-white object-contain" width={560} height={height} decoding="async" />
            <figcaption className="px-2 py-2 text-xs leading-tight text-slate-100">{label}</figcaption>
          </figure>
        </li>)}
      </ul>
    </DialogContent>
  </Dialog>;
}
