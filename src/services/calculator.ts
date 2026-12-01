/**
 * Calculateur : produits fournisseur avec leur prix actuel (base locale) et simulations enregistrées
 * (réglage `calc_saved`, JSON). Réglages : `calc_coef` (×100), `calc_hourly_cents`, `calc_round_cents`.
 */
import { getSettings, sel, setSetting, uid } from './base';
import { listSupplierProducts, listSuppliers, variantCosts } from './suppliers';
import { getPriceItems } from './pricing';
import { findPrice } from '../lib/pricing';
import type { CalcLine, CalcProduct, CalcSupplier } from '../lib/calc';
import { microFromSettings } from '../lib/micro';

export interface CalcSaved { id: string; name: string; lines: CalcLine[]; labourMinutes: number; otherCents: number; saleCents: number | null; savedAt: string }

export async function loadCalcData() {
  const [sps, sups, s] = await Promise.all([listSupplierProducts(), listSuppliers(), getSettings()]);
  const products: CalcProduct[] = sps.map((p) => ({
    id: p.id, supplier_id: p.supplier_id, sku: p.sku, name: p.name, support: p.support, format: p.format, finish: p.finish,
    price_cents: p.price_cents, price_is_ttc: p.price_is_ttc, vat_bp: p.p_vat_bp ?? p.s_vat_bp, discount_bp: p.p_discount_bp ?? p.s_discount_bp,
    unit_shipping_cents: p.p_shipping_cents ?? p.s_shipping_cents ?? 0, included_sheets: p.included_sheets, extra_sku: p.extra_sku, pack_sku: p.pack_sku,
  }));
  const suppliers: CalcSupplier[] = sups.map((x) => ({ id: x.id, name: x.name, vat_bp: x.vat_bp, order_shipping_cents: x.order_shipping_cents, free_shipping_cents: x.free_shipping_cents }));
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
