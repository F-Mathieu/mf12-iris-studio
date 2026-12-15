import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Ban, Copy, FileDown, Gift, Mail, Pencil, Plus, RotateCcw, RotateCw } from 'lucide-react';
import { Badge, Button, IconButton, Card, CardHeader, DataTable, Empty, Field, Input, Loading, Modal, MoneyInput, PageHeader, SearchInput, Segmented, Select, Stat, Textarea, Toggle, useAsync, useConfirm, cx } from '../components/ui';
import { CoverPicker } from '../components/CoverPicker';
import { PdfPageCanvas } from '../components/PdfViewer';
import { cancelGiftCard, defaultExpiry, emailGiftCard, getGiftCard, giftCardPdfOf, giftCardPreview, giftCardUses, giftInputOf, giftDuplicateOf, giftMonths, GIFT_KIND, GIFT_STATUS, listGiftCards, saveGiftCard, GIFT_LAYOUTS, GIFT_OFFERED, giftMethodLabel, universeDesign,
  type GiftCard, type GiftLayout, type GiftPhoto, type GiftInput, type GiftStatus, type GiftDesign } from '../services/giftCards';
import { PAYMENT_METHODS, type PaymentMethod } from '../services/orders';
import { searchFamilies } from '../services/families';
import { listUniverses } from '../services/universes';
import { getSettings, setSetting } from '../services/base';
import { PRESENT_THEMES } from '../client/themes';
import { GIFT_CONDITIONS } from '../lib/giftCard';
import { noirTexts } from '../lib/giftCardNoir';
import { saveFile, PDF_FILTER } from '../lib/files';
import { eur } from '../lib/money';
import { fmtDate } from '../lib/format';
import { todayIso } from '../lib/ids';
import { act } from '../lib/act';

const TONE: Record<GiftStatus, 'green' | 'gold' | 'neutral' | 'red' | 'blue'> = { valide: 'green', partiel: 'blue', utilise: 'neutral', expire: 'red', annule: 'neutral' };
export const GiftBadge = ({ s }: { s: GiftStatus }) => <Badge tone={TONE[s]}>{GIFT_STATUS[s]}</Badge>;

