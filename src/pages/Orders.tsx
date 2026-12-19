import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Download, FilePlus2, Mail, ShoppingBag, Trash2 } from 'lucide-react';
import { PrestationDialog } from '../components/PrestationDialog';
import { Button, Card, DataTable, Empty, IconButton, Input, PageHeader, SearchInput, Select, useAsync, useConfirm, useDebounced } from '../components/ui';
import { OrderBadge, PayBadge } from '../components/badges';
import { deleteDrafts, listOrders, PAYMENT_STATUS, type OrderRow } from '../services/orders';
import { confirmAndDeleteOrder } from '../components/deleteOrder';
import { act } from '../lib/act';
import { listSessions } from '../services/sessions';
import { eur } from '../lib/money';
import { fmtDate } from '../lib/format';
import { TASK_STATUS, FULL_FLOW } from '../services/production';
import { OrderStepSelect } from '../components/OrderStepSelect';
import { toCsv } from '../lib/csv';
import { CSV_FILTER, saveFile } from '../lib/files';
import { todayIso } from '../lib/ids';
import { paymentStatus } from '../lib/pricing';
import { toast } from 'sonner';

const prodLabels = (r: OrderRow) => FULL_FLOW.filter((k) => (r.prod_statuses ?? '').split(',').includes(k)).map((k) => TASK_STATUS[k]);
const euros = (c: number) => (c / 100).toFixed(2).replace('.', ',');
const balance = (r: OrderRow) => (r.status === 'validee' ? Math.max(0, r.total_cents - r.paid_cents) : 0);

export default function Orders() {
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  return (<>
    <PageHeader title="Commandes" subtitle="Toutes les commandes, brouillons et règlements." actions={<Button icon={<FilePlus2 className="size-4" />} onClick={() => setOpen(true)}>Prestation déjà signée</Button>} />
    <OrdersTable />
    {open && <PrestationDialog onClose={() => setOpen(false)} onDone={(r) => { setOpen(false); nav(`/commandes/${r.orderId}`); }} />}
  </>);
}

