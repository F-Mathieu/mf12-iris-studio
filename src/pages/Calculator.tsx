/** Calculateur : composition de produits fournisseur → coût réel → prix de vente conseillé (Commerce). */
import { useMemo, useState } from 'react';
import { BookPlus, Calculator as CalcIcon, Package, Plus, Save, Trash2, Upload } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Card, CardHeader, Empty, Field, IconButton, Input, Loading, Modal, MoneyInput, PageHeader, SearchInput, Select, Stepper, Tabs, Toggle, useAsync, useDebounced, cx } from '../components/ui';
import { computeCalc, isBox, priceForCoef, saleInfo, type CalcLine, type CalcProduct } from '../lib/calc';
import { catalogMargins, deleteCalc, loadCalcData, saveCalc, saveCalcToCatalog, setCalcSetting, type CalcSaved } from '../services/calculator';
import { listProducts, listVariants } from '../services/catalog';
import { listUniverses } from '../services/universes';
import type { VariantCalc } from '../services/suppliers';
import { listTemplates, setPrice } from '../services/pricing';
import { eur, fmtCoef, fmtRate } from '../lib/money';
import { microCharges } from '../lib/micro';
import { formatLabel } from '../services/suppliers';
import { act } from '../lib/act';

type Data = Awaited<ReturnType<typeof loadCalcData>>;
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const label = (p: CalcProduct) => [p.name, p.format && formatLabel(p.format), p.finish].filter(Boolean).join(' · ');
const priceTag = (p: CalcProduct) => (p.price_cents == null ? 'sans prix' : `${eur(p.price_cents)} ${p.price_is_ttc ? 'TTC' : 'HT'}`);

export default function Calculator() {
  const d = useAsync(loadCalcData, []);
  const [tab, setTab] = useState<'calc' | 'grid' | 'mine'>('calc');
  const [lines, setLines] = useState<CalcLine[]>([]);
  const [loaded, setLoaded] = useState<CalcSaved | null>(null);
  const nav = useNavigate();
  if (!d.data) return <Loading />;
  const add = (p: CalcProduct) => { setLines((ls) => [...ls, { spId: p.id, qty: 1, sheets: p.included_sheets ?? null, pack: null }]); setTab('calc'); };
  return (
    <>
      <PageHeader title="Calculateur" subtitle="Ce que vous coûte une composition (album, feuilles, coffret, clé USB…) et à combien la vendre — avec les tarifs de vos fournisseurs." />
      {!d.data.products.length ? (
        <Card><Empty icon={<CalcIcon className="size-5" />} title="Aucun tarif fournisseur" text="Importez la grille de votre fournisseur (Fournisseurs → Import CSV) : le calculateur utilise les prix enregistrés dans votre base."
          action={<Button icon={<Upload className="size-3.5" />} onClick={() => nav('/fournisseurs')}>Fournisseurs</Button>} /></Card>
      ) : (
        <>
          <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[{ id: 'calc', label: 'Composer', count: lines.length || undefined }, { id: 'grid', label: 'Grille rapide' }, { id: 'mine', label: 'Mes prix' }]} />
          <div className={tab === 'calc' ? '' : 'hidden'}><Composer data={d.data} lines={lines} setLines={setLines} add={add} loaded={loaded} setLoaded={setLoaded} reload={d.reload} /></div>
          {tab === 'grid' && <QuickGrid data={d.data} add={add} />}
          {tab === 'mine' && <MyPrices data={d.data} />}
        </>
      )}
    </>
  );
}

