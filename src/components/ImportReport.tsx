import { useState } from 'react';
import { Badge, Button, Modal, cx } from './ui';
import { eur, fmtCoef } from '../lib/money';
import { formatLabel } from '../services/suppliers';
import { setPrice } from '../services/pricing';
import type { ImportReport } from '../services/calculator';
import { act } from '../lib/act';

const pct = (a: number, b: number) => (b ? `${a > b ? '+' : ''}${(((a - b) / b) * 100).toFixed(1).replace('.', ',')} %` : '');

/** After a supplier import: price increases / decreases and the sale prices whose margin fell under the target. */
export function ImportReportDialog({ report, onClose }: { report: ImportReport; onClose: () => void }) {
  const [done, setDone] = useState<Set<string>>(new Set());
  const ups = report.changes.filter((c) => c.after > c.before).sort((a, b) => (b.after - b.before) / b.before - (a.after - a.before) / a.before);
  const downs = report.changes.filter((c) => c.after < c.before);
  const low = report.rows.filter((r) => r.coefX100 == null || r.coefX100 < report.target);
  const ok = report.rows.length - low.length;
  const key = (r: ImportReport['rows'][number]) => `${r.priceListId}|${r.variantId}`;
  return (
    <Modal open onClose={onClose} size="lg" title="Import terminé : ce qui a changé" footer={<Button variant="gold" onClick={onClose}>Fermer</Button>}>
      <div className="space-y-5 text-[13px]">
        <div className="flex flex-wrap gap-2">
          <Badge>{report.created} produit(s) créé(s)</Badge><Badge>{report.priced} prix enregistré(s)</Badge>
          <Badge tone={ups.length ? 'amber' : 'green'}>{ups.length} hausse(s)</Badge><Badge tone="green">{downs.length} baisse(s)</Badge>
          {report.skipped > 0 && <Badge tone="red">{report.skipped} ligne(s) ignorée(s)</Badge>}
        </div>

        <section>
          <div className="mb-1.5 font-semibold">Mes prix de vente à revoir</div>
          {!report.rows.length ? <div className="text-mist-400">Aucun prix de vente du catalogue n’est touché par une hausse.</div> : !low.length
            ? <div className="text-emerald-300">{ok} prix touché(s) par une hausse, tous encore au-dessus de l’objectif {fmtCoef(report.target / 100)}.</div> : (
            <>
              <div className="mb-2 text-[12px] text-mist-400">Coût en hausse et coefficient sous l’objectif {fmtCoef(report.target / 100)} (réglable dans le calculateur). {ok > 0 && `${ok} autre(s) prix touché(s) restent au-dessus.`}</div>
              <table className="w-full">
                <thead><tr className="border-b border-ink-700/70 text-left text-[11.5px] text-mist-400">
                  <th className="py-1.5 font-normal">Produit</th><th className="px-2 text-right font-normal">Coût avant → après</th><th className="px-2 text-right font-normal">Mon prix</th>
                  <th className="px-2 text-right font-normal">Coef.</th><th className="px-2 text-right font-normal">Conseillé</th><th /></tr></thead>
                <tbody>{low.map((r) => (
                  <tr key={key(r)} className="border-b border-ink-700/40 last:border-0">
                    <td className="py-1.5">{r.product} <span className="text-mist-400">· {r.variant}</span><div className="text-[11.5px] text-mist-500">{r.template}</div></td>
                    <td className="px-2 text-right tabular">{eur(r.before)} → <span className="text-amber-300">{eur(r.after)}</span></td>
                    <td className="px-2 text-right tabular">{eur(r.price)}</td>
                    <td className="px-2 text-right text-amber-300 tabular">{fmtCoef(r.coefX100 != null ? r.coefX100 / 100 : null)}</td>
                    <td className="px-2 text-right font-medium text-gold-200 tabular">{eur(r.conseil)}</td>
                    <td className="pl-2 text-right">{done.has(key(r)) ? <Badge tone="green">Appliqué</Badge> : r.conseil !== r.price &&
                      <Button size="sm" variant="ghost" onClick={() => act(() => setPrice(r.priceListId, 'variant', r.variantId, 0, r.conseil), `Prix mis à ${eur(r.conseil)} dans ${r.template}`).then((x) => { if (x !== undefined) setDone(new Set([...done, key(r)])); })}>Appliquer</Button>}</td>
                  </tr>))}</tbody>
              </table>
              <div className="mt-1.5 text-[11.5px] text-mist-400">« Appliquer » change le prix du template uniquement ; les séances déjà créées gardent leur grille.</div>
            </>
          )}
        </section>

        <section>
          <div className="mb-1.5 font-semibold">Hausses de prix fournisseur</div>
          {!ups.length ? <div className="text-mist-400">Aucune hausse sur les produits déjà connus.</div> : (
            <div className="max-h-[30vh] overflow-auto">{ups.map((c) => (
              <div key={c.spId} className="flex justify-between gap-3 border-b border-ink-700/40 py-1.5">
                <span className="min-w-0 truncate">{c.name} <span className="text-mist-400">{c.format ? formatLabel(c.format) : ''}</span></span>
                <span className="shrink-0 tabular">{eur(c.before)} → {eur(c.after)} {c.ttc ? 'TTC' : 'HT'} <span className={cx('ml-1', 'text-amber-300')}>{pct(c.after, c.before)}</span></span>
              </div>))}</div>
          )}
          {downs.length > 0 && <div className="mt-2 text-[12px] text-mist-400">{downs.length} prix en baisse.</div>}
        </section>
      </div>
    </Modal>
  );
}
