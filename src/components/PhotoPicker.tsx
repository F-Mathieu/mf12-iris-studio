import { useState } from 'react';
import { Button, Field, Input, Modal, Select, cx, useAsync } from './ui';
import { PhotoGallery } from './PhotoGallery';
import { familyPhotoSessions, listPhotos } from '../services/photos';
import { chosenPhotos, fmtPhoto, parsePhotoNumbers, photosNeeded, ratedFor, slotGroups, type PhotoSlot, type RatingFilter } from '../lib/photos';

/**
 * Photos of a cart line: picked in the family's gallery (any of its sessions) or typed (n° from the Lightroom stars,
 * when no preview was imported). Fewer than needed = the rest is « à choisir » later.
 * Pack with parts (e.g. Boule 1 + Tirages 5): the photos are chosen part by part; each keeps its place in the list.
 */
export function PhotoPicker({ familyId, sessionId, line, onClose, onSave }: {
  familyId: string; sessionId: string;
  line: { productName: string; variantName?: string | null; qty: number; photosPerUnit?: number | null; photoSlots?: PhotoSlot[] | null; photos?: string[] | null; photoSessionId?: string | null };
  onClose: () => void; onSave: (photos: string[], photoSessionId: string | null) => void;
}) {
  const needed = photosNeeded(line);
  const groups = slotGroups(line);
  const sessions = useAsync(() => familyPhotoSessions(familyId), [familyId]);
  const [src, setSrc] = useState<string>(line.photoSessionId ?? sessionId);
  // with parts: one place per photo ('' = not chosen yet)
  const [all, setAll] = useState<string[]>(() => (groups ? Array.from({ length: needed }, (_, k) => line.photos?.[k] ?? '') : line.photos ?? []));
  const [part, setPart] = useState(0);
  const g = groups?.[part];
  const sel = g ? chosenPhotos(all.slice(g.start, g.start + g.count)) : all;
  const max = g ? g.count : needed || undefined;
  const [text, setText] = useState(sel.map(fmtPhoto).join(', '));
  const [filter, setFilter] = useState<RatingFilter>(0);
  const reg = sessions.data?.find((s) => s.session_id === src);
  const photos = useAsync(() => (reg?.n ? listPhotos(reg.registration_id) : Promise.resolve([])), [reg?.registration_id, reg?.n]);
  const write = (nums: string[]) => {
    if (!g) { setAll(nums); return; }
    const next = [...all];
    for (let k = 0; k < g.count; k++) next[g.start + k] = nums[k] ?? '';
    setAll(next);
  };
  const setBoth = (nums: string[]) => { write(nums); setText(nums.map(fmtPhoto).join(', ')); };
  const goPart = (k: number) => { setPart(k); const h = groups![k]; setText(chosenPhotos(all.slice(h.start, h.start + h.count)).map(fmtPhoto).join(', ')); };
  const total = chosenPhotos(all).length;
  return (
    <Modal open onClose={onClose} size="xl" title={`Photos — ${line.productName}${line.variantName ? ' · ' + line.variantName : ''}`}
      subtitle={needed ? `${total} / ${needed} photo(s) choisie(s)${total < needed ? ` — ${needed - total} restera(ont) « à choisir »` : ''}` : 'Choisissez les photos.'}
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="gold" onClick={() => onSave(chosenPhotos(all).length ? all : [], src === sessionId ? null : src)}>Enregistrer</Button></>}>
      {groups && (
        <div className="mb-4 flex flex-wrap gap-2">
          {groups.map((h, k) => {
            const n = chosenPhotos(all.slice(h.start, h.start + h.count)).length;
            return (
              <button key={k} type="button" onClick={() => goPart(k)}
                className={cx('rounded-lg border px-3 py-1.5 text-[13px]', k === part ? 'border-gold-400 bg-gold-400/15 text-gold-100' : 'border-ink-600 text-mist-300 hover:border-ink-500')}>
                {h.label} <span className={n < h.count ? 'text-amber-300' : 'text-green-400'}>{n}/{h.count}</span>
              </button>
            );
          })}
          <span className="self-center text-[12px] text-mist-400">Choisissez la partie, puis ses photos.</span>
        </div>
      )}
      <div className="mb-4 grid grid-cols-[260px_1fr] gap-4">
        <Field label="Photos de la séance">
          <Select value={src} onChange={(e) => setSrc(e.target.value)}>
            {!sessions.data?.some((s) => s.session_id === sessionId) && <option value={sessionId}>Cette séance</option>}
            {sessions.data?.map((s) => <option key={s.session_id} value={s.session_id}>{s.session_name}{s.n ? ` (${s.n} photos)` : ' (sans aperçus)'}</option>)}
          </Select>
        </Field>
        <Field label={`N° des photos${g ? ` — ${g.label}` : ''} (saisis ou copiés depuis Lightroom : 12, 15, 18-20)`}>
          <Input value={text} onChange={(e) => { setText(e.target.value); write(parsePhotoNumbers(e.target.value, false).slice(0, g ? g.count : undefined)); }} placeholder="ex. 12, 15, 18-20" />
        </Field>
      </div>
      {!!photos.data?.some((p) => ratedFor(p.rating, filter)) && (() => {
        // best rated first, then by number; « ★★★+ » filter of the gallery applies
        const best = photos.data!.filter((p) => ratedFor(p.rating, filter)).sort((a, b) => b.rating - a.rating || Number(a.number) - Number(b.number));
        return (
          <div className="mb-3"><Button size="sm" variant="subtle" onClick={() => setBoth(best.map((p) => p.number).slice(0, max))}>
            {typeof filter === 'number' && filter > 0 ? `Prendre les photos ${'★'.repeat(filter)}` : 'Prendre toutes les photos notées'} ({best.length}){max && best.length > max ? ` — les ${max} mieux notées` : ''}</Button></div>
        );
      })()}
      {photos.data?.length
        ? <PhotoGallery photos={photos.data} selected={sel} onSelect={setBoth} max={max} filter={filter} onFilter={setFilter} />
        : <div className="rounded-lg bg-ink-800 px-4 py-6 text-center text-[13px] text-mist-400">Aucun aperçu importé pour cette séance : saisissez les n° (étoiles mises dans Lightroom), ou importez les photos dans Séance → Photos.</div>}
    </Modal>
  );
}