function ProductSearch({ data, onPick }: { data: Data; onPick: (p: CalcProduct) => void }) {
  const [q, setQ] = useState('');
  const [support, setSupport] = useState('');
  const dq = useDebounced(q, 150);
  const supports = useMemo(() => [...new Set(data.products.map((p) => p.support).filter(Boolean) as string[])].sort(), [data.products]);
  const hidden = useMemo(() => new Set(data.products.flatMap((p) => [p.extra_sku, p.pack_sku]).filter(Boolean)), [data.products]);
  const res = useMemo(() => {
    const words = norm(dq).split(/\s+/).filter(Boolean);
    if (!words.length && !support) return [];
    return data.products.filter((p) => (!support || p.support === support) && !(p.sku && hidden.has(p.sku))
      && words.every((w) => norm(`${p.name} ${p.format ?? ''} ${p.finish ?? ''} ${p.support ?? ''} ${p.sku ?? ''}`).includes(w))).slice(0, 60);
  }, [dq, support, data.products, hidden]);
  return (
    <Card>
      <CardHeader title="Ajouter un produit" subtitle="Tapez par exemple « classic 30x30 » ou « coffret wood »" />
      <div className="space-y-3 px-5 pb-4">
        <SearchInput value={q} onChange={setQ} placeholder="Rechercher un produit fournisseur…" />
        <div className="flex flex-wrap gap-1.5">
          {supports.map((s) => <button key={s} type="button" onClick={() => setSupport(support === s ? '' : s)}
            className={cx('rounded-full border px-2.5 py-0.5 text-[12px]', support === s ? 'border-gold-400 bg-gold-400/15 text-gold-200' : 'border-ink-600 text-mist-300 hover:border-mist-400')}>{s}</button>)}
        </div>
        {!!res.length && <div className="max-h-[320px] overflow-auto rounded-lg border border-ink-700/70">{res.map((p) => (
          <button key={p.id} type="button" onClick={() => onPick(p)} className="flex w-full items-center justify-between gap-3 border-b border-ink-700/50 px-3 py-2 text-left text-[13px] last:border-0 hover:bg-ink-800">
            <span className="min-w-0 truncate">{label(p)}{p.included_sheets ? <span className="text-mist-400"> · {p.included_sheets} feuilles</span> : null}</span>
            <span className="flex shrink-0 items-center gap-2 text-mist-400 tabular">{priceTag(p)}<Plus className="size-3.5 text-gold-300" /></span>
          </button>))}</div>}
        {(q || support) && !res.length && <div className="text-[12.5px] text-mist-400">Aucun produit trouvé.</div>}
      </div>
    </Card>
  );
}

