import { Images } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

const photos = [
  ['coral-v-neck', 'Coral V-neck jersey', 835],
  ['blue-yellow-pattern', 'Blue jersey with yellow pattern', 835],
  ['black-orange-stripes', 'Black jersey with orange stripes', 835],
  ['yellow-shirt-black-shorts', 'Yellow tee and black shorts', 840],
] as const;

export function JohsportPhotos({ overlay = false }: { overlay?: boolean }) {
  return <Dialog>
    <DialogTrigger asChild>
      <button type="button" aria-label="Johsport photos"
        className={`${overlay ? 'absolute left-[max(.75rem,env(safe-area-inset-left))] top-[calc(.75rem+env(safe-area-inset-top))] z-40' : ''} inline-flex min-h-11 touch-manipulation items-center gap-2 rounded-full border border-white/40 bg-slate-950/95 px-4 text-sm font-semibold text-white`}>
        <Images size={17} aria-hidden /> Photos
      </button>
    </DialogTrigger>
    <DialogContent className="max-h-[85dvh] min-w-0 touch-manipulation overflow-y-auto bg-slate-900 text-white sm:max-w-2xl">
      <DialogTitle className="pr-5">Johsport photos</DialogTitle>
      <DialogDescription className="text-slate-300">Four designs from Johsport. Photos only; price and availability aren’t shown here.</DialogDescription>
      <ul className="grid min-w-0 grid-cols-2 gap-2 sm:gap-4">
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
