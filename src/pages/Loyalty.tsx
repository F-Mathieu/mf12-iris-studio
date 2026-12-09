import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Copy, FileDown, Gift, Mail, Save, Sparkles, User, X } from 'lucide-react';
import { toast } from 'sonner';
import { Badge, Button, Card, CardHeader, DataTable, Empty, Field, IconButton, Input, Loading, PageHeader, Select, Tabs, Toggle, useAsync } from '../components/ui';
import { TierBadge } from '../components/Loyalty';
import { emailLoyaltyCard, emailPriority, giftRows, loyaltyCardPdf, loyaltyMembers, loyaltySettings, perksText, saveLoyaltySettings, setGiftState, type LoyaltyMember, type LoyaltySettings, type TierKey } from '../services/loyalty';
import { listSessions } from '../services/sessions';
import { saveFile, PDF_FILTER } from '../lib/files';
import { fmtDate } from '../lib/format';
import { todayIso } from '../lib/ids';
import { act } from '../lib/act';

type Tab = 'membres' | 'cadeaux' | 'priorite' | 'reglages';

/** Programme de fidélité : paliers, cadeaux à remettre, priorité de réservation, réglages. */
export default function Loyalty() {
  const [tab, setTab] = useState<Tab>('membres');
  const gifts = useAsync(() => giftRows(), [tab]);
  return (
    <>
      <PageHeader title="Fidélité" subtitle="Paliers Bronze / Argent / Or selon le score (dépensé × nombre de séances, depuis le début ; un mariage compte pour une séance)." />
      <Tabs className="mb-5" value={tab} onChange={setTab} tabs={[{ id: 'membres', label: 'Clients fidèles' }, { id: 'cadeaux', label: 'Cadeaux à remettre', count: gifts.data?.length || undefined },
        { id: 'priorite', label: 'Réservation en priorité' }, { id: 'reglages', label: 'Paliers et avantages' }]} />
      {tab === 'membres' && <Members />}
      {tab === 'cadeaux' && <Gifts onChanged={gifts.reload} />}
      {tab === 'priorite' && <Priority />}
      {tab === 'reglages' && <SettingsTab />}
    </>
  );
}

function Members() {
  const nav = useNavigate();
  const list = useAsync(() => loyaltyMembers(), []);
  const s = useAsync(() => loyaltySettings(), []);
  const [tier, setTier] = useState<TierKey | ''>('');
  if (!list.data || !s.data) return <Loading />;
  const rows = list.data.filter((m) => !tier || m.tier.key === tier);
  const count = (k: TierKey) => list.data!.filter((m) => m.tier.key === k).length;
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        <Button size="sm" variant={tier ? 'ghost' : 'subtle'} onClick={() => setTier('')}>Tous ({list.data.length})</Button>
        {[...s.data.tiers].reverse().map((t) => <Button key={t.key} size="sm" variant={tier === t.key ? 'subtle' : 'ghost'} onClick={() => setTier(t.key)}>{t.name} ({count(t.key)})</Button>)}
      </div>
      <Card>
        <DataTable<LoyaltyMember> rows={rows} rowKey={(r) => r.family_id} pageSize={100} onRowClick={(r) => nav(`/clients?f=${r.family_id}`)}
          empty={<Empty icon={<Sparkles className="size-5" />} title="Aucun client fidèle pour le moment" text="Un client entre dans le programme dès le premier palier (Bronze)." />}
          columns={[
            { key: 'c', header: 'Client', cell: (r) => <div><div className="font-medium">{r.family}</div>{r.first && <div className="text-[12px] text-mist-400">{r.first}</div>}</div> },
            { key: 't', header: 'Palier', cell: (r) => <TierBadge tier={r.tier} /> },
            { key: 's', header: 'Séances', align: 'right', cell: (r) => r.sessions },
            { key: 'p', header: 'Score', align: 'right', cell: (r) => <span className="tabular font-semibold">{r.score.toLocaleString('fr-FR')}</span> },
            { key: 'n', header: 'Prochain palier', cell: (r) => r.next ? <span className="text-[12.5px] text-mist-300">encore {r.toNext.toLocaleString('fr-FR')} pts → {r.next.name}</span> : <span className="text-[12.5px] text-gold-300">palier maximum</span> },
            { key: 'g', header: 'Cadeau', cell: (r) => r.gift === 'a_offrir' || r.gift === 'a_valider' ? <Badge tone="amber">{r.gift === 'a_valider' ? 'À valider' : 'À remettre'}</Badge> : r.gift === 'offert' ? <Badge tone="green">Remis</Badge> : null },
            { key: 'x', header: '', align: 'right', cell: (r) => (
              <span className="inline-flex" onClick={(e) => e.stopPropagation()}>
                <IconButton title="Carte de fidélité (PDF)" onClick={() => act(async () => { const c = await loyaltyCardPdf(r.family_id); return saveFile(c.name, c.pdf, PDF_FILTER); }, 'Carte enregistrée')}><FileDown className="size-4" /></IconButton>
                <IconButton title="Envoyer la carte par e-mail" disabled={!r.email} onClick={() => act(() => emailLoyaltyCard(r.family_id))}><Mail className="size-4" /></IconButton>
                <IconButton title="Fiche client" onClick={() => nav(`/clients?f=${r.family_id}`)}><User className="size-4" /></IconButton>
              </span>
            ) },
          ]} />
      </Card>
    </>
  );
}