function Composer({ data, lines, setLines, add, loaded, setLoaded, reload }: { data: Data; lines: CalcLine[]; setLines: (f: (l: CalcLine[]) => CalcLine[]) => void; add: (p: CalcProduct) => void; loaded: CalcSaved | null; setLoaded: (s: CalcSaved | null) => void; reload: () => Promise<void> }) {
  const [minutes, setMinutes] = useState(loaded?.labourMinutes ?? 0);
  const [other, setOther] = useState<number | null>(loaded?.otherCents ?? null);
  const [hourly, setHourly] = useState<number | null>(data.hourlyCents || null);
  const [coef, setCoef] = useState(String(data.coef / 100).replace('.', ','));
  const [round, setRound] = useState(data.roundCents);
  const [sale, setSale] = useState<number | null>(loaded?.saleCents ?? null);
  const [ship, setShip] = useState<Record<string, number | null>>({});
  const [name, setName] = useState(loaded?.name ?? '');
  const [perso, setPerso] = useState(true);
  const [toCat, setToCat] = useState(false);
  const r = computeCalc(lines, data.products, data.suppliers, { vatRecoverable: data.vatRecoverable, identicalPerso: perso, labourMinutes: minutes, hourlyCents: hourly ?? 0, otherCents: other ?? 0, shippingOverride: ship });
  const coefX100 = Math.round(Number(coef.replace(',', '.')) * 100) || 0;
  const conseil = coefX100 > 0 ? priceForCoef(r.cost, coefX100, round) : null;
  const shown = sale ?? conseil;
  const m = shown != null ? saleInfo(shown, r.cost) : null;
  const urssaf = shown != null ? microCharges(shown, shown, shown, data.micro).total : 0;
  const upd = (i: number, p: Partial<CalcLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const load = (s: CalcSaved) => { setLoaded(s); setLines(() => s.lines); setMinutes(s.labourMinutes); setOther(s.otherCents || null); setSale(s.saleCents); setName(s.name); };
  const reset = () => { setLoaded(null); setLines(() => []); setMinutes(0); setOther(null); setSale(null); setName(''); setShip({}); };
  const idx = new Map(lines.map((l, i) => [l, i]));
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_360px] items-start gap-5">
      <div className="min-w-0 space-y-5">
        <ProductSearch data={data} onPick={add} />
        <Card>
          <CardHeader title="Composition" subtitle={loaded ? `Calcul « ${loaded.name} »` : 'Les prix « pack » s’appliquent automatiquement quand un coffret est dans la composition.'}
            actions={lines.length ? <><Toggle checked={perso} onChange={setPerso} label="2e personnalisation identique −50 %" /><Button size="sm" variant="ghost" onClick={reset}>Vider</Button></> : null} />
          {!r.lines.length ? <div className="px-5 pb-5 text-[13px] text-mist-400">Ajoutez des produits avec la recherche ci-dessus.</div> : (
            <div className="divide-y divide-ink-700/50">
              {r.lines.map((x) => { const i = idx.get(x.line)!; return (
                <div key={i} className="flex items-center gap-4 px-5 py-3 text-[13px]">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{label(x.product)}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] text-mist-400">
                      <span>{x.product.support}</span>
                      <span className="tabular">{eur(x.unitHt)} HT / unité</span>
                      {x.extraSheets > 0 && <span>dont {x.extraSheets} feuille(s) sup.{x.extraProduct?.price_cents != null && ` à ${eur(x.extraProduct.price_cents)} ${x.extraProduct.price_is_ttc ? 'TTC' : 'HT'}`}</span>}
                      {x.packAvailable && <button type="button" onClick={() => upd(i, { pack: !x.packApplied })} title="Prix pack : album commandé avec un coffret">
                        <Badge tone={x.packApplied ? 'gold' : 'neutral'}>{x.packApplied ? 'Prix pack' : 'Prix normal'}</Badge></button>}
                      {x.persoDiscountHt > 0 && <Badge tone="green">2e personnalisation identique −50 % : −{eur(x.persoDiscountHt)} HT</Badge>}
                      {x.missing && <Badge tone="red">{x.missing}</Badge>}
                    </div>
                  </div>
                  {!!x.product.included_sheets && <div className="flex items-center gap-2"><Stepper value={x.line.sheets ?? x.product.included_sheets} min={x.product.included_sheets} max={100} onChange={(v) => upd(i, { sheets: v })} /><span className="text-[11.5px] leading-tight text-mist-400">feuilles<br />({x.product.included_sheets} incl.)</span></div>}
                  <div className="flex items-center gap-2"><Stepper value={x.line.qty} onChange={(v) => upd(i, { qty: v })} /><span className="text-[11.5px] text-mist-400">qté</span></div>
                  <div className="w-24 text-right tabular">{eur(x.ht)}<div className="text-[11.5px] text-mist-400">HT</div></div>
                  <IconButton title="Retirer" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 className="size-4" /></IconButton>
                </div>); })}
              {r.shipping.map((s) => (
                <div key={s.supplier.id} className="flex items-center gap-4 px-5 py-3 text-[13px]">
                  <Package className="size-4 text-mist-400" />
                  <div className="flex-1">Frais de port {s.supplier.name}
                    <div className="text-[12px] text-mist-400">{s.free ? `Offerts (commande ≥ ${eur(s.supplier.free_shipping_cents)} HT)` : s.supplier.order_shipping_cents == null ? 'Non renseignés (Fournisseurs → Modifier)' : `Commande ${eur(s.goodsHt)} HT${s.supplier.free_shipping_cents != null ? ` · offerts dès ${eur(s.supplier.free_shipping_cents)}` : ''}`}</div>
                  </div>
                  <MoneyInput className="w-28" value={ship[s.supplier.id] ?? s.ht} onChange={(v) => setShip({ ...ship, [s.supplier.id]: v })} />
                  <span className="w-6 text-[11.5px] text-mist-400">HT</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <div className="sticky top-4 space-y-5">
        <Card>
          <CardHeader title="Coût de revient" subtitle={data.vatRecoverable ? 'TVA récupérable : coût = HT' : 'Franchise de TVA : votre coût = TTC payé'} />
          <div className="space-y-1.5 px-5 pb-4 text-[13px]">
            <Row k="Produits HT" v={eur(r.goodsHt)} />
            <Row k="Frais de port HT" v={eur(r.shippingHt)} />
            <Row k="TVA fournisseur" v={eur(r.totalTtc - r.totalHt)} muted={data.vatRecoverable} />
            <Row k="Total fournisseur TTC" v={eur(r.totalTtc)} strong />
            <div className="grid grid-cols-2 gap-3 pt-2">
              <Field label="Temps (minutes)"><Input type="number" min={0} value={minutes || ''} placeholder="0" onChange={(e) => setMinutes(Math.max(0, Number(e.target.value) || 0))} /></Field>
              <Field label="Taux horaire"><MoneyInput value={hourly} onChange={(v) => { setHourly(v); void setCalcSetting('calc_hourly_cents', v ?? 0); }} /></Field>
            </div>
            <Field label="Autres frais (impression, emballage…)"><MoneyInput value={other} onChange={setOther} /></Field>
            {r.labour > 0 && <Row k="Temps de travail" v={eur(r.labour)} />}
            <div className="mt-2 flex items-baseline justify-between border-t border-ink-700/70 pt-3"><span className="text-mist-300">Coût de revient</span><span className="font-display text-[26px] text-gold-300 tabular">{eur(r.cost)}</span></div>
            {!!r.missing.length && <div className="text-[12px] text-red-300">Prix manquant : le coût est incomplet (aucun prix n’est inventé).</div>}
          </div>
        </Card>
        <Card>
          <CardHeader title="Prix de vente" />
          <div className="space-y-3 px-5 pb-4 text-[13px]">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Coefficient"><Input value={coef} onChange={(e) => setCoef(e.target.value)} onBlur={() => coefX100 > 0 && setCalcSetting('calc_coef', coefX100)} /></Field>
              <Field label="Arrondi"><Select value={String(round)} onChange={(e) => { setRound(Number(e.target.value)); void setCalcSetting('calc_round_cents', Number(e.target.value)); }}>
                <option value="0">Aucun</option><option value="100">à 1 €</option><option value="500">à 5 €</option><option value="1000">à 10 €</option></Select></Field>
            </div>
            <div className="flex flex-wrap gap-1.5">{[200, 250, 300, 350, 400].map((c) => (
              <button key={c} type="button" onClick={() => { setCoef(String(c / 100).replace('.', ',')); setSale(null); }}
                className={cx('rounded-lg border px-2.5 py-1 text-[12px] tabular', coefX100 === c && sale == null ? 'border-gold-400 text-gold-200' : 'border-ink-600 text-mist-300 hover:border-mist-400')}>
                ×{String(c / 100).replace('.', ',')} · {eur(priceForCoef(r.cost, c, round))}</button>))}</div>
            <Field label="Votre prix de vente" hint={sale == null ? 'Prix conseillé (coefficient) — saisissez le vôtre pour voir la marge' : <button type="button" className="text-gold-300" onClick={() => setSale(null)}>Revenir au prix conseillé</button>}>
              <MoneyInput value={shown} onChange={setSale} /></Field>
            {m && shown != null && <div className="grid grid-cols-3 gap-2 rounded-lg bg-ink-800/70 p-3 text-center">
              <div><div className="text-[11px] text-mist-400">Il vous reste</div><div className={cx('font-medium tabular', m.margin_cents < 0 && 'text-red-300')}>{eur(m.margin_cents)}</div></div>
              <div><div className="text-[11px] text-mist-400">Taux de marque</div><div className="tabular">{fmtRate(m.margin_rate)}</div></div>
              <div><div className="text-[11px] text-mist-400">Coefficient</div><div className="tabular">{fmtCoef(m.coefficient)}</div></div>
            </div>}
            {m && shown != null && <div className="space-y-1 rounded-lg border border-ink-700/70 p-3">
              <Row k={`Cotisations URSSAF${data.micro.vl ? ' + impôt (VL)' : ''}`} v={`− ${eur(urssaf)}`} />
              <div className="flex items-baseline justify-between"><span className="text-mist-300">Il vous reste vraiment</span><span className={cx('font-display text-[22px] tabular', m.margin_cents - urssaf < 0 ? 'text-red-300' : 'text-emerald-300')}>{eur(m.margin_cents - urssaf)}</span></div>
              <div className="text-[11.5px] text-mist-400">Taux URSSAF de Paramètres (micro-entreprise), calculé sur le prix de vente.</div>
            </div>}
            <Button className="w-full" variant="subtle" icon={<BookPlus className="size-3.5" />} disabled={!r.lines.length || !!r.missing.length} onClick={() => setToCat(true)}
              title={r.missing.length ? 'Un prix fournisseur manque : le coût serait incomplet' : undefined}>Ajouter au catalogue…</Button>
            {toCat && <ToCatalogDialog data={data} lines={r.lines} sale={shown} cost={r.cost} defaultName={name}
              calc={{ lines, labourMinutes: minutes, otherCents: other ?? 0, identicalPerso: perso, shipping: Object.keys(ship).length ? ship : undefined, name: name.trim() || undefined }} onClose={() => setToCat(false)} />}
          </div>
        </Card>
        <Card>
          <CardHeader title="Calculs enregistrés" />
          <div className="space-y-2 px-5 pb-4 text-[13px]">
            <div className="flex gap-2"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex. Album mariage 30×30 + coffret" />
              <Button icon={<Save className="size-3.5" />} disabled={!lines.length || !name.trim()} onClick={() => act(() => saveCalc({ id: loaded && loaded.name === name.trim() ? loaded.id : undefined, name, lines, labourMinutes: minutes, otherCents: other ?? 0, saleCents: sale }), 'Calcul enregistré').then(async (s) => { if (s) { setLoaded(s); await reload(); } })}>Enregistrer</Button></div>
            {data.saved.map((s) => (
              <div key={s.id} className={cx('flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-ink-800', loaded?.id === s.id && 'bg-ink-800')}>
                <button type="button" className="min-w-0 flex-1 truncate text-left" onClick={() => load(s)}>{s.name}<span className="text-mist-400"> · {s.lines.length} produit(s){s.saleCents != null ? ` · vendu ${eur(s.saleCents)}` : ''}</span></button>
                <IconButton title="Supprimer" onClick={() => act(() => deleteCalc(s.id)).then(() => { if (loaded?.id === s.id) setLoaded(null); return reload(); })}><Trash2 className="size-3.5" /></IconButton>
              </div>))}
            {!data.saved.length && <div className="text-[12px] text-mist-400">Enregistrez vos compositions types (ex. « Album 30×30 + coffret + clé USB ») pour les retrouver en un clic.</div>}
          </div>
        </Card>
      </div>
    </div>
  );
}

/** Calculator → catalogue: product (new or existing) + variant keeping the composition; optional sale price in a template. */
function ToCatalogDialog({ data, lines, calc, sale, cost, defaultName, onClose }: { data: Data; lines: ReturnType<typeof computeCalc>['lines']; calc: VariantCalc; sale: number | null; cost: number; defaultName: string; onClose: () => void }) {
  const opts = useAsync(async () => {
    const [ps, vs, us, ts] = await Promise.all([listProducts(), listVariants(), listUniverses(), listTemplates()]);
    return { products: ps.filter((p) => p.category !== 'numerique'), variants: vs, universes: us, templates: ts };
  }, []);
  const main = [...lines].sort((a, b) => b.ht - a.ht)[0]?.product;
  const sheets = lines.find((l) => l.product.included_sheets)?.line.sheets;
  const [productId, setProductId] = useState('');
  const [productName, setProductName] = useState(defaultName || main?.support || main?.name || '');
  const [category, setCategory] = useState<'impression' | 'option'>('impression');
  const [universeId, setUniverseId] = useState('');
  const [variantId, setVariantId] = useState('');
  const [variantName, setVariantName] = useState([main?.format && formatLabel(main.format), sheets && `${sheets} feuilles`].filter(Boolean).join(' · ') + (lines.some((l) => isBox(l.product) && l.product !== main) ? ' + coffret' : ''));
  const [tplId, setTplId] = useState<string>('');
  const [price, setPriceV] = useState<number | null>(sale);
  if (!opts.data) return null;
  const pvs = opts.data.variants.filter((v) => v.product_id === productId);
  const tpl = opts.data.templates.find((t) => t.id === tplId);
  const save = () => act(() => saveCalcToCatalog({
    productId: productId || null, productName, category, universeIds: universeId ? [universeId] : [],
    variantId: variantId || null, variantName, calc, priceListId: tpl?.price_list_id ?? null, saleCents: tpl ? price : null,
  }), variantId ? 'Composition mise à jour dans le catalogue' : 'Produit ajouté au catalogue').then((x) => { if (x) onClose(); });
  return (
    <Modal open onClose={onClose} title="Ajouter au catalogue" footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="gold" onClick={save}>{variantId ? 'Mettre à jour' : 'Ajouter'}</Button></>}>
      <div className="space-y-4 text-[13px]">
        <div className="rounded-lg bg-ink-800 px-3 py-2 text-[12px] text-mist-300">La composition reste liée au produit : son <b>coût réel</b> ({eur(cost)} aujourd’hui) est recalculé avec les prix fournisseur à jour (marges, « Mes prix », commandes fournisseur).</div>
        <Field label="Produit du catalogue"><Select value={productId} onChange={(e) => { setProductId(e.target.value); setVariantId(''); }}>
          <option value="">Nouveau produit</option>
          {opts.data.products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
        {!productId && <div className="grid grid-cols-2 gap-3">
          <Field label="Nom du produit" className="col-span-2"><Input value={productName} onChange={(e) => setProductName(e.target.value)} placeholder="Ex. Album mariage" /></Field>
          <Field label="Rubrique"><Select value={category} onChange={(e) => setCategory(e.target.value as typeof category)}><option value="impression">Impressions</option><option value="option">Options</option></Select></Field>
          <Field label="Univers"><Select value={universeId} onChange={(e) => setUniverseId(e.target.value)}><option value="">Commun (tous)</option>{opts.data.universes.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>
        </div>}
        {productId && <Field label="Variante"><Select value={variantId} onChange={(e) => setVariantId(e.target.value)}>
          <option value="">Nouvelle variante</option>{pvs.map((v) => <option key={v.id} value={v.id}>{v.name} (remplacer son coût par cette composition)</option>)}</Select></Field>}
        {!variantId && <Field label="Nom de la variante" hint="Ce que verra le client (ex. « 30 × 30 cm · 20 feuilles + coffret »)."><Input value={variantName} onChange={(e) => setVariantName(e.target.value)} /></Field>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Prix de vente dans le template"><Select value={tplId} onChange={(e) => setTplId(e.target.value)}><option value="">Ne pas fixer de prix maintenant</option>{opts.data.templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
          {tpl && <Field label="Prix"><MoneyInput value={price} onChange={setPriceV} /></Field>}
        </div>
        <div className="text-[11.5px] text-mist-400">{data.vatRecoverable ? '' : 'Franchise de TVA : coût = TTC payé. '}Les séances déjà créées gardent leur grille de prix.</div>
      </div>
    </Modal>
  );
}

const Row = ({ k, v, strong, muted }: { k: string; v: string; strong?: boolean; muted?: boolean }) => (
  <div className={cx('flex justify-between tabular', strong && 'font-medium', muted && 'text-mist-500')}><span className={strong ? '' : 'text-mist-300'}>{k}</span><span>{v}</span></div>
);

/** One product name → all its formats with cost and suggested price (the « 2 seconds » view). */
function QuickGrid({ data, add }: { data: Data; add: (p: CalcProduct) => void }) {
  const [q, setQ] = useState('');
  const hidden = useMemo(() => new Set(data.products.flatMap((p) => [p.extra_sku, p.pack_sku]).filter(Boolean)), [data.products]);
  const names = useMemo(() => [...new Set(data.products.filter((p) => !(p.sku && hidden.has(p.sku))).map((p) => p.name))].sort((a, b) => a.localeCompare(b, 'fr')), [data.products, hidden]);
  const [name, setName] = useState('');
  const [withBox, setWithBox] = useState(false);
  const shownNames = names.filter((n) => norm(n).includes(norm(q)));
  const current = name || shownNames[0] || '';
  const rows = data.products.filter((p) => p.name === current && !(p.sku && hidden.has(p.sku)));
  const box = data.products.find((p) => isBox(p));
  return (
    <div className="grid grid-cols-[280px_minmax(0,1fr)] items-start gap-5">
      <Card>
        <div className="space-y-2 p-4">
          <SearchInput value={q} onChange={setQ} placeholder="Gamme, coffret…" />
          <div className="max-h-[60vh] overflow-auto">{shownNames.map((n) => (
            <button key={n} type="button" title={n} onClick={() => setName(n)} className={cx('block w-full truncate rounded-lg px-2.5 py-1.5 text-left text-[13px]', n === current ? 'bg-gold-400/15 text-gold-200' : 'hover:bg-ink-800')}>{n}</button>))}</div>
        </div>
      </Card>
      <Card>
        <CardHeader title={current || '—'} subtitle={`Coût de revient d’une unité (hors frais de port) et prix à ×${String(data.coef / 100).replace('.', ',')} — coefficient réglable dans « Composer »`}
          actions={rows.some((p) => p.pack_sku) && box ? <Toggle checked={withBox} onChange={setWithBox} label="Prix pack (avec coffret)" /> : null} />
        <table className="w-full text-[13px]">
          <thead><tr className="border-b border-ink-700/70 text-left text-[11.5px] text-mist-400">
            <th className="px-5 py-2 font-normal">Format</th><th className="px-3 font-normal">Finition</th><th className="px-3 text-right font-normal">Inclus</th><th className="px-3 text-right font-normal">Feuille sup.</th>
            <th className="px-3 text-right font-normal">Coût réel</th><th className="px-3 text-right font-normal">Prix conseillé</th><th /></tr></thead>
          <tbody>{rows.map((p) => {
            const lines: CalcLine[] = [{ spId: p.id, qty: 1, sheets: p.included_sheets ?? null, pack: withBox }];
            const r = computeCalc(lines, data.products, data.suppliers, { vatRecoverable: data.vatRecoverable, shippingOverride: Object.fromEntries(data.suppliers.map((s) => [s.id, 0])) });
            const one = computeCalc([{ spId: p.id, qty: 1, sheets: (p.included_sheets ?? 0) + 1, pack: withBox }], data.products, data.suppliers, { vatRecoverable: data.vatRecoverable, shippingOverride: Object.fromEntries(data.suppliers.map((s) => [s.id, 0])) });
            return (
              <tr key={p.id} className="border-b border-ink-700/40 last:border-0">
                <td className="px-5 py-2">{p.format ? formatLabel(p.format) : '—'}</td>
                <td className="px-3 text-mist-300">{p.finish ?? ''}</td>
                <td className="px-3 text-right text-mist-300">{p.included_sheets ? `${p.included_sheets} f.` : ''}</td>
                <td className="px-3 text-right text-mist-300 tabular">{p.included_sheets && p.extra_sku ? eur(one.cost - r.cost) : ''}</td>
                <td className="px-3 text-right tabular">{r.missing.length ? <span className="text-red-300">prix manquant</span> : eur(r.cost)}{r.lines[0]?.packApplied && <span className="text-[11px] text-gold-300"> pack</span>}</td>
                <td className="px-3 text-right font-medium text-gold-200 tabular">{r.missing.length ? '' : eur(priceForCoef(r.cost, data.coef, data.roundCents))}</td>
                <td className="px-3 text-right"><IconButton title="Ajouter au calcul" onClick={() => add(p)}><Plus className="size-4" /></IconButton></td>
              </tr>);
          })}</tbody>
        </table>
      </Card>
    </div>
  );
}

/** Catalogue prices of a template vs real supplier cost: where the margin is too low, and the suggested price. */
function MyPrices({ data }: { data: Data }) {
  const tpls = useAsync(() => listTemplates(), []);
  const [tid, setTid] = useState('');
  const [filter, setFilter] = useState<'low' | 'all' | 'noprice'>('low');
  const tpl = tpls.data?.find((t) => t.id === tid) ?? tpls.data?.[0];
  const rows = useAsync(async () => (tpl ? catalogMargins(tpl.price_list_id) : []), [tpl?.price_list_id]);
  if (!tpls.data || !rows.data) return <Loading />;
  if (!tpl) return <Card><Empty title="Aucun template tarifaire" /></Card>;
  const target = data.coef;
  const calc = rows.data.map((r) => {
    const m = r.cost != null && r.price != null ? saleInfo(r.price, r.cost) : null;
    const urssaf = r.price != null ? microCharges(r.price, r.price, r.price, data.micro).total : 0;
    const coefX100 = m?.coefficient != null ? Math.round(m.coefficient * 100) : null;
    return { ...r, m, net: m ? m.margin_cents - urssaf : null, low: coefX100 != null && coefX100 < target, conseil: r.cost != null ? priceForCoef(r.cost, target, data.roundCents) : null };
  });
  const shown = calc.filter((r) => (filter === 'low' ? r.low || (r.net != null && r.net < 0) : filter === 'noprice' ? r.price == null || r.cost == null : true))
    .sort((a, b) => (a.m?.coefficient ?? 99) - (b.m?.coefficient ?? 99));
  const nLow = calc.filter((r) => r.low).length;
  return (
    <Card>
      <CardHeader title="Mes prix face à mes coûts" subtitle={`Prix du template comparés au coût fournisseur réel · objectif ×${String(target / 100).replace('.', ',')} (réglable dans « Composer ») · ${nLow} prix sous l’objectif`}
        actions={<><Select value={tpl.id} onChange={(e) => setTid(e.target.value)}>{tpls.data.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
          <Select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}><option value="low">Marge trop faible</option><option value="all">Tous</option><option value="noprice">Prix ou coût manquant</option></Select></>} />
      {!shown.length ? <div className="px-5 pb-5 text-[13px] text-mist-400">{filter === 'low' ? 'Aucun prix sous l’objectif : tout va bien.' : 'Rien à afficher.'}</div> : (
        <table className="w-full text-[13px]">
          <thead><tr className="border-b border-ink-700/70 text-left text-[11.5px] text-mist-400">
            <th className="px-5 py-2 font-normal">Produit</th><th className="px-3 text-right font-normal">Coût réel</th><th className="px-3 text-right font-normal">Mon prix</th>
            <th className="px-3 text-right font-normal">Coef.</th><th className="px-3 text-right font-normal">Il me reste après URSSAF</th><th className="px-3 text-right font-normal">Prix conseillé</th><th /></tr></thead>
          <tbody>{shown.map((r) => (
            <tr key={r.variantId} className="border-b border-ink-700/40 last:border-0">
              <td className="px-5 py-2">{r.product} <span className="text-mist-400">· {r.variant}</span>{r.supplier && <div className="text-[11.5px] text-mist-500">{r.supplier}</div>}</td>
              <td className="px-3 text-right tabular">{r.cost != null ? eur(r.cost) : <span className="text-mist-500">inconnu</span>}</td>
              <td className="px-3 text-right tabular">{r.price != null ? eur(r.price) : <span className="text-mist-500">pas de prix</span>}</td>
              <td className={cx('px-3 text-right tabular', r.low && 'text-amber-300')}>{fmtCoef(r.m?.coefficient ?? null)}</td>
              <td className={cx('px-3 text-right tabular', r.net != null && r.net < 0 && 'text-red-300')}>{r.net != null ? eur(r.net) : ''}</td>
              <td className="px-3 text-right font-medium text-gold-200 tabular">{r.conseil != null ? eur(r.conseil) : ''}</td>
              <td className="px-3 text-right">{r.conseil != null && r.conseil !== r.price && <Button size="sm" variant="ghost" onClick={() => act(() => setPrice(tpl.price_list_id, 'variant', r.variantId, 0, r.conseil), `Prix de « ${r.product} · ${r.variant} » mis à ${eur(r.conseil)} dans ${tpl.name}`).then(rows.reload)}>Appliquer</Button>}</td>
            </tr>))}</tbody>
        </table>
      )}
      <div className="px-5 py-3 text-[11.5px] text-mist-400">« Appliquer » remplace le prix dans ce template uniquement ; les séances déjà créées gardent leur copie de la grille.</div>
    </Card>
  );
}