export default function GiftCards() {
  const list = useAsync(() => listGiftCards(), []);
  const confirm = useConfirm();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'' | GiftStatus>('');
  const [edit, setEdit] = useState<GiftCard | 'new' | 'offer' | { copyOf: GiftCard } | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const rows = useMemo(() => (list.data ?? []).filter((g) => (!status || g.status === status)
    && (!q.trim() || [g.number, g.buyer_name, g.beneficiary, g.label, g.buyer_email].some((v) => v?.toLowerCase().includes(q.trim().toLowerCase())))), [list.data, q, status]);
  const all = list.data ?? [];
  const year = todayIso().slice(0, 4);
  const open = all.filter((g) => g.status === 'valide' || g.status === 'partiel');
  const pdf = (id: string) => act(async () => { const r = await giftCardPdfOf(id); return saveFile(r.name, r.pdf, PDF_FILTER); }, (ok) => (ok ? 'Bon cadeau enregistré (PDF)' : 'Enregistrement annulé'));
  const mail = (id: string) => act(() => emailGiftCard(id), (how) => (how === 'mail' ? 'E-mail prêt dans Mail avec le bon cadeau' : 'Bon enregistré — joignez-le au message ouvert'));
  const cancel = async (g: GiftCard) => {
    const ok = await confirm({ title: `Annuler le bon ${g.number} ?`, text: g.price_cents ? `Remboursement de ${eur(g.price_cents)} : il sera inscrit en recette négative dans le livre (date du jour). Sans remboursement, la recette reste acquise.` : 'Le bon ne pourra plus être utilisé.', danger: true, confirm: g.price_cents ? 'Annuler et rembourser' : 'Annuler le bon' });
    if (ok) await act(() => cancelGiftCard(g.id, g.price_cents > 0), 'Bon annulé').then(list.reload);
  };
  return (
    <>
      <PageHeader title="Bons cadeaux" subtitle="Vendus et encaissés à la vente (livre des recettes), puis utilisés comme règlement d’une commande."
        actions={<><Button icon={<Gift className="size-4" />} onClick={() => setEdit('offer')}>Offrir un bon</Button><Button variant="gold" icon={<Plus className="size-4" />} onClick={() => setEdit('new')}>Vendre un bon cadeau</Button></>} />
      <div className="mb-5 grid grid-cols-4 gap-3">
        <Stat label={`Vendus en ${year}`} value={all.filter((g) => g.sold_at.startsWith(year) && g.status !== 'annule' && g.method !== GIFT_OFFERED).length} sub={`${eur(all.filter((g) => g.sold_at.startsWith(year) && g.status !== 'annule').reduce((s, g) => s + g.price_cents, 0))}${(() => { const n = all.filter((g) => g.sold_at.startsWith(year) && g.status !== 'annule' && g.method === GIFT_OFFERED).length; return n ? ` · ${n} offert(s)` : ''; })()}`} />
        <Stat label="En circulation" value={open.length} sub={`${eur(open.reduce((s, g) => s + g.balance_cents, 0))} à utiliser`} accent />
        <Stat label="Expirent dans 30 j" value={open.filter((g) => g.expires_at && g.expires_at <= new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10)).length} />
        <Stat label="Utilisés" value={all.filter((g) => g.status === 'utilise').length} />
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <SearchInput className="w-72" value={q} onChange={setQ} placeholder="N°, acheteur, bénéficiaire…" />
        <Select className="w-44" value={status} onChange={(e) => setStatus(e.target.value as GiftStatus | '')}><option value="">Tous les statuts</option>{Object.entries(GIFT_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      </div>
      {list.loading && !list.data ? <Loading /> : !all.length ? (
        <Card><Empty icon={<Gift className="size-5" />} title="Aucun bon cadeau" text="Vendez un bon (montant ou prestation), imprimez-le ou envoyez-le par e-mail ; il servira ensuite à régler une commande." /></Card>
      ) : (
        <Card>
          <DataTable<GiftCard> rows={rows} rowKey={(g) => g.id} onRowClick={(g) => setDetail(g.id)} columns={[
            { key: 'n', header: 'N°', sort: (g) => g.number, cell: (g) => <span className="whitespace-nowrap font-mono text-[12.5px]">{g.number}</span> },
            { key: 'd', header: 'Date', sort: (g) => g.sold_at, cell: (g) => <span className="whitespace-nowrap">{fmtDate(g.sold_at)}{g.method === GIFT_OFFERED && <Badge tone="gold" className="ml-1.5">Offert</Badge>}</span> },
            { key: 'b', header: 'Acheteur → bénéficiaire', cell: (g) => <div className="text-[13px]">{g.buyer_name ?? (g.method === GIFT_OFFERED ? 'Offert' : '—')}<span className="text-mist-400"> → {g.beneficiary ?? '—'}</span></div> },
            { key: 'k', header: 'Bon', cell: (g) => <div className="max-w-[180px] truncate" title={g.label ?? ''}>{g.kind === 'prestation' ? g.label : GIFT_KIND.montant}</div> },
            { key: 'v', header: 'Valeur', align: 'right', sort: (g) => g.amount_cents, cell: (g) => <span className="whitespace-nowrap">{eur(g.amount_cents)}</span> },
            { key: 's', header: 'Solde', align: 'right', sort: (g) => g.balance_cents, cell: (g) => <span className={cx('whitespace-nowrap', g.balance_cents ? 'font-medium' : 'text-mist-500')}>{eur(g.balance_cents)}</span> },
            { key: 'e', header: 'Validité', sort: (g) => g.expires_at ?? '9', cell: (g) => (g.expires_at ? fmtDate(g.expires_at) : 'Sans limite') },
            { key: 'st', header: 'Statut', sort: (g) => g.status, cell: (g) => <GiftBadge s={g.status} /> },
            { key: 'a', header: '', align: 'right', cell: (g) => (
              <div className="flex justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
                {g.status !== 'annule' && <IconButton title="Modifier" onClick={() => setEdit(g)}><Pencil className="size-4" /></IconButton>}
                <IconButton title="Dupliquer (nouveau numéro)" onClick={() => setEdit({ copyOf: g })}><Copy className="size-4" /></IconButton>
                <IconButton title="Bon cadeau (PDF)" onClick={() => pdf(g.id)}><FileDown className="size-4" /></IconButton>
              </div>) },
          ]} />
        </Card>
      )}
      <GiftSettings />
      {edit && <GiftCardDialog card={edit === 'new' || edit === 'offer' || 'copyOf' in edit ? null : edit} copyOf={typeof edit === 'object' && 'copyOf' in edit ? edit.copyOf : undefined} offer={edit === 'offer'}
        onClose={() => setEdit(null)} onSaved={(id, isNew, count) => { setEdit(null); list.reload(); if (isNew && count === 1) setDetail(id); }} />}
      {detail && <GiftDetail id={detail} onClose={() => setDetail(null)} onPdf={pdf} onMail={mail}
        onEdit={(g) => { setDetail(null); setEdit(g); }} onCopy={(g) => { setDetail(null); setEdit({ copyOf: g }); }} onCancel={(g) => { setDetail(null); cancel(g); }} />}
    </>
  );
}

function GiftDetail({ id, onClose, onPdf, onMail, onEdit, onCopy, onCancel }: { id: string; onClose: () => void; onPdf: (id: string) => void; onMail: (id: string) => void;
  onEdit: (g: GiftCard) => void; onCopy: (g: GiftCard) => void; onCancel: (g: GiftCard) => void }) {
  const nav = useNavigate();
  const d = useAsync(async () => ({ g: await getGiftCard(id), uses: await giftCardUses(id) }), [id]);
  const g = d.data?.g;
  return (
    <Modal open size="lg" onClose={onClose} title={g ? `Bon cadeau ${g.number}` : 'Bon cadeau'} subtitle={g ? `${g.kind === 'prestation' ? g.label : `Montant de ${eur(g.amount_cents)}`} · ${g.method === GIFT_OFFERED ? `offert le ${fmtDate(g.sold_at)}` : `vendu le ${fmtDate(g.sold_at)} (${giftMethodLabel(g.method)}, ${eur(g.price_cents)})`}` : undefined}
      footer={g && <>
        {g.status !== 'annule' && !g.uses && <Button variant="ghost" icon={<Ban className="size-4" />} onClick={() => onCancel(g)}>Annuler le bon</Button>}
        <Button variant="ghost" icon={<Mail className="size-4" />} title="Envoyer le bon à l’acheteur par e-mail" onClick={() => onMail(g.id)}>E-mail</Button><div className="flex-1" />
        <Button variant="subtle" icon={<Copy className="size-4" />} onClick={() => onCopy(g)}>Dupliquer</Button>
        {g.status !== 'annule' && <Button variant="subtle" icon={<Pencil className="size-4" />} onClick={() => onEdit(g)}>Modifier</Button>}
        <Button icon={<FileDown className="size-4" />} onClick={() => onPdf(g.id)}>Bon cadeau (PDF)</Button></>}>
      {!g ? <Loading /> : (
        <div className="space-y-4 text-[13px]">
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-xl bg-ink-900 p-3"><div className="text-[12px] text-mist-400">Statut</div><div className="mt-1"><GiftBadge s={g.status} /></div></div>
            <div className="rounded-xl bg-ink-900 p-3"><div className="text-[12px] text-mist-400">Solde</div><div className="mt-1 text-[16px] font-semibold">{eur(g.balance_cents)}</div><div className="text-[12px] text-mist-400">sur {eur(g.amount_cents)}</div></div>
            <div className="rounded-xl bg-ink-900 p-3"><div className="text-[12px] text-mist-400">Validité</div><div className="mt-1">{g.expires_at ? fmtDate(g.expires_at) : 'Sans limite'}</div></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><div className="text-[12px] text-mist-400">Acheteur</div>{g.buyer_name ?? '—'}<div className="text-[12px] text-mist-400">{[g.buyer_phone, g.buyer_email].filter(Boolean).join(' · ')}</div></div>
            <div><div className="text-[12px] text-mist-400">Bénéficiaire</div>{g.beneficiary ?? '—'}{g.message && <div className="mt-1 italic text-mist-300">« {g.message} »</div>}</div>
          </div>
          {g.notes && <div className="rounded-lg bg-ink-900 px-3 py-2 text-mist-300">{g.notes}</div>}
          <div>
            <div className="mb-1.5 font-medium">Utilisations</div>
            {!d.data!.uses.length ? <div className="text-mist-400">Pas encore utilisé. Pour l’utiliser : commande → « Enregistrer un règlement » → Bon cadeau.</div> : (
              <div className="divide-y divide-ink-700/50 rounded-xl bg-ink-900">{d.data!.uses.map((u) => (
                <button key={u.id} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-ink-800" onClick={() => { onClose(); nav(`/commandes/${u.order_id}`); }}>
                  <span className="text-mist-400">{fmtDate(u.paid_at)}</span><span className="flex-1">{u.order_number} · {u.family}</span><span className="font-medium">{eur(u.amount_cents)}</span></button>))}</div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

function GiftCardDialog({ card, copyOf, offer, onClose, onSaved }: { card: GiftCard | null; copyOf?: GiftCard; offer?: boolean; onClose: () => void; onSaved: (id: string, isNew: boolean, count: number) => void }) {
  const init = useAsync(async () => {
    const months = await giftMonths();
    const today = todayIso();
    return card ? giftInputOf(card) : copyOf ? giftDuplicateOf(copyOf, today) : ({ kind: offer ? 'prestation' : 'montant', amount_cents: 5000, price_cents: offer ? 0 : null, sold_at: today, method: offer ? GIFT_OFFERED : 'carte', expires_at: defaultExpiry(today, months), design: {} } as GiftInput);
  }, [card?.id, copyOf?.id]);
  const [f, setF] = useState<GiftInput | null>(null);
  const [famQ, setFamQ] = useState('');
  const [count, setCount] = useState('1');
  const [photos, setPhotos] = useState<GiftPhoto[] | null>(null); // null = same photo on every card
  const [pi, setPi] = useState(0);
  const [preview, setPreview] = useState<Uint8Array | null>(null);
  const v = f ?? init.data ?? null;
  const unis = useAsync(() => listUniverses(), []);
  const fams = useAsync(async () => (famQ.trim().length >= 2 ? searchFamilies(famQ, 8) : []), [famQ]);
  const used = !!card?.uses;
  const set = (p: Partial<GiftInput>) => setF({ ...v!, ...p });
  const design = v?.design ?? {};
  const offered = v?.method === GIFT_OFFERED;
  const n = card ? 1 : Math.max(1, Math.min(50, Math.round(Number(count) || 1)));
  const perCard = !!photos && n > 1;
  const cur = Math.min(pi, n - 1);
  const ph: GiftPhoto = perCard ? photos![cur] ?? {} : design;
  const setPh = (p: GiftPhoto) => perCard ? setPhotos(Array.from({ length: n }, (_, i) => (i === cur ? { ...ph, ...p } : photos![i] ?? {}))) : set({ design: { ...design, ...p } });
  const pick = (d: GiftDesign): GiftPhoto => ({ mediaId: d.mediaId ?? null, photoSize: d.photoSize ?? null, photoX: d.photoX ?? null, photoY: d.photoY ?? null, photoRotate: d.photoRotate ?? null });
  const shown = v && perCard ? { ...v, design: { ...design, ...ph } } : v;
  const chooseUniverse = async (id: string | null) => {
    const base = { ...design, universeId: id };
    // a new card takes the design last used for this universe (layout, texts, colour); the photo stays to choose
    const u = !card && id ? await universeDesign(id) : null;
    set({ design: u ? { ...base, ...u } : base });
  };
  const tx = noirTexts({ kind: v?.kind ?? 'montant', amount_cents: v?.amount_cents ?? 0, universe: unis.data?.find((u) => u.id === design.universeId)?.name ?? null, overline: null, title: null, script: null, badge: null });
  // live preview (PDF), refreshed shortly after each change
  useEffect(() => {
    if (!v) return;
    let on = true;
    const t = setTimeout(async () => {
      try { const pdf = await giftCardPreview(shown!, card?.number); if (on) setPreview(pdf); } catch { /* incomplete form */ }
    }, 400);
    return () => { on = false; clearTimeout(t); };
  }, [JSON.stringify(shown)]);
  const save = () => act(() => saveGiftCard(v!, n, perCard ? Array.from({ length: n }, (_, i) => photos![i] ?? {}) : null), card ? 'Bon cadeau modifié' : n > 1 ? `${n} bons cadeaux enregistrés (numéros qui se suivent)` : offered ? 'Bon cadeau offert enregistré (sans recette)' : 'Bon cadeau enregistré (recette du jour de vente)').then((id) => id && onSaved(id, !card, n));
  return (
    <Modal open onClose={onClose} size="xl" title={card ? `Modifier le bon ${card.number}` : copyOf ? `Dupliquer le bon ${copyOf.number}` : offered ? 'Offrir un bon cadeau' : 'Vendre un bon cadeau'}
      subtitle={card ? (used ? 'Déjà utilisé : la valeur, le prix et la vente ne peuvent plus changer.' : undefined) : offered ? 'Bon offert par vous : aucun paiement, rien au livre des recettes.' : 'Le prix payé est inscrit au livre des recettes à la date de vente.'}
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="gold" disabled={!v} onClick={save}>{card ? 'Enregistrer' : n > 1 ? `Créer les ${n} bons` : offered ? 'Enregistrer le bon offert' : 'Enregistrer la vente'}</Button></>}>
      {!v ? <Loading /> : (
        <div className="grid grid-cols-[1fr_380px] gap-6">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <Segmented value={v.kind} onChange={(k) => !used && set({ kind: k })} options={[{ id: 'montant', label: 'Montant' }, { id: 'prestation', label: 'Prestation' }]} />
              {!card && <label className="ml-auto flex items-center gap-2 text-[13px] text-mist-300" title="Bons identiques, chacun avec son propre numéro (et sa propre vente)">Nombre de bons
                <Input type="number" min={1} max={50} className="w-20" value={count} onChange={(e) => setCount(e.target.value)} onBlur={() => setCount(String(n))} /></label>}
              {v.kind === 'prestation' && <Toggle checked={!!design.showValue} onChange={(b) => set({ design: { ...design, showValue: b } })} label="Afficher la valeur sur le bon" />}
            </div>
            {v.kind === 'prestation' && <Field label="Prestation offerte"><Input value={v.label ?? ''} onChange={(e) => set({ label: e.target.value })} placeholder="Séance iris famille + 1 création" /></Field>}
            <div className="grid grid-cols-3 gap-3">
              <Field label={v.kind === 'prestation' ? 'Valeur (utilisable en règlement)' : 'Valeur du bon'}><MoneyInput value={v.amount_cents} onChange={(c) => !used && set({ amount_cents: c ?? 0 })} /></Field>
              {offered ? <Field label="Prix payé"><Input value="Offert (0 €)" disabled /></Field>
                : <Field label="Prix payé" hint="Vide = la valeur"><MoneyInput value={v.price_cents ?? null} placeholder={(v.amount_cents / 100).toFixed(2).replace('.', ',')} onChange={(c) => !used && set({ price_cents: c })} /></Field>}
              <Field label={offered ? 'Offert le' : 'Vendu le'}><Input type="date" value={v.sold_at} disabled={used} onChange={(e) => set({ sold_at: e.target.value })} /></Field>
            </div>
            <div className="flex flex-wrap gap-2">{(Object.keys(PAYMENT_METHODS) as PaymentMethod[]).map((k) => <Button key={k} size="sm" variant={v.method === k ? 'gold' : 'subtle'} disabled={used} onClick={() => set({ method: k, price_cents: offered ? null : v.price_cents })}>{PAYMENT_METHODS[k]}</Button>)}
              <Button size="sm" variant={offered ? 'gold' : 'subtle'} disabled={used} icon={<Gift className="size-3.5" />} title="Bon offert par vous : pas de paiement, pas de recette" onClick={() => set({ method: GIFT_OFFERED, price_cents: 0 })}>Offert (sans paiement)</Button></div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={offered ? 'Client lié (facultatif)' : 'Acheteur (offert par)'}>
                <div className="relative">
                  <Input value={v.buyer_name ?? ''} onChange={(e) => { set({ buyer_name: e.target.value, buyer_family_id: null }); setFamQ(e.target.value); }} placeholder="Nom (ou client existant)" />
                  {!!fams.data?.length && famQ && (
                    <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-ink-600 bg-ink-850 shadow-xl">{fams.data.map((x) => (
                      <button key={x.id} className="block w-full px-3 py-1.5 text-left text-[13px] hover:bg-ink-700" onClick={() => { set({ buyer_family_id: x.id, buyer_name: [x.contact_first_name, x.name].filter(Boolean).join(' '), buyer_email: x.email ?? v.buyer_email, buyer_phone: x.phone ?? v.buyer_phone }); setFamQ(''); }}>
                        {[x.contact_first_name, x.name].filter(Boolean).join(' ')}<span className="text-mist-400"> {x.email ?? ''}</span></button>))}</div>)}
                </div>
              </Field>
              <Field label="Bénéficiaire (offert à)"><Input value={v.beneficiary ?? ''} onChange={(e) => set({ beneficiary: e.target.value })} placeholder="Prénom, famille…" /></Field>
              <Field label="E-mail de l’acheteur"><Input value={v.buyer_email ?? ''} onChange={(e) => set({ buyer_email: e.target.value })} /></Field>
              <Field label="Téléphone de l’acheteur"><Input value={v.buyer_phone ?? ''} onChange={(e) => set({ buyer_phone: e.target.value })} /></Field>
            </div>
            <Field label="Message sur le bon (facultatif)"><Textarea rows={2} value={v.message ?? ''} onChange={(e) => set({ message: e.target.value })} placeholder="Joyeux Noël !" /></Field>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Valable jusqu’au" hint="Vide = sans limite"><Input type="date" value={v.expires_at ?? ''} onChange={(e) => set({ expires_at: e.target.value || null })} /></Field>
              <Field label="Univers (design et photos)"><Select value={design.universeId ?? ''} onChange={(e) => chooseUniverse(e.target.value || null)}><option value="">—</option>{unis.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>
              <Field label="Couleur (thème)"><Select value={design.theme ?? ''} onChange={(e) => set({ design: { ...design, theme: e.target.value || null } })}><option value="">{design.universeId ? 'Celle de l’univers' : 'Doré (par défaut)'}</option>{Object.entries(PRESENT_THEMES).filter(([k]) => k).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
            </div>
            <div className="rounded-xl border border-ink-700 p-3">
              <div className="mb-2 flex flex-wrap items-center gap-3"><span className="text-[13px] font-medium">Design</span>
                <Segmented value={design.layout ?? 'classique'} onChange={(l) => set({ design: { ...design, layout: l as GiftLayout } })} options={(Object.keys(GIFT_LAYOUTS) as GiftLayout[]).map((k) => ({ id: k, label: GIFT_LAYOUTS[k] }))} />
                {design.universeId && <span className="text-[11.5px] text-mist-400">Retenu pour l’univers « {unis.data?.find((u) => u.id === design.universeId)?.name} » à l’enregistrement.</span>}</div>
              {design.layout === 'noir' && (
                <div className="grid grid-cols-4 gap-2">
                  <Field label="Surtitre"><Input value={design.overline ?? ''} placeholder={tx.overline} onChange={(e) => set({ design: { ...design, overline: e.target.value || null } })} /></Field>
                  <Field label="Grand titre"><Input value={design.title ?? ''} placeholder={tx.title} onChange={(e) => set({ design: { ...design, title: e.target.value || null } })} /></Field>
                  <Field label="Italique"><Input value={design.script ?? ''} placeholder={tx.script} onChange={(e) => set({ design: { ...design, script: e.target.value || null } })} /></Field>
                  <Field label="Bandeau doré"><Input value={design.badge ?? ''} placeholder="+ 1 impression offerte" onChange={(e) => set({ design: { ...design, badge: e.target.value || null } })} /></Field>
                </div>)}
            </div>
            {n > 1 && (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-ink-700 p-3">
                <Segmented value={perCard ? 'each' : 'same'} onChange={(x) => { setPhotos(x === 'each' ? Array.from({ length: n }, () => pick(design)) : null); setPi(0); }}
                  options={[{ id: 'same', label: 'Même photo partout' }, { id: 'each', label: 'Une photo par bon' }]} />
                {perCard && <div className="flex flex-wrap gap-1.5">{Array.from({ length: n }, (_, i) => (
                  <Button key={i} size="sm" variant={i === cur ? 'gold' : 'subtle'} title={photos![i]?.mediaId ? 'Photo choisie' : 'Sans photo'} onClick={() => setPi(i)}>
                    Bon {i + 1}{photos![i]?.mediaId ? ' ✓' : ''}</Button>))}</div>}
                {perCard && <span className="text-[11.5px] text-mist-400">Choisissez la photo (et son cadrage) de chaque bon ; l’aperçu montre le bon sélectionné.</span>}
              </div>)}
            <CoverPicker className="" title={perCard ? `Photo du bon ${cur + 1}` : 'Photo du bon'} hint="Vide : la couleur du thème avec votre nom." universeId={design.universeId ?? null} value={ph.mediaId ?? null} onChange={(m) => setPh({ mediaId: m })} />
            {ph.mediaId && (
              <div className="grid grid-cols-3 gap-3 rounded-xl border border-ink-700 p-3 text-[12.5px]">
                {([['photoSize', 'Taille de la photo', 50, 200, 100, '%'], ['photoX', 'Gauche ↔ droite', -100, 100, 0, ''], ['photoY', 'Haut ↕ bas', -100, 100, 0, '']] as const).map(([k, l, min, max, def, unit]) => (
                  <label key={k} className="block">
                    <div className="mb-1 flex justify-between text-mist-300"><span>{l}</span><span className="tabular text-mist-400">{ph[k] ?? def}{unit}</span></div>
                    <input type="range" min={min} max={max} step={5} value={ph[k] ?? def} className="w-full accent-[rgb(212,175,105)]"
                      onChange={(e) => setPh({ [k]: Number(e.target.value) === def ? null : Number(e.target.value) })} />
                  </label>))}
                <div className="col-span-3 flex items-center gap-2">
                  <span className="text-mist-300">Pivoter</span>
                  <Button size="sm" variant="subtle" icon={<RotateCcw className="size-3.5" />} title="Pivoter d’un quart de tour à gauche" onClick={() => setPh({ photoRotate: ((ph.photoRotate ?? 0) + 270) % 360 || null })}>À gauche</Button>
                  <Button size="sm" variant="subtle" icon={<RotateCw className="size-3.5" />} title="Pivoter d’un quart de tour à droite" onClick={() => setPh({ photoRotate: ((ph.photoRotate ?? 0) + 90) % 360 || null })}>À droite</Button>
                  <span className="tabular text-mist-400">{ph.photoRotate ?? 0}°</span>
                </div>
                <div className="col-span-3 flex items-center justify-between text-[11.5px] text-mist-400">
                  <span>100 % : la photo remplit son cadre. Moins de 100 % : la photo entière, jamais coupée, plus petite (les curseurs la placent). Plus de 100 % : zoom (les curseurs déplacent le cadrage).</span>
                  {(ph.photoSize != null || ph.photoX != null || ph.photoY != null || ph.photoRotate != null) && <button className="text-gold-300 hover:text-gold-200" onClick={() => setPh({ photoSize: null, photoX: null, photoY: null, photoRotate: null })}>Réinitialiser</button>}
                </div>
              </div>)}
            <Field label="Notes internes (non imprimées)"><Input value={v.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} /></Field>
          </div>
          <div className="sticky top-0 self-start">
            <div className="mb-2 text-[13px] font-medium">Aperçu{perCard ? ` — bon ${cur + 1}` : ''}</div>
            {preview ? <PdfPageCanvas bytes={preview} />
              : <div className="flex aspect-[210/148] items-center justify-center rounded-lg border border-ink-700 text-[12px] text-mist-400">Aperçu…</div>}
            <div className="mt-2 text-[11.5px] text-mist-400">Format A5 paysage, prêt à imprimer. Le prix payé n’apparaît jamais sur le bon.</div>
          </div>
        </div>
      )}
    </Modal>
  );
}

function GiftSettings() {
  const s = useAsync(() => getSettings(), []);
  const [months, setMonths] = useState<string | null>(null);
  const [cond, setCond] = useState<string | null>(null);
  if (!s.data) return null;
  const m = months ?? (s.data.gift_card_months ?? '12');
  const c = cond ?? (s.data.gift_card_conditions || GIFT_CONDITIONS);
  return (
    <Card className="mt-5">
      <CardHeader title="Réglages des bons cadeaux" subtitle="Durée de validité proposée et conditions imprimées en bas du bon." />
      <div className="grid grid-cols-[200px_1fr_auto] items-end gap-4 px-5 pb-5">
        <Field label="Validité (mois, 0 = sans limite)"><Input type="number" min={0} value={m} onChange={(e) => setMonths(e.target.value)} /></Field>
        <Field label="Conditions"><Input value={c} onChange={(e) => setCond(e.target.value)} /></Field>
        <Button disabled={months == null && cond == null} onClick={() => act(async () => { await setSetting('gift_card_months', String(Math.max(0, Math.round(Number(m) || 0)))); await setSetting('gift_card_conditions', c.trim() === GIFT_CONDITIONS ? '' : c.trim()); }, 'Réglages enregistrés').then(() => { setMonths(null); setCond(null); s.reload(); })}>Enregistrer</Button>
      </div>
    </Card>
  );
}