export function OrdersTable({ sessionId }: { sessionId?: string }) {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [params] = useSearchParams();
  const [f, setF] = useState(() => ({ sessionId: sessionId ?? '', status: sessionId ? '' : params.get('status') ?? '', payment: sessionId ? '' : params.get('payment') ?? '', from: sessionId ? '' : params.get('from') ?? '', to: sessionId ? '' : params.get('to') ?? '', production: sessionId ? '' : params.get('production') ?? '' }));
  const dq = useDebounced(q);
  const sessions = useAsync(() => (sessionId ? Promise.resolve([]) : listSessions({ includeArchived: true })), []);
  const confirm = useConfirm();
  const { data, reload } = useAsync(() => listOrders({ q: dq, ...f, sessionId: sessionId ?? f.sessionId }), [dq, f.sessionId, f.status, f.payment, f.from, f.to, f.production, sessionId]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={setQ} className="w-64" placeholder="N°, famille, séance…" />
        {!sessionId && <Select className="w-56" value={f.sessionId} onChange={set('sessionId')}><option value="">Toutes les séances</option>{sessions.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>}
        <Select className="w-40" value={f.status} onChange={set('status')}><option value="">Tous statuts</option><option value="brouillon">Brouillons</option><option value="validee">Validées</option><option value="annulee">Annulées</option></Select>
        <Select className="w-44" value={f.payment} onChange={set('payment')}><option value="">Tous règlements</option><option value="paye">Payées</option><option value="partiel">Partiellement payées</option><option value="a_payer">À payer</option></Select>
        <Select className="w-52" value={f.production} onChange={set('production')} title="Commandes ayant au moins une création / un produit à cette étape de la postproduction">
          <option value="">Toute la postproduction</option>{FULL_FLOW.map((k) => <option key={k} value={k}>{TASK_STATUS[k]}</option>)}</Select>
        <Input type="date" className="w-40" value={f.from} onChange={set('from')} title="Du" />
        <Input type="date" className="w-40" value={f.to} onChange={set('to')} title="Au" />
        <div className="flex-1" />
        {(data?.length ?? 0) > 0 && <Button size="sm" variant="ghost" icon={<Download className="size-3.5" />} title="Exporte la liste affichée (selon vos filtres) avec les coordonnées des clients" onClick={() => act(() => saveFile(`commandes-${todayIso()}.csv`, new TextEncoder().encode(toCsv(
          ['N°', 'Date', 'Client', 'Prénom', 'E-mail', 'Téléphone', 'Séance', 'Statut', 'Règlement', 'Postproduction', 'Total (€)', 'Payé (€)', 'Reste à payer (€)', 'Dernière relance'],
          (data ?? []).map((r) => [r.number, (r.validated_at ?? r.created_at).slice(0, 10), r.family_name, r.contact_first_name ?? '', r.family_email ?? '', r.family_phone ?? '', r.session_name,
            { brouillon: 'Brouillon', validee: 'Validée', annulee: 'Annulée' }[r.status] ?? r.status, r.status === 'validee' ? PAYMENT_STATUS[paymentStatus(r.total_cents, r.paid_cents)] : '',
            prodLabels(r).join(' / '), euros(r.total_cents), euros(r.paid_cents), euros(balance(r)), r.balance_reminded_at?.slice(0, 10) ?? '']),
        )), CSV_FILTER), 'Liste exportée')}>Exporter (CSV)</Button>}
        {(() => {
          const due = (data ?? []).filter((r) => balance(r) > 0);
          if (!due.length) return null;
          const noMail = due.filter((r) => !r.family_email?.trim());
          const ok = due.filter((r) => r.family_email?.trim());
          return <Button size="sm" variant="ghost" icon={<Mail className="size-3.5" />} title="Prépare dans Mail un e-mail aimable pour chaque commande affichée qui a un reste à payer (modèle « Relance du solde à régler »)" onClick={async () => {
            const recent = ok.filter((r) => r.balance_reminded_at && r.balance_reminded_at.slice(0, 10) > new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10));
            if (!(await confirm({ title: `Relancer ${ok.length} client(s) par e-mail ?`, confirm: `Préparer ${ok.length} e-mail(s)`,
              text: `Un e-mail par commande s’ouvre dans Mail : vous relisez et cliquez sur Envoyer.\nTexte : Modèles d’e-mails → « Relance du solde à régler ».\n\n${ok.map((r) => `${r.family_name} — ${r.number} — reste ${eur(balance(r))}${r.balance_reminded_at ? ` (déjà relancé le ${fmtDate(r.balance_reminded_at)})` : ''}`).join('\n')}${noMail.length ? `\n\nSans e-mail (à appeler) : ${noMail.map((r) => r.family_name).join(', ')}` : ''}${recent.length ? `\n\n${recent.length} relancé(s) il y a moins de 7 jours.` : ''}` }))) return;
            const { sendBalanceReminder } = await import('../services/followups');
            let n = 0;
            for (const r of ok) { try { await sendBalanceReminder(r.id); n++; } catch (e) { toast.error(String((e as Error).message ?? e)); } }
            toast.success(`${n} e-mail(s) préparé(s) dans Mail`); reload();
          }}>Relancer par e-mail ({ok.length})</Button>;
        })()}
        {(() => {
          const drafts = (data ?? []).filter((r) => r.status === 'brouillon');
          return drafts.length > 0 && <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={async () => {
            if (!(await confirm({ title: `Supprimer ${drafts.length} brouillon(s) ?`, text: 'Seuls les brouillons affichés (selon vos filtres) sont supprimés. Les commandes validées ne sont jamais touchées. Un brouillon avec un règlement enregistré est conservé.', danger: true, confirm: 'Supprimer' }))) return;
            await act(() => deleteDrafts(drafts.map((r) => r.id)).then(async (r) => { await reload(); return r; }), (r) => `${r.deleted} brouillon(s) supprimé(s)${r.kept ? ` · ${r.kept} conservé(s) (règlement enregistré)` : ''}`);
          }}>Supprimer les brouillons affichés ({drafts.length})</Button>;
        })()}
      </div>
      <Card>
        <DataTable<OrderRow> rows={data ?? []} rowKey={(r) => r.id} onRowClick={(r) => nav(r.status === 'brouillon' ? `/vente/commande/${r.id}` : `/commandes/${r.id}`)}
          empty={<Empty icon={<ShoppingBag className="size-5" />} title="Aucune commande" text="Les commandes se créent depuis le planning ou la liste des inscrits d’une séance." />}
          columns={[
            { key: 'n', header: 'N°', sort: (r) => r.number, cell: (r) => <span className="font-mono text-[12.5px]">{r.number}</span> },
            { key: 'd', header: 'Date', sort: (r) => r.created_at, cell: (r) => fmtDate(r.validated_at ?? r.created_at) },
            { key: 'f', header: 'Famille', sort: (r) => r.family_name, cell: (r) => <span className="font-medium">{r.family_name}</span> },
            ...(sessionId ? [] : [{ key: 's', header: 'Séance', sort: (r: OrderRow) => r.session_name, cell: (r: OrderRow) => <span className="text-mist-300">{r.session_name}</span> }]),
            { key: 'i', header: 'Articles', align: 'right', cell: (r) => r.items_count },
            { key: 'st', header: 'Statut', cell: (r) => <OrderBadge s={r.status} /> },
            { key: 'p', header: 'Règlement', cell: (r) => (r.status === 'validee' ? <PayBadge total={r.total_cents} paid={r.paid_cents} /> : null) },
            { key: 'pp', header: 'Postproduction', cell: (r) => (r.status === 'validee' && r.prod_statuses ? <OrderStepSelect orderId={r.id} statuses={r.prod_statuses} onChanged={reload} /> : null) },
            { key: 't', header: 'Total', align: 'right', sort: (r) => r.total_cents, cell: (r) => <span className="font-medium">{eur(r.total_cents)}</span> },
            { key: 'del', header: '', align: 'right', cell: (r) => <span onClick={(e) => e.stopPropagation()}><IconButton title={r.status === 'brouillon' ? 'Supprimer le brouillon' : 'Supprimer la commande'} onClick={async () => { if (await confirmAndDeleteOrder(confirm, r)) reload(); }}><Trash2 className="size-4" /></IconButton></span> },
            { key: 'b', header: 'Solde', align: 'right', sort: (r) => r.total_cents - r.paid_cents, cell: (r) => (r.status === 'validee' && r.total_cents - r.paid_cents > 0 ? <span className="text-amber-300">{eur(r.total_cents - r.paid_cents)}</span> : '') },
          ]} />
      </Card>
    </>
  );
}
