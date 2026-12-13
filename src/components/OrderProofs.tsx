import { useEffect, useState } from 'react';
import { Check, FileImage, FileSignature, Mail, MessageSquareWarning, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Badge, Button, Card, CardHeader, IconButton, Modal, Select, useAsync, useConfirm, cx } from './ui';
import { DEFAULT_PROOF_STYLE, PROOF_STYLES, PROOF_STYLE_SHORT, type ProofStyle } from '../lib/proof';
import { getSetting } from '../services/base';
import { addProofs, ribFile, deleteProof, deleteProofs, emailProofs, listProofs, proofImage, PROOF_STATUS, setProofStatus, type Proof, type ProofStatus } from '../services/proofs';
import { pickFiles } from '../lib/files';
import { fmtDate } from '../lib/format';
import { eur } from '../lib/money';
import { act } from '../lib/act';

const TONE: Record<ProofStatus, 'neutral' | 'gold' | 'green' | 'amber'> = { a_envoyer: 'neutral', envoye: 'gold', valide: 'green', corrections: 'amber', remplace: 'neutral' };

function Thumb({ id, className, onClick }: { id: string; className?: string; onClick?: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    proofImage(id).then((b) => { if (b) { u = URL.createObjectURL(new Blob([b as BlobPart], { type: 'image/jpeg' })); setUrl(u); } });
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [id]);
  return url ? <img src={url} alt="" className={cx('cursor-zoom-in object-contain', className)} onClick={onClick} /> : <div className={cx('animate-pulse bg-ink-800', className)} />;
}

/**
 * BAT (bons à tirer) of an order: import the final file (print, montage) → low-definition watermarked copy,
 * e-mail to the client, answer (validated / corrections), new version.
 */
