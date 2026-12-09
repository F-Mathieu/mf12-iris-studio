import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Banknote, CalendarDays, Camera, CheckSquare, FileText, Gift, Heart, Mail, MessageSquare, Pencil, Phone, Plus, RotateCw, ShoppingBag, StickyNote, Trash2 } from 'lucide-react';
import { Button, Card, CardHeader, Field, IconButton, Input, Modal, Select, Textarea, cx, useAsync, useConfirm } from './ui';
import { clientValue } from '../services/families';
import { CLIENT_EVENT_KIND, HISTORY_KIND, clientHistory, deleteClientEvent, saveClientEvent, type ClientEvent, type ClientEventKind, type HistoryItem, type HistoryKind } from '../services/history';
import { eur } from '../lib/money';
import { fmtDate } from '../lib/format';
import { act } from '../lib/act';
import { TierBadge, useLoyalty } from './Loyalty';
import { emailLoyaltyCard, loyaltyCardPdf } from '../services/loyalty';
import { saveFile, PDF_FILTER } from '../lib/files';

/** « Valeur du client » : ce que la famille a dépensé dans l'entreprise. */
export function ClientValueCard({ familyId, refresh }: { familyId: string; refresh?: unknown }) {
  const v = useAsync(() => clientValue(familyId), [familyId, refresh]);
  const loy = useLoyalty(familyId, refresh);
  const x = v.data;
  if (!x) return null;
  const l = loy.data;
  const stat = (label: string, value: ReactNode, hint?: ReactNode, strong = false) => (
    <div className="min-w-0 rounded-xl border border-ink-700 bg-ink-900 px-3 py-2.5">
      <div className="text-[11px] font-semibold tracking-wider text-mist-400 uppercase">{label}</div>
      <div className={cx('tabular mt-0.5 truncate', strong ? 'text-[19px] font-semibold text-gold-300' : 'text-[15px] font-medium')}>{value}</div>
      {hint && <div className="mt-0.5 truncate text-[11.5px] text-mist-400">{hint}</div>}
    </div>
  );
  const since = x.first_date ? `Client depuis le ${fmtDate(x.first_date)}` : 'Aucun achat';
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" title="Commandes validées + bons cadeaux achetés (les règlements par bon cadeau sont comptés pour l’acheteur du bon)">
      {stat('Dépensé au total', eur(x.spent_cents), x.spent_cents > 0 && x.clients > 1 ? `${x.rank === 1 ? '1er' : `${x.rank}e`} client sur ${x.clients}` : since, true)}
      {stat('Commandes', x.orders_count, x.orders_count ? `Panier moyen ${eur(x.avg_cents)}` : '—')}
      {stat('Encaissé', eur(x.paid_cents), x.due_cents ? <span className="text-amber-300">Reste à payer {eur(x.due_cents)}</span> : 'Rien en attente')}
      {stat('Fidélité', `${x.sessions_count} séance${x.sessions_count > 1 ? 's' : ''}`, x.last_date ? `Dernière fois le ${fmtDate(x.last_date)}` : since)}
      {l?.tier ? (
        <div className="col-span-2 flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-[12.5px] sm:col-span-4" style={{ borderColor: `${l.tier.color}55`, background: `${l.tier.color}10` }}>
          <TierBadge tier={l.tier} />
          <span className="text-mist-300">Score {l.score.toLocaleString('fr-FR')}{l.next ? ` · encore ${l.toNext.toLocaleString('fr-FR')} pts pour ${l.next.name}` : ' · palier maximum'}</span>
          {l.gifts.map((g) => <span key={g.tier.key} className="text-gold-200">· Cadeau {g.state === 'a_valider' ? 'à valider' : 'à remettre'} : {g.tier.gift}</span>)}
          <span className="flex-1" />
          <button className="text-gold-300 hover:underline" onClick={() => act(async () => { const c = await loyaltyCardPdf(familyId); return saveFile(c.name, c.pdf, PDF_FILTER); }, 'Carte enregistrée')}>Carte PDF</button>
          <button className="text-gold-300 hover:underline" onClick={() => act(() => emailLoyaltyCard(familyId))}>Envoyer la carte</button>
        </div>
      ) : l?.enabled && l.next ? (
        <div className="col-span-2 text-[11.5px] text-mist-400 sm:col-span-4">Fidélité : encore {l.toNext.toLocaleString('fr-FR')} pts pour {l.next.name}.</div>
      ) : null}
      {(x.gift_cards_count > 0 || x.gift_paid_cents > 0) && (
        <div className="col-span-2 text-[11.5px] text-mist-400 sm:col-span-4">
          {x.gift_cards_count > 0 && <>Bons cadeaux achetés : {eur(x.gift_cards_cents)} ({x.gift_cards_count}). </>}
          {x.gift_paid_cents > 0 && <>Réglé avec des bons cadeaux offerts : {eur(x.gift_paid_cents)} (compté pour l’acheteur du bon).</>}
        </div>
      )}
    </div>
  );
}

