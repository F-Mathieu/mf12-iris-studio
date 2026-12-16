import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { TodoPanel } from '../components/TodoList';
import { ClientHistory, ClientValueCard } from '../components/ClientHistory';
import { Ticket, Copy, Download, EyeOff, Merge, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { Badge, Button, Card, CardHeader, DataTable, Empty, Loading, Modal, PageHeader, SearchInput, Segmented, Select, useAsync, useConfirm, useDebounced, cx } from '../components/ui';
import { ApptStatusPicker, OrderBadge, PayBadge } from '../components/badges';
import type { ApptStatus } from '../services/registrations';
import { FamilyForm } from '../components/FamilyForm';
import { anonymizeFamily, deleteFamily, setTutoiement, findDuplicateFamilies, getFamily, mergeFamilies, searchFamilies, type FamilyRow } from '../services/families';
import { exportCsv } from '../services/backup';
import { saveFile } from '../lib/files';
import { eur } from '../lib/money';
import { fmtDate } from '../lib/format';
import { todayIso } from '../lib/ids';
import { act } from '../lib/act';
import { FamilyFlags, useFamilyFlags } from '../components/FamilyFlags';
import { listTags, setFamilyTags } from '../services/flags';
import { ClientBrochureButton } from '../components/ClientBrochure';
import { Tags } from 'lucide-react';
import { ensureReferralCode, familyReferral, valueLabel } from '../services/promoCodes';

export default function Clients() {
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 150);
  const list = useAsync(() => searchFamilies(dq, 2000), [dq]);
  const flags = useFamilyFlags(undefined, list.data);
  const [tagFilter, setTagFilter] = useState('');
  const tags = useAsync(() => listTags(), []);
  const [params] = useSearchParams();
  const [open, setOpen] = useState<string | null>(params.get('f'));
  // ?f=<id> also when already on this page (⌘K search, link of a task)
  const fParam = params.get('f');
  useEffect(() => { if (fParam) setOpen(fParam); }, [fParam]);
  const [create, setCreate] = useState(false);
  const [dups, setDups] = useState(false);
  return (
    <>
      <PageHeader title="Clients" subtitle="Base centralisée des familles, participants et références photo."
        actions={<>
          <Button variant="ghost" icon={<Copy className="size-4" />} onClick={() => setDups(true)}>Doublons</Button>
          <Button variant="ghost" icon={<Download className="size-4" />} onClick={() => act(async () => saveFile(`familles-${todayIso()}.csv`, await exportCsv('familles'), [{ name: 'CSV', extensions: ['csv'] }]), 'Export enregistré')}>Export CSV</Button>
          <Button variant="gold" icon={<Plus className="size-4" />} onClick={() => setCreate(true)}>Nouvelle famille</Button>
        </>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchInput autoFocus value={q} onChange={setQ} className="w-96" placeholder="Nom, téléphone, référence inscription ou photo…" />
        <Select className="w-60" value={tagFilter} onChange={(e) => setTagFilter(e.target.value)}>
          <option value="">Tous les clients</option><option value="absent">Absents sans prévenir</option>
          {tags.data?.map((t) => <option key={t.id} value={t.id}>Libellé : {t.name}</option>)}
        </Select>
      </div>
      <Card>
        <DataTable<FamilyRow> rows={(list.data ?? []).filter((r) => !tagFilter || (tagFilter === 'absent' ? !!flags.data?.get(r.id)?.level : flags.data?.get(r.id)?.tags.some((t) => t.id === tagFilter)))} rowKey={(r) => r.id} onRowClick={(r) => setOpen(r.id)}
          empty={<Empty icon={<Users className="size-5" />} title={q ? 'Aucun résultat' : 'Aucune famille'} text="Les familles sont créées par import CSV ou manuellement." />}
          columns={[
            { key: 'n', header: 'Famille', sort: (r) => r.name, cell: (r) => <span className="font-medium">{r.name}<FamilyFlags className="ml-1.5" flag={flags.data?.get(r.id)} /></span> },
            { key: 'c', header: 'Contact', cell: (r) => <span className="text-mist-300">{r.contact_first_name}</span> },
            { key: 't', header: 'Téléphone', cell: (r) => <span className="tabular">{r.phone}</span> },
            { key: 'e', header: 'E-mail', cell: (r) => <span className="text-mist-300">{r.email}</span> },
            { key: 'p', header: 'Participants', align: 'right', sort: (r) => r.participants_count, cell: (r) => r.participants_count },
            { key: 's', header: 'Séances', align: 'right', sort: (r) => r.sessions_count, cell: (r) => r.sessions_count },
            { key: 'o', header: 'Commandes', align: 'right', sort: (r) => r.orders_count, cell: (r) => r.orders_count },
          ]} />
      </Card>
      {open && <FamilyDetail id={open} onClose={() => setOpen(null)} onChanged={list.reload} />}
      <FamilyForm open={create} onClose={() => setCreate(false)} onSaved={(id) => { setCreate(false); list.reload(); setOpen(id); }} />
      {dups && <DuplicatesDialog onClose={() => { setDups(false); list.reload(); }} />}
    </>
  );
}

export function FamilyDetail({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const nav = useNavigate();
  const confirm = useConfirm();
  const d = useAsync(() => getFamily(id), [id]);
  const [edit, setEdit] = useState(false);
  const f = d.data;
  return (
    <Modal open onClose={onClose} size="lg" title={f?.family.name ?? '…'} subtitle={f ? [f.family.contact_first_name, f.family.phone, f.family.email].filter(Boolean).join(' · ') : ''}
      footer={<>
        <Button variant="danger" size="sm" icon={<Trash2 className="size-3.5" />} onClick={async () => { if (await confirm({ title: 'Supprimer la famille et ses données personnelles ?', text: 'Action irréversible. Impossible si des commandes existent (utilisez alors l’anonymisation).', danger: true, confirm: 'Supprimer' })) { if (await act(() => deleteFamily(id), 'Famille supprimée') !== undefined) { onChanged(); onClose(); } } }}>Supprimer</Button>
        <Button variant="ghost" size="sm" icon={<EyeOff className="size-3.5" />} onClick={async () => { if (await confirm({ title: 'Anonymiser cette famille ?', text: 'Nom, coordonnées et prénoms sont effacés ; les commandes restent pour la comptabilité.', danger: true, confirm: 'Anonymiser' })) { await act(() => anonymizeFamily(id), 'Données anonymisées'); d.reload(); onChanged(); } }}>Anonymiser</Button>
        <div className="flex-1" />
        <Button icon={<Pencil className="size-4" />} onClick={() => setEdit(true)}>Modifier</Button>
      </>}>
      {!f ? <Loading /> : (
        <div className="space-y-5">
          <ClientValueCard familyId={id} refresh={d.data} />
          <FamilyTagsEditor familyId={id} onChanged={onChanged} />
          <div className="flex flex-wrap items-center gap-3 text-[13px]">
            <span className="font-semibold">On s’adresse au client</span>
            <Segmented value={f.family.tutoie ? 'tu' : 'vous'} onChange={(x) => act(() => setTutoiement(id, x === 'tu'), x === 'tu' ? 'Tutoiement : e-mails, SMS et devis au « tu »' : 'Vouvoiement : e-mails, SMS et devis au « vous »').then(d.reload)}
              options={[{ id: 'vous', label: 'Vouvoiement' }, { id: 'tu', label: 'Tutoiement' }]} />
            <span className="text-[11.5px] text-mist-400">Pour toutes ses séances : e-mails, SMS de rappel et devis.</span>
          </div>
          {f.family.notes && <div className="rounded-xl bg-ink-800 px-4 py-3 text-[13px] text-mist-200">{f.family.notes}</div>}
          <div>
            <div className="mb-2 text-[13px] font-semibold">Participants</div>
            <div className="flex flex-wrap gap-2">{f.participants.map((p) => (
              <div key={p.id} className="rounded-xl border border-ink-700 bg-ink-900 px-3 py-2"><div className="font-medium">{p.first_name}</div><div className="mt-0.5 flex gap-1">{p.refs?.map((r) => <Badge key={r.id} className="font-mono">{r.reference}</Badge>)}{!p.refs?.length && <span className="text-[11.5px] text-mist-400">aucune réf.</span>}</div></div>
            ))}{!f.participants.length && <span className="text-[13px] text-mist-400">Aucun participant.</span>}</div>
          </div>
          <Card><CardHeader title="Séances" />
            <div className="divide-y divide-ink-700/50">{f.sessions.map((s) => <div key={s.reg_id} role="button" tabIndex={0} onClick={() => nav(`/seances/${s.id}?tab=inscrits`)} className="flex w-full cursor-pointer items-center justify-between px-5 py-2.5 text-left text-[13px] hover:bg-ink-800"><span>{s.name} <span className="text-mist-400">· {fmtDate(s.date)}</span></span><span className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}><ClientBrochureButton registrationId={s.reg_id} familyName={f.family.name} full /><ApptStatusPicker id={s.reg_id} s={s.appt_status as ApptStatus} custom={s.appt_custom} onChanged={d.reload} /></span></div>)}
              {!f.sessions.length && <div className="px-5 py-3 text-[13px] text-mist-400">Aucune séance.</div>}</div>
          </Card>
          <Card><CardHeader title="Commandes" />
            <div className="divide-y divide-ink-700/50">{f.orders.map((o) => <button key={o.id} onClick={() => nav(`/commandes/${o.id}`)} className="flex w-full items-center justify-between px-5 py-2.5 text-left text-[13px] hover:bg-ink-800"><span className="font-mono">{o.number} <span className="font-sans text-mist-400">· {o.session_name}</span></span><span className="flex items-center gap-2"><OrderBadge s={o.status as 'validee'} />{o.status === 'validee' && <PayBadge total={o.total_cents} paid={o.paid_cents} />}<span className="tabular">{eur(o.total_cents)}</span></span></button>)}
              {!f.orders.length && <div className="px-5 py-3 text-[13px] text-mist-400">Aucune commande.</div>}</div>
          </Card>
          <TodoPanel link={{ familyId: id }} />
          <ClientHistory familyId={id} />
          <ReferralCard familyId={id} />
        </div>
      )}
      <FamilyForm open={edit} familyId={id} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); d.reload(); onChanged(); }} />
    </Modal>
  );
}

