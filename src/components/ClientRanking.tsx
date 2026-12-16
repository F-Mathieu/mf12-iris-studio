import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Copy, Download, Gift, Mail, RotateCw, Trophy, User } from 'lucide-react';
import { Button, Card, DataTable, Field, IconButton, Input, Modal, MoneyInput, Segmented, Select, cx, useAsync } from './ui';
import { RANKING_SORT, clientRanking, type RankingRow, type RankingSort } from '../services/clientRanking';
import { offerClientCode, valueLabel, type PromoCode } from '../services/promoCodes';
import { saveTodo } from '../services/todos';
import { loyaltySettings, tierOf } from '../services/loyalty';
import { TierBadge } from './Loyalty';
import { toCsv } from '../lib/csv';
import { saveFile, CSV_FILTER } from '../lib/files';
import { eur, pctToBp } from '../lib/money';
import { fmtDate } from '../lib/format';
import { todayIso } from '../lib/ids';
import { act } from '../lib/act';
import { toast } from 'sonner';

const MEDAL = ['#e5b54a', '#c3c8d0', '#c47f45']; // or, argent, bronze
type Period = 'all' | 'year' | '12m' | 'last';
const periodOf = (p: Period): { from: string | null; to: string | null } => {
  const t = todayIso(), y = Number(t.slice(0, 4));
  if (p === 'year') return { from: `${y}-01-01`, to: t };
  if (p === 'last') return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
  if (p === '12m') return { from: `${y - 1}${t.slice(4)}`, to: t };
  return { from: null, to: null };
};

/** Classement des clients : relancer, offrir un code, voir la fiche. */
export function ClientRankingTab() {
  const nav = useNavigate();
  const [period, setPeriod] = useState<Period>('all');
  const [sort, setSort] = useState<RankingSort>('score');
  const list = useAsync(() => clientRanking({ ...periodOf(period), sort }), [period, sort]);
  const [offer, setOffer] = useState<RankingRow | null>(null);
  const loy = useAsync(() => loyaltySettings(), []);
  const rows = list.data ?? [];
  const y = Number(todayIso().slice(0, 4));
  const relance = (r: RankingRow) => act(() => saveTodo({ title: `Relancer ${[r.first, r.family].filter(Boolean).join(' ')} (proposer une nouvelle séance)`, due_date: todayIso(), priority: 2, label_id: 'tl_clients', family_id: r.family_id }), 'Tâche « Relancer » ajoutée dans À faire');
  const exportCsv = () => act(() => saveFile(`classement-clients-${todayIso()}.csv`, new TextEncoder().encode(toCsv(
    ['Rang', 'Client', 'Prénom', 'E-mail', 'Téléphone', 'Séances', 'Commandes', 'Dépensé (€)', 'Moyenne par séance (€)', 'Score', 'Dernier achat'],
    rows.map((r) => [r.rank, r.family, r.first ?? '', r.email ?? '', r.phone ?? '', r.sessions, r.orders, (r.spent_cents / 100).toFixed(2).replace('.', ','), (r.avg_cents / 100).toFixed(2).replace('.', ','), r.score, r.last_date ?? '']),
  )), CSV_FILTER), 'Classement exporté');
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Segmented<Period> value={period} onChange={setPeriod} options={[{ id: 'all', label: 'Depuis le début' }, { id: '12m', label: '12 derniers mois' }, { id: 'year', label: String(y) }, { id: 'last', label: String(y - 1) }]} />
        <div className="flex items-center gap-2 text-[13px] text-mist-400">Trier par
          <Select className="w-48" value={sort} onChange={(e) => setSort(e.target.value as RankingSort)}>
            {(Object.keys(RANKING_SORT) as RankingSort[]).map((k) => <option key={k} value={k}>{RANKING_SORT[k]}</option>)}</Select>
        </div>
        <div className="flex-1" />
        <Button variant="ghost" icon={<Download className="size-4" />} disabled={!rows.length} onClick={exportCsv}>Export CSV</Button>
      </div>
      <div className="mb-3 rounded-lg bg-ink-800 px-3 py-2 text-[12.5px] text-mist-300">
        <Trophy className="mr-1.5 inline size-3.5 text-gold-300" />
        <b>Score fidélité = dépensé × nombre de séances.</b> Un client venu 3 fois pour 200 € (600 € × 3 = 1 800) compte presque autant qu’un mariage à 2 000 € (2 000 × 1).
        Les bons cadeaux achetés comptent pour l’acheteur.
      </div>
      <Card>
        <DataTable<RankingRow> rows={rows} rowKey={(r) => r.family_id} pageSize={100} onRowClick={(r) => nav(`/clients?f=${r.family_id}`)}
          empty={<div className="p-6 text-center text-[13px] text-mist-400">Aucune commande validée sur cette période.</div>}
          columns={[
            { key: 'r', header: '#', align: 'right', cell: (r) => (
              <span className="inline-flex items-center gap-1.5 tabular">{r.rank <= 3 && <span className="inline-block size-2.5 rounded-full" style={{ background: MEDAL[r.rank - 1], boxShadow: `0 0 6px ${MEDAL[r.rank - 1]}` }} title={['1er', '2e', '3e'][r.rank - 1]} />}{r.rank}</span>
            ) },
            { key: 'c', header: 'Client', cell: (r) => <div><div className={cx('font-medium', r.rank <= 3 && 'text-gold-200')}>{r.family}</div>{r.first && <div className="text-[12px] text-mist-400">{r.first}</div>}</div> },
            { key: 'f', header: 'Fidélité', cell: (r) => (loy.data?.enabled && period === 'all' ? <TierBadge tier={tierOf(r.score, loy.data.tiers)} /> : null) },
            { key: 's', header: 'Séances', align: 'right', cell: (r) => r.sessions },
            { key: 'sp', header: 'Dépensé', align: 'right', cell: (r) => <span className="tabular">{eur(r.spent_cents)}</span> },
            { key: 'a', header: 'Par séance', align: 'right', cell: (r) => <span className="tabular text-mist-300">{r.sessions ? eur(r.avg_cents) : '—'}</span> },
            { key: 'sc', header: 'Score', align: 'right', cell: (r) => <span className="tabular font-semibold">{r.score.toLocaleString('fr-FR')}</span> },
            { key: 'l', header: 'Dernier achat', cell: (r) => <span className="tabular text-mist-300">{r.last_date ? fmtDate(r.last_date) : ''}</span> },
            { key: 'x', header: '', align: 'right', cell: (r) => (
              <span className="inline-flex" onClick={(e) => e.stopPropagation()}>
                <IconButton title="Relancer (tâche dans À faire)" onClick={() => relance(r)}><RotateCw className="size-4" /></IconButton>
                <IconButton title="Offrir un code de réduction" onClick={() => setOffer(r)}><Gift className="size-4" /></IconButton>
                <IconButton title="Fiche client" onClick={() => nav(`/clients?f=${r.family_id}`)}><User className="size-4" /></IconButton>
              </span>
            ) },
          ]} />
      </Card>
      {offer && <OfferDialog row={offer} onClose={() => setOffer(null)} />}
    </>
  );
}

