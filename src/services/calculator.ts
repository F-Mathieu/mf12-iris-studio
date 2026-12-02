/**
 * Calculateur : produits fournisseur avec leur prix actuel (base locale) et simulations enregistrées
 * (réglage `calc_saved`, JSON). Réglages : `calc_coef` (×100), `calc_hourly_cents`, `calc_round_cents`.
 */
import { auditStmt, batch, getSettings, insertStmt, nowIso, one, sel, setSetting, uid, updateStmt } from './base';
import { setLinksStmts } from './universes';
import { formatLabel, type VariantCalc } from './suppliers';
import { setPrice } from './pricing';
import { priceForCoef, saleInfo } from '../lib/calc';
import type { Stmt } from '../lib/db/types';
import { importSupplierRows, listSupplierProducts, listSuppliers, toCalcProduct, toCalcSupplier, variantCosts } from './suppliers';
import { getPriceItems, listTemplates } from './pricing';
import { findPrice } from '../lib/pricing';
import type { CalcLine, CalcProduct, CalcSupplier } from '../lib/calc';
import { microFromSettings } from '../lib/micro';

export interface CalcSaved { id: string; name: string; lines: CalcLine[]; labourMinutes: number; otherCents: number; saleCents: number | null; savedAt: string }

export async function loadCalcData() {
  const [sps, sups, s] = await Promise.all([listSupplierProducts(), listSuppliers(), getSettings()]);
  const products: CalcProduct[] = sps.map(toCalcProduct);
  const suppliers: CalcSupplier[] = sups.map(toCalcSupplier);
  const num = (k: string, d: number) => { const n = Number(s[k]); return Number.isFinite(n) && n > 0 ? n : d; };
  return {
    products, suppliers, vatRecoverable: s.vat_recoverable === '1',
    coef: num('calc_coef', 250), hourlyCents: num('calc_hourly_cents', 0), roundCents: s.calc_round_cents === '0' ? 0 : num('calc_round_cents', 500),
    saved: readSaved(s.calc_saved), micro: microFromSettings(s),
  };
}

const readSaved = (raw: string | undefined): CalcSaved[] => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };

export async function saveCalc(c: Omit<CalcSaved, 'id' | 'savedAt'> & { id?: string }) {
  if (!c.name.trim()) throw new Error('Donnez un nom à ce calcul.');
  const list = readSaved((await getSettings()).calc_saved);
  const row: CalcSaved = { ...c, name: c.name.trim(), id: c.id ?? uid(), savedAt: new Date().toISOString() };
  const i = list.findIndex((x) => x.id === row.id);
  if (i >= 0) list[i] = row; else list.unshift(row);
  await setSetting('calc_saved', JSON.stringify(list));
  return row;
}
export async function deleteCalc(id: string) {
  const list = readSaved((await getSettings()).calc_saved).filter((x) => x.id !== id);
  await setSetting('calc_saved', JSON.stringify(list));
}
export const setCalcSetting = (k: 'calc_coef' | 'calc_hourly_cents' | 'calc_round_cents', v: number) => setSetting(k, String(v));


export interface CatalogMarginRow { variantId: string; product: string; variant: string; category: string; cost: number | null; supplier: string | null; price: number | null }
/** Catalogue variants of a price template: current price vs real supplier cost (only prices the user entered). */
export async function catalogMargins(priceListId: string): Promise<CatalogMarginRow[]> {
  const [costs, items, vs] = await Promise.all([
    variantCosts(), getPriceItems(priceListId),
    sel<{ id: string; name: string; product: string; category: string }>(
      `SELECT v.id, v.name, p.name product, p.category FROM product_variants v JOIN products p ON p.id=v.product_id
       WHERE v.archived=0 AND p.archived=0 ORDER BY p.name, v.sort, v.name`),
  ]);
  return vs.map((v) => {
    const c = costs.get(v.id);
    return { variantId: v.id, product: v.product, variant: v.name, category: v.category, cost: c?.cost ?? null, supplier: c?.supplierName || null, price: findPrice(items, 'variant', v.id) };
  }).filter((r) => r.cost != null || r.price != null);
}