function Gifts({ onChanged }: { onChanged: () => void }) {
  const nav = useNavigate();
  const list = useAsync(() => giftRows(), []);
  const s = useAsync(() => loyaltySettings(), []);
  if (!list.data || !s.data) return <Loading />;
  const tierOf = (k: TierKey) => s.data!.tiers.find((t) => t.key === k)!;
  const set = (r: { family_id: string; tier: TierKey }, st: 'offert' | 'ignore' | 'a_offrir', msg: string) => act(() => setGiftState(r.family_id, r.tier, st), msg).then(() => { list.reload(); onChanged(); });
  const launch = list.data.filter((r) => r.gift_state === 'a_valider');
  const todo = list.data.filter((r) => r.gift_state === 'a_offrir');
  const row = (r: (typeof list.data)[number], actions: React.ReactNode) => (
    <div key={`${r.family_id}${r.tier}`} className="flex items-center gap-3 px-5 py-2.5 text-[13px]">
      <TierBadge tier={tierOf(r.tier)} />
      <button className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => nav(`/clients?f=${r.family_id}`)}>{[r.first, r.family].filter(Boolean).join(' ')}</button>
      <span className="text-mist-300">{tierOf(r.tier).gift}</span>
      <span className="w-24 text-right text-[12px] text-mist-400">{fmtDate(r.reached_at.slice(0, 10))}</span>
      <span className="flex gap-1.5">{actions}</span>
    </div>
  );
  return (
    <div className="space-y-5">
      {!!launch.length && (
        <Card>
          <CardHeader title={`Lancement du programme — ${launch.length} client${launch.length > 1 ? 's' : ''} déjà classé${launch.length > 1 ? 's' : ''}`}
            subtitle="Ces clients avaient déjà leur palier au lancement. Choisissez à qui offrir le cadeau de bienvenue." />
          <div className="divide-y divide-ink-700/50">{launch.map((r) => row(r, <>
            <Button size="sm" variant="subtle" icon={<Gift className="size-3.5" />} onClick={() => set(r, 'a_offrir', 'Cadeau à remettre')}>Offrir</Button>
            <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={() => set(r, 'ignore', 'Pas de cadeau')}>Non</Button></>))}</div>
        </Card>
      )}
      <Card>
        <CardHeader title="Cadeaux à remettre" subtitle="Remettez le cadeau avec la prochaine commande (bouton « Remis » dans la commande) ou notez-le ici." />
        {!todo.length ? <div className="px-5 pb-4 text-[13px] text-mist-400">Aucun cadeau en attente.</div>
          : <div className="divide-y divide-ink-700/50">{todo.map((r) => row(r, <>
            <Button size="sm" variant="subtle" onClick={() => set(r, 'offert', 'Cadeau noté comme remis')}>Remis</Button>
            <Button size="sm" variant="ghost" onClick={() => set(r, 'ignore', 'Cadeau retiré')}>Retirer</Button></>))}</div>}
      </Card>
    </div>
  );
}