function OfferDialog({ row, onClose }: { row: RankingRow; onClose: () => void }) {
  const [mode, setMode] = useState<'pct' | 'eur'>('pct');
  const [pct, setPct] = useState('10');
  const [amount, setAmount] = useState<number | null>(2000);
  const [months, setMonths] = useState(6);
  const [label, setLabel] = useState('Cadeau fidélité');
  const [code, setCode] = useState<PromoCode | null>(null);
  const name = [row.first, row.family].filter(Boolean).join(' ');
  const create = async () => {
    const c = await act(() => offerClientCode(row.family_id, mode === 'pct' ? { pct_bp: pctToBp(pct) } : { amount_cents: amount }, months, label), 'Code créé');
    if (c) setCode(c);
  };
  const mail = async () => {
    if (!code) return;
    const { composeMail } = await import('../services/mail');
    const v = valueLabel(code);
    await act(async () => {
      const [{ renderTemplate }, { sellerInfo }, { signatureOf }] = await Promise.all([import('../services/mailTemplates'), import('../services/invoices'), import('../lib/invoiceMail')]);
      const body = await renderTemplate('client_code_mail', { bonjour: row.first ? `Bonjour ${row.first},` : 'Bonjour,', prenom: row.first ?? '', client: name, code: code.code, remise: v,
        validite: code.ends_at ? fmtDate(code.ends_at) : '', signature: signatureOf(await sellerInfo()) }, { familyId: row.family_id });
      return composeMail({ to: (row.email ?? '').trim(), subject: 'Un petit cadeau pour vous', body, files: [], log: { familyId: row.family_id } });
    });
  };
  return (
    <Modal open onClose={onClose} title={`Offrir un code à ${name}`} subtitle="Code réservé à ce client, utilisable une fois ; il lui sera proposé automatiquement sur sa prochaine commande."
      footer={code ? <><Button variant="ghost" icon={<Copy className="size-4" />} onClick={() => { void navigator.clipboard?.writeText(code.code); toast.success('Code copié'); }}>Copier</Button>
        <Button icon={<Mail className="size-4" />} disabled={!row.email} onClick={mail}>Préparer l’e-mail</Button><Button variant="gold" onClick={onClose}>Terminé</Button></>
        : <><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="gold" icon={<Gift className="size-4" />} onClick={create}>Créer le code</Button></>}>
      {code ? (
        <div className="py-2 text-center">
          <div className="font-mono text-[26px] font-semibold tracking-wider text-gold-300">{code.code}</div>
          <div className="mt-1 text-[13px] text-mist-300">− {valueLabel(code)}{code.ends_at ? ` · valable jusqu’au ${fmtDate(code.ends_at)}` : ''}</div>
          <div className="mt-2 text-[12px] text-mist-400">Noté dans l’historique du client · visible dans Codes promo.</div>
        </div>
      ) : (
        <div className="space-y-3">
          <Field label="Nom"><Input value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Remise"><Select value={mode} onChange={(e) => setMode(e.target.value as 'pct' | 'eur')}><option value="pct">En %</option><option value="eur">En €</option></Select></Field>
            <Field label={mode === 'pct' ? 'Pourcentage' : 'Montant'}>{mode === 'pct' ? <Input value={pct} onChange={(e) => setPct(e.target.value)} /> : <MoneyInput value={amount} onChange={setAmount} />}</Field>
            <Field label="Valable"><Select value={months} onChange={(e) => setMonths(Number(e.target.value))}>
              {[1, 3, 6, 12].map((m) => <option key={m} value={m}>{m} mois</option>)}<option value={0}>Sans limite</option></Select></Field>
          </div>
        </div>
      )}
    </Modal>
  );
}
