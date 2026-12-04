import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Copy, Pencil, Plus, Power, Ticket, Trash2, Users } from 'lucide-react';
import { Badge, Button, Card, CardHeader, DataTable, Empty, Field, IconButton, Input, Loading, Modal, MoneyInput, PageHeader, Segmented, Select, Stat, Tabs, Textarea, Toggle, useAsync, useConfirm } from '../components/ui';
import { deletePromoCode, listPromoCodes, referralSettings, saveReferralSettings, savePromoCode, setPromoActive, sponsorsOverview, valueLabel,
  type PromoInput, type PromoRow, type ReferralSettings, type Value } from '../services/promoCodes';
import { listUniverses } from '../services/universes';
import { eur, bpToPct, pctToBp } from '../lib/money';
import { fmtDate } from '../lib/format';
import { todayIso } from '../lib/ids';
import { act } from '../lib/act';

const conditions = (c: PromoRow) => [
  c.min_cents ? `dès ${eur(c.min_cents)}` : null, c.universe ? `séances ${c.universe}` : null,
  c.starts_at || c.ends_at ? `${c.starts_at ? `du ${fmtDate(c.starts_at)} ` : ''}${c.ends_at ? `au ${fmtDate(c.ends_at)}` : ''}`.trim() : null,
  c.max_uses ? `${c.max_uses} utilisation(s) max` : null, c.once_per_family ? '1 fois par famille' : null,
].filter(Boolean).join(' · ') || 'Aucune';
const stateOf = (c: PromoRow, today: string) => !c.active ? <Badge>Désactivé</Badge>
  : c.ends_at && c.ends_at < today ? <Badge tone="red">Expiré</Badge>
  : c.max_uses && c.uses >= c.max_uses ? <Badge>Épuisé</Badge>
  : c.starts_at && c.starts_at > today ? <Badge tone="blue">À venir</Badge> : <Badge tone="green">Actif</Badge>;
const copy = (t: string) => act(() => navigator.clipboard.writeText(t), `Code ${t} copié`);

export default function PromoCodes() {
  const [tab, setTab] = useState<'codes' | 'parrainage'>('codes');
  return (
    <>
      <PageHeader title="Codes promo et parrainage" subtitle="Codes à saisir sur une commande (bouton « Code promo » de la vente) ; parrainage : remise au filleul, récompense au parrain." />
      <Tabs className="mb-5" value={tab} onChange={(v) => setTab(v as typeof tab)} tabs={[{ id: 'codes', label: 'Codes promo' }, { id: 'parrainage', label: 'Parrainage' }]} />
      {tab === 'codes' ? <CodesTab /> : <ReferralTab />}
    </>
  );
}

function CodesTab() {
  const list = useAsync(() => listPromoCodes('promo'), []);
  const confirm = useConfirm();
  const [edit, setEdit] = useState<PromoRow | 'new' | null>(null);
  const today = todayIso();
  const rows = list.data ?? [];
  const del = async (c: PromoRow) => { if (await confirm({ title: `Supprimer le code ${c.code} ?`, text: 'Il n’a jamais été utilisé.', danger: true })) act(() => deletePromoCode(c.id), 'Code supprimé').then(list.reload); };
  return (
    <>
      <div className="mb-5 grid grid-cols-4 gap-3">
        <Stat label="Codes actifs" value={rows.filter((c) => c.active && !(c.ends_at && c.ends_at < today)).length} />
        <Stat label="Utilisations" value={rows.reduce((s, c) => s + c.uses, 0)} />
        <Stat label="Remises accordées" value={eur(rows.reduce((s, c) => s + c.discount_cents, 0))} />
        <Stat label="CA des commandes avec code" value={eur(rows.reduce((s, c) => s + c.sales_cents, 0))} accent />
      </div>
      <Card>
        <CardHeader title="Codes promo" actions={<Button variant="gold" icon={<Plus className="size-4" />} onClick={() => setEdit('new')}>Nouveau code</Button>} />
        {list.loading && !list.data ? <Loading /> : !rows.length ? <Empty icon={<Ticket className="size-5" />} title="Aucun code promo" text="Créez un code (ex. NOEL26 : −10 % dès 100 €) à communiquer sur Instagram, en magasin…" /> : (
          <DataTable<PromoRow> rows={rows} rowKey={(c) => c.id} columns={[
            { key: 'c', header: 'Code', sort: (c) => c.code, cell: (c) => <button className="flex items-center gap-1.5 font-mono text-[13px] font-semibold tracking-wider" title="Copier" onClick={() => copy(c.code)}>{c.code}<Copy className="size-3 text-mist-500" /></button> },
            { key: 'l', header: 'Libellé', cell: (c) => c.label ?? '—' },
            { key: 'v', header: 'Remise', align: 'right', cell: (c) => <span className="whitespace-nowrap font-medium">− {valueLabel(c)}</span> },
            { key: 'k', header: 'Conditions', cell: (c) => <span className="text-[12.5px] text-mist-300">{conditions(c)}</span> },
            { key: 'u', header: 'Utilisé', align: 'right', sort: (c) => c.uses, cell: (c) => `${c.uses}${c.max_uses ? ` / ${c.max_uses}` : ''}` },
            { key: 's', header: 'CA généré', align: 'right', sort: (c) => c.sales_cents, cell: (c) => <span className="whitespace-nowrap">{eur(c.sales_cents)}</span> },
            { key: 'st', header: 'Statut', cell: (c) => stateOf(c, today) },
            { key: 'a', header: '', align: 'right', cell: (c) => (
              <div className="flex justify-end gap-1">
                <IconButton title="Modifier" onClick={() => setEdit(c)}><Pencil className="size-4" /></IconButton>
                <IconButton title={c.active ? 'Désactiver' : 'Réactiver'} onClick={() => act(() => setPromoActive(c.id, !c.active), c.active ? 'Code désactivé' : 'Code réactivé').then(list.reload)}><Power className="size-4" /></IconButton>
                {!c.uses && <IconButton title="Supprimer" onClick={() => del(c)}><Trash2 className="size-4" /></IconButton>}
              </div>) },
          ]} />
        )}
      </Card>
      {edit && <CodeDialog code={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); }} />}
    </>
  );
}