const ICON: Record<HistoryKind, ReactNode> = {
  email: <Mail className="size-3.5" />, appel: <Phone className="size-3.5" />, sms: <MessageSquare className="size-3.5" />, rdv: <CalendarDays className="size-3.5" />,
  note: <StickyNote className="size-3.5" />, autre: <StickyNote className="size-3.5" />, seance: <Camera className="size-3.5" />, commande: <ShoppingBag className="size-3.5" />,
  paiement: <Banknote className="size-3.5" />, facture: <FileText className="size-3.5" />, tache: <CheckSquare className="size-3.5" />, mariage: <Heart className="size-3.5" />,
  bon: <Gift className="size-3.5" />, relance: <RotateCw className="size-3.5" />,
};
const COLOR: Partial<Record<HistoryKind, string>> = {
  email: 'text-sky-300 bg-sky-500/10', appel: 'text-emerald-300 bg-emerald-500/10', sms: 'text-emerald-300 bg-emerald-500/10', rdv: 'text-violet-300 bg-violet-500/10',
  note: 'text-amber-200 bg-amber-500/10', commande: 'text-gold-300 bg-gold-500/10', paiement: 'text-green-300 bg-green-500/10', facture: 'text-gold-300 bg-gold-500/10',
  mariage: 'text-pink-300 bg-pink-500/10', bon: 'text-pink-300 bg-pink-500/10', relance: 'text-sky-300 bg-sky-500/10',
};
type Filter = 'all' | 'contact' | 'ventes' | 'rdv' | 'taches';
const FILTERS: Record<Filter, [string, HistoryKind[] | null]> = {
  all: ['Tout', null], contact: ['Échanges', ['email', 'appel', 'sms', 'note', 'autre', 'relance']], ventes: ['Ventes', ['commande', 'paiement', 'facture', 'bon', 'mariage']],
  rdv: ['Rendez-vous', ['rdv', 'seance']], taches: ['Tâches', ['tache']],
};
const timeOf = (at: string) => (at.length > 10 && !at.slice(11).startsWith('00:00') ? at.slice(11, 16).replace(':', 'h') : '');

/** Une seule chronologie : e-mails, appels, rendez-vous, commandes, paiements, tâches, notes. */
export function ClientHistory({ familyId }: { familyId: string }) {
  const nav = useNavigate();
  const confirm = useConfirm();
  const h = useAsync(() => clientHistory(familyId), [familyId]);
  const [filter, setFilter] = useState<Filter>('all');
  const [all, setAll] = useState(false);
  const [edit, setEdit] = useState<{ ev?: ClientEvent; kind: ClientEventKind } | null>(null);
  const kinds = FILTERS[filter][1];
  const rows = (h.data ?? []).filter((i) => !kinds || kinds.includes(i.kind));
  const shown = all ? rows : rows.slice(0, 12);
  let lastDay = '';
  return (
    <Card>
      <CardHeader title="Historique" subtitle="E-mails préparés depuis l’app notés automatiquement · appels, SMS et notes à ajouter"
        actions={<div className="flex gap-1.5">
          <Button size="sm" variant="ghost" icon={<Phone className="size-3.5" />} onClick={() => setEdit({ kind: 'appel' })}>Appel</Button>
          <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setEdit({ kind: 'note' })}>Note</Button>
        </div>} />
      <div className="flex flex-wrap gap-1.5 px-5 pb-2">
        {(Object.keys(FILTERS) as Filter[]).map((f) => (
          <button key={f} onClick={() => setFilter(f)} className={cx('rounded-full border px-2.5 py-0.5 text-[12px]', filter === f ? 'border-gold-400 bg-gold-500/10 text-gold-200' : 'border-ink-700 text-mist-300 hover:bg-ink-800')}>{FILTERS[f][0]}</button>
        ))}
      </div>
      <div className="px-5 pb-4">
        {!rows.length && <div className="py-3 text-[13px] text-mist-400">{h.data ? 'Rien pour le moment.' : '…'}</div>}
        <ol className="relative border-l border-ink-700">
          {shown.map((i) => {
            const day = i.at.slice(0, 10);
            const head = day !== lastDay ? (lastDay = day) : null;
            return (
              <li key={i.key} className="ml-4">
                {head && <div className="-ml-4 pt-3 pb-1 pl-4 text-[11.5px] font-semibold text-mist-400">{fmtDate(day)}</div>}
                <HistoryRow i={i} onOpen={i.link ? () => nav(i.link!) : undefined}
                  onEdit={i.event ? () => setEdit({ ev: i.event, kind: i.event!.kind }) : undefined}
                  onDelete={i.eventId ? async () => (await confirm({ title: 'Supprimer de l’historique ?', text: i.title, danger: true, confirm: 'Supprimer' })) && act(() => deleteClientEvent(i.eventId!), 'Supprimé').then(h.reload) : undefined} />
              </li>
            );
          })}
        </ol>
        {rows.length > 12 && <button className="mt-2 text-[12.5px] text-gold-300 hover:underline" onClick={() => setAll(!all)}>{all ? 'Afficher moins' : `Tout afficher (${rows.length})`}</button>}
      </div>
      {edit && <EventDialog familyId={familyId} ev={edit.ev} kind={edit.kind} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); h.reload(); }} />}
    </Card>
  );
}