function DuplicatesDialog({ onClose }: { onClose: () => void }) {
  const confirm = useConfirm();
  const d = useAsync(() => findDuplicateFamilies(), []);
  return (
    <Modal open onClose={onClose} title="Doublons probables" subtitle="Fusionner déplace inscriptions, participants et commandes vers la fiche conservée." size="lg">
      {!d.data ? <Loading /> : !d.data.length ? <div className="py-8 text-center text-mist-400">Aucun doublon détecté.</div> : (
        <div className="divide-y divide-ink-700">{d.data.map((x) => (
          <div key={x.a + x.b} className="flex items-center gap-3 py-3 text-[13px]">
            <div className="flex-1"><span className="font-medium">{x.a_name}</span> ⇄ <span className="font-medium">{x.b_name}</span> <Badge className="ml-2">{x.reason}</Badge></div>
            <Button size="sm" icon={<Merge className="size-3.5" />} onClick={async () => (await confirm({ title: `Conserver « ${x.a_name} » et fusionner « ${x.b_name} » ?` })) && act(() => mergeFamilies(x.a, x.b).then(d.reload), 'Fiches fusionnées')}>Fusionner</Button>
          </div>
        ))}</div>
      )}
    </Modal>
  );
}

/** Labels of a client (created in Settings → Clients) + absences without notice. */
function FamilyTagsEditor({ familyId, onChanged }: { familyId: string; onChanged: () => void }) {
  const nav = useNavigate();
  const all = useAsync(() => listTags(), []);
  const flags = useFamilyFlags([familyId]);
  const f = flags.data?.get(familyId);
  const on = new Set(f?.tags.map((t) => t.id));
  const toggle = (id: string) => act(() => setFamilyTags(familyId, on.has(id) ? [...on].filter((x) => x !== id) : [...on, id])).then(() => { flags.reload(); onChanged(); });
  return (
    <div className="space-y-2">
      {!!f?.absences.length && (
        <div className="rounded-xl border border-red-500/25 bg-red-500/[0.07] px-4 py-2.5 text-[12.5px]">
          <div className="mb-1 flex items-center gap-2 font-medium"><FamilyFlags flag={{ ...f, tags: [] }} />{!f.level && <span>{f.absences.length} absence(s) sans prévenir</span>}</div>
          {f.absences.map((a) => <div key={a.regId} className="text-mist-300">{a.session} · {fmtDate(a.date)}{a.mailAt && <span className="text-mist-500"> — e-mail préparé le {fmtDate(a.mailAt)}</span>}</div>)}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <Tags className="size-4 text-mist-400" />
        {all.data?.map((t) => (
          <button key={t.id} type="button" onClick={() => toggle(t.id)} title={on.has(t.id) ? 'Retirer ce libellé' : 'Ajouter ce libellé'}
            className={cx('rounded-full transition', on.has(t.id) ? '' : 'opacity-35 grayscale hover:opacity-70')}><Badge color={t.color}>{t.name}</Badge></button>
        ))}
        {!all.data?.length && <span className="text-[12px] text-mist-400">Aucun libellé.</span>}
        <button type="button" className="text-[12px] text-gold-300 hover:underline" onClick={() => nav('/parametres?tab=clients')}>Gérer les libellés…</button>
      </div>
    </div>
  );
}

/** Referral: own code (created on demand), sponsor, referred families, rewards. */
function ReferralCard({ familyId }: { familyId: string }) {
  const nav = useNavigate();
  const r = useAsync(() => familyReferral(familyId), [familyId]);
  const d = r.data;
  const copyCode = (c: string) => act(() => navigator.clipboard.writeText(c), `Code ${c} copié`);
  return (
    <Card>
      <CardHeader title="Parrainage" subtitle={d?.sponsor ? `Parrainée par la famille ${d.sponsor.name}` : 'Code à donner à la famille : ses amis ont une remise, elle reçoit une récompense.'}
        actions={d && (d.code
          ? <Button size="sm" variant="subtle" icon={<Copy className="size-3.5" />} onClick={() => copyCode(d.code!.code)}><span className="font-mono tracking-wider">{d.code.code}</span></Button>
          : <Button size="sm" variant="subtle" icon={<Ticket className="size-3.5" />} onClick={() => act(() => ensureReferralCode(familyId), 'Code de parrainage créé').then(r.reload)}>Créer son code de parrainage</Button>)} />
      {d && (d.referred.length > 0 || d.rewards.length > 0) && (
        <div className="space-y-1.5 px-5 py-3 text-[13px]">
          {d.referred.map((x) => <div key={x.family_id} className="flex justify-between"><span>Filleul : {x.family}</span><span className="text-mist-400">{x.order_number ? `commande ${x.order_number}${x.date ? ` du ${fmtDate(x.date)}` : ''}` : 'pas encore de commande'}</span></div>)}
          {d.rewards.map((x) => (
            <div key={x.id} className="flex items-center justify-between">
              <span>Récompense <span className="font-mono">{x.code}</span> · − {valueLabel(x)}{x.source_family ? ` (grâce à ${x.source_family})` : ''}</span>
              {x.used ? <Badge>Utilisée</Badge> : !x.active ? <Badge>Retirée</Badge> : x.ends_at && x.ends_at < todayIso() ? <Badge tone="red">Expirée</Badge> : <Badge tone="green">Disponible{x.ends_at ? ` jusqu’au ${fmtDate(x.ends_at)}` : ''}</Badge>}
            </div>
          ))}
          <button className="text-[12px] text-gold-300 hover:underline" onClick={() => nav('/codes-promo')}>Règles du parrainage…</button>
        </div>
      )}
    </Card>
  );
}
