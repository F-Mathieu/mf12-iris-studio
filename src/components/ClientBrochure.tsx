import { useState } from 'react';
import { FileImage } from 'lucide-react';
import { Button, IconButton, Loading, Modal, Segmented, Toggle, useAsync, cx } from './ui';
import { PhotoImg, Stars } from './PhotoGallery';
import { listPhotos } from '../services/photos';
import { clientBrochureOpts, clientBrochurePdf, clientBrochureProducts, usesClientPhoto, getBrochurePhoto, pickClientPhotos, saveClientBrochureOpts, setBrochurePhoto, type ClientBrochureOpts } from '../services/documents';
import { saveFile, PDF_FILTER } from '../lib/files';
import { act } from '../lib/act';

const CAT: Record<string, string> = { numerique: 'numérique', impression: 'impression', option: 'option' };

/** « Brochure personnalisée » button (icon or full button) + its dialog. */
export function ClientBrochureButton({ registrationId, familyName, full }: { registrationId: string; familyName: string; full?: boolean }) {
  const [open, setOpen] = useState(false);
  const title = `Brochure personnalisée (PDF) pour ${familyName} : ses photos en couverture, pages « Vos photos », produits illustrés`;
  return (
    <>
      {full ? <Button size="sm" variant="subtle" icon={<FileImage className="size-3.5" />} onClick={(e) => { e.stopPropagation(); setOpen(true); }} title={title}>Brochure perso.</Button>
        : <IconButton title={title} onClick={() => setOpen(true)}><FileImage className="size-4" /></IconButton>}
      {open && <ClientBrochureDialog registrationId={registrationId} familyName={familyName} onClose={() => setOpen(false)} />}
    </>
  );
}

function ClientBrochureDialog({ registrationId, familyName, onClose }: { registrationId: string; familyName: string; onClose: () => void }) {
  const data = useAsync(async () => {
    const [photos, opts, cover, products] = await Promise.all([listPhotos(registrationId), clientBrochureOpts(), getBrochurePhoto(registrationId), clientBrochureProducts(registrationId)]);
    return { photos, opts, cover, products };
  }, [registrationId]);
  const [opts, setOpts] = useState<ClientBrochureOpts | null>(null);
  const [cover, setCover] = useState<string | null | undefined>(undefined);
  const d = data.data;
  const o = opts ?? d?.opts;
  const c = cover === undefined ? d?.cover ?? null : cover;
  const pick = d && o ? pickClientPhotos(d.photos, c, o) : null;
  const generate = () => act(async () => {
    await saveClientBrochureOpts(o!);
    await setBrochurePhoto(registrationId, c);
    const b = await clientBrochurePdf(registrationId, o!);
    return saveFile(b.name, b.pdf, PDF_FILTER);
  }, (ok) => (ok ? 'Brochure personnalisée enregistrée' : 'Enregistrement annulé')).then((ok) => ok && onClose());
  return (
    <Modal open onClose={onClose} size="lg" title={`Brochure personnalisée — ${familyName}`}
      subtitle="La brochure des offres de la séance, avec les photos de ce client. Ces réglages servent aussi pour l’e-mail des offres et le récapitulatif."
      footer={<><div className="flex-1" /><Button variant="ghost" onClick={onClose}>Annuler</Button><Button icon={<FileImage className="size-4" />} disabled={!o} onClick={generate}>Générer le PDF</Button></>}>
      {!d || !o ? <Loading /> : !d.photos.length ? (
        <div className="rounded-xl bg-ink-900 p-4 text-[13px] text-mist-300">Aucune photo importée pour ce client (onglet Photos de la séance). La brochure sera celle de la séance, préparée à son nom.</div>
      ) : (
        <div className="space-y-5">
          <div>
            <div className="mb-2 text-[13px] font-medium">Photo de couverture</div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2">
              <button onClick={() => setCover(null)} className={cx('flex aspect-square flex-col items-center justify-center rounded-lg border text-center text-[12px]', !c ? 'border-gold-400 bg-gold-500/10 text-gold-200' : 'border-ink-600 text-mist-300 hover:border-ink-500')}>
                Automatique<span className="text-[11px] text-mist-400">la mieux notée</span></button>
              {d.photos.map((p) => (
                <button key={p.id} onClick={() => setCover(p.id)} title={`N° ${p.number}`}
                  className={cx('relative overflow-hidden rounded-lg ring-2', c === p.id ? 'ring-gold-400' : !c && pick?.cover?.id === p.id ? 'ring-gold-400/40' : 'ring-transparent hover:ring-ink-500')}>
                  <PhotoImg photo={p} className="aspect-square w-full object-cover" />
                  <span className="absolute bottom-0 left-0 right-0 flex items-center justify-between bg-black/55 px-1.5 py-0.5 text-[11px]">{p.number}{p.rating > 0 && <Stars value={p.rating} size="size-2.5" />}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="text-[13px] font-medium">Pages « Vos photos »</div>
            <Segmented value={o.pages} onChange={(v) => setOpts({ ...o, pages: v })} options={[{ id: 'favorites', label: 'Favorites' }, { id: 'all', label: 'Toutes' }, { id: 'none', label: 'Aucune' }]} />
            <span className="text-[12px] text-mist-400">{pick!.pages.length} photo(s){o.pages === 'favorites' && !d.photos.some((p) => p.rating > 0) ? ' — aucune notée : toutes' : ''}</span>
          </div>
          <div>
            <Toggle checked={o.products} onChange={(v) => setOpts({ ...o, products: v })} label="Illustrer des produits avec ses photos (au lieu des images d’origine)" />
            {o.products && (
              <div className="mt-3 rounded-xl bg-ink-900 p-3">
                <div className="mb-2 flex items-center gap-3 text-[12px] text-mist-400">Produits illustrés avec ses photos ; les autres gardent leur image d’origine.
                  {o.productIds && <button className="text-gold-300 hover:text-gold-200" onClick={() => setOpts({ ...o, productIds: null })}>Par défaut (fichiers numériques + tirages papier)</button>}</div>
                {!d.products.length ? <div className="text-[12.5px] text-mist-400">Aucun produit avec un prix dans cette séance.</div> : (
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">{d.products.map((p) => {
                    const on = usesClientPhoto(p, o);
                    const toggle = () => {
                      const cur = d.products.filter((x) => usesClientPhoto(x, o)).map((x) => x.id);
                      setOpts({ ...o, productIds: on ? cur.filter((id) => id !== p.id) : [...cur, p.id] });
                    };
                    return <label key={p.id} className="flex cursor-pointer items-center gap-2 text-[13px]"><input type="checkbox" className="accent-gold-400" checked={on} onChange={toggle} />{p.name}<span className="text-[11.5px] text-mist-500">{CAT[p.category] ?? ''}</span></label>;
                  })}</div>)}
              </div>)}
          </div>
        </div>
      )}
    </Modal>
  );
}