export interface CalcToCatalog {
  /** Existing product, or a new one (name + category + universes). */
  productId?: string | null; productName?: string; category?: 'impression' | 'option'; universeIds?: string[];
  /** Existing variant (its composition is replaced), or a new one with this name. */
  variantId?: string | null; variantName: string;
  calc: VariantCalc;
  /** Optional: sale price written in this price template. */
  priceListId?: string | null; saleCents?: number | null;
}
/** Calculator → catalogue: the variant keeps the composition, its cost follows the supplier prices. */
export async function saveCalcToCatalog(c: CalcToCatalog): Promise<{ productId: string; variantId: string }> {
  if (!c.calc.lines.length) throw new Error('La composition est vide.');
  const vname = c.variantName.trim();
  if (!c.variantId && !vname) throw new Error('Nom de la variante obligatoire (ex. « 30 × 30 cm · 20 feuilles »).');
  const stmts: Stmt[] = [];
  const now = nowIso();
  let productId = c.productId || '';
  if (!productId) {
    const name = (c.productName ?? '').trim();
    if (!name) throw new Error('Nom du produit obligatoire.');
    const category = c.category ?? 'impression';
    productId = uid();
    const n = await one<{ n: number }>('SELECT COALESCE(max(sort),0)+1 n FROM products');
    stmts.push(insertStmt('products', { id: productId, category, name, needs_composition: 0, active: 1, archived: 0, sort: n?.n ?? 0, created_at: now }),
      ...setLinksStmts('product', productId, c.universeIds ?? []));
  } else if (!(await one('SELECT id FROM products WHERE id=?', [productId]))) throw new Error('Produit introuvable.');
  const json = JSON.stringify({ ...c.calc, lines: c.calc.lines.map(({ spId, qty, sheets, pack }) => ({ spId, qty, sheets: sheets ?? null, pack: pack ?? null })) });
  let variantId = c.variantId || '';
  if (variantId) stmts.push(updateStmt('product_variants', variantId, { calc_json: json }));
  else {
    variantId = uid();
    const cat = c.productId ? (await one<{ category: string }>('SELECT category FROM products WHERE id=?', [productId]))?.category : c.category ?? 'impression';
    const f = (await one<{ format: string | null }>('SELECT format FROM supplier_products WHERE id=?', [c.calc.lines[0].spId]))?.format;
    stmts.push(insertStmt('product_variants', { id: variantId, product_id: productId, name: vname, format: cat === 'impression' && f ? formatLabel(f) : null, calc_json: json, active: 1, archived: 0, sort: Date.now() % 1e9 }));
  }
  stmts.push(auditStmt('product_variant', variantId, 'calc_composition', { lines: c.calc.lines.length }));
  await batch(stmts);
  if (c.priceListId && c.saleCents != null) await setPrice(c.priceListId, 'variant', variantId, 0, c.saleCents);
  return { productId, variantId };
}
/** Back to the supplier price chosen on the variant (the composition is forgotten). */
export const clearVariantCalc = (variantId: string) => batch([updateStmt('product_variants', variantId, { calc_json: null }), auditStmt('product_variant', variantId, 'calc_composition_removed')]);
export const getVariantCalc = async (variantId: string) => (await one<{ calc_json: string | null }>('SELECT calc_json FROM product_variants WHERE id=?', [variantId]))?.calc_json ?? null;

export interface ImpactRow { variantId: string; product: string; variant: string; before: number; after: number; template: string; priceListId: string; price: number; coefX100: number | null; conseil: number }
/**
 * After a supplier import: catalogue variants whose cost went up, with their price in each template,
 * the coefficient now and the suggested price (target coefficient of the calculator). Only entered prices are used.
 */
export async function importImpact(before: Map<string, { cost: number }>): Promise<{ rows: ImpactRow[]; target: number }> {
  const [after, s, tpls, vs] = await Promise.all([
    variantCosts(), getSettings(), listTemplates(),
    sel<{ id: string; name: string; product: string }>('SELECT v.id, v.name, p.name product FROM product_variants v JOIN products p ON p.id=v.product_id WHERE v.archived=0 AND p.archived=0'),
  ]);
  const target = Number(s.calc_coef) > 0 ? Number(s.calc_coef) : 250;
  const round = s.calc_round_cents === '0' ? 0 : Number(s.calc_round_cents) > 0 ? Number(s.calc_round_cents) : 500;
  const up = vs.filter((v) => { const b = before.get(v.id)?.cost, a = after.get(v.id)?.cost; return b != null && a != null && a > b; });
  if (!up.length) return { rows: [], target };
  const rows: ImpactRow[] = [];
  for (const t of tpls) {
    const items = await getPriceItems(t.price_list_id);
    for (const v of up) {
      const price = findPrice(items, 'variant', v.id);
      if (price == null) continue;
      const a = after.get(v.id)!.cost;
      const m = saleInfo(price, a);
      rows.push({ variantId: v.id, product: v.product, variant: v.name, before: before.get(v.id)!.cost, after: a, template: t.name, priceListId: t.price_list_id, price,
        coefX100: m.coefficient != null ? Math.round(m.coefficient * 100) : null, conseil: priceForCoef(a, target, round) });
    }
  }
  return { rows: rows.sort((x, y) => (x.coefX100 ?? 0) - (y.coefX100 ?? 0)), target };
}

/** Supplier CSV import + summary: price changes and the catalogue sale prices to review. */
export async function importWithImpact(supplierId: string, rows: Parameters<typeof importSupplierRows>[1]) {
  const before = await variantCosts();
  const res = await importSupplierRows(supplierId, rows);
  const impact = await importImpact(before);
  return { ...res, ...impact };
}
export type ImportReport = Awaited<ReturnType<typeof importWithImpact>>;
