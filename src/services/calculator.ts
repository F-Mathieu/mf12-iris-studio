/**
 * Calculateur : produits fournisseur avec leur prix actuel (base locale) et simulations enregistrées
 * (réglage `calc_saved`, JSON). Réglages : `calc_coef` (×100), `calc_hourly_cents`, `calc_round_cents`.
 */
import { getSettings, setSetting, uid } from './base';
import { listSupplierProducts, listSuppliers } from './suppliers';
import type { CalcLine, CalcProduct, CalcSupplier } from '../lib/calc';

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
    saved: readSaved(s.calc_saved),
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