/** unpaid: amount still due on the order (a BAT of an unpaid order can be kept as a digital file: warning before sending). */
export function OrderProofs({ orderId, unpaid = 0, onChange }: { orderId: string; unpaid?: number; onChange?: () => void }) {
  const confirm = useConfirm();
  const list = useAsync(() => listProofs(orderId), [orderId]);
  const [view, setView] = useState<Proof | null>(null);
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const ribAvail = useAsync(async () => !!(await ribFile()) || !!(await getSetting('iban')).trim(), []);
  const [rib, setRib] = useState<boolean | null>(null);
  const defStyle = useAsync(async () => ((await getSetting('proof_style')) as ProofStyle) || DEFAULT_PROOF_STYLE, []);
  const [style, setStyle] = useState<ProofStyle | null>(null);
  const proofStyle = style ?? defStyle.data ?? DEFAULT_PROOF_STYLE;
  const withRib = rib ?? (unpaid > 0 && !!ribAvail.data);
  const reload = () => { setSel(new Set()); list.reload(); onChange?.(); };
  const current = (list.data ?? []).filter((p) => p.status !== 'remplace');
  const old = (list.data ?? []).filter((p) => p.status === 'remplace');
  const toSend = current.filter((p) => p.status === 'a_envoyer').length;
  const picked = current.filter((p) => sel.has(p.id));
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const removePicked = async () => {
    const sent = picked.filter((p) => p.status !== 'a_envoyer').length;
    if (!(await confirm({ title: `Supprimer ${picked.length} BAT ?`, danger: true, confirm: 'Supprimer',
      text: `${picked.map((p) => `${p.label} v${p.version}`).join('\n')}${sent ? `\n\n${sent} déjà envoyé(s) ou traité(s) : ils seront retirés de la commande (noté dans l’historique) ; l’e-mail déjà envoyé au client n’est pas rappelé.` : ''}` }))) return;
    await act(() => deleteProofs(picked.map((p) => p.id)).then((n) => { reload(); return n; }), (n) => `${n} BAT supprimé(s)`);
  };
  const add = async (label?: string) => {
    const files = await pickFiles([{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }], !label);
    if (!files.length) return;
    setBusy(true);
    await act(() => addProofs(orderId, files, label, proofStyle), (n) => `${n} BAT préparé(s) (filigrane « ${PROOF_STYLE_SHORT[proofStyle]} », basse définition)`);
    setBusy(false); reload();
  };
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><FileImage className="size-4 text-mist-400" />BAT (bons à tirer)</span>}
        subtitle="Importez le fichier final (JPEG/PNG) : le client reçoit une copie basse définition filigranée, inutilisable comme fichier numérique." />
      <div className="flex flex-wrap items-center justify-end gap-2 border-b border-ink-700/50 px-5 pb-3">
          <label className={cx('flex cursor-pointer items-center gap-1.5 text-[12.5px]', ribAvail.data ? 'text-mist-200' : 'text-mist-500')} title={ribAvail.data ? 'Joint le RIB et ajoute une phrase pour régler par virement' : 'Ajoutez votre RIB dans Paramètres → Facturation'}>
            <input type="checkbox" className="size-4 accent-[rgb(212,175,105)]" disabled={!ribAvail.data} checked={withRib} onChange={(e) => setRib(e.target.checked)} />Joindre le RIB</label>
          <Select className="h-8 w-56 text-[12px]" value={proofStyle} title={`Filigrane des prochains BAT ajoutés : ${PROOF_STYLES[proofStyle]}`} onChange={(e) => setStyle(e.target.value as ProofStyle)}>
            {(Object.keys(PROOF_STYLE_SHORT) as ProofStyle[]).map((k) => <option key={k} value={k}>Filigrane : {PROOF_STYLE_SHORT[k]}</option>)}
          </Select>
          <Button size="sm" icon={<Plus className="size-3.5" />} loading={busy} onClick={() => add()}>Ajouter</Button>
          <Button size="sm" variant="gold" icon={<Mail className="size-3.5" />} disabled={!toSend} onClick={async () => {
            if (unpaid > 0 && !(await confirm({ title: 'Commande non réglée', text: `Il reste ${eur(unpaid)} à régler. Un BAT envoyé avant paiement peut être gardé comme fichier numérique. Envoyer quand même ?`, confirm: 'Envoyer quand même' }))) return;
            await act(() => emailProofs(orderId, undefined, { rib: withRib }).then((r) => { reload(); return r; }), (r) => `${r.count} BAT ${r.how === 'mail' ? 'prêt(s) dans Mail' : 'enregistré(s) — joignez-les au message'}`);
          }}>Envoyer{toSend ? ` (${toSend})` : ''}</Button>
          <Button size="sm" icon={<FileSignature className="size-3.5" />} disabled={!current.length} title="Devis + BAT + RIB : demande le devis signé et la validation du BAT pour lancer la commande"
            onClick={() => act(() => emailProofs(orderId, toSend ? undefined : current.map((p) => p.id), { quote: true }).then((r) => { reload(); return r; }),
              (r) => `Devis ${r.quote} + ${r.count} BAT + RIB ${r.how === 'mail' ? 'prêts dans Mail' : 'enregistrés — joignez-les au message'}`)}>Devis + BAT + RIB</Button>
      </div>
      {current.length > 1 && (
        <div className="flex items-center gap-3 border-b border-ink-700/50 px-5 py-2 text-[12.5px]">
          <label className="flex cursor-pointer items-center gap-2 text-mist-300">
            <input type="checkbox" className="size-4 accent-[rgb(212,175,105)]" checked={picked.length === current.length}
              ref={(el) => { if (el) el.indeterminate = picked.length > 0 && picked.length < current.length; }}
              onChange={(e) => setSel(e.target.checked ? new Set(current.map((p) => p.id)) : new Set())} />
            {picked.length ? `${picked.length} sélectionné(s)` : 'Tout sélectionner'}</label>
          {picked.length > 0 && <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} onClick={removePicked}>Supprimer la sélection ({picked.length})</Button>}
        </div>
      )}
      {!current.length ? <div className="px-5 py-4 text-[12.5px] text-mist-400">Aucun BAT. Exportez le tirage ou le montage depuis Lightroom / Photoshop puis « Ajouter ».</div> : (
        <div className="divide-y divide-ink-700/50">
          {current.map((p) => (
            <div key={p.id} className="flex items-center gap-3 px-5 py-3 text-[13px]">
              {current.length > 1 && <input type="checkbox" aria-label={`Sélectionner ${p.label}`} className="size-4 shrink-0 accent-[rgb(212,175,105)]" checked={sel.has(p.id)} onChange={() => toggle(p.id)} />}
              <Thumb id={p.id} className="size-16 rounded bg-ink-900" onClick={() => setView(p)} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2"><span className="truncate font-medium">{p.label}</span><span className="text-mist-400">v{p.version}</span><Badge tone={TONE[p.status]}>{PROOF_STATUS[p.status]}</Badge></div>
                <div className="text-[11.5px] text-mist-400">{p.sent_at ? `envoyé le ${fmtDate(p.sent_at)}` : 'pas encore envoyé'}{p.answered_at && p.status !== 'envoye' ? ` · réponse le ${fmtDate(p.answered_at)}` : ''}</div>
                {p.comment && <div className="mt-0.5 text-[12px] text-amber-200">« {p.comment} »</div>}
              </div>
              {p.status === 'envoye' && <>
                <Button size="sm" variant="subtle" icon={<Check className="size-3.5" />} onClick={() => act(() => setProofStatus(p.id, 'valide').then(reload), 'BAT validé')}>Validé</Button>
                <Button size="sm" variant="ghost" icon={<MessageSquareWarning className="size-3.5" />} onClick={async () => { const c = await confirm({ title: `Corrections demandées — ${p.label}`, input: { label: 'Corrections demandées par le client', required: true }, confirm: 'Enregistrer' }); if (c) await act(() => setProofStatus(p.id, 'corrections', c).then(reload), 'Corrections notées'); }}>Corrections</Button>
              </>}
              {(p.status === 'corrections' || p.status === 'envoye') && <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => add(p.label)}>Nouvelle version</Button>}
              {p.status === 'valide' && <IconButton title="Annuler la validation" onClick={() => act(() => setProofStatus(p.id, 'a_envoyer').then(reload))}><RotateCcw className="size-4" /></IconButton>}
              <IconButton title="Supprimer le BAT" onClick={async () => (await confirm({ title: `Supprimer le BAT « ${p.label} » v${p.version} ?`, danger: true, confirm: 'Supprimer',
                text: p.status === 'a_envoyer' ? undefined : `Ce BAT est « ${PROOF_STATUS[p.status].toLowerCase()} ». Il sera retiré de la commande (noté dans l’historique) ; l’e-mail déjà envoyé au client n’est pas rappelé.` }))
                && act(() => deleteProof(p.id).then(reload), 'BAT supprimé')}><Trash2 className="size-4" /></IconButton>
            </div>
          ))}
          {old.length > 0 && <div className="px-5 py-2 text-[11.5px] text-mist-500">Versions précédentes : {old.map((p) => `${p.label} v${p.version}`).join(', ')}</div>}
        </div>
      )}
      {view && (
        <Modal open onClose={() => setView(null)} size="xl" title={`BAT — ${view.label} v${view.version}`} subtitle="Ce que reçoit le client (basse définition, filigrane).">
          <Thumb id={view.id} className="mx-auto max-h-[70vh] w-auto" />
        </Modal>
      )}
    </Card>
  );
}
