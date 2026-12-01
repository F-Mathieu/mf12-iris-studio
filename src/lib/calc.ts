/**
 * Calculateur : coût réel d’une composition de produits fournisseur (album + feuilles, coffret, clé USB…)
 * et prix de vente conseillé. Logique pure — les prix viennent de la base locale, jamais du code.
 */
import { margin, pctOf, supplierCost, type MarginInfo } from './money';

export interface CalcProduct {
  id: string; supplier_id: string; sku: string | null; name: string; support: string | null; format: string | null; finish: string | null;
  price_cents: number | null; price_is_ttc: number | null; vat_bp: number; discount_bp: number; unit_shipping_cents: number;
  included_sheets?: number | null; extra_sku?: string | null; pack_sku?: string | null;
}
export interface CalcSupplier { id: string; name: string; vat_bp: number; order_shipping_cents?: number | null; free_shipping_cents?: number | null }
/** sheets: total sheets wanted (albums); pack: null = automatic (a box is in the composition). */
export interface CalcLine { spId: string; qty: number; sheets?: number | null; pack?: boolean | null }
export interface CalcOptions { vatRecoverable: boolean; /** 2nd identical personalization (UV, laser, varnish, stamping) at −50 % (supplier rule). */ identicalPerso?: boolean; labourMinutes?: number; hourlyCents?: number; otherCents?: number; shippingOverride?: Record<string, number | null> }

export interface CalcLineResult {
  line: CalcLine; product: CalcProduct; priced: CalcProduct; packAvailable: boolean; packApplied: boolean;
  extraSheets: number; extraProduct: CalcProduct | null; unitHt: number; unitTtc: number; ht: number; ttc: number; missing: string | null;
  /** −50 % on the 2nd identical personalization (amount HT taken off this line). */ persoDiscountHt: number;
}
export interface CalcResult {
  lines: CalcLineResult[];
  shipping: { supplier: CalcSupplier; ht: number; ttc: number; free: boolean; goodsHt: number }[];
  goodsHt: number; goodsTtc: number; shippingHt: number; shippingTtc: number; totalHt: number; totalTtc: number;
  supplierCost: number; labour: number; other: number; cost: number; missing: string[];
}

/** Personalizations eligible for the « 2nd identical one at −50 % » rule; the key groups the same technique. */
export function persoKind(p: CalcProduct): string | null {
  if (!/^option/i.test(p.support ?? '')) return null;
  const n = p.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (n.includes('interieur')) return null;
  if (/gravure.*profonde/.test(n)) return 'laser-profonde';
  if (/gravure/.test(n)) return 'laser';
  if (/impression uv/.test(n)) return 'uv';
  if (/vernis/.test(n)) return 'vernis';
  if (/stamping incolore/.test(n)) return 'stamping-incolore';
  if (/stamping couleur/.test(n)) return 'stamping-couleur';
  return null;
}

/** « Coffret », « Coffret combo »… : with a box in the same order the supplier applies its « pack » prices. */
export const isBox = (p: CalcProduct) => /coffret/i.test(p.support ?? '') || /coffret/i.test(p.name);

function unit(p: CalcProduct, vatRecoverable: boolean) {
  if (p.price_cents == null) return null;
  const c = supplierCost({ price_cents: p.price_cents, price_is_ttc: !!p.price_is_ttc, vat_bp: p.vat_bp, discount_bp: p.discount_bp, shipping_cents: 0 }, vatRecoverable);
  return { ht: c.ht_cents + p.unit_shipping_cents, ttc: c.ttc_cents + p.unit_shipping_cents };
}