function Priority() {
  const nav = useNavigate();
  const sessions = useAsync(() => listSessions({ excludeWeddings: true }), []);
  const list = useAsync(() => loyaltyMembers(), []);
  const s = useAsync(() => loyaltySettings(), []);
  const [sid, setSid] = useState('');
  const upcoming = (sessions.data ?? []).filter((x) => !x.date || x.date >= todayIso());
  useEffect(() => { if (!sid && upcoming[0]) setSid(upcoming[0].id); }, [upcoming, sid]);
  if (!list.data || !s.data) return <Loading />;
  const rows = list.data.filter((m) => m.tier.priority);
  const names = s.data.tiers.filter((t) => t.priority).map((t) => t.name).join(' et ');
  const emails = rows.map((r) => r.email).filter(Boolean).join(', ');
  return (
    <Card>
      <CardHeader title={`Prévenir en priorité (${names})`} subtitle={`Ouvrez les réservations à ces clients ${s.data.priority_days} jours avant tout le monde : un e-mail préparé par client, ou toutes les adresses à copier.`}
        actions={<Button size="sm" variant="ghost" icon={<Copy className="size-3.5" />} disabled={!emails} onClick={() => { void navigator.clipboard?.writeText(emails); toast.success('Adresses copiées'); }}>Copier les adresses</Button>} />
      <div className="px-5 pb-3">
        <Field label="Séance à annoncer"><Select value={sid} onChange={(e) => setSid(e.target.value)}>
          <option value="">— Choisir —</option>{upcoming.map((x) => <option key={x.id} value={x.id}>{x.name}{x.date ? ` · ${fmtDate(x.date)}` : ''}</option>)}</Select></Field>
      </div>
      {!rows.length ? <div className="px-5 pb-4 text-[13px] text-mist-400">Aucun client {names} pour le moment.</div> : (
        <div className="divide-y divide-ink-700/50">{rows.map((r) => (
          <div key={r.family_id} className="flex items-center gap-3 px-5 py-2.5 text-[13px]">
            <TierBadge tier={r.tier} />
            <button className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => nav(`/clients?f=${r.family_id}`)}>{[r.first, r.family].filter(Boolean).join(' ')}</button>
            <span className="text-mist-400">{r.email ?? 'pas d’e-mail'}{r.phone ? ` · ${r.phone}` : ''}</span>
            <Button size="sm" variant="subtle" icon={<Mail className="size-3.5" />} disabled={!r.email || !sid} onClick={() => act(() => emailPriority(r.family_id, sid))}>E-mail</Button>
          </div>
        ))}</div>
      )}
    </Card>
  );
}

function SettingsTab() {
  const s = useAsync(() => loyaltySettings(), []);
  const [v, setV] = useState<LoyaltySettings | null>(null);
  useEffect(() => { if (s.data) setV(s.data); }, [s.data]);
  if (!v) return <Loading />;
  const setTier = (i: number, p: Partial<LoyaltySettings['tiers'][number]>) => setV({ ...v, tiers: v.tiers.map((t, j) => (j === i ? { ...t, ...p } : t)) });
  return (
    <Card>
      <CardHeader title="Paliers et avantages" subtitle="Score = dépensé (€) × nombre de séances. Exemples : 3 séances à 200 € = 1 800 ; un mariage à 2 000 € = 2 000."
        actions={<Toggle checked={v.enabled} onChange={(x) => setV({ ...v, enabled: x })} label="Programme actif" />} />
      <div className="space-y-4 px-5 pb-5">
        {v.tiers.map((t, i) => (
          <div key={t.key} className="rounded-xl border p-4" style={{ borderColor: `${t.color}55` }}>
            <div className="mb-3 flex items-center gap-2"><TierBadge tier={t} /><span className="text-[12px] text-mist-400">{perksText(t, v) || 'aucun avantage'}</span></div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
              <Field label="Nom"><Input value={t.name} onChange={(e) => setTier(i, { name: e.target.value })} /></Field>
              <Field label="À partir de (pts)"><Input type="number" value={t.min} onChange={(e) => setTier(i, { min: Math.round(Number(e.target.value) || 0) })} /></Field>
              <Field label="Remise proposée (%)"><Input type="number" value={t.discount_bp / 100} onChange={(e) => setTier(i, { discount_bp: Math.round((Number(e.target.value) || 0) * 100) })} /></Field>
              <Field label="Fichiers HD offerts"><Input type="number" value={t.hd_files} onChange={(e) => setTier(i, { hd_files: Math.round(Number(e.target.value) || 0) })} /></Field>
              <Field label="Cadeau du palier" className="md:col-span-2"><Input value={t.gift} onChange={(e) => setTier(i, { gift: e.target.value })} /></Field>
            </div>
            <div className="mt-3"><Toggle checked={t.priority} onChange={(x) => setTier(i, { priority: x })} label="Réservation en priorité" /></div>
          </div>
        ))}
        <div className="flex items-end gap-3">
          <Field label="Priorité : jours d’avance"><Input type="number" className="w-32" value={v.priority_days} onChange={(e) => setV({ ...v, priority_days: Number(e.target.value) || 0 })} /></Field>
          <div className="flex-1 text-[12px] text-mist-400">La remise du palier est proposée dans chaque commande (vous validez) et ne se cumule pas avec un code promo : la plus avantageuse est gardée.</div>
          <Button variant="gold" icon={<Save className="size-4" />} onClick={() => act(() => saveLoyaltySettings(v), 'Réglages enregistrés')}>Enregistrer</Button>
        </div>
      </div>
    </Card>
  );
}