/** % or € value editor. */
function ValueField({ label, v, onChange }: { label: string; v: Value; onChange: (v: Value) => void }) {
  const isPct = v.pct_bp != null;
  return (
    <Field label={label}>
      <div className="flex gap-2">
        <Segmented value={isPct ? 'pct' : 'eur'} onChange={(k) => onChange(k === 'pct' ? { pct_bp: 1000 } : { amount_cents: 1000 })} options={[{ id: 'pct', label: '%' }, { id: 'eur', label: '€' }]} />
        {isPct ? <Input className="w-24" inputMode="decimal" value={bpToPct(v.pct_bp)} onChange={(e) => onChange({ pct_bp: pctToBp(e.target.value.replace('%', '')) ?? 0 })} />
          : <MoneyInput className="w-32" value={v.amount_cents ?? null} onChange={(a) => onChange({ amount_cents: a ?? 0 })} />}
      </div>
    </Field>
  );
}

function CodeDialog({ code, onClose, onSaved }: { code: PromoRow | null; onClose: () => void; onSaved: () => void }) {
  const unis = useAsync(() => listUniverses(), []);
  const [f, setF] = useState<PromoInput>(code ?? { code: '', label: '', pct_bp: 1000, amount_cents: null, min_cents: 0, starts_at: null, ends_at: null, max_uses: null, once_per_family: 1, universe_id: null, notes: null });
  const set = (p: Partial<PromoInput>) => setF({ ...f, ...p });
  const save = () => act(() => savePromoCode(f, code?.id), code ? 'Code modifié' : 'Code créé').then((id) => id && onSaved());
  return (
    <Modal open onClose={onClose} title={code ? `Code ${code.code}` : 'Nouveau code promo'} size="md"
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="gold" onClick={save}>Enregistrer</Button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Code" hint={code?.uses ? 'Déjà utilisé : ne peut plus être renommé.' : 'Lettres, chiffres et tiret ; majuscules automatiques.'}>
          <Input className="font-mono uppercase tracking-wider" value={f.code} disabled={!!code?.uses} placeholder="NOEL26" onChange={(e) => set({ code: e.target.value })} /></Field>
        <Field label="Libellé (sur la commande et la facture)"><Input value={f.label ?? ''} placeholder="Offre de Noël" onChange={(e) => set({ label: e.target.value })} /></Field>
        <ValueField label="Remise" v={{ pct_bp: f.pct_bp, amount_cents: f.pct_bp != null ? null : f.amount_cents }} onChange={(v) => set({ pct_bp: v.pct_bp ?? null, amount_cents: v.pct_bp != null ? null : v.amount_cents ?? null })} />
        <Field label="Commande minimum"><MoneyInput value={f.min_cents || null} onChange={(a) => set({ min_cents: a ?? 0 })} /></Field>
        <Field label="Valable du"><Input type="date" value={f.starts_at ?? ''} onChange={(e) => set({ starts_at: e.target.value || null })} /></Field>
        <Field label="au"><Input type="date" value={f.ends_at ?? ''} onChange={(e) => set({ ends_at: e.target.value || null })} /></Field>
        <Field label="Réservé aux séances de l’univers"><Select value={f.universe_id ?? ''} onChange={(e) => set({ universe_id: e.target.value || null })}><option value="">Toutes les séances</option>{unis.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>
        <Field label="Nombre d’utilisations maximum" hint="Vide = illimité"><Input type="number" min={1} value={f.max_uses ?? ''} onChange={(e) => set({ max_uses: e.target.value ? Number(e.target.value) : null })} /></Field>
        <div className="col-span-2"><Toggle checked={!!f.once_per_family} onChange={(b) => set({ once_per_family: b ? 1 : 0 })} label="Une seule fois par famille" /></div>
        <Field label="Notes (pour vous)" className="col-span-2"><Textarea rows={2} value={f.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} placeholder="Publié sur Instagram le…, partenariat avec…" /></Field>
      </div>
    </Modal>
  );
}

function ReferralTab() {
  const nav = useNavigate();
  const cfg = useAsync(() => referralSettings(), []);
  const sponsors = useAsync(() => sponsorsOverview(), []);
  const rewards = useAsync(() => listPromoCodes('recompense'), []);
  const [s, setS] = useState<ReferralSettings | null>(null);
  const v = s ?? cfg.data;
  const today = todayIso();
  if (!v) return <Loading />;
  const set = (p: Partial<ReferralSettings>) => setS({ ...v, ...p });
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Règles du parrainage" subtitle="Le code de parrainage d’une famille se crée depuis sa fiche client (Clients → fiche → Parrainage)."
          actions={<Button variant="gold" disabled={!s} onClick={() => act(() => saveReferralSettings(v), 'Règles enregistrées').then(() => { setS(null); cfg.reload(); })}>Enregistrer</Button>} />
        <div className="grid grid-cols-4 items-end gap-4 px-5 py-4">
          <div className="col-span-4"><Toggle checked={v.enabled} onChange={(b) => set({ enabled: b })} label="Parrainage actif" /></div>
          <ValueField label="Remise du filleul (sur sa commande)" v={v.friend} onChange={(x) => set({ friend: x })} />
          <ValueField label="Récompense du parrain" v={v.reward} onChange={(x) => set({ reward: x })} />
          <Field label="Récompense valable (mois)"><Input className="w-28" type="number" min={0} value={v.rewardMonths} onChange={(e) => set({ rewardMonths: Number(e.target.value) || 0 })} /></Field>
          <div className="pb-2"><Toggle checked={v.newClientsOnly} onChange={(b) => set({ newClientsOnly: b })} label="Filleul = nouveau client" /></div>
          <p className="col-span-4 text-[12.5px] text-mist-400">À la validation de la commande du filleul, le parrain reçoit un code de récompense à usage unique (MERCI-…), réservé à sa famille : il est proposé automatiquement sur sa prochaine commande. Si la commande du filleul est annulée, la récompense non utilisée est retirée.</p>
        </div>
      </Card>
      <Card>
        <CardHeader title="Parrains" />
        {!sponsors.data ? <Loading /> : !sponsors.data.length ? <Empty icon={<Users className="size-5" />} title="Aucun code de parrainage" text="Ouvrez la fiche d’un client et créez son code de parrainage." /> : (
          <DataTable rows={sponsors.data} rowKey={(r) => r.code_id} onRowClick={(r) => nav(`/clients?f=${r.family_id}`)} columns={[
            { key: 'f', header: 'Famille', sort: (r) => r.family, cell: (r) => [r.first, r.family].filter(Boolean).join(' ') },
            { key: 'c', header: 'Code', cell: (r) => <button className="flex items-center gap-1.5 font-mono font-semibold tracking-wider" onClick={(e) => { e.stopPropagation(); copy(r.code); }}>{r.code}<Copy className="size-3 text-mist-500" /></button> },
            { key: 'n', header: 'Filleuls', align: 'right', sort: (r) => r.referred, cell: (r) => r.referred },
            { key: 'r', header: 'Récompenses', align: 'right', cell: (r) => (r.rewards ? `${r.rewards_used} utilisée(s) / ${r.rewards}` : '—') },
          ]} />
        )}
      </Card>
      <Card>
        <CardHeader title="Récompenses des parrains" />
        {!rewards.data ? <Loading /> : !rewards.data.length ? <div className="px-5 py-4 text-[13px] text-mist-400">Aucune récompense pour l’instant.</div> : (
          <DataTable<PromoRow> rows={rewards.data} rowKey={(c) => c.id} columns={[
            { key: 'c', header: 'Code', cell: (c) => <span className="font-mono font-semibold tracking-wider">{c.code}</span> },
            { key: 'p', header: 'Parrain', cell: (c) => c.family ?? '—' },
            { key: 's', header: 'Grâce à', cell: (c) => c.source_family ?? '—' },
            { key: 'v', header: 'Valeur', align: 'right', cell: (c) => `− ${valueLabel(c)}` },
            { key: 'e', header: 'Jusqu’au', cell: (c) => (c.ends_at ? fmtDate(c.ends_at) : 'Sans limite') },
            { key: 'st', header: 'Statut', cell: (c) => (c.uses ? <Badge>Utilisée</Badge> : !c.active ? <Badge>Retirée</Badge> : c.ends_at && c.ends_at < today ? <Badge tone="red">Expirée</Badge> : <Badge tone="green">Disponible</Badge>) },
          ]} />
        )}
      </Card>
    </div>
  );
}
