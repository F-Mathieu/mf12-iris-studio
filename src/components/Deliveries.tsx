import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Copy, ExternalLink, Mail, MessageSquare, Phone, Send } from 'lucide-react';
import { Badge, Button, Empty, Loading, Modal, Segmented, Toggle, useAsync, cx } from './ui';
import { FamilyFlags, useFamilyFlags } from './FamilyFlags';
import { deliveryCounts, deliveryMailText, emailDeliveryLink, noteResend, pendingDeliveries, sentLinks, type SentLink } from '../services/deliveries';
import { eur } from '../lib/money';
import { fmtDate } from '../lib/format';
import { act } from '../lib/act';

/** « Livraisons » button (Postproduction): validated orders not delivered + download links expiring. */
export function DeliveriesButton() {
  const [open, setOpen] = useState(false);
  const c = useAsync(() => deliveryCounts(), [open]);
  const alert = (c.data?.expiring ?? 0) + (c.data?.expired ?? 0);
  return (
    <>
      <Button variant="ghost" icon={<Send className="size-4" />} onClick={() => setOpen(true)} title="Commandes validées pas encore livrées et liens de téléchargement qui expirent">
        Livraisons{c.data ? ` (${c.data.pending}${alert ? ` · ${alert} lien${alert > 1 ? 's' : ''}` : ''})` : ''}</Button>
      {open && <DeliveriesDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function Contact({ phone, email, onCopy }: { phone: string | null; email: string | null; onCopy: (t: string, w: string) => void }) {
  return (
    <div className="w-[230px] space-y-1 text-[12.5px]">
      {phone ? <div className="flex items-center gap-2"><Phone className="size-3.5 text-mist-400" /><span className="font-mono">{phone}</span><button title="Copier le téléphone" className="text-mist-500 hover:text-mist-100" onClick={() => onCopy(phone, 'Téléphone')}><Copy className="size-3.5" /></button></div> : <div className="text-mist-500">Pas de téléphone</div>}
      {email ? <div className="flex items-center gap-2"><Mail className="size-3.5 text-mist-400" /><span className="truncate">{email}</span></div> : <div className="text-mist-500">Pas d’e-mail</div>}
    </div>
  );
}

export function DeliveriesDialog({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const [tab, setTab] = useState<'pending' | 'links'>('pending');
  const [all, setAll] = useState(false);
  const pending = useAsync(() => pendingDeliveries(), []);
  const links = useAsync(() => sentLinks(undefined, all), [all]);
  const ids = tab === 'pending' ? pending.data?.map((r) => r.family_id) : links.data?.map((r) => r.family_id);
  const flags = useFamilyFlags(ids, tab);
  const copy = (t: string, w: string) => act(() => navigator.clipboard.writeText(t), `${w} copié`);
  const open = (id: string) => { onClose(); nav(`/commandes/${id}`); };
  const mail = (l: SentLink) => act(() => emailDeliveryLink(l).then(links.reload), 'E-mail préparé');
  const copyText = (l: SentLink) => act(async () => { await navigator.clipboard.writeText(await deliveryMailText(l)); }, 'Message copié');
  const note = (l: SentLink, via: 'sms' | 'tel') => act(() => noteResend(l.order_id, via).then(links.reload), via === 'sms' ? 'SMS noté' : 'Appel noté');
  const stateBadge = (l: SentLink) => l.state === 'expire' ? <Badge tone="red">Expiré le {fmtDate(l.expires_at!)}</Badge>
    : l.state === 'bientot' ? <Badge tone="amber">Expire {l.days_left === 0 ? 'aujourd’hui' : l.days_left === 1 ? 'demain' : `dans ${l.days_left} j`} ({fmtDate(l.expires_at!)})</Badge>
    : l.state === 'ok' ? <Badge>Valable jusqu’au {fmtDate(l.expires_at!)}</Badge> : <Badge>Durée non saisie</Badge>;
  const p = pending.data ?? [], ls = links.data ?? [];
  return (
    <Modal open onClose={onClose} size="xl" title="Suivi des livraisons"
      subtitle="Commandes validées pas encore livrées, et liens de téléchargement envoyés qui expirent. Durée des liens et texte de l’e-mail : Paramètres → Relances."
      footer={<><div className="flex-1" /><Button onClick={onClose}>Fermer</Button></>}>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented value={tab} onChange={setTab} options={[
          { id: 'pending', label: `À livrer (${pending.data?.length ?? '…'})` },
          { id: 'links', label: `Liens envoyés${links.data ? ` (${ls.filter((l) => l.state === 'expire' || l.state === 'bientot').length} à surveiller)` : ''}` }]} />
        {tab === 'links' && <Toggle checked={all} onChange={setAll} label="Tous les liens envoyés" />}
      </div>
      {tab === 'pending' ? (
        !pending.data ? <Loading /> : !p.length ? <Empty icon={<Send className="size-5" />} title="Tout est livré" text="Aucune commande validée en attente de livraison." /> : (
          <div className="space-y-2">{p.map((r) => (
            <div key={r.order_id} className="flex flex-wrap items-start gap-x-6 gap-y-2 rounded-xl border border-ink-700 bg-ink-900 p-3">
              <div className="min-w-[220px] flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">{[r.first, r.family].filter(Boolean).join(' ')}<FamilyFlags flag={flags.data?.get(r.family_id)} compact /></div>
                <div className="text-[12px] text-mist-400">{r.session} · commande {r.number} · validée le {fmtDate(r.validated_at)}</div>
              </div>
              <Contact phone={r.phone} email={r.email} onCopy={copy} />
              <div className="w-[190px] space-y-1 text-[12.5px]">
                <div className={cx('font-medium', r.days >= 30 ? 'text-red-300' : r.days >= 14 ? 'text-amber-300' : 'text-mist-200')}>Depuis {r.days} jour{r.days > 1 ? 's' : ''}</div>
                <div className="text-mist-400">{r.tasks ? (r.open_tasks ? `${r.open_tasks}/${r.tasks} tâche(s) en cours` : 'Production terminée') : 'Aucune tâche'}</div>
                <div>{r.paid ? <Badge tone="green">Payée</Badge> : <Badge tone="amber">Reste {eur(r.total_cents - r.paid_cents)}</Badge>}</div>
              </div>
              <Button size="sm" variant="ghost" icon={<ExternalLink className="size-3.5" />} onClick={() => open(r.order_id)}>Commande</Button>
            </div>
          ))}</div>
        )
      ) : (
        !links.data ? <Loading /> : !ls.length ? <Empty icon={<Send className="size-5" />} title="Aucun lien à surveiller" text="Les liens qui expirent bientôt ou ont expiré apparaissent ici (saisissez la durée de validité sur la commande)." /> : (
          <div className="space-y-2">{ls.map((l) => (
            <div key={l.order_id} className="rounded-xl border border-ink-700 bg-ink-900 p-3">
              <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
                <div className="min-w-[220px] flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-medium">{[l.first, l.family].filter(Boolean).join(' ')}<FamilyFlags flag={flags.data?.get(l.family_id)} compact /></div>
                  <div className="text-[12px] text-mist-400">{l.session} · commande {l.number} · envoyé le {fmtDate(l.delivered_at)}</div>
                  <div className="mt-1 truncate text-[12px] text-mist-500" title={l.link}>{l.link}</div>
                </div>
                <Contact phone={l.phone} email={l.email} onCopy={copy} />
                <div className="w-[210px] space-y-1 text-[12.5px]">{stateBadge(l)}
                  {l.resent_at && <div className="text-emerald-300">Client prévenu le {fmtDate(l.resent_at)}</div>}</div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-ink-700 pt-2">
                <Button size="sm" variant="ghost" icon={<Mail className="size-3.5" />} disabled={!l.email} onClick={() => mail(l)}>E-mail avec le lien</Button>
                <Button size="sm" variant="ghost" icon={<Copy className="size-3.5" />} onClick={() => copyText(l)}>Copier le message</Button>
                <Button size="sm" variant="ghost" icon={<MessageSquare className="size-3.5" />} onClick={() => note(l, 'sms')}>SMS envoyé</Button>
                <Button size="sm" variant="ghost" icon={<Phone className="size-3.5" />} onClick={() => note(l, 'tel')}>Appel fait</Button>
                <div className="flex-1" />
                <Button size="sm" variant="ghost" icon={<ExternalLink className="size-3.5" />} onClick={() => open(l.order_id)} title="Saisir un nouveau lien sur la commande">Commande</Button>
              </div>
            </div>
          ))}</div>
        )
      )}
    </Modal>
  );
}
