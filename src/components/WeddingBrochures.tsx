import { useState } from 'react';
import { Eye, FileUp, Trash2 } from 'lucide-react';
import { Button, IconButton, useAsync } from './ui';
import { pickFiles } from '../lib/files';
import { act } from '../lib/act';
import { fmtDate } from '../lib/format';
import { PdfViewer } from './PdfViewer';
import { BROCHURE_LABEL, brochureBytes, listBrochures, removeBrochure, setBrochure, type BrochureKind } from '../services/weddingBrochures';

const mo = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} Ko` : `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`);

/** Paramètres → Mariages : brochures photo / vidéo jointes à l'e-mail du devis. */
export function WeddingBrochures() {
  const list = useAsync(listBrochures, []);
  const [view, setView] = useState<{ title: string; bytes: Uint8Array } | null>(null);
  const pick = async (k: BrochureKind) => {
    const [f] = await pickFiles([{ name: 'PDF', extensions: ['pdf'] }]);
    if (!f) return;
    if (await act(() => setBrochure(k, f.name, f.bytes), `${BROCHURE_LABEL[k]} enregistrée`) !== undefined) list.reload();
  };
  return (
    <div className="col-span-4 space-y-2">
      <div className="text-[12.5px] text-mist-400">Brochures jointes à l’e-mail « devis + contrat + CGV » selon la prestation : photo → brochure photo, vidéo → brochure vidéo, photo + vidéo → les deux. PDF, 25 Mo maximum.</div>
      <div className="divide-y divide-ink-700/60 rounded-xl border border-ink-700">
        {(['photo', 'video'] as const).map((k) => {
          const b = list.data?.find((x) => x.kind === k);
          return (
            <div key={k} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
              <span className="w-32 font-medium">{BROCHURE_LABEL[k]}</span>
              <span className="min-w-0 flex-1 truncate text-mist-400">{b ? `${b.name} · ${mo(b.size)} · ${fmtDate(b.updated_at)}` : 'Aucune'}</span>
              {b && <IconButton title="Voir" onClick={() => act(async () => { const bytes = await brochureBytes(k); if (bytes) setView({ title: b.name, bytes }); })}><Eye className="size-4" /></IconButton>}
              <Button size="sm" icon={<FileUp className="size-3.5" />} onClick={() => pick(k)}>{b ? 'Remplacer' : 'Importer'}</Button>
              {b && <IconButton title="Retirer" onClick={() => act(() => removeBrochure(k), 'Brochure retirée').then(list.reload)}><Trash2 className="size-4" /></IconButton>}
            </div>
          );
        })}
      </div>
      {view && <PdfViewer bytes={view.bytes} title={view.title} onClose={() => setView(null)} />}
    </div>
  );
}