function HistoryRow({ i, onOpen, onEdit, onDelete }: { i: HistoryItem; onOpen?: () => void; onEdit?: () => void; onDelete?: () => void }) {
  return (
    <div className="group relative flex items-start gap-2.5 py-1.5">
      <span className={cx('absolute top-2 -left-[27px] grid size-[22px] place-items-center rounded-full ring-4 ring-ink-950', COLOR[i.kind] ?? 'bg-ink-800 text-mist-300')}>{ICON[i.kind]}</span>
      <div className={cx('min-w-0 flex-1 text-[13px]', onOpen && 'cursor-pointer')} onClick={onOpen}>
        <div className="flex items-baseline gap-2">
          <span className="text-[11px] text-mist-500">{HISTORY_KIND[i.kind]}{timeOf(i.at) && ` · ${timeOf(i.at)}`}</span>
          <span className={cx('truncate', onOpen && 'group-hover:underline')}>{i.title}</span>
        </div>
        {i.detail && <div className="truncate text-[12px] whitespace-pre-line text-mist-400">{i.detail}</div>}
      </div>
      {(onEdit || onDelete) && (
        <div className="flex opacity-0 group-hover:opacity-100">
          {onEdit && <IconButton title="Modifier" onClick={onEdit}><Pencil className="size-3.5" /></IconButton>}
          {onDelete && <IconButton title="Supprimer" onClick={onDelete}><Trash2 className="size-3.5" /></IconButton>}
        </div>
      )}
    </div>
  );
}

const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const PLACEHOLDER: Record<ClientEventKind, string> = {
  appel: 'ex. Appel : questions sur l’album', sms: 'ex. SMS : confirmation du rendez-vous', email: 'ex. E-mail envoyé depuis mon téléphone',
  rdv: 'ex. Rendez-vous découverte au studio', note: 'ex. Préfère être contactée le soir', autre: 'Titre',
};

function EventDialog({ familyId, ev, kind, onClose, onSaved }: { familyId: string; ev?: ClientEvent; kind: ClientEventKind; onClose: () => void; onSaved: () => void }) {
  const [e, setE] = useState({ kind: ev?.kind ?? kind, title: ev?.title ?? '', detail: ev?.detail ?? '', at: ev ? ev.at.slice(0, 16) : nowLocal() });
  const save = () => act(() => saveClientEvent(familyId, { ...e, at: e.at.length === 16 ? `${e.at}:00` : e.at, order_id: ev?.order_id, wedding_id: ev?.wedding_id, session_id: ev?.session_id }, ev?.id), 'Ajouté à l’historique').then((r) => { if (r) onSaved(); });
  return (
    <Modal open onClose={onClose} title={ev ? 'Modifier' : 'Ajouter à l’historique'}
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="gold" onClick={save}>Enregistrer</Button></>}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Type"><Select value={e.kind} onChange={(x) => setE({ ...e, kind: x.target.value as ClientEventKind })}>
            {(Object.keys(CLIENT_EVENT_KIND) as ClientEventKind[]).map((k) => <option key={k} value={k}>{CLIENT_EVENT_KIND[k]}</option>)}</Select></Field>
          <Field label="Date et heure"><Input type="datetime-local" value={e.at} onChange={(x) => setE({ ...e, at: x.target.value })} /></Field>
        </div>
        <Field label="Résumé"><Input autoFocus value={e.title} placeholder={PLACEHOLDER[e.kind]} onChange={(x) => setE({ ...e, title: x.target.value })} onKeyDown={(x) => x.key === 'Enter' && save()} /></Field>
        <Field label="Détails"><Textarea rows={3} value={e.detail} onChange={(x) => setE({ ...e, detail: x.target.value })} /></Field>
      </div>
    </Modal>
  );
}