export function computeCalc(lines: CalcLine[], products: CalcProduct[], suppliers: CalcSupplier[], o: CalcOptions): CalcResult {
  const byId = new Map(products.map((p) => [p.id, p]));
  const bySku = (supplierId: string, sku: string | null | undefined) => (sku ? products.find((p) => p.supplier_id === supplierId && p.sku === sku) ?? null : null);
  const hasBox = lines.some((l) => { const p = byId.get(l.spId); return p && isBox(p) && l.qty > 0; });
  const missing: string[] = [];
  const out: CalcLineResult[] = [];
  for (const line of lines) {
    const product = byId.get(line.spId);
    if (!product || line.qty <= 0) continue;
    const packProduct = bySku(product.supplier_id, product.pack_sku);
    const packApplied = !!packProduct && (line.pack ?? hasBox);
    const priced = packApplied ? packProduct! : product;
    const extraProduct = bySku(product.supplier_id, product.extra_sku);
    const extraSheets = product.included_sheets && line.sheets ? Math.max(0, line.sheets - product.included_sheets) : 0;
    const u = unit(priced, o.vatRecoverable);
    const ue = extraSheets ? unit(extraProduct ?? priced, o.vatRecoverable) : { ht: 0, ttc: 0 };
    let miss: string | null = null;
    if (!u) miss = `${product.name} ${product.format ?? ''} : prix manquant`;
    else if (extraSheets && (!extraProduct || !ue)) miss = `${product.name} ${product.format ?? ''} : prix de la feuille supplémentaire manquant`;
    if (miss) missing.push(miss.trim());
    const unitHt = (u?.ht ?? 0) + (extraProduct && ue ? ue.ht * extraSheets : 0);
    const unitTtc = (u?.ttc ?? 0) + (extraProduct && ue ? ue.ttc * extraSheets : 0);
    out.push({ line, product, priced, packAvailable: !!packProduct, packApplied, extraSheets, extraProduct, unitHt, unitTtc, ht: unitHt * line.qty, ttc: unitTtc * line.qty, missing: miss, persoDiscountHt: 0 });
  }
  if (o.identicalPerso) {
    // same personalization twice (album + box, album + replica…): the 2nd one costs half (the cheapest of the first two)
    const groups = new Map<string, CalcLineResult[]>();
    for (const r of out) { const k = persoKind(r.product); if (k) groups.set(k, [...(groups.get(k) ?? []), r]); }
    for (const rs of groups.values()) {
      const units = rs.flatMap((r) => Array.from({ length: r.line.qty }, () => r)).sort((a, b) => b.unitHt - a.unitHt);
      const second = units[1];
      if (!second) continue;
      const dHt = Math.round(second.unitHt / 2), dTtc = Math.round(second.unitTtc / 2);
      second.persoDiscountHt += dHt; second.ht -= dHt; second.ttc -= dTtc;
    }
  }
  // shipping per supplier order: fixed amount (HT, supplier VAT), free from a goods amount (HT)
  const shipping = suppliers.filter((s) => out.some((r) => r.product.supplier_id === s.id)).map((s) => {
    const goodsHt = out.filter((r) => r.product.supplier_id === s.id).reduce((a, r) => a + r.ht, 0);
    const override = o.shippingOverride?.[s.id];
    const free = override == null && s.free_shipping_cents != null && goodsHt >= s.free_shipping_cents;
    const ht = override ?? (free ? 0 : s.order_shipping_cents ?? 0);
    return { supplier: s, goodsHt, free, ht, ttc: ht + pctOf(ht, s.vat_bp) };
  });
  const goodsHt = out.reduce((a, r) => a + r.ht, 0), goodsTtc = out.reduce((a, r) => a + r.ttc, 0);
  const shippingHt = shipping.reduce((a, s) => a + s.ht, 0), shippingTtc = shipping.reduce((a, s) => a + s.ttc, 0);
  const totalHt = goodsHt + shippingHt, totalTtc = goodsTtc + shippingTtc;
  const supplierCostCents = o.vatRecoverable ? totalHt : totalTtc;
  const labour = Math.round(((o.labourMinutes ?? 0) * (o.hourlyCents ?? 0)) / 60);
  const other = o.otherCents ?? 0;
  return { lines: out, shipping, goodsHt, goodsTtc, shippingHt, shippingTtc, totalHt, totalTtc, supplierCost: supplierCostCents, labour, other, cost: supplierCostCents + labour + other, missing };
}

/** Rounds a sale price up to the step (500 = 5 €). */
export const roundUp = (cents: number, step = 500) => (step > 0 ? Math.ceil(cents / step) * step : cents);

/** Sale price for a coefficient given ×100 (×2,5 = 250). */
export const priceForCoef = (cost: number, coefX100: number, step = 500) => roundUp(Math.round((cost * coefX100) / 100), step);
/** Sale price giving a target « taux de marque » (margin / sale price), in bp. */
export const priceForMarginRate = (cost: number, rateBp: number, step = 500) => (rateBp >= 10000 ? 0 : roundUp(Math.round((cost * 10000) / (10000 - rateBp)), step));
export const saleInfo = (sale: number, cost: number): MarginInfo => margin(sale, cost);
