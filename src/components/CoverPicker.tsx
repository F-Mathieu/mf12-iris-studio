import { ImagePlus } from 'lucide-react';
import { Button, useAsync, cx } from './ui';
import { addMedia, getMediaThumb, listProducts } from '../services/catalog';
import { IMAGE_FILTER, pickFiles } from '../lib/files';
import { mimeOf } from '../lib/images';
import { act } from '../lib/act';

const toBlob = (f: { name: string; bytes: Uint8Array }) => new Blob([f.bytes as BlobPart], { type: mimeOf(f.name) });

/** Brochure cover: a photo picked on the Mac (stored in `media`) or a product photo of the universe. */
export function CoverPicker({ universeId, value, onChange, hint = 'Vide : la photo d’un produit de la séance (ou un exemple de création iris) est prise automatiquement.', className = 'col-span-2', title = 'Photo de couverture de la brochure' }:
  { universeId: string | null; value: string | null; onChange: (id: string | null) => void; hint?: string; className?: string; title?: string }) {
  const prods = useAsync(async () => (universeId ? (await listProducts(false, universeId)).filter((p) => p.media_id && p.thumb && p.universe_ids?.includes(universeId)) : []), [universeId]);
  const cur = useAsync(async () => (value ? getMediaThumb(value) : null), [value]);
  return (
    <div className={cx('rounded-xl border border-ink-700/70 p-3', className)}>
      <div className="mb-2 flex items-center justify-between gap-3">
        <div className="min-w-0"><div className="text-[13px] font-medium">{title}</div>
          <div className="text-[12px] text-mist-400">{hint}</div></div>
        <div className="flex shrink-0 gap-2">
          <Button size="sm" variant="subtle" icon={<ImagePlus className="size-3.5" />} onClick={async () => { const [f] = await pickFiles(IMAGE_FILTER); if (f) { const id = await act(() => addMedia(toBlob(f))); if (id) onChange(id); } }}>Choisir une photo…</Button>
          {value && <Button size="sm" variant="ghost" onClick={() => onChange(null)}>Retirer</Button>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {value && cur.data && <img src={cur.data} alt="" className="h-20 w-[102px] rounded-lg object-cover ring-2 ring-gold-400" />}
        {!!prods.data?.length && <span className="px-1 text-[11.5px] text-mist-400">ou une photo produit :</span>}
        {prods.data?.map((p) => <button key={p.id} type="button" title={p.name} onClick={() => onChange(p.media_id)}
          className={cx('overflow-hidden rounded-lg', value === p.media_id ? 'ring-2 ring-gold-400' : 'opacity-75 hover:opacity-100')}><img src={p.thumb!} alt="" className="size-14 object-cover" /></button>)}
      </div>
    </div>
  );
}
