import { beforeEach, describe, expect, it } from 'vitest';
import { createNodeDb } from '../lib/db/node';
import { setDb } from '../lib/db';
import { migrate } from '../lib/db/migrations';
import { seedIfEmpty } from '../services/seed';
import { applyDataUpgrades, applyOnelab2026 } from '../services/onelab';
import { variantCosts } from '../services/suppliers';
import { sel, one, run } from '../services/base';
import { createSession, duplicateSession, getSession, updateSession, deleteSession, applyTemplateToSession, listSessions } from '../services/sessions';
import { parseRegistrationCsv, registrationTemplate, REGISTRATION_COLUMNS, toCsv } from '../lib/csv';
import { applyImport, listRegistrations, planImport } from '../services/registrations';
import { listTemplates, setPrice, createTemplate, savePromotion } from '../services/pricing';
import { listProducts, listStyles, listVariants } from '../services/catalog';
import { addPayment, cancelOrder, emptyCart, getOrderDetail, loadCart, saveCart, duplicateOrder, type Cart } from '../services/orders';
import { uid } from '../lib/ids';
import { paymentStatus } from '../lib/pricing';

const csv = (rows: string[][]) => toCsv(REGISTRATION_COLUMNS, rows);

beforeEach(async () => {
  const d = createNodeDb();
  setDb(d);
  await migrate(d);
  await seedIfEmpty();
  await applyDataUpgrades();
});

/** Text of a PDF (documents with embedded fonts are not readable as raw bytes). */
async function pdfText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const out: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) out.push(((await (await doc.getPage(n)).getTextContent()).items as { str?: string }[]).map((x) => x.str ?? '').join(' '));
  return out.join('\n');
}

describe('migrations & seed', () => {
  it('seeds once, without prices nor clients', async () => {
    expect(await seedIfEmpty()).toBe(false);
    expect((await listStyles()).map((s) => s.name)).toEqual(['Iris naturel', 'Collection', 'Fusion', 'Anneau', 'Explosion']);
    expect((await sel('SELECT * FROM price_list_items')).length).toBe(0);
    expect((await sel('SELECT * FROM families')).length).toBe(0);
    expect((await sel('SELECT * FROM suppliers')).length).toBe(2);
    const prints = (await listProducts()).filter((p) => p.category === 'impression').map((p) => p.name);
    expect(prints).toEqual(['Acrylique 3 mm', 'Acrylique 5 mm', 'Alu Dibond', 'HD Metal Print', 'Tirage photo petit format', 'Tirage photo grand format']);
  });

  it('migration 2 restricts supports on an existing database (history kept)', async () => {
    const { createNodeDb } = await import('../lib/db/node');
    const { MIGRATIONS } = await import('../lib/db/migrations');
    const d = createNodeDb();
    setDb(d);
    await d.batch([{ sql: MIGRATIONS[0] }, { sql: 'PRAGMA user_version = 1;' }]);
    const now = new Date().toISOString();
    await d.batch([
      { sql: "INSERT INTO settings VALUES ('seeded','1')" },
      ...['Tirage photo premium', 'Papier Fine Art', 'Dibond aluminium', 'Acrylique', 'Caisse américaine'].map((n, i) => ({ sql: "INSERT INTO products (id, category, name, created_at) VALUES (?, 'impression', ?, ?)", params: ['p' + i, n, now] })),
    ]);
    await migrate(d);
    const active = (await listProducts()).filter((p) => p.category === 'impression').map((p) => p.name).sort();
    expect(active).toEqual(['Acrylique', 'Alu Dibond', 'HD Metal Print 5 mm']);
    expect((await listProducts(true)).filter((p) => p.archived).length).toBe(3);
    const hd = (await listProducts()).find((p) => p.name === 'HD Metal Print 5 mm')!;
    expect((await listVariants()).filter((v) => v.product_id === hd.id).length).toBe(4);
    await migrate(d); // idempotent
    expect((await listProducts()).filter((p) => p.name === 'HD Metal Print 5 mm').length).toBe(1);
    // Onelab upgrade on this existing base: renames, keeps ids, adds the 12 formats
    const acrId = (await listProducts()).find((p) => p.name === 'Acrylique')!.id;
    expect(await applyOnelab2026()).toBe(true);
    expect(await applyOnelab2026()).toBe(false);
    const after = (await listProducts()).filter((p) => p.category === 'impression');
    expect(after.map((p) => p.name)).toEqual(['Acrylique 3 mm', 'Acrylique 5 mm', 'Alu Dibond', 'HD Metal Print']);
    expect(after[0].id).toBe(acrId);
    expect((await listVariants()).filter((v) => v.product_id === hd.id).length).toBe(12);
  });

  it('print supports and frames: structure only, no purchase price in the code', async () => {
    const products = await listProducts();
    expect(products.filter((p) => p.category === 'impression').map((p) => p.name)).toEqual(['Acrylique 3 mm', 'Acrylique 5 mm', 'Alu Dibond', 'HD Metal Print', 'Tirage photo petit format', 'Tirage photo grand format']);
    const cadre = products.find((p) => p.name === 'Cadre gamme 6')!;
    expect(cadre).toMatchObject({ category: 'option', needs_composition: 1 });
    const variants = await listVariants();
    expect(variants.filter((v) => v.product_id === cadre.id)).toHaveLength(12);
    expect(variants.filter((v) => products.find((p) => p.id === v.product_id)?.category === 'impression')).toHaveLength(48 + 12 + 15);
    expect((await sel('SELECT * FROM supplier_prices')).length).toBe(0);
    expect((await sel('SELECT * FROM price_list_items')).length).toBe(0);
  });

  it('purchase price entered HT → real cost TTC (franchise); coefficient applied to every format', async () => {
    const { saveSupplierProduct, addSupplierPrice } = await import('../services/suppliers');
    const { setPricesFromCoef, parseCoefInput, getPriceItems, listTemplates } = await import('../services/pricing');
    const sup = (await sel<{ id: string }>("SELECT id FROM suppliers WHERE name='Onelab Pro'"))[0].id;
    const cadre = (await listProducts()).find((p) => p.name === 'Cadre gamme 6')!;
    const vs = (await listVariants()).filter((v) => v.product_id === cadre.id);
    for (const v of vs) {
      const sp = await saveSupplierProduct({ supplier_id: sup, name: 'Cadre test', format: v.name, variant_id: v.id });
      await addSupplierPrice(sp, { price_cents: 10000, price_is_ttc: false, vat_bp: 2000 }); // fictitious 100 € HT
    }
    const costs = await variantCosts();
    expect(costs.get(vs[0].id)?.cost).toBe(12000); // 100 € HT + 20 % = 120 € real cost
    expect(parseCoefInput('+7 %')).toBeCloseTo(1.07);
    expect(parseCoefInput('1,07')).toBeCloseTo(1.07);
    expect(parseCoefInput('abc')).toBeNull();
    const [tpl] = await listTemplates();
    expect(await setPricesFromCoef(tpl.price_list_id, vs.map((v) => ({ variantId: v.id, cost: costs.get(v.id)!.cost })), 1.07)).toBe(12);
    expect((await getPriceItems(tpl.price_list_id)).find((i) => i.ref_id === vs[0].id)).toMatchObject({ price_cents: 12840, pricing_mode: 'coef' });
  });

  it('supplier CSV import: re-import adds a price, never duplicates; empty TTC column is rejected', async () => {
    const { parseSupplierCsv, importSupplierRows, listSupplierProducts } = await import('../services/suppliers');
    const sup = (await sel<{ id: string }>("SELECT id FROM suppliers WHERE name='Onelab Pro'"))[0].id;
    const csv = (p: string) => `Produit;Référence;Support;Format;Finition;Prix;Prix TTC (oui/non);TVA %;Remise %;Livraison;Date\r\nCadre test;;Cadre;40x40 cm;;${p};non;20;;;09/11/2026\r\n`;
    await importSupplierRows(sup, parseSupplierCsv(csv('50,00')).rows);
    await importSupplierRows(sup, parseSupplierCsv(csv('55,00')).rows);
    const sps = (await listSupplierProducts(sup)).filter((x) => x.name === 'Cadre test');
    expect(sps).toHaveLength(1);
    expect(sps[0].price_cents).toBe(5500);
    expect(parseSupplierCsv('Produit;Prix;Prix TTC (oui/non)\r\nX;10;\r\n').rows[0].errors.join()).toContain('oui ou non');
  });

  it('calculator: album sheets, automatic pack price with a box, free shipping threshold, franchise = TTC, saved calculations', async () => {
    const { parseSupplierCsv, importSupplierRows, saveSupplier } = await import('../services/suppliers');
    const { loadCalcData, saveCalc, deleteCalc } = await import('../services/calculator');
    const { computeCalc, priceForCoef, priceForMarginRate } = await import('../lib/calc');
    const sup = await saveSupplier({ name: 'Albumier test', vat_bp: 2000, discount_bp: 0, shipping_cents: 0, currency: 'EUR', order_shipping_cents: 1000, free_shipping_cents: 20000 });
    // invented test prices (real supplier prices never go into the repository)
    const head = 'Produit;Référence;Support;Format;Finition;Prix;Prix TTC (oui/non);TVA %;Remise %;Livraison;Date;Feuilles incluses;Réf. feuille extra;Réf. prix pack';
    const rows = ['Album Test;A30;Album;30x30;Lustre;100,00;non;20;;;;12;F30;A30P', 'Album Test;A30P;Album;30x30 Pack;Lustre;80,00;non;20;;;;12;F30;', 'Feuille extra Test;F30;Feuille extra;30x30;Lustre;5,00;non;20;;;;;;', 'Coffret Test;C30;Coffret;30x30;;50,00;non;20;;;;;;'];
    const parsed = parseSupplierCsv([head, ...rows].join('\r\n'));
    expect(parsed.rows[0]).toMatchObject({ included_sheets: 12, extra_sku: 'F30', pack_sku: 'A30P' });
    await importSupplierRows(sup, parsed.rows);
    const d = await loadCalcData();
    const p = (sku: string) => d.products.find((x) => x.sku === sku)!;
    expect(p('A30')).toMatchObject({ included_sheets: 12, extra_sku: 'F30', pack_sku: 'A30P' });
    const opts = { vatRecoverable: false };
    // album alone, 15 sheets: 100 + 3×5 = 115 HT → 138 TTC, + 10 € HT shipping (12 TTC) under the 200 € threshold
    const a = computeCalc([{ spId: p('A30').id, qty: 1, sheets: 15 }], d.products, d.suppliers, opts);
    expect(a.lines[0]).toMatchObject({ extraSheets: 3, packApplied: false, ht: 11500 });
    expect([a.goodsTtc, a.shippingHt, a.cost]).toEqual([13800, 1000, 15000]);
    // with a box: pack price 80 + 15 + box 50 = 145 HT (shipping still due), pack can be forced off
    const b = computeCalc([{ spId: p('A30').id, qty: 1, sheets: 15 }, { spId: p('C30').id, qty: 1 }], d.products, d.suppliers, opts);
    expect(b.lines[0].packApplied).toBe(true);
    expect(b.goodsHt).toBe(14500);
    expect(computeCalc([{ spId: p('A30').id, qty: 1, sheets: 15, pack: false }, { spId: p('C30').id, qty: 1 }], d.products, d.suppliers, opts).goodsHt).toBe(16500);
    // 2 albums + box ≥ 200 € HT: free shipping; VAT recoverable → cost = HT; labour counted
    const c = computeCalc([{ spId: p('A30').id, qty: 2, sheets: 12 }, { spId: p('C30').id, qty: 1 }], d.products, d.suppliers, { vatRecoverable: true, labourMinutes: 90, hourlyCents: 4000 });
    expect(c.shipping[0]).toMatchObject({ free: true, ht: 0 });
    expect([c.supplierCost, c.labour, c.cost]).toEqual([21000, 6000, 27000]);
    expect(priceForCoef(15000, 250)).toBe(37500);
    expect(priceForCoef(15010, 250)).toBe(38000); // rounded up to 5 €
    expect(priceForMarginRate(15000, 6000, 100)).toBe(37500);
    // 2nd identical personalization −50 % (UV on the album and on the box), interior engraving excluded
    const { persoKind } = await import('../lib/calc');
    const opt = (id: string, name: string, support: string, price: number) => ({ id, supplier_id: sup, sku: id, name, support, format: null, finish: null, price_cents: price, price_is_ttc: 0, vat_bp: 2000, discount_bp: 0, unit_shipping_cents: 0 });
    const extra = [opt('uv1', 'Impression UV', 'Option couverture', 1550), opt('uv2', 'Impression UV (coffret)', 'Option coffret', 1550), opt('gi', 'Gravure au laser intérieur coffret (coffret)', 'Option coffret', 1550)];
    expect(extra.map(persoKind)).toEqual(['uv', 'uv', null]);
    const ps = [...d.products, ...extra];
    const e = computeCalc([{ spId: 'uv1', qty: 1 }, { spId: 'uv2', qty: 1 }, { spId: 'gi', qty: 1 }], ps, d.suppliers, { vatRecoverable: true, identicalPerso: true, shippingOverride: { [sup]: 0 } });
    expect(e.goodsHt).toBe(1550 + 775 + 1550);
    expect(computeCalc([{ spId: 'uv1', qty: 3 }], ps, d.suppliers, { vatRecoverable: true, identicalPerso: true, shippingOverride: { [sup]: 0 } }).goodsHt).toBe(1550 * 3 - 775);
    expect(computeCalc([{ spId: 'uv1', qty: 1 }, { spId: 'uv2', qty: 1 }], ps, d.suppliers, { vatRecoverable: true, shippingOverride: { [sup]: 0 } }).goodsHt).toBe(3100);
    // catalogue comparison: only variants with a cost or a price
    const { catalogMargins } = await import('../services/calculator');
    const [tpl] = await listTemplates();
    expect(Array.isArray(await catalogMargins(tpl.price_list_id))).toBe(true);
    const saved = await saveCalc({ name: 'Album + coffret', lines: [{ spId: p('A30').id, qty: 1, sheets: 15 }], labourMinutes: 0, otherCents: 0, saleCents: 39000 });
    expect((await loadCalcData()).saved.map((x) => x.name)).toEqual(['Album + coffret']);
    await deleteCalc(saved.id);
    expect((await loadCalcData()).saved).toEqual([]);
  });

  it('calculator → catalogue: the variant keeps the composition, its cost follows supplier prices; import summary lists increases and prices to review', async () => {
    const { parseSupplierCsv, importSupplierRows, saveSupplier } = await import('../services/suppliers');
    const { saveCalcToCatalog, clearVariantCalc, importWithImpact } = await import('../services/calculator');
    const { findPrice } = await import('../lib/pricing');
    const { getPriceItems } = await import('../services/pricing');
    const sup = await saveSupplier({ name: 'Albumier test 2', vat_bp: 2000, discount_bp: 0, shipping_cents: 0, currency: 'EUR', order_shipping_cents: 1000, free_shipping_cents: null });
    // invented test prices
    const head = 'Produit;Référence;Support;Format;Prix;Prix TTC (oui/non);TVA %;Feuilles incluses;Réf. feuille extra';
    await importSupplierRows(sup, parseSupplierCsv([head, 'Album T;B30;Album;30x30;100,00;non;20;12;G30', 'Feuille T;G30;Feuille extra;30x30;5,00;non;20;;'].join('\r\n')).rows);
    const spId = (await sel<{ id: string }>("SELECT id FROM supplier_products WHERE sku='B30'"))[0].id;
    const [tpl] = await listTemplates();
    await expect(saveCalcToCatalog({ productName: 'Album', variantName: 'x', calc: { lines: [], labourMinutes: 0, otherCents: 0, identicalPerso: true } })).rejects.toThrow();
    const { productId, variantId } = await saveCalcToCatalog({
      productName: 'Album mariage', category: 'impression', variantName: '30 × 30 cm · 15 feuilles',
      calc: { lines: [{ spId, qty: 1, sheets: 15 }], labourMinutes: 0, otherCents: 500, identicalPerso: true }, priceListId: tpl.price_list_id, saleCents: 40000,
    });
    expect((await listProducts()).find((p) => p.id === productId)).toMatchObject({ name: 'Album mariage', category: 'impression' });
    expect((await listVariants()).filter((v) => v.product_id === productId).map((v) => v.name)).toEqual(['30 × 30 cm · 15 feuilles']);
    expect(findPrice(await getPriceItems(tpl.price_list_id), 'variant', variantId)).toBe(40000);
    // franchise: (100 + 3×5) HT + 10 shipping HT = 125 HT → 150 TTC, + 5 € other costs
    expect((await variantCosts()).get(variantId)).toMatchObject({ cost: 15500, supplierId: sup, composed: true });
    // new grid: album 100 → 150 HT, sheet 5 → 4; the variant cost follows and the summary flags the price
    const rep = await importWithImpact(sup, parseSupplierCsv([head, 'Album T;B30;Album;30x30;150,00;non;20;12;G30', 'Feuille T;G30;Feuille extra;30x30;4,00;non;20;;'].join('\r\n')).rows);
    expect(rep.changes.map((c) => [c.name, c.before, c.after])).toEqual([['Album T', 10000, 15000], ['Feuille T', 500, 400]]);
    expect((await variantCosts()).get(variantId)?.cost).toBe(21140); // (150 + 3×4 + 10) HT = 172 → 206,40 TTC + 5
    const row = rep.rows.find((r) => r.variantId === variantId)!;
    expect(row).toMatchObject({ before: 15500, price: 40000, template: tpl.name });
    expect(row.after).toBe((await variantCosts()).get(variantId)!.cost);
    expect(row.coefX100! < 250).toBe(true);
    expect(row.conseil % 500).toBe(0);
    expect(row.conseil >= row.after * 2.5).toBe(true);
    // existing variant updated with a new composition; removing it gives back the supplier cost (none here)
    await saveCalcToCatalog({ productId, variantId, variantName: '', calc: { lines: [{ spId, qty: 1, sheets: 12 }], labourMinutes: 0, otherCents: 0, identicalPerso: true } });
    expect((await listVariants()).filter((v) => v.product_id === productId)).toHaveLength(1);
    await clearVariantCalc(variantId);
    expect((await variantCosts()).has(variantId)).toBe(false);
  });

  it('paper prints + Flybox frame: structure, print_frame setting, CSV import links to the catalogue', async () => {
    const { parsePrintFrame, FRAME_NAME, applyOnelabPaper } = await import('../services/onelab');
    const { getSetting } = await import('../services/base');
    expect(await applyOnelabPaper()).toBe(false); // idempotent
    const products = await listProducts();
    const cfg = parsePrintFrame(await getSetting('print_frame'))!;
    const frame = products.find((p) => p.id === cfg.frame)!;
    expect(frame).toMatchObject({ name: FRAME_NAME, category: 'option' });
    expect(cfg.prints.map((id) => products.find((p) => p.id === id)!.name)).toEqual(['Tirage photo petit format', 'Tirage photo grand format']);
    const vs = await listVariants();
    expect(vs.filter((v) => v.product_id === frame.id).map((v) => v.name)).toContain('20 × 20 cm');
    expect(vs.filter((v) => v.product_id === cfg.prints[0]).map((v) => v.name)).toContain('10 × 15 cm');
    const { parseSupplierCsv, importSupplierRows } = await import('../services/suppliers');
    const sup = (await sel<{ id: string }>("SELECT id FROM suppliers WHERE name='Onelab Pro'"))[0].id;
    const r = await importSupplierRows(sup, parseSupplierCsv(`Produit;Support;Format;Prix;Prix TTC (oui/non);TVA %\r\nTest tirage;Tirage photo petit format;10x15;1,00;non;20\r\nTest cadre;${FRAME_NAME};20x20;10,00;non;20\r\nInconnu;Autre;10x15;1,00;non;20\r\n`).rows);
    expect(r).toMatchObject({ created: 3, linked: 2 });
    const costs = await variantCosts();
    const v15 = vs.find((v) => v.product_id === cfg.prints[0] && v.name === '10 × 15 cm')!;
    expect(costs.get(v15.id)?.cost).toBe(120); // HT + TVA non récupérable
  });

  it('supplier products not in the catalogue: created and linked in one click', async () => {
    const { saveSupplierProduct, createCatalogFromSupplierProducts, formatLabel, addSupplierPrice } = await import('../services/suppliers');
    expect(formatLabel('30x30')).toBe('30 × 30 cm');
    expect(formatLabel('Standard')).toBe('Standard');
    const sup = (await sel<{ id: string }>("SELECT id FROM suppliers WHERE name='Onelab Pro'"))[0].id;
    const a = await saveSupplierProduct({ supplier_id: sup, name: 'Cadre bois noir', support: 'Cadre', format: '30x30' });
    const b = await saveSupplierProduct({ supplier_id: sup, name: 'Cadre bois noir', support: 'Cadre', format: '40x40' });
    await addSupplierPrice(a, { price_cents: 1000, price_is_ttc: false, vat_bp: 2000 });
    const r = await createCatalogFromSupplierProducts([a, b], { category: 'option' });
    expect(r).toEqual({ products: 1, variants: 2, linked: 2 });
    const cadre = (await listProducts()).find((p) => p.name === 'Cadre')!;
    expect(cadre.category).toBe('option');
    const vs = (await listVariants()).filter((v) => v.product_id === cadre.id).map((v) => v.name).sort();
    expect(vs).toEqual(['30 × 30 cm', '40 × 40 cm']);
    expect((await variantCosts()).get((await listVariants()).find((v) => v.product_id === cadre.id && v.name === '30 × 30 cm')!.id)?.cost).toBe(1200);
    expect(await createCatalogFromSupplierProducts([a, b], { category: 'option' })).toEqual({ products: 0, variants: 0, linked: 0 }); // already linked
  });

});

describe('sessions', () => {
  it('create / update / duplicate / archive / delete', async () => {
    const [tpl] = await listTemplates();
    const id = await createSession({ name: 'TEMPSDANSES — Iris novembre 2026', date: '2026-11-21', template_id: tpl.id });
    const s = await getSession(id);
    expect(s?.price_list_id).toBeTruthy();
    expect(s?.price_list_id).not.toBe(tpl.price_list_id); // own copy
    await updateSession(id, { location: 'Lyon', status: 'active' });
    expect((await getSession(id))?.location).toBe('Lyon');
    const d = await duplicateSession(id);
    const dup = await getSession(d);
    expect(dup?.name).toContain('(copie)');
    expect(dup?.price_list_id).not.toBe(s?.price_list_id);
    await updateSession(d, { status: 'archivee' });
    expect((await listSessions()).map((x) => x.id)).not.toContain(d);
    expect((await listSessions({ includeArchived: true })).map((x) => x.id)).toContain(d);
    await deleteSession(d);
    expect(await getSession(d)).toBeNull();
  });
});

describe('CSV import', () => {
  it('template has BOM, ; and all headers', () => {
    const t = registrationTemplate();
    expect(t.startsWith('﻿')).toBe(true);
    expect(t).toContain('Référence inscription;Nom de famille');
    expect(parseRegistrationCsv(t).fatal).toBe('Aucune ligne de données.');
  });

  it('validates rows, phones, participants 1..5', () => {
    const p = parseRegistrationCsv(csv([
      ['001', 'Martin', 'Julie', '0612345678', 'julie@ex.fr', '21/11/2026', '14h30', '', 'Léa', '', '', '', '', ''],
      ['002', 'Durand', '', '612345678', '', '2026-11-21', '15:00', '5', 'A', 'B', 'C', 'D', 'E', 'note'],
      ['003', '', 'X', '', '', '31/02/2026', '25:00', 'x', '', '', '', '', '', ''],
      ['', 'Bernard', '', '', 'mauvais', '', '', '', '', '', '', '', '', ''],
    ]));
    expect(p.fatal).toBeNull();
    const [a, b, c, d] = p.rows;
    expect(a).toMatchObject({ ref: '001', phone: '0612345678', date: '2026-11-21', time: '14:30', count: 1, participants: ['Léa'] });
    expect(b.phone).toBe('0612345678');
    expect(b.warnings[0]).toContain('Zéro initial');
    expect(b.participants).toHaveLength(5);
    expect(c.errors.length).toBe(4);
    expect(d.errors).toEqual([]);
    expect(d.email).toBe('');
  });

  it('missing columns', () => {
    expect(parseRegistrationCsv('Nom;Téléphone\r\nA;1').fatal).toContain('Nom de famille');
    const p = parseRegistrationCsv('Nom de famille;Téléphone\r\nMartin;0611');
    expect(p.fatal).toBeNull();
    expect(p.missingColumns).toContain('E-mail');
    expect(p.rows[0].lastName).toBe('Martin');
  });

  it('import, re-import without duplicates, conflict update, never touches orders', async () => {
    const sid = await createSession({ name: 'S' });
    const file = csv([
      ['001', 'Martin', 'Julie', '0612345678', '', '21/11/2026', '14:30', '2', 'Léa', 'Tom', '', '', '', ''],
      ['002', 'Durand', 'Paul', '0700000000', '', '21/11/2026', '15:00', '', 'Zoé', '', '', '', '', ''],
    ]);
    let plan = await planImport(sid, parseRegistrationCsv(file).rows);
    expect(plan.map((p) => p.kind)).toEqual(['new', 'new']);
    expect(await applyImport(sid, plan, {})).toMatchObject({ created: 2 });
    const regs = await listRegistrations(sid);
    expect(regs).toHaveLength(2);
    expect(regs[0].participant_names).toBe('Léa, Tom');
    // re-import same file: only conflicts, ignored by default
    plan = await planImport(sid, parseRegistrationCsv(file).rows);
    expect(plan.map((p) => p.kind)).toEqual(['conflict', 'conflict']);
    expect(await applyImport(sid, plan, {})).toMatchObject({ ignored: 2 });
    expect(await listRegistrations(sid)).toHaveLength(2);
    // update: new time + new participant
    const upd = csv([['001', 'Martin', 'Julie', '0612345678', '', '21/11/2026', '16:00', '3', 'Léa', 'Tom', 'Max', '', '', '']]);
    plan = await planImport(sid, parseRegistrationCsv(upd).rows);
    await applyImport(sid, plan, { 2: 'update' });
    const m = (await listRegistrations(sid)).find((r) => r.external_ref === '001')!;
    expect(m.appt_time).toBe('16:00');
    expect(m.nb_participants).toBe(3);
    // create after confirmation
    plan = await planImport(sid, parseRegistrationCsv(upd).rows);
    await applyImport(sid, plan, { 2: 'create' });
    expect(await listRegistrations(sid)).toHaveLength(3);
    // a family already known from another session is linked, not duplicated
    const sid2 = await createSession({ name: 'S2' });
    plan = await planImport(sid2, parseRegistrationCsv(file).rows);
    expect(plan[1].kind).toBe('link');
    await applyImport(sid2, plan, {});
    expect((await one<{ n: number }>("SELECT count(*) n FROM families WHERE name='Durand'"))?.n).toBe(1);
  });
});

async function setupSale() {
  const [tpl] = await listTemplates();
  const styles = await listStyles();
  const fusion = styles.find((s) => s.name === 'Fusion')!;
  const products = await listProducts();
  const variants = await listVariants();
  const acry = products.find((p) => p.name === 'Acrylique 5 mm')!;
  const acry40 = variants.find((v) => v.product_id === acry.id && v.name === '40 × 40 cm')!;
  const fusionHd = products.find((p) => p.name === 'Fusion HD')!;
  const fusionHdV = variants.find((v) => v.product_id === fusionHd.id)!;
  await setPrice(tpl.price_list_id, 'style', fusion.id, 0, 5000);
  await setPrice(tpl.price_list_id, 'style', fusion.id, 4, 8000);
  await setPrice(tpl.price_list_id, 'variant', acry40.id, 0, 18900);
  await setPrice(tpl.price_list_id, 'variant', fusionHdV.id, 0, 3000);
  const sid = await createSession({ name: 'Vente', template_id: tpl.id });
  await applyImport(sid, await planImport(sid, parseRegistrationCsv(csv([['1', 'Petit', '', '', '', '', '', '', 'A', 'B', 'C', 'D', '', '']])).rows), {});
  const [reg] = await listRegistrations(sid);
  const parts = await sel<{ id: string; first_name: string }>('SELECT id, first_name FROM participants WHERE family_id=?', [reg.family_id]);
  return { tpl, sid, reg, parts, fusion, acry, acry40, fusionHd, fusionHdV };
}

describe('orders', () => {
  it('full sale: composition billed once, validation, payments, history, template change does not alter order', async () => {
    const x = await setupSale();
    const ck = uid();
    const cart: Cart = {
      ...emptyCart(x.sid, x.reg.family_id, x.reg.id),
      compositions: [{ key: ck, styleId: x.fusion.id, styleName: 'Fusion', irisCount: 4, feeCents: 8000, participantIds: x.parts.map((p) => p.id), participantNames: 'A, B, C, D', instructions: 'fond noir' }],
      items: [
        { key: uid(), variantId: x.fusionHdV.id, productId: x.fusionHd.id, category: 'numerique', productName: 'Fusion HD', variantName: 'Fichier HD', compositionKey: ck, qty: 1, unitPriceCents: 3000, unitCostCents: 0 },
        { key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', compositionKey: ck, qty: 2, unitPriceCents: 18900, unitCostCents: 6000 },
      ],
    };
    const draft = await saveCart(cart, 'brouillon');
    expect(draft.number).toMatch(/^\d{4}-0001$/);
    // an option attached to a print line keeps its link (saved, reloaded, duplicated)
    const withFrame = await loadCart(draft.id);
    const parent = withFrame.items[1];
    withFrame.items.push({ key: uid(), variantId: null, productId: null, category: 'option', productName: 'Cadre', variantName: '40 × 40 cm', compositionKey: ck, parentKey: parent.key, qty: 2, unitPriceCents: 5000, unitCostCents: 0 });
    await saveCart(withFrame, 'brouillon');
    expect((await loadCart(draft.id)).items[2].parentKey).toBe(parent.key);
    const dup = await loadCart(await duplicateOrder(draft.id));
    expect(dup.items[2].parentKey).toBe(dup.items[1].key);
    expect(dup.items[2].parentKey).not.toBe(parent.key);
    withFrame.items.pop();
    await saveCart(withFrame, 'brouillon');
    const reloaded = await loadCart(draft.id);
    expect(reloaded.items).toHaveLength(2);
    reloaded.items[1].qty = 1; // quantity change
    const { id } = await saveCart(reloaded, 'validee');
    let d = (await getOrderDetail(id))!;
    expect(d.order.status).toBe('validee');
    expect(d.order.total_cents).toBe(8000 + 3000 + 18900);
    expect((await sel('SELECT * FROM production_tasks WHERE order_id=?', [id])).length).toBe(1); // one composition = one creation task
    // template / session price change does not modify the validated order
    await setPrice(x.tpl.price_list_id, 'variant', x.acry40.id, 0, 99900);
    const s = await getSession(x.sid);
    await setPrice(s!.price_list_id!, 'variant', x.acry40.id, 0, 25000);
    expect((await loadCart(id)).items[1].unitPriceCents).toBe(18900);
    // payments: partial then complete
    await addPayment(id, { amount_cents: 10000, method: 'especes', paid_at: '2026-11-21' });
    d = (await getOrderDetail(id))!;
    expect(paymentStatus(d.order.total_cents, d.order.paid_cents)).toBe('partiel');
    await expect(addPayment(id, { amount_cents: 99999, method: 'carte', paid_at: '2026-11-21' })).rejects.toThrow('solde');
    await addPayment(id, { amount_cents: d.order.total_cents - 10000, method: 'carte', paid_at: '2026-11-22' });
    d = (await getOrderDetail(id))!;
    expect(paymentStatus(d.order.total_cents, d.order.paid_cents)).toBe('paye');
    // correction keeps history and tasks
    const c = await loadCart(id);
    c.manual = [{ label: 'Geste commercial', amount_cents: 500, reason: 'fidélité' }];
    await expect(saveCart(c, 'validee', 'remise')).resolves.toBeTruthy();
    d = (await getOrderDetail(id))!;
    expect(d.order.total_cents).toBe(29900 - 500);
    expect(d.history.some((h) => h.action === 'correction')).toBe(true);
    expect(d.discounts[0]).toMatchObject({ kind: 'manual', reason: 'fidélité' });
    // duplicate → new draft with current session price
    const dupId = await duplicateOrder(id);
    expect((await loadCart(dupId)).items.find((i) => i.variantId === x.acry40.id)?.unitPriceCents).toBe(25000);
    await cancelOrder(dupId, 'test');
    // client recap PDF: real PDF, correct content, no internal data
    const { orderRecapPdf, sessionCatalogPdf } = await import('../services/documents');
    const txt = await pdfText(await orderRecapPdf(id));
    expect(txt.length).toBeGreaterThan(50);
    expect(txt).toContain('Fusion');
    expect(txt).toContain('294,00');
    for (const w of ['Onelab', 'Dreambooks', 'Marge', 'marge', 'Coût', 'Co\\373t', 'coefficient']) expect(txt).not.toContain(w);
    const cat = new TextDecoder('latin1').decode(await sessionCatalogPdf(x.sid));
    expect(cat).toContain('250,00'); // session price, not the template one
    for (const w of ['Onelab', 'Marge', 'marge']) expect(cat).not.toContain(w);
    await expect(saveCart(await loadCart(dupId), 'validee')).rejects.toThrow('annulée');
  });

  it('brochure (sale prices, framed print price, no internal data) and draft recap « Votre sélection »', async () => {
    const x = await setupSale();
    const { parsePrintFrame } = await import('../services/onelab');
    const { getSetting } = await import('../services/base');
    const cfg = parsePrintFrame(await getSetting('print_frame'))!;
    const vs = await listVariants();
    const print20 = vs.find((v) => v.product_id === cfg.prints[0] && v.name === '20 × 20 cm')!;
    const frame20 = vs.find((v) => v.product_id === cfg.frame && v.name === '20 × 20 cm')!;
    const pl = (await getSession(x.sid))!.price_list_id!;
    await setPrice(pl, 'variant', print20.id, 0, 1500);
    await setPrice(pl, 'variant', frame20.id, 0, 4500);
    const { brochureData, sessionBrochurePdf, orderRecapPdf } = await import('../services/documents');
    const data = await brochureData(x.sid, 'Léa Martin');
    const paper = data.products.find((p) => p.name === 'Tirage photo petit format')!;
    expect(paper.variants).toEqual([{ name: '20 × 20 cm', price: 1500, framed: 6000 }]);
    expect(data.products.some((p) => p.name.startsWith('Cadre Flybox'))).toBe(false); // offered under the prints only
    const txt = new TextDecoder('latin1').decode(await sessionBrochurePdf(x.sid, 'Léa Martin'));
    expect(txt.length).toBeGreaterThan(50);
    for (const w of ['Fusion', '80,00', '60,00', '15,00']) expect(txt).toContain(w);
    for (const w of ['Onelab', 'Marge', 'marge', 'Co\\373t', 'fournisseur']) expect(txt).not.toContain(w);
    const ck = uid();
    const draft = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id),
      compositions: [{ key: ck, styleId: x.fusion.id, styleName: 'Fusion', irisCount: 4, feeCents: 8000, participantIds: [], participantNames: '', instructions: '' }],
      items: [{ key: uid(), variantId: print20.id, productId: cfg.prints[0], category: 'impression', productName: 'Tirage photo petit format', variantName: '20 × 20 cm', compositionKey: ck, qty: 1, unitPriceCents: 1500, unitCostCents: 0 }] }, 'brouillon');
    const recap = await pdfText(await orderRecapPdf(draft.id));
    expect(recap).toContain('VOTRE SÉLECTION');
    expect(recap).toContain('95,00');
    expect(recap).not.toContain('Solde restant');
    expect(recap).toContain('disposition et ordre des iris');
    expect(recap).toContain('Iris 4'); // unnamed iris are numbered
    // offers can be hidden from the brochure (still applied in the cart)
    const { setPromotionInBrochure, listPromotions } = await import('../services/pricing');
    await savePromotion(pl, { name: 'Remise 10 € dès 100 €', type: 'amount', config: { amount_cents: 1000, min_subtotal_cents: 10000 }, priority: 10, stackable: true, active: true });
    await savePromotion(pl, { name: 'Pack secret', type: 'amount', config: { amount_cents: 500 }, priority: 20, stackable: true, active: true });
    const secret = (await listPromotions(pl)).find((r) => r.name === 'Pack secret')!;
    await setPromotionInBrochure(secret.id, false);
    expect((await brochureData(x.sid)).promotions.map((p) => p.name)).toEqual(['Remise 10 € dès 100 €']);
    await setPromotionInBrochure(secret.id, true);
    expect((await brochureData(x.sid)).promotions).toHaveLength(2);
    expect(data.mode).toBe('iris');
    // a Noël session without iris creations: photo brochure (no montages, no iris texts nor format guide)
    const { saveUniverse } = await import('../services/universes');
    const { setSetting } = await import('../services/base');
    await setSetting('brochure_intro', 'Texte iris général');
    const noel = await saveUniverse({ name: 'Noël', present_theme: 'noel' });
    const nsid = await createSession({ name: 'Mini-séances de Noël', universe_id: noel });
    const npl = (await getSession(nsid))!.price_list_id;
    const nplId = npl ?? (await (async () => { const id = await createTemplate('Tarif Noël', '', undefined, noel); await applyTemplateToSession(nsid, id); return (await getSession(nsid))!.price_list_id!; })());
    await setPrice(nplId, 'variant', print20.id, 0, 1900);
    const nd = await brochureData(nsid);
    expect(nd).toMatchObject({ mode: 'photo', universe: 'Noël', theme: 'noel', intro: null, styles: [] });
    expect(nd.products.filter((p) => p.variants.length).map((p) => p.name)).toEqual(['Tirage photo petit format']);
    // cover photo chosen for the universe (kept by saveUniverse when the field is not sent)
    await run("INSERT INTO media (id, mime, thumb, full, width, height, created_at) VALUES ('cov','image/jpeg','data:t','data:image/jpeg;base64,COUVERTURE',10,10,'2026-12-01')");
    await saveUniverse({ id: noel, name: 'Noël', present_theme: 'noel', brochure_cover_media_id: 'cov' });
    await saveUniverse({ id: noel, name: 'Noël', present_theme: 'noel' });
    expect((await brochureData(nsid)).cover).toBe('data:image/jpeg;base64,COUVERTURE');
    await saveUniverse({ id: noel, name: 'Noël', present_theme: 'noel', brochure_cover_media_id: null });
    expect((await brochureData(nsid)).cover).not.toBe('data:image/jpeg;base64,COUVERTURE');
    // cover chosen for the session: first, before the universe's one
    await run("INSERT INTO media (id, mime, thumb, full, width, height, created_at) VALUES ('scov','image/jpeg','data:t','data:image/jpeg;base64,SEANCE',10,10,'2026-12-01')");
    const { setSessionBrochureCover } = await import('../services/sessions');
    await saveUniverse({ id: noel, name: 'Noël', present_theme: 'noel', brochure_cover_media_id: 'cov' });
    await setSessionBrochureCover(nsid, 'scov');
    expect((await brochureData(nsid)).cover).toBe('data:image/jpeg;base64,SEANCE');
    await setSessionBrochureCover(nsid, null);
    expect((await brochureData(nsid)).cover).toBe('data:image/jpeg;base64,COUVERTURE');
    await saveUniverse({ id: noel, name: 'Noël', present_theme: 'noel', brochure_cover_media_id: null });
    // « Bon à savoir » for this session only
    const { setSessionBrochureNotes, duplicateSession, getSession: gs } = await import('../services/sessions');
    const { sessionDefaultNotes } = await import('../services/documents');
    const defs = await sessionDefaultNotes(nsid);
    expect(defs[0]).toBe('Chaque produit est réalisé avec la photo de votre choix.');
    expect((await brochureData(nsid)).notes).toBeNull();
    await setSessionBrochureNotes(nsid, `${defs.join('\n')}\n\n- Les commandes passées avant le 15 décembre sont livrées avant Noël.`);
    expect((await brochureData(nsid)).notes).toEqual([...defs, 'Les commandes passées avant le 15 décembre sont livrées avant Noël.']);
    const ptxt = new TextDecoder('latin1').decode(await sessionBrochurePdf(nsid));
    for (const w of ['avant le 15 d', 'TVA non applicable']) expect(ptxt).toContain(w);
    expect((await gs(await duplicateSession(nsid)))!.brochure_notes ?? null).toBeNull(); // not copied
    await setSessionBrochureNotes(nsid, '  \n ');
    expect((await brochureData(nsid)).notes).toBeNull();
    const ntxt = new TextDecoder('latin1').decode(await sessionBrochurePdf(nsid));
    for (const w of ['Vos photos', 'Photos, produits et tarifs', '19,00']) expect(ntxt).toContain(w);
    for (const w of ['ations iris', 'Quel format pour combien', 'Fusion', 'IRIS STUDIO', 'Texte iris']) expect(ntxt).not.toContain(w);
    const { recapMailBody, recapMailSubject } = await import('../lib/invoiceMail');
    expect(recapMailSubject('Gala')).toBe('Votre sélection – Gala – MF/1.2');
    const body = recapMailBody({ firstName: 'Léa', client: 'Léa Martin', number: draft.number, session: 'Gala', total: 9500, signature: 'MF/1.2' });
    expect(body).toMatch(/^Bonjour Léa,/);
    expect(body).toMatch(/95,00\s€/);
    expect(body).not.toMatch(/\{\w+\}/);
  });

  it('payment plan is saved with the order, recalculated on correction, printed on the recap', async () => {
    const x = await setupSale();
    const cart: Cart = { ...emptyCart(x.sid, x.reg.family_id, x.reg.id), paymentPlan: { count: 3, first_date: '2026-11-21' },
      items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', qty: 1, unitPriceCents: 18900, unitCostCents: 0 }] };
    const { id } = await saveCart(cart, 'validee');
    const reloaded = await loadCart(id);
    expect(reloaded.paymentPlan).toMatchObject({ count: 3, first_date: '2026-11-21' });
    const row = (await sel<{ payment_plan: string }>('SELECT payment_plan FROM orders WHERE id=?', [id]))[0];
    expect(JSON.parse(row.payment_plan).schedule.map((i: { amount_cents: number }) => i.amount_cents)).toEqual([6300, 6300, 6300]);
    reloaded.manual = [{ label: 'Geste', amount_cents: 900 }];
    await saveCart(reloaded, 'validee', 'remise');
    const r2 = (await sel<{ payment_plan: string }>('SELECT payment_plan FROM orders WHERE id=?', [id]))[0];
    expect(JSON.parse(r2.payment_plan).schedule.map((i: { amount_cents: number }) => i.amount_cents)).toEqual([6000, 6000, 6000]);
    await addPayment(id, { amount_cents: 6000, method: 'carte', paid_at: '2026-11-21' });
    const { orderRecapPdf } = await import('../services/documents');
    const txt = await pdfText(await orderRecapPdf(id));
    expect(txt).toContain('Paiement en 3 fois');
    expect(txt).toContain('1. 21/11/2026 : 60,00');
    expect(txt).toContain('(réglé)'); // first instalment marked as paid
    // cancelling the plan
    const r3 = await loadCart(id); r3.paymentPlan = null; await saveCart(r3, 'validee', 'comptant');
    expect((await sel<{ payment_plan: string | null }>('SELECT payment_plan FROM orders WHERE id=?', [id]))[0].payment_plan).toBeNull();
  });

  it('a validated order can be deleted with its payments, tasks and supplier lines; snapshot kept in the journal', async () => {
    const { deleteOrder, orderDeletionImpact } = await import('../services/orders');
    const { createSupplierOrder, listPrintLines } = await import('../services/production');
    const x = await setupSale();
    const ck = uid();
    const { id } = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id),
      compositions: [{ key: ck, styleId: x.fusion.id, styleName: 'Fusion', irisCount: 2, feeCents: 5000, participantIds: [], participantNames: '', instructions: '' }],
      items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', compositionKey: ck, qty: 1, unitPriceCents: 18900, unitCostCents: 0 }] }, 'validee');
    await addPayment(id, { amount_cents: 5000, method: 'especes', paid_at: '2026-11-21' });
    const lines = await listPrintLines(x.sid);
    const sup = (await sel<{ id: string }>("SELECT id FROM suppliers WHERE name='Onelab Pro'"))[0].id;
    const soId = await createSupplierOrder(sup, lines, x.sid);
    expect(await orderDeletionImpact(id)).toEqual({ payments: 1, paid: 5000, tasks: 1, supplier_lines: 1, attachments: 0 });
    await deleteOrder(id, 'erreur de saisie');
    for (const t of ['orders', 'payments', 'production_tasks', 'order_items', 'supplier_order_items'])
      expect((await sel(`SELECT * FROM ${t}`)).length, t).toBe(0);
    expect((await sel('SELECT * FROM supplier_orders WHERE id=?', [soId])).length).toBe(1); // the supplier order itself stays
    const log = (await sel<{ details: string }>("SELECT details FROM audit_logs WHERE action='delete_order' AND entity_id=?", [id]))[0];
    expect(JSON.parse(log.details)).toMatchObject({ reason: 'erreur de saisie', order: { status: 'validee' }, payments: [{ amount_cents: 5000 }] });
  });

  it('disposition and wishes of a creation are saved and printed on the client recap', async () => {
    const x = await setupSale();
    const ck = uid();
    const { id } = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id),
      compositions: [{ key: ck, styleId: x.fusion.id, styleName: 'Fusion', irisCount: 3, feeCents: 5000, participantIds: [], participantNames: 'A, B, C', instructions: 'fond noir, prénoms dessous', orientation: 'diagonale' }],
      items: [] }, 'validee');
    expect((await loadCart(id)).compositions[0]).toMatchObject({ orientation: 'diagonale', instructions: 'fond noir, prénoms dessous' });
    const { orderRecapPdf, productionPdf } = await import('../services/documents');
    const txt = await pdfText(await orderRecapPdf(id));
    expect(txt).toContain('Disposition : diagonale');
    expect(txt).toContain('fond noir, pr');
    const prod = new TextDecoder('latin1').decode(await productionPdf({ sessionId: x.sid }, 'test'));
    expect(prod).toContain('Disposition : diagonale');
  });

  it('official invoices: legal info required, continuous numbering, duplicate, credit notes on correction/cancel/delete', async () => {
    const { issueInvoice, invoicesOfOrder, listInvoices } = await import('../services/invoices');
    const { orderInvoicePdf } = await import('../services/documents');
    const { setSetting } = await import('../services/base');
    const { cancelOrder, deleteOrder } = await import('../services/orders');
    const x = await setupSale();
    const { saveFamily } = await import('../services/families');
    await saveFamily(x.reg.family_id, { name: 'Petit', contact_first_name: 'Julie' });
    const mk = (): Cart => ({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id),
      items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', qty: 1, unitPriceCents: 18900, unitCostCents: 0 }] });
    const draft = await saveCart(mk(), 'brouillon');
    await expect(issueInvoice(draft.id)).rejects.toThrow('validée');
    const a = await saveCart(mk(), 'validee');
    await expect(issueInvoice(a.id)).rejects.toThrow('SIRET');
    await setSetting('legal_name', 'Mathieu Exemple'); await setSetting('legal_address', '1 rue des Iris, 75000 Paris'); await setSetting('siret', '123 456 789 00012');
    await setSetting('mediator', 'CNPM Médiation');
    const y = new Date().getFullYear();
    const i1 = await issueInvoice(a.id);
    expect(i1).toMatchObject({ created: true, row: { number: `F${y}-0001` } });
    expect((await issueInvoice(a.id)).created).toBe(false); // duplicate, same number
    const pdf = await pdfText((await orderInvoicePdf(a.id)).pdf);
    for (const t of ['FACTURE', `F${y}-0001`, 'JULIE PETIT', 'Mathieu Exemple (EI)', 'entrepreneur individuel (EI)', 'Nature de l’opération : prestation de services', 'SIRET : 123 456 789 00012', 'TVA non applicable, art. 293 B du CGI', 'immatriculation au RCS et au RM', 'CNPM'])
      expect(pdf, t).toContain(t);
    // correction → credit note + new invoice number on next print
    const c = await loadCart(a.id); c.manual = [{ label: 'Geste', amount_cents: 900 }];
    await saveCart(c, 'validee', 'remise');
    let rows = await invoicesOfOrder(a.id);
    expect(rows.map((r) => [r.number, r.kind, r.total_cents])).toEqual([[`F${y}-0001`, 'facture', 18900], [`AV${y}-0001`, 'avoir', -18900]]);
    expect(rows[0].cancelled_by).toBe(rows[1].id);
    const i2 = await issueInvoice(a.id);
    expect(i2.row.number).toBe(`F${y}-0002`); expect(i2.data.total).toBe(18000);
    // cancellation → credit note
    await cancelOrder(a.id, 'client');
    rows = await invoicesOfOrder(a.id);
    expect(rows.filter((r) => r.kind === 'avoir').map((r) => r.number)).toEqual([`AV${y}-0001`, `AV${y}-0002`]);
    // deletion keeps invoices (order_id set to null) and issues a credit note for an active invoice
    const b = await saveCart(mk(), 'validee');
    await issueInvoice(b.id);
    await deleteOrder(b.id);
    const all = await listInvoices();
    expect(all.map((r) => r.number).sort()).toEqual([`AV${y}-0001`, `AV${y}-0002`, `AV${y}-0003`, `F${y}-0001`, `F${y}-0002`, `F${y}-0003`].sort());
    expect(all.find((r) => r.number === `F${y}-0003`)!.order_id).toBeNull();
  });

  it('cover photo of a style ("à la une") drives the thumbnail everywhere', async () => {
    const { setCoverExample, listExamples } = await import('../services/catalog');
    const { batch } = await import('../services/base');
    const fusion = (await listStyles()).find((s) => s.name === 'Fusion')!;
    const now = new Date().toISOString();
    await batch(['a', 'b', 'c'].flatMap((k, i) => [
      { sql: 'INSERT INTO media (id, thumb, full, created_at) VALUES (?,?,?,?)', params: [`m${k}`, `thumb-${k}`, `full-${k}`, now] },
      { sql: 'INSERT INTO composition_examples (id, style_id, media_id, sort) VALUES (?,?,?,?)', params: [`e${k}`, fusion.id, `m${k}`, i + 1] },
    ]));
    expect((await listStyles()).find((s) => s.id === fusion.id)!.cover_thumb).toBe('thumb-a');
    await setCoverExample('ec');
    expect((await listStyles()).find((s) => s.id === fusion.id)!.cover_thumb).toBe('thumb-c');
    expect((await listExamples(fusion.id)).map((e) => e.id)).toEqual(['ec', 'ea', 'eb']);
    await setCoverExample('eb');
    expect((await listExamples(fusion.id)).map((e) => e.id)).toEqual(['eb', 'ec', 'ea']);
  });

  it('production task shows the style example made for the same number of iris', async () => {
    const { listTasks } = await import('../services/production');
    const { batch } = await import('../services/base');
    const x = await setupSale();
    const now = new Date().toISOString();
    await batch([
      { sql: 'INSERT INTO media (id, thumb, full, created_at) VALUES (?,?,?,?),(?,?,?,?)', params: ['m2', 'thumb-2', 'f', now, 'm4', 'thumb-4', 'f', now] },
      { sql: 'INSERT INTO composition_examples (id, style_id, media_id, iris_count, sort) VALUES (?,?,?,?,?),(?,?,?,?,?)', params: ['e2', x.fusion.id, 'm2', 2, 1, 'e4', x.fusion.id, 'm4', 4, 2] },
    ]);
    const ck = uid();
    await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id),
      compositions: [{ key: ck, styleId: x.fusion.id, styleName: 'Fusion', irisCount: 4, feeCents: 8000, participantIds: [], participantNames: '', instructions: '' }], items: [] }, 'validee');
    expect((await listTasks({ sessionId: x.sid }))[0].example_thumb).toBe('thumb-4');
  });

  it('drafts can be deleted (one or many), validated orders never', async () => {
    const { deleteDraft, deleteDrafts } = await import('../services/orders');
    const x = await setupSale();
    const mk = () => ({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', qty: 1, unitPriceCents: 18900, unitCostCents: 0 }] });
    const d1 = (await saveCart(mk(), 'brouillon')).id;
    const d2 = (await saveCart(mk(), 'brouillon')).id;
    const v = (await saveCart(mk(), 'validee')).id;
    await expect(deleteDraft(v)).rejects.toThrow('brouillons');
    expect(await deleteDrafts([d1, d2, v])).toEqual({ deleted: 2, kept: 1 });
    expect((await sel<{ id: string }>('SELECT id FROM orders')).map((r) => r.id)).toEqual([v]);
    expect((await sel('SELECT * FROM order_items WHERE order_id IN (?,?)', [d1, d2])).length).toBe(0); // cascade
  });

  it('applies session promotions (pack) and new template applied to session keeps old orders', async () => {
    const x = await setupSale();
    const s = await getSession(x.sid);
    await savePromotion(s!.price_list_id!, { name: 'Fusion + tableau', type: 'pack', priority: 1, stackable: true, active: true,
      config: { items: [{ selector: { category: 'creation', styleId: x.fusion.id }, qty: 1 }, { selector: { productId: x.acry.id }, qty: 1 }], mode: 'discount', value_cents: 2000 } });
    const ck = uid();
    const cart: Cart = { ...emptyCart(x.sid, x.reg.family_id, x.reg.id),
      compositions: [{ key: ck, styleId: x.fusion.id, styleName: 'Fusion', irisCount: 2, feeCents: 5000, participantIds: [], participantNames: '', instructions: '' }],
      items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', compositionKey: ck, qty: 1, unitPriceCents: 18900, unitCostCents: 0 }] };
    const { id } = await saveCart(cart, 'validee');
    const d = (await getOrderDetail(id))!;
    expect(d.order.discount_cents).toBe(2000);
    expect(d.order.total_cents).toBe(21900);
    const t2 = await createTemplate('Tarif premium', '', x.tpl.id);
    await applyTemplateToSession(x.sid, t2);
    expect((await getOrderDetail(id))!.order.total_cents).toBe(21900);
  });
});

describe('devis', () => {
  it('numérotés, figés, réémis seulement si le panier change ; signé ; PDF avec « Bon pour accord » et sans données internes', async () => {
    const { setSetting } = await import('../services/base');
    const { issueQuote, previewQuote, quotesOfOrder, setQuoteStatus } = await import('../services/quotes');
    const { invoicePdf } = await import('../lib/pdf');
    const x = await setupSale();
    const item = () => ({ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', qty: 1, unitPriceCents: 18900, unitCostCents: 6000 });
    const cart: Cart = { ...emptyCart(x.sid, x.reg.family_id, x.reg.id), paymentPlan: { count: 3, first_date: '2026-12-01' }, items: [item()] };
    const draft = await saveCart(cart, 'brouillon');
    await expect(issueQuote(draft.id)).rejects.toThrow('SIRET');
    await setSetting('legal_name', 'Mathieu Exemple'); await setSetting('legal_address', '1 rue des Iris, 75000 Paris'); await setSetting('siret', '123 456 789 00012');
    await setSetting('quote_validity_days', '15');
    const y = new Date().getFullYear();
    const pv = await previewQuote(draft.id); // preview: nothing issued, no number consumed
    expect(pv).toMatchObject({ kind: 'devis', number: 'APERÇU', total: 18900 });
    expect(await quotesOfOrder(draft.id)).toHaveLength(0);
    const q1 = await issueQuote(draft.id);
    expect(q1).toMatchObject({ created: true, row: { number: `D${y}-0001`, status: 'envoye', total_cents: 18900 } });
    expect(q1.data.kind).toBe('devis');
    expect(q1.data.instalments).toHaveLength(3);
    const days = (Date.parse(q1.row.valid_until) - Date.parse(q1.data.date)) / 86400000;
    expect(days).toBe(15);
    expect((await issueQuote(draft.id)).created).toBe(false); // unchanged → same quote
    expect((await previewQuote(draft.id)).number).toBe(`D${y}-0001`); // preview of an unchanged quote shows its number
    const c2 = await loadCart(draft.id);
    c2.items[0].qty = 2;
    await saveCart(c2, 'brouillon');
    const q2 = await issueQuote(draft.id);
    expect(q2).toMatchObject({ created: true, row: { number: `D${y}-0002`, total_cents: 37800 } });
    expect(JSON.parse(q1.row.data).total).toBe(18900); // the first one stays as issued
    await setQuoteStatus(q2.row.id, 'signe', '2026-11-20');
    expect((await quotesOfOrder(draft.id))[0]).toMatchObject({ status: 'signe', signed_at: '2026-11-20' });
    // the registrations list shows « devis envoyé » + « devis validé » (row highlighted)
    let reg = (await listRegistrations(x.sid)).find((r) => r.id === x.reg.id)!;
    expect(reg).toMatchObject({ quote_signed_at: '2026-11-20' });
    expect(reg.quote_sent_at).toBeTruthy();
    await setQuoteStatus(q2.row.id, 'refuse');
    reg = (await listRegistrations(x.sid)).find((r) => r.id === x.reg.id)!;
    expect(reg.quote_signed_at).toBeNull();
    const { setRegistrationQuote } = await import('../services/registrations');
    await setRegistrationQuote(x.reg.id, 'waiting', true); // « en attente » : manual only
    expect((await listRegistrations(x.sid)).find((r) => r.id === x.reg.id)!.awaiting_reply_at).toBeTruthy();
    await setRegistrationQuote(x.reg.id, 'done', true);
    expect((await listRegistrations(x.sid)).find((r) => r.id === x.reg.id)!.done_at).toBeTruthy();
    await setRegistrationQuote(x.reg.id, 'sent', false);
    expect((await listRegistrations(x.sid)).find((r) => r.id === x.reg.id)!.quote_sent_at).toBeNull();
    const txt = await pdfText(invoicePdf(q2.data));
    for (const w of ['DEVIS', 'Bon pour accord', 'Signature du client', '378,00', '293 B']) expect(txt).toContain(w);
    expect(txt).toContain('Valable jusqu’au'); expect(txt).not.toContain('Devis gratuit'); expect(txt).not.toContain('Termes et conditions'); // no terms set: none printed
    for (const w of ['FACTURE', 'Reste à payer', 'Onelab', 'Marge', 'Co\\373t']) expect(txt).not.toContain(w);
    const { quoteMailBody, quoteMailSubject } = await import('../lib/invoiceMail');
    expect(quoteMailSubject('Gala')).toBe('Devis – Gala – MF/1.2');
    const body = quoteMailBody(q2.data, 'Léa');
    expect(body).toContain(`D${y}-0002`);
    expect(body).toContain('Bon pour accord');
    expect(body).not.toMatch(/\{\w+\}/);
  });
});

describe('rentabilité micro-entreprise', () => {
  it('bénéfice net = CA − coûts fournisseurs − frais − cotisations (achats non déduits de l’assiette)', async () => {
    const { profitability, addExpense } = await import('../services/finance');
    const { setSetting } = await import('../services/base');
    const x = await setupSale();
    const cart: Cart = { ...emptyCart(x.sid, x.reg.family_id, x.reg.id),
      items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', qty: 1, unitPriceCents: 18900, unitCostCents: 6000 }] };
    await saveCart(cart, 'validee');
    await addExpense({ session_id: x.sid, category: 'location', label: 'Salle', amount_cents: 2000, date: '2026-11-01' });
    let p = await profitability(x.sid);
    expect(p.sales_cents).toBe(18900);
    expect(p.social_cents).toBe(Math.round(18900 * 0.212)); // whole CA, purchase included
    expect(p.net_cents).toBe(18900 - p.supplier_estimated_cents - 2000 - p.social_cents);
    await setSetting('micro_mode', 'mixte');
    p = await profitability(x.sid);
    expect(p.ca_sales_cents).toBe(18900); // bought from a supplier → vente de marchandises
    expect(p.social_cents).toBe(Math.round(18900 * 0.123));
  });
});

describe('compta', () => {
  it('étape de la commande depuis Commandes : toutes les tâches, sans étapes de tirage pour le numérique', async () => {
    const { setOrderStep, orderStep } = await import('../services/production');
    const { getOrderDetail } = await import('../services/orders');
    const x = await setupSale();
    const o = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [
      { key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', qty: 1, unitPriceCents: 18900, unitCostCents: 0 },
      { key: uid(), variantId: x.fusionHdV.id, productId: x.fusionHd.id, category: 'numerique', productName: 'Fusion HD', variantName: null, qty: 1, unitPriceCents: 3000, unitCostCents: 0 }] }, 'validee');
    const steps = async () => (await sel<{ status: string }>('SELECT status FROM production_tasks WHERE order_id=? ORDER BY status', [o.id])).map((r) => r.status);
    expect(orderStep((await getOrderDetail(o.id))!.order.prod_statuses)).toBe('a_realiser');
    expect(await setOrderStep(o.id, 'commande_fournisseur')).toBe(1);   // le fichier numérique reste à son étape
    expect(await steps()).toEqual(['a_realiser', 'commande_fournisseur']);
    expect(await setOrderStep(o.id, 'livre')).toBe(2);
    expect(await steps()).toEqual(['livre', 'livre']);
    expect(orderStep('livre,recu')).toBe('recu');
  });

  it('chèque à encaisser plus tard : commande payée, hors compta jusqu’à « Encaissé »', async () => {
    const { receipts, declarationFor } = await import('../services/compta');
    const { deferredCheques, markChequeCashed, setChequeCashOn, getOrderDetail } = await import('../services/orders');
    const { requiredActions } = await import('../services/actions');
    const { cashForecast } = await import('../services/agenda');
    const x = await setupSale();
    const o = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id),
      items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', qty: 1, unitPriceCents: 18900, unitCostCents: 6000 }] }, 'validee');
    await expect(addPayment(o.id, { amount_cents: 18900, method: 'carte', paid_at: '2027-02-01', cash_on: '2027-03-01' })).rejects.toThrow('chèque');
    await expect(addPayment(o.id, { amount_cents: 18900, method: 'cheque', paid_at: '2027-02-01', cash_on: '2027-01-01' })).rejects.toThrow('suivre');
    await addPayment(o.id, { amount_cents: 18900, method: 'cheque', paid_at: '2027-02-01', cash_on: '2027-03-01', note: 'BNP 1234' });
    const det = await getOrderDetail(o.id);
    expect(det!.order.paid_cents).toBe(18900);                       // commande payée
    expect(await receipts('2027-01-01', '2027-12-31')).toEqual([]);  // hors livre des recettes
    expect((await declarationFor('2027-01-01', '2027-12-31')).total_cents).toBe(0);
    const [c] = await deferredCheques();
    expect(c).toMatchObject({ amount_cents: 18900, cash_on: '2027-03-01' });
    expect((await cashForecast('2027-02-15')).d30_cents).toBe(18900);
    expect((await requiredActions('2027-02-15')).list.some((a) => a.kind === 'cheque')).toBe(false);
    await setChequeCashOn(c.id, '2027-02-10');
    expect((await requiredActions('2027-02-15')).list.find((a) => a.kind === 'cheque')?.title).toContain('à encaisser');
    await markChequeCashed(c.id, '2027-02-16');
    expect(await deferredCheques()).toEqual([]);
    const book = await receipts('2027-01-01', '2027-12-31');
    expect(book.map((r) => [r.date, r.amount_cents, r.method])).toEqual([['2027-02-16', 18900, 'Chèque différé']]);
    expect((await declarationFor('2027-02-01', '2027-02-28')).total_cents).toBe(18900);
  });

  it('livre des recettes = encaissements datés ; déclaration figée ; chevauchement refusé ; dépenses ; bilan', async () => {
    const { receipts, declarationFor, recordDeclaration, listDeclarations, addGeneralExpense, purchases, yearSummary, nextDeclaration } = await import('../services/compta');
    const { setSetting } = await import('../services/base');
    const x = await setupSale();
    const draft = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id),
      items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', qty: 1, unitPriceCents: 18900, unitCostCents: 6000 }] }, 'validee');
    await addPayment(draft.id, { amount_cents: 5000, method: 'virement', paid_at: '2026-10-05' }); // acompte
    await addPayment(draft.id, { amount_cents: 13900, method: 'carte', paid_at: '2026-12-02' });   // solde
    expect((await receipts('2026-09-01', '2026-11-30')).map((r) => r.amount_cents)).toEqual([5000]);
    const d = await declarationFor('2026-09-01', '2026-11-30');
    expect(d).toMatchObject({ total_cents: 5000, ca_services_cents: 5000, social_cents: 1060 });
    await setSetting('activity_start', '2026-09-15');
    // calendar months from the activity start: Septembre (dès le 15) → Décembre (en cours) ; the first undeclared closed month is proposed
    let n = await nextDeclaration('2026-12-05');
    expect(n).toMatchObject({ start: '2026-09-15', end: '2026-09-30', ready: true, configured: true });
    expect(n.periods.map((x) => x.label)).toEqual(['Septembre 2026', 'Octobre 2026', 'Novembre 2026', 'Décembre 2026']);
    const { addDeclarationFile, listDeclarationFiles, getDeclarationFile, deleteDeclaration } = await import('../services/compta');
    const sep = await recordDeclaration('2026-09-15', '2026-09-30', '2026-10-20', null, [{ name: 'urssaf-septembre.pdf', bytes: new Uint8Array([37, 80, 68, 70]) }]);
    n = await nextDeclaration('2026-12-05');
    expect(n).toMatchObject({ start: '2026-10-01', end: '2026-10-31' });
    expect(n.periods[0].declared).toBe(true);
    const files = await listDeclarationFiles();
    expect(files.map((f) => [f.declaration_id, f.name, f.mime, f.size])).toEqual([[sep, 'urssaf-septembre.pdf', 'application/pdf', 4]]);
    expect([...(await getDeclarationFile(files[0].id))!.bytes]).toEqual([37, 80, 68, 70]);
    await addDeclarationFile(sep, { name: 'recu.png', bytes: new Uint8Array([1]) });
    await expect(addDeclarationFile('nope', { name: 'x.pdf', bytes: new Uint8Array([1]) })).rejects.toThrow('introuvable');
    await deleteDeclaration(sep);
    expect(await listDeclarationFiles()).toEqual([]);
    await recordDeclaration('2026-09-15', '2026-11-30', '2026-12-10');
    await expect(recordDeclaration('2026-11-01', '2026-12-31', '2027-01-10')).rejects.toThrow('chevauche');
    expect((await listDeclarations())[0]).toMatchObject({ ca_services_cents: 5000, declared_at: '2026-12-10' });
    expect((await nextDeclaration('2027-01-03')).start).toBe('2026-12-01');
    await addGeneralExpense({ date: '2026-11-10', category: 'logiciels', label: 'Lightroom', supplier: 'Adobe', amount_cents: 1199, method: null, note: null });
    const p = await purchases('2026-01-01', '2026-12-31');
    expect(p.general_cents).toBe(1199);
    const y = await yearSummary(2026);
    expect(y.total_cents).toBe(18900);
    expect(y.net_cents).toBe(18900 - p.total_cents - y.charges_cents);
    expect(y.vatCeiling).toBeLessThan(3750000); // prorated: activity started in 2026
  });
});

describe('prestation déjà signée', () => {
  it('client + lignes libres + acompte daté → commande validée, livre des recettes, suivi ; numérotation des factures reprise', async () => {
    const { createPrestation } = await import('../services/prestations');
    const { receipts } = await import('../services/compta');
    const { setSetting } = await import('../services/base');
    await expect(createPrestation({ family: { name: 'Dupont' }, kind: 'mariage', title: '', date: null, signedAt: null, delivered: false,
      lines: [{ label: 'Forfait', qty: 1, unit_cents: 10000 }], payments: [{ date: '2026-09-01', amount_cents: 20000, method: 'virement' }] })).rejects.toThrow('dépassent');
    const r = await createPrestation({ family: { name: 'Martin', first: 'Julie & Tom', email: 'jt@example.fr' }, kind: 'mariage', title: '', date: '2027-06-12', signedAt: '2026-08-20', delivered: false,
      lines: [{ label: 'Forfait mariage journée', qty: 1, unit_cents: 200000 }, { label: 'Album 30 × 30', qty: 1, unit_cents: 30000 }],
      payments: [{ date: '2026-09-20', amount_cents: 69000, method: 'virement' }] });
    const d = (await getOrderDetail(r.orderId))!;
    expect(d.order).toMatchObject({ status: 'validee', total_cents: 230000, paid_cents: 69000, session_name: 'Mariage Julie & Tom Martin' });
    expect(d.order.validated_at?.slice(0, 10)).toBe('2026-08-20');
    expect((await receipts('2026-09-01', '2026-09-30')).map((x) => x.amount_cents)).toEqual([69000]);
    const reg = (await sel<{ quote_signed_at: string; appt_status: string }>('SELECT quote_signed_at, appt_status FROM session_registrations'))[0];
    expect(reg).toMatchObject({ quote_signed_at: '2026-08-20', appt_status: 'a_venir' });
    // invoices already issued outside the software: numbering continues after them
    await setSetting('legal_name', 'Mathieu Exemple'); await setSetting('legal_address', '1 rue des Iris'); await setSetting('siret', '123');
    const y = new Date().getFullYear();
    await setSetting(`invoice_external_last_${y}`, '4');
    const { issueInvoice } = await import('../services/invoices');
    expect((await issueInvoice(r.orderId)).row.number).toBe(`F${y}-0005`);
  });
});

describe('univers de séance', () => {
  it('existing data become the Iris universe (idempotent), products stay common', async () => {
    const { listUniverses, applyIrisUniverse } = await import('../services/universes');
    const u = await listUniverses();
    expect(u.map((x) => x.name)).toEqual(['Iris']);
    expect((await listStyles()).every((s) => s.universe_id === u[0].id)).toBe(true);
    expect((await listProducts()).every((p) => p.universe_ids.length === 1 && p.universe_ids[0] === u[0].id)).toBe(true);
    expect((await listVariants()).every((v) => v.universe_ids.length === 0)).toBe(true); // follow their product
    expect(await applyIrisUniverse()).toBe(false);
    expect((await listUniverses()).length).toBe(1);
  });

  it('filters catalogue and templates: common + universe', async () => {
    const { saveUniverse, listUniverses } = await import('../services/universes');
    const { saveStyle, saveProduct, saveVariant, removeVariant } = await import('../services/catalog');
    const iris = (await listUniverses())[0].id;
    const noel = await saveUniverse({ name: 'Noël' });
    await expect(saveUniverse({ name: 'noël' })).rejects.toThrow();
    await saveStyle({ name: 'Boule de Noël', universe_id: noel });
    await saveProduct({ name: 'Carte de vœux', category: 'impression', universe_ids: [noel] });
    expect((await listStyles(false, noel)).map((s) => s.name)).toEqual(['Boule de Noël']);
    expect((await listStyles(false, iris)).some((s) => s.name === 'Boule de Noël')).toBe(false);
    expect((await listProducts(false, noel)).some((p) => p.name === 'Carte de vœux')).toBe(true);
    expect((await listProducts(false, iris)).some((p) => p.name === 'Carte de vœux')).toBe(false);
    const common = await saveProduct({ name: 'Clé USB', category: 'option', universe_ids: [] });
    expect((await listProducts(false, noel)).some((p) => p.id === common)).toBe(true);
    expect((await listProducts(false, iris)).some((p) => p.id === common)).toBe(true);
    // product in several universes, one variant restricted to Iris
    const acry = (await listProducts()).find((p) => p.name === 'Acrylique 3 mm')!;
    await saveProduct({ ...acry, universe_ids: [iris, noel] });
    expect((await listProducts(false, noel)).some((p) => p.id === acry.id)).toBe(true);
    const [v1, v2] = (await listVariants()).filter((v) => v.product_id === acry.id);
    await saveVariant({ ...v1, universe_ids: [iris] });
    const noelVariants = (await listVariants(false, noel)).map((v) => v.id);
    expect(noelVariants).not.toContain(v1.id);
    expect(noelVariants).toContain(v2.id);
    expect((await listVariants(false, iris)).map((v) => v.id)).toContain(v1.id);
    expect((await removeVariant(v1.id))).toBe('deleted');
    expect((await sel("SELECT * FROM catalog_universes WHERE ref_id=?", [v1.id])).length).toBe(0);
    const t = await createTemplate('Tarif Noël', '', undefined, noel);
    expect((await listTemplates(false, noel)).map((x) => x.id)).toContain(t);
    expect((await listTemplates(false, iris)).map((x) => x.id)).not.toContain(t);
  });

  it('a new session takes its universe default template; texts fall back to settings', async () => {
    const { saveUniverse, universeText } = await import('../services/universes');
    const { setSetting } = await import('../services/base');
    const t = await createTemplate('Tarif Halloween');
    const u = await saveUniverse({ name: 'Halloween', default_template_id: t, offers_mail_body: 'Bouh {bonjour}' });
    const sid = await createSession({ name: 'Halloween 2026', universe_id: u });
    const s = await getSession(sid);
    expect(s?.universe_name).toBe('Halloween');
    expect(s?.source_template_id).toBe(t);
    const none = await getSession(await createSession({ name: 'Sans grille', universe_id: u, template_id: null }));
    expect(none?.price_list_id).toBeNull();
    await setSetting('recap_mail_body', 'général');
    expect(await universeText(sid, 'offers_mail_body')).toBe('Bouh {bonjour}');
    expect(await universeText(sid, 'recap_mail_body')).toBe('général');
    const dup = await getSession(await duplicateSession(sid));
    expect(dup?.universe_id).toBe(u);
    expect((await listSessions({ universeId: u })).length).toBe(3);
  });
});

describe('pièces jointes de commande', () => {
  it('ajout (base64 fidèle), type deviné, note, suppression ; supprimées avec la commande', async () => {
    const { createPrestation } = await import('../services/prestations');
    const { addAttachment, listAttachments, getAttachmentBytes, updateAttachment, deleteAttachment, guessKind } = await import('../services/attachments');
    const { deleteOrder } = await import('../services/orders');
    const r = await createPrestation({ family: { name: 'Martin' }, kind: 'mariage', title: '', date: null, signedAt: null, delivered: false,
      lines: [{ label: 'Forfait', qty: 1, unit_cents: 10000 }], payments: [] });
    const bytes = new Uint8Array(70000).map((_, i) => (i * 7) % 256);
    const id = await addAttachment(r.orderId, { name: 'Devis D2026-0003 signé.pdf', bytes });
    await addAttachment(r.orderId, { name: 'capture.png', bytes: new Uint8Array([137, 80, 78, 71]) });
    await expect(addAttachment(r.orderId, { name: 'vide.txt', bytes: new Uint8Array() })).rejects.toThrow('vide');
    const list = await listAttachments(r.orderId);
    expect(list.map((a) => [a.name, a.kind, a.mime])).toEqual(expect.arrayContaining([
      ['Devis D2026-0003 signé.pdf', 'devis_signe', 'application/pdf'], ['capture.png', 'mail', 'image/png']]));
    expect((await getAttachmentBytes(id))!.bytes).toEqual(bytes);
    expect(guessKind('virement mars.jpg', 'image/jpeg')).toBe('paiement');
    await updateAttachment(id, { note: 'signé le 12/11', kind: 'autre' });
    expect((await listAttachments(r.orderId)).find((a) => a.id === id)).toMatchObject({ note: 'signé le 12/11', kind: 'autre' });
    await deleteAttachment(id);
    expect((await listAttachments(r.orderId)).length).toBe(1);
    await deleteOrder(r.orderId, 'test');
    expect((await sel('SELECT * FROM order_attachments')).length).toBe(0);
  });
});

describe('suivi : recettes conservées, devis signé joint, registre des devis', () => {
  const legal = async () => {
    const { setSetting } = await import('../services/base');
    await setSetting('legal_name', 'Mathieu Exemple'); await setSetting('legal_address', '1 rue des Iris, 75000 Paris'); await setSetting('siret', '123 456 789 00012'); await setSetting('mediator', 'CNPM Médiation');
  };
  const prest = async (name: string, paid = 0) => (await import('../services/prestations')).createPrestation({ family: { name }, kind: 'mariage', title: '', date: null, signedAt: null, delivered: false,
    lines: [{ label: 'Forfait', qty: 1, unit_cents: 50000 }], payments: paid ? [{ date: '2026-10-05', amount_cents: paid, method: 'virement' }] : [] });

  it('supprimer une commande réglée garde ses encaissements dans le livre des recettes', async () => {
    const { receipts, declarationFor } = await import('../services/compta');
    const { deleteOrder } = await import('../services/orders');
    await legal();
    const r = await prest('Durand', 20000);
    await deleteOrder(r.orderId, 'erreur');
    const book = await receipts('2026-10-01', '2026-10-31');
    expect(book).toHaveLength(1);
    expect(book[0]).toMatchObject({ amount_cents: 20000, order_id: null, date: '2026-10-05', method: 'Virement' });
    expect(book[0].order_number).toContain('supprimée');
    expect((await declarationFor('2026-10-01', '2026-10-31')).total_cents).toBe(20000);
  });

  it('joindre un devis signé passe le devis en signé et coche l’inscription ; registre des devis', async () => {
    const { issueQuote, listQuotes } = await import('../services/quotes');
    const { addAttachment, updateAttachment } = await import('../services/attachments');
    await legal();
    const r = await prest('Petit');
    const q = await issueQuote(r.orderId);
    expect(q.row.status).toBe('envoye');
    // an unsigned quote file does not change anything
    const a = await addAttachment(r.orderId, { name: 'devis-Petit.pdf', bytes: new Uint8Array([1]) });
    expect((await listQuotes())[0]).toMatchObject({ status: 'envoye', client: expect.stringContaining('Petit'), order_number: expect.any(String) });
    await updateAttachment(a, { kind: 'devis_signe' });
    const [l] = await listQuotes();
    expect(l.status).toBe('signe');
    expect(l.signed_at).toBe(new Date().toISOString().slice(0, 10));
    const reg = (await sel<{ quote_sent_at: string | null; quote_signed_at: string | null }>('SELECT quote_sent_at, quote_signed_at FROM session_registrations WHERE id=(SELECT registration_id FROM orders WHERE id=?)', [r.orderId]))[0];
    expect(reg.quote_signed_at).toBeTruthy();
    expect(reg.quote_sent_at).toBeTruthy();
    // signed quote file on an order without app quote: registration ticked anyway
    const r2 = await prest('Grand');
    await addAttachment(r2.orderId, { name: 'Devis signé Grand.pdf', bytes: new Uint8Array([1]) });
    expect((await sel<{ s: string | null }>('SELECT quote_signed_at s FROM session_registrations WHERE id=(SELECT registration_id FROM orders WHERE id=?)', [r2.orderId]))[0].s).toBeTruthy();
  });
});

describe('photos de séance', () => {
  it('import par famille, favoris CSV Pic-Time, suppression des aperçus sans toucher aux commandes ; n° sur commande validée', async () => {
    const { memoryStore, setPhotoStore } = await import('../lib/photoStore');
    const ph = await import('../services/photos');
    const { setItemPhotos, setDelivery } = await import('../services/orders');
    const store = memoryStore(); setPhotoStore(store);
    const x = await setupSale();
    const b = (n: number) => new Uint8Array([n]);
    const r = await ph.importPhotos(x.sid, x.reg.id, [{ name: '001.jpg', bytes: b(1) }, { name: '002.jpg', bytes: b(2) }, { name: '010.jpg', bytes: b(3) }, { name: 'notes.txt', bytes: b(4) }, { name: 'couv.jpg', bytes: b(5) }]);
    expect(r).toEqual({ imported: 3, skipped: ['notes.txt', 'couv.jpg'] });
    expect((await ph.listPhotos(x.reg.id)).map((p) => p.number)).toEqual(['1', '2', '10']);
    expect(store.files.size).toBe(6); // preview + thumbnail, outside the database
    await ph.importPhotos(x.sid, x.reg.id, [{ name: '002.jpg', bytes: b(9) }]); // re-import replaces
    expect((await ph.listPhotos(x.reg.id)).length).toBe(3);
    const p1 = (await ph.listPhotos(x.reg.id))[0];
    await ph.setRating(p1.id, 4);
    await ph.setRating((await ph.listPhotos(x.reg.id))[2].id, 3);
    const fav = await ph.importFavorites(x.reg.id, 'Filename\n"002.jpg"\n"010.jpg"\n"099.jpg"', 2);
    expect(fav).toEqual({ marked: 2, unknown: ['99'] });
    expect((await ph.listPhotos(x.reg.id)).map((p) => [p.number, p.rating])).toEqual([['1', 4], ['2', 2], ['10', 3]]); // higher app rating kept
    await ph.setRating(p1.id, 9); expect((await ph.listPhotos(x.reg.id))[0].rating).toBe(5);
    await ph.setRating(p1.id, 0);
    expect((await ph.photoCounts(x.sid))[0]).toMatchObject({ n: 3, fav: 2 });
    expect(await ph.previewsUsage()).toEqual([expect.objectContaining({ session_id: x.sid, photos: 3, bytes: 6 })]); // preview + thumbnail sizes
    // sale: pack of 5 digital files, 2 photos chosen now, the others later (validated order)
    const c: Cart = { ...emptyCart(x.sid, x.reg.family_id, x.reg.id),
      items: [{ key: uid(), variantId: x.fusionHdV.id, productId: x.fusionHd.id, category: 'numerique', productName: 'Photo numérique', variantName: 'Fichier HD', qty: 5, unitPriceCents: 1000, unitCostCents: 0, photos: ['2', '10'] }] };
    const saved = await saveCart(c, 'validee');
    const it = (await loadCart(saved.id)).items[0];
    expect(it.photos).toEqual(['2', '10']);
    await setItemPhotos(it.key, ['2', '10', '1']);
    expect((await loadCart(saved.id)).items[0].photos).toEqual(['2', '10', '1']);
    const { setItemOrientation } = await import('../services/orders');
    await setItemOrientation(it.key, 'vertical');
    expect((await loadCart(saved.id)).items[0].printOrientation).toBe('vertical');
    expect(await ph.lightroomList(x.reg.family_id, x.sid, ['2', '99'])).toBe('002, 099');
    const { setInternalNotes } = await import('../services/orders');
    await setInternalNotes(saved.id, '  livrer les fichiers d’abord, pas urgent  ');
    expect((await getOrderDetail(saved.id))!.order.internal_notes).toBe('livrer les fichiers d’abord, pas urgent');
    await setDelivery(saved.id, ' https://www.transfernow.net/dl/abc ', '2026-11-20');
    expect(await one('SELECT delivery_link, delivered_at FROM orders WHERE id=?', [saved.id])).toEqual({ delivery_link: 'https://www.transfernow.net/dl/abc', delivered_at: '2026-11-20' });
    // previews removed: files and rows gone, the order keeps its numbers
    expect(await ph.deletePreviews(x.sid)).toBe(3);
    expect(store.files.size).toBe(0);
    expect(await ph.previewsUsage()).toEqual([]);
    expect((await loadCart(saved.id)).items[0].photos).toEqual(['2', '10', '1']);
  });

  it('brochure personnalisée : couverture, pages « Vos photos », produits illustrés', async () => {
    const { memoryStore, setPhotoStore } = await import('../lib/photoStore');
    const ph = await import('../services/photos');
    const D = await import('../services/documents');
    setPhotoStore(memoryStore());
    const x = await setupSale();
    // no photo: same as the session brochure, at the client's name
    const empty = await D.clientBrochurePdf(x.reg.id);
    expect(empty.photos).toBe(0);
    expect(new TextDecoder('latin1').decode(empty.pdf)).not.toContain('Vos photos');
    const b = (n: number) => new Uint8Array([n]);
    await ph.importPhotos(x.sid, x.reg.id, ['001.jpg', '002.jpg', '003.jpg', '010.jpg'].map((name, i) => ({ name, bytes: b(i) })));
    const ps0 = await ph.listPhotos(x.reg.id);
    await ph.setRating(ps0[1].id, 2); await ph.setRating(ps0[3].id, 5);
    const ps = await ph.listPhotos(x.reg.id);
    const def = await D.clientBrochureOpts();
    expect(def).toEqual({ pages: 'favorites', products: true, productIds: null });
    // by default only digital files and paper prints get the client's photos
    expect(D.usesClientPhoto({ id: 'a', category: 'numerique', name: 'Fichier HD' }, def)).toBe(true);
    expect(D.usesClientPhoto({ id: 'b', category: 'impression', name: 'Tirage photo petit format' }, def)).toBe(true);
    expect(D.usesClientPhoto({ id: 'c', category: 'impression', name: 'Acrylique' }, def)).toBe(false);
    expect(D.usesClientPhoto({ id: 'c', category: 'impression', name: 'Acrylique' }, { ...def, productIds: ['c'] })).toBe(true);
    expect(D.usesClientPhoto({ id: 'a', category: 'numerique', name: 'Fichier HD' }, { ...def, productIds: ['c'] })).toBe(false);
    expect(D.usesClientPhoto({ id: 'a', category: 'numerique', name: 'Fichier HD' }, { ...def, products: false })).toBe(false);
    expect((await D.clientBrochureProducts(x.reg.id)).length).toBeGreaterThan(0);
    let pick = D.pickClientPhotos(ps, null, def);
    expect(pick.cover?.number).toBe('10'); // best rated
    expect(pick.pages.map((p) => p.number)).toEqual(['2', '10']);
    expect(pick.products[0].number).toBe('2'); // favorites first, cover excluded
    pick = D.pickClientPhotos(ps, ps[0].id, { pages: 'all', products: false });
    expect(pick.cover?.number).toBe('1');
    expect(pick.pages).toHaveLength(4);
    expect(pick.products).toEqual([]);
    expect(D.pickClientPhotos(ps.map((p) => ({ ...p, rating: 0 })), null, def).pages).toHaveLength(4); // none rated: all
    expect(D.pickClientPhotos(ps, null, { pages: 'none', products: true }).pages).toEqual([]);
    await D.saveClientBrochureOpts({ pages: 'all', products: true, productIds: ['x'] });
    expect(await D.clientBrochureOpts()).toEqual({ pages: 'all', products: true, productIds: ['x'] });
    await D.setBrochurePhoto(x.reg.id, ps[2].id);
    expect(await D.getBrochurePhoto(x.reg.id)).toBe(ps[2].id);
    const r = await D.clientBrochurePdf(x.reg.id);
    expect(r.photos).toBe(4);
    expect(r.name).toMatch(/^brochure-.+\.pdf$/);
    const txt = new TextDecoder('latin1').decode(r.pdf);
    for (const w of ['Vos photos', '(N° 1)', '(N° 10)', 'Préparé pour']) expect(txt).toContain(w);
  });

  it('dossier de séance : un sous-dossier par famille', async () => {
    const { matchFolders } = await import('../services/photos');
    const regs = [{ id: 'a', family_name: 'Martin', contact_first_name: 'Julie', external_ref: '12' }, { id: 'b', family_name: 'Dupont', contact_first_name: null, external_ref: null },
      { id: 'c', family_name: 'Le Gall', contact_first_name: 'Anne', external_ref: null }];
    expect(matchFolders(['Julie Martin', 'DUPONT', 'Famille Le Gall', '12', 'Inconnu'], regs)).toEqual({
      matched: [{ folder: 'Julie Martin', registrationId: 'a' }, { folder: 'DUPONT', registrationId: 'b' }, { folder: 'Famille Le Gall', registrationId: 'c' }, { folder: '12', registrationId: 'a' }],
      unmatched: ['Inconnu'],
    });
  });
});

describe('mariages', () => {
  it('projet → devis modifiable → signature (acompte 30 %, solde le jour J) → album, livrables ; suppression avant signature', async () => {
    const W = await import('../services/weddings');
    const { issueQuote, listQuotes } = await import('../services/quotes');
    const { setSetting } = await import('../services/base');
    await setSetting('legal_name', 'Mathieu Exemple'); await setSetting('legal_address', '1 rue des Iris, 75000 Paris'); await setSetting('siret', '123 456 789 00012'); await setSetting('mediator', 'CNPM Médiation');
    const id = await W.createWedding({ partner1: 'Julie', partner2: 'Tom Martin', email: 'jt@example.fr', date: '2027-06-12', location: 'Château X', services: 'photo_video' });
    let w = (await W.getWedding(id))!;
    expect(w).toMatchObject({ status: 'devis', deposit_bp: 3000, location: 'Château X', email: 'jt@example.fr', order_id: null });
    expect((await sel<{ name: string }>('SELECT u.name FROM sessions s JOIN universes u ON u.id=s.universe_id WHERE s.id=?', [w.session_id]))[0].name).toBe('Mariage');
    expect((await W.deadlines(w))).toMatchObject({ teaser: '2027-06-27', final: '2027-07-12' });
    // quote lines: free lines with prices typed (photo + video)
    const line = (label: string, cents: number) => ({ key: uid(), variantId: null, productId: null, category: 'prestation', productName: label, variantName: null, compositionKey: null, qty: 1, unitPriceCents: cents, unitCostCents: 0 });
    await W.saveWeddingLines(id, [line('Forfait photo journée', 180000), line('Film 10 min', 120000)], 'option drone à confirmer');
    w = (await W.getWedding(id))!;
    expect(w).toMatchObject({ order_status: 'brouillon', total_cents: 300000 });
    // editing an existing line keeps the new label (regression: only prices were saved)
    const lines = (await W.weddingCart(w)).items;
    await W.saveWeddingLines(id, lines.map((i) => (i.productName === 'Film 10 min' ? { ...i, productName: 'Film 12 min' } : i)), 'option drone à confirmer');
    expect((await W.weddingCart((await W.getWedding(id))!)).items.map((i) => i.productName)).toEqual(['Forfait photo journée', 'Film 12 min']);
    const q = await issueQuote(w.order_id!);
    expect(q.data.instalments?.map((x) => x.amount)).toEqual([90000, 210000]);
    expect(q.data.remarks).toBe('option drone à confirmer'); // wedding remarks printed on the quote
    // wedding quote terms: hers by default ({entreprise} = trade name), editable in Paramètres
    expect(q.data.quoteTerms).toMatch(/^Autorisation de diffusion par .+ dans un cadre promotionnel/);
    const svc = (await W.getWedding(id))!.services;
    const { DEFAULT_WEDDING_QUOTE_TERMS: DT } = await import('../services/invoices');
    expect(DT.photo).toContain('valorisant des photos du mariage'); expect(DT.photo).toContain('modification des photos');
    expect(DT.video).toContain('du teaser du mariage'); expect(DT.video).toContain('modification des vidéos');
    expect(q.data.quoteTerms).toContain(svc === 'photo' ? 'des photos du mariage' : svc === 'video' ? 'du teaser' : 'des photos et du teaser');
    expect(q.data.quoteTerms).not.toContain('{entreprise}');
    const { previewQuote: pq } = await import('../services/quotes');
    const key = { photo: 'wedding_quote_terms_photo', video: 'wedding_quote_terms', photo_video: 'wedding_quote_terms_photo_video' }[svc];
    await setSetting(key, 'Ma condition 1\nMa condition 2');
    expect((await pq(w.order_id!)).quoteTerms).toBe('Ma condition 1\nMa condition 2');
    await setSetting(key, '');
    expect((await pq(w.order_id!)).quoteTerms).toBeNull();
    // multi-line designation and remarks are kept as typed (new quote since the content changed)
    const cur = (await W.weddingCart((await W.getWedding(id))!)).items;
    await W.saveWeddingLines(id, cur.map((i, n) => (n === 0 ? { ...i, productName: 'Forfait photo journée\n- préparatifs\n- cérémonie' } : i)), 'Ligne 1\n\nLigne 3');
    const q1b = await issueQuote(w.order_id!);
    expect(q1b.created).toBe(true);
    expect(q1b.data.lines[0].label).toBe('Forfait photo journée\n- préparatifs\n- cérémonie');
    expect(q1b.data.remarks).toBe('Ligne 1\n\nLigne 3');
    const { invoicePdf } = await import('../lib/pdf');
    expect(invoicePdf(q1b.data).length).toBeGreaterThan(1000);
    // title + formatted description (migration 40): saved, printed as a rich line
    const cur2 = (await W.weddingCart((await W.getWedding(id))!)).items;
    await W.saveWeddingLines(id, cur2.map((i, n) => (n === 0 ? { ...i, productName: 'Forfait photo journée', description: '**Inclus :**\n• préparatifs\n• ==cérémonie==' } : i)), '**Important** : *acompte* à la signature');
    expect((await W.weddingCart((await W.getWedding(id))!)).items[0].description).toBe('**Inclus :**\n• préparatifs\n• ==cérémonie==');
    const q1c = await issueQuote(w.order_id!);
    expect(q1c.data.lines[0]).toMatchObject({ label: 'Forfait photo journée', detail: '**Inclus :**\n• préparatifs\n• ==cérémonie==', rich: true });
    expect(q1c.data.lines[1].rich).toBeUndefined();
    expect(invoicePdf(q1c.data).length).toBeGreaterThan(1000);
    // a quote made before the app, attached to a wedding without any line yet (empty draft holds the documents)
    const idPre = await W.createWedding({ partner1: 'Emma', partner2: 'Léo', date: '2027-08-20', services: 'photo' });
    await expect(W.saveWeddingLines(idPre, [], '')).rejects.toThrow('vide');
    const oPre = await W.saveWeddingLines(idPre, [], '', undefined, true);
    const { addAttachment, listAttachments } = await import('../services/attachments');
    await addAttachment(oPre, { name: 'devis-2025.pdf', bytes: new Uint8Array([37, 80, 68, 70]), kind: 'devis_anterieur' });
    expect((await W.getWedding(idPre))!.order_id).toBe(oPre);
    expect((await listAttachments(oPre)).map((a) => [a.name, a.kind])).toEqual([['devis-2025.pdf', 'devis_anterieur']]);
    await W.deleteWedding(idPre);
    const { weddingContract } = await import('../services/weddingDocs');
    expect((await weddingContract(id)).bytes.length).toBeGreaterThan(1000); // contract table with the rich line
    expect(q.data.instalments?.[1].date).toBe('2027-06-12');
    // balance in 3 instalments
    await W.updateWedding(id, { balance_count: 3 });
    await W.refreshSchedule(id);
    await W.signWedding(id, '2026-12-01');
    w = (await W.getWedding(id))!;
    expect(w).toMatchObject({ status: 'signe', signed_at: '2026-12-01', order_status: 'validee' });
    expect((await listQuotes())[0].status).toBe('signe');
    const plan = JSON.parse((await one<{ p: string }>('SELECT payment_plan p FROM orders WHERE id=?', [w.order_id]))!.p);
    expect(plan.schedule.map((x: { date: string; amount_cents: number }) => [x.date, x.amount_cents])).toEqual([['2026-12-01', 90000], ['2027-04-12', 70000], ['2027-05-12', 70000], ['2027-06-12', 70000]]);
    expect((await sel<{ appt_status: string }>('SELECT appt_status FROM session_registrations WHERE id=?', [w.registration_id]))[0].appt_status).toBe('a_venir');
    // signed: changing prices needs a reason
    await expect(W.saveWeddingLines(id, [line('Forfait photo journée', 150000)], '')).rejects.toThrow('motif');
    // album + deliverables + info sheet + couple renamed
    await W.updateWedding(id, { album_status: 'maquette', teaser_delivered_at: '2027-06-20', partner2: 'Thomas Martin', location: 'Domaine Y' });
    w = (await W.getWedding(id))!;
    expect(JSON.parse(w.album_dates!)).toHaveProperty('maquette');
    expect(w.location).toBe('Domaine Y');
    expect((await one<{ name: string }>('SELECT name FROM families WHERE id=?', [w.family_id]))!.name).toBe('Julie & Thomas Martin');
    await W.setWeddingInfo(id, { civile: 'Mairie, 14 h' });
    expect(JSON.parse((await W.getWedding(id))!.info!)).toEqual({ civile: 'Mairie, 14 h' });
    await expect(W.deleteWedding(id)).rejects.toThrow('signé');
    const D = await import('../services/weddingDocs');
    const c = await D.weddingContract(id);
    expect(new TextDecoder().decode(c.bytes.slice(0, 5))).toBe('%PDF-');
    expect(c.name).toBe('contrat-mariage-julie-thomas-martin.pdf');
    expect((await D.weddingSheet(id, true)).bytes.length).toBeGreaterThan(1000);
    expect((await D.weddingSheet(id, false)).name).toContain('fiche-jour-j');
    const { fillText, DEFAULT_WEDDING_CONTRACT } = await import('../lib/weddingTexts');
    expect(fillText(DEFAULT_WEDDING_CONTRACT, { total: '3 000,00 €' })).toContain('3 000,00 €');
    // a wedding still at quote stage can be deleted
    const id2 = await W.createWedding({ partner1: 'Anne', services: 'photo' });
    await W.saveWeddingLines(id2, [line('Forfait', 1000)], '');
    await W.deleteWedding(id2);
    expect((await W.listWeddings()).map((x) => x.id)).toEqual([id]);
  });
});

describe('agenda et rappels', () => {
  it('rassemble séances, mariages, livrables, échéances, devis, événements ; journées réservées ; rappels', async () => {
    const A = await import('../services/agenda');
    const W = await import('../services/weddings');
    const { issueQuote } = await import('../services/quotes');
    const { setSetting } = await import('../services/base');
    const { todayIso } = await import('../lib/ids');
    const { addDays } = await import('../lib/weddingTexts');
    await setSetting('legal_name', 'Mathieu Exemple'); await setSetting('legal_address', '1 rue des Iris, 75000 Paris'); await setSetting('siret', '123 456 789 00012'); await setSetting('mediator', 'CNPM');
    const today = todayIso();
    const line = (cents: number) => ({ key: uid(), variantId: null, productId: null, category: 'prestation', productName: 'Forfait', variantName: null, compositionKey: null, qty: 1, unitPriceCents: cents, unitCostCents: 0 });
    // a signed wedding 20 days ago: teaser overdue (J+15), final in 10 days; deposit unpaid (overdue)
    const wid = await W.createWedding({ partner1: 'Julie', partner2: 'Tom', date: addDays(today, -20), services: 'photo_video' });
    await W.saveWeddingLines(wid, [line(200000)], '');
    await W.signWedding(wid, addDays(today, -100));
    // a wedding in 30 days, signed, information sheet not received
    const w2 = await W.createWedding({ partner1: 'Anne', date: addDays(today, 30), services: 'photo' });
    await W.saveWeddingLines(w2, [line(100000)], '');
    await W.signWedding(w2, today);
    // a quote sent 40 days ago, expired (validity 30 days)
    const w3 = await W.createWedding({ partner1: 'Léa', date: addDays(today, 200), services: 'photo' });
    await W.saveWeddingLines(w3, [line(50000)], '');
    const q = await issueQuote((await W.getWedding(w3))!.order_id!);
    await run('UPDATE quotes SET valid_until=? WHERE id=?', [addDays(today, -10), q.row.id]);
    // a free event with reminder 3 days before, and a booked day
    await A.saveEvent({ title: 'RDV essayage album', kind: 'rdv', date: addDays(today, 2), start_time: '10:00', remind_days: 3 });
    const blocked = addDays(today, 60);
    await A.saveEvent({ title: 'Prestation entreprise', kind: 'prestation', date: blocked, blocks_day: 1 });
    await expect(A.saveEvent({ title: 'x', date: today, end_date: addDays(today, -1) })).rejects.toThrow('fin');

    const items = await A.agenda(addDays(today, -30), addDays(today, 60));
    const src = (s: string) => items.filter((x) => x.source === s).map((x) => x.title);
    // own « Rendez-vous » events are not mixed up with the registrations' appointments (hidden by default in the agenda)
    expect(items.find((x) => x.title === 'RDV essayage album')).toMatchObject({ source: 'event', kind: 'rdv' });
    expect(items.filter((x) => x.source === 'rdv').every((x) => x.kind === 'inscrit')).toBe(true);
    expect(src('mariage')).toEqual(expect.arrayContaining([expect.stringContaining('Julie & Tom'), expect.stringContaining('Anne')]));
    expect(src('livraison').filter((t) => t.includes('Julie')).length).toBe(2);
    expect((await A.agenda(addDays(today, -120), today)).find((x) => x.source === 'echeance' && x.date === addDays(today, -100))?.title).toContain('600,00');
    expect((await A.bookedOn(blocked)).map((x) => x.title)).toEqual(['Prestation entreprise']);
    expect((await A.bookedOn(addDays(today, 30))).map((x) => x.title)).toEqual([expect.stringContaining('Mariage Anne')]);
    expect((await A.bookedOn(addDays(today, 200))).length).toBe(0); // unsigned wedding = option, not booked

    const r = await A.reminders(today);
    const g = (k: string) => r.filter((x) => x.group === k);
    expect(g('livraison').map((x) => x.late)).toEqual([true]); // teaser late (final due in 10 days: not yet, 7-day window)
    expect(g('fiche').length).toBe(1);
    expect(g('echeance').some((x) => x.late)).toBe(true);
    expect(g('devis').length).toBe(1);
    expect(g('rappel').map((x) => x.title)).toEqual(['RDV essayage album']);
    // delivered teaser disappears from reminders
    await W.updateWedding(wid, { teaser_delivered_at: today });
    expect((await A.reminders(today)).filter((x) => x.group === 'livraison').length).toBe(0);
  });
});

describe('relances, avis, statistiques par univers', () => {
  it('devis sans réponse, échéance impayée, avis après livraison ; « ne pas relancer » ; CA par univers', async () => {
    const W = await import('../services/weddings');
    const F = await import('../services/followups');
    const { issueQuote } = await import('../services/quotes');
    const { setSetting } = await import('../services/base');
    const { setDelivery } = await import('../services/orders');
    const { todayIso } = await import('../lib/ids');
    const { addDays } = await import('../lib/weddingTexts');
    const { fillMail, DEFAULT_REVIEW_MAIL } = await import('../lib/followUpMail');
    for (const [k, v] of [['legal_name', 'Mathieu Exemple'], ['legal_address', '1 rue X'], ['siret', '123 456 789 00012'], ['mediator', 'CNPM']]) await setSetting(k, v);
    const today = todayIso();
    const line = (c: number) => ({ key: uid(), variantId: null, productId: null, category: 'prestation', productName: 'Forfait', variantName: null, compositionKey: null, qty: 1, unitPriceCents: c, unitCostCents: 0 });
    // quote sent 10 days ago, no answer
    const w1 = await W.createWedding({ partner1: 'Léa', date: addDays(today, 200), services: 'photo' });
    await W.saveWeddingLines(w1, [line(150000)], '');
    const q = await issueQuote((await W.getWedding(w1))!.order_id!);
    await run('UPDATE quotes SET issued_at=? WHERE id=?', [addDays(today, -10) + 'T10:00:00.000Z', q.row.id]);
    // signed 100 days ago, deposit unpaid → overdue; delivered 10 days ago → review
    const w2 = await W.createWedding({ partner1: 'Julie', partner2: 'Tom', date: addDays(today, -30), services: 'photo_video' });
    await W.saveWeddingLines(w2, [line(200000)], '');
    await W.signWedding(w2, addDays(today, -100));
    await W.updateWedding(w2, { final_delivered_at: addDays(today, -10) });
    // photo order delivered by TransferNow 3 days ago: too early for a review (7 days)
    const x = await setupSale();
    const o = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [{ key: uid(), variantId: x.fusionHdV.id, productId: x.fusionHd.id, category: 'numerique', productName: 'Photo', variantName: null, qty: 1, unitPriceCents: 5000, unitCostCents: 1000 }] }, 'validee');
    await setDelivery(o.id, 'https://transfernow/x', addDays(today, -3));

    let f = await F.followUps(today);
    const kinds = f.map((x) => x.kind).sort();
    expect(kinds).toEqual(['payment', 'quote', 'review']);
    expect(f.find((x) => x.kind === 'payment')!.title).toContain('2 000,00'); // deposit + balance (wedding passed)
    expect(f.find((x) => x.kind === 'review')!.link).toBe(`/mariages/${w2}`);
    await setSetting('review_delay_days', '2');
    expect((await F.followUps(today)).filter((x) => x.kind === 'review').length).toBe(2);
    // dismissed → gone (review for good, follow-ups for 7 days)
    await F.dismissFollowUp('quote', f.find((x) => x.kind === 'quote')!.id);
    await F.dismissFollowUp('review', o.id);
    f = await F.followUps(today);
    expect(f.map((x) => x.kind).sort()).toEqual(['payment', 'review']);
    expect(f.find((x) => x.kind === 'review')!.id).not.toBe(o.id);
    // review e-mail: link line removed when no Google link
    expect(fillMail(DEFAULT_REVIEW_MAIL, { bonjour: 'Bonjour,', seance: 'X', lien_avis: '', signature: 'M' })).not.toContain('{lien_avis}');
    expect(fillMail(DEFAULT_REVIEW_MAIL, { bonjour: 'Bonjour,', seance: 'X', lien_avis: 'https://g.page/r/abc/review', signature: 'M' })).toContain('https://g.page/r/abc/review');

    const { universeStats } = await import('../services/finance');
    const st = await universeStats();
    const mariage = st.find((u) => u.name === 'Mariage')!, iris = st.find((u) => u.name === 'Sans univers')!; // séance créée sans univers
    expect(mariage).toMatchObject({ orders: 1, sales_cents: 200000, avg_basket_cents: 200000 });
    expect(iris).toMatchObject({ orders: 1, sales_cents: 5000, supplier_cents: 1000, margin_cents: 4000, margin_rate_bp: 8000 });
    expect(mariage.share_bp + iris.share_bp).toBe(10000);
  });
});

describe('BAT', () => {
  it('copie filigranée, versions (la précédente est remplacée), validé / corrections, rappel sans réponse', async () => {
    const P = await import('../services/proofs');
    const { reminders } = await import('../services/agenda');
    const { todayIso } = await import('../lib/ids');
    const { addDays } = await import('../lib/weddingTexts');
    const x = await setupSale();
    const o = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', qty: 1, unitPriceCents: 18900, unitCostCents: 6000 }] }, 'validee');
    await expect(P.addProofs(o.id, [{ name: 'montage.tif', bytes: new Uint8Array([1]) }])).rejects.toThrow('JPEG');
    expect(await P.addProofs(o.id, [{ name: 'Acrylique 40x40.jpg', bytes: new Uint8Array([1, 2]) }, { name: 'Tirage 13x18.jpg', bytes: new Uint8Array([3]) }])).toBe(2);
    let l = await P.listProofs(o.id);
    expect(l.map((p) => [p.label, p.version, p.status])).toEqual([['Acrylique 40x40', 1, 'a_envoyer'], ['Tirage 13x18', 1, 'a_envoyer']]);
    expect(await P.proofImage(l[0].id)).toEqual(new Uint8Array([1, 2]));
    // sent 5 days ago (as emailProofs would do), corrections, new version
    await run("UPDATE proofs SET status='envoye', sent_at=?", [addDays(todayIso(), -5)]);
    expect((await reminders()).filter((r) => r.group === 'bat').map((r) => r.late)).toEqual([false, false]);
    await P.setProofStatus(l[0].id, 'corrections', 'recadrer un peu à gauche');
    await P.addProofs(o.id, [{ name: 'acry-v2.jpg', bytes: new Uint8Array([9]) }], 'Acrylique 40x40');
    await P.setProofStatus(l[1].id, 'valide');
    l = await P.listProofs(o.id);
    expect(l.map((p) => [p.label, p.version, p.status])).toEqual([['Acrylique 40x40', 2, 'a_envoyer'], ['Acrylique 40x40', 1, 'remplace'], ['Tirage 13x18', 1, 'valide']]);
    expect((await reminders()).filter((r) => r.group === 'bat').length).toBe(0);
    expect((await sel<{ action: string }>("SELECT action FROM audit_logs WHERE entity='order' AND entity_id=? AND action LIKE 'bat%'", [o.id])).length).toBe(5);
    // a sent / validated BAT can be deleted too (history kept)
    await P.deleteProof(l[2].id);
    expect((await P.listProofs(o.id)).map((p) => p.label)).toEqual(['Acrylique 40x40', 'Acrylique 40x40']);
    expect((await sel("SELECT * FROM audit_logs WHERE entity_id=? AND action='bat_supprime'", [o.id])).length).toBe(1);
    // several at once
    expect(await P.deleteProofs((await P.listProofs(o.id)).map((p) => p.id))).toBe(2);
    expect(await P.listProofs(o.id)).toEqual([]);
    expect((await sel("SELECT * FROM audit_logs WHERE entity_id=? AND action='bat_supprime'", [o.id])).length).toBe(3);
    expect(await P.deleteProofs([])).toBe(0);
  });
});

describe('style « un seul visuel » (puzzle, fusion)', () => {
  it('marque les styles Puzzle à la mise à jour et conseille le format d’un iris', async () => {
    const { saveStyle, singleVisualStyleIds } = await import('../services/catalog');
    const { compositionSketches } = await import('../services/sketches');
    const { adviceFor, visualIris } = await import('../lib/formatsGuide');
    const styles = await listStyles();
    const fusion = styles.find((s) => s.name === 'Fusion')!;
    const collection = styles.find((s) => s.name === 'Collection')!;
    expect(fusion.single_visual).toBe(0);
    await run("UPDATE settings SET value='0' WHERE key='single_visual_styles'");
    const old = await saveStyle({ name: 'Puzzle famille', min_iris: 2, max_iris: 4 });
    await applyDataUpgrades();
    const puzzle = await saveStyle({ name: 'Mosaïque', min_iris: 2, max_iris: 4, single_visual: 1 });
    const ids = await singleVisualStyleIds();
    expect(ids.has(old) && ids.has(puzzle) && !ids.has(fusion.id) && !ids.has(collection.id)).toBe(true);
    expect(adviceFor(visualIris(2, ids.has(puzzle)))?.format).toEqual([20, 20]);
    expect(adviceFor(visualIris(2, ids.has(collection.id)))?.format).toEqual([30, 20]);
    const comp = (styleId: string) => ({ key: styleId, styleId, styleName: 'x', irisCount: 2, feeCents: 0, participantIds: [], participantNames: 'Léa, Tom', instructions: '', orientation: 'horizontal' as 'horizontal' | 'unique' | null });
    const sk = compositionSketches({ compositions: [{ ...comp(puzzle), orientation: 'unique' }, comp(collection.id)], items: [] } as never, ids);
    expect(sk[0]).toMatchObject({ iris: 1, format: [20, 20], orientation: null, names: ['Léa · Tom'] });
    expect(sk[1]).toMatchObject({ iris: 2, format: [30, 20] });
    // sketch without disposition chosen on a single-visual style → one iris ; disposition « un seul iris » on any style → one iris ;
    // another disposition chosen on a puzzle → the iris stay separate
    const sk2 = compositionSketches({ compositions: [{ ...comp(puzzle), orientation: null }, { ...comp(collection.id), orientation: 'unique' as const }, comp(puzzle)].map((c, i) => ({ ...c, key: String(i) })), items: [] } as never, ids);
    expect(sk2.map((x) => x.iris)).toEqual([1, 1, 2]);
    expect(sk2[1].format).toEqual([20, 20]);
    const { arrangementFor } = await import('../lib/formatsGuide');
    expect(arrangementFor(3, 20, 20, 'unique').circles).toHaveLength(1);
  });
});

describe('postproduction : ordre de traitement', () => {
  it('tri manuel, urgence, livraison', async () => {
    const { sortTasks } = await import('../services/production');
    const t = (id: string, priority: number, rank: number | null, desired_delivery: string | null) => ({ id, priority, rank, desired_delivery });
    const list = [t('a', 0, null, '2026-12-20'), t('b', 2, null, '2026-12-30'), t('c', 0, 1, null), t('d', 1, 2, '2026-12-10'), t('e', 2, null, '2026-12-05')];
    expect(sortTasks(list, 'manuel').map((x) => x.id)).toEqual(['c', 'd', 'e', 'b', 'a']);
    expect(sortTasks(list, 'urgence').map((x) => x.id)).toEqual(['e', 'b', 'd', 'a', 'c']);
    expect(sortTasks(list, 'livraison').map((x) => x.id)).toEqual(['e', 'd', 'a', 'b', 'c']);
  });
  it('enregistre urgence et rang des tâches', async () => {
    const { listTasks, setTaskOrder, setTaskPriority, sortTasks } = await import('../services/production');
    const x = await setupSale();
    const comp = () => ({ key: uid(), styleId: x.fusion.id, styleName: 'Fusion', irisCount: 2, feeCents: 0, participantIds: [], participantNames: '', instructions: '' });
    await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), compositions: [comp(), comp(), comp()], items: [] }, 'validee');
    const ids = (await listTasks({ sessionId: x.sid })).map((t) => t.id);
    expect(ids).toHaveLength(3);
    await setTaskOrder([ids[2], ids[0], ids[1]]);
    await setTaskPriority([ids[1]], 2);
    const tasks = await listTasks({ sessionId: x.sid });
    expect(sortTasks(tasks, 'manuel').map((t) => t.id)).toEqual([ids[2], ids[0], ids[1]]);
    expect(sortTasks(tasks, 'urgence')[0].id).toBe(ids[1]);
    expect(tasks.find((t) => t.id === ids[1])!.priority).toBe(2);
  });
});

describe('fichiers numériques à prix libre', () => {
  it('ligne sans montage : prix choisi, fichiers inclus, tâche de postproduction', async () => {
    const { listTasks } = await import('../services/production');
    const x = await setupSale();
    const line = { key: uid(), variantId: null, productId: null, category: 'numerique', productName: 'Fichiers numériques', variantName: 'Iris Léa HD, Iris Tom HD, photos n° 12, 15', compositionKey: null, qty: 1, unitPriceCents: 4500, unitCostCents: 0 };
    const r = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), compositions: [], items: [line] }, 'validee');
    const d = (await getOrderDetail(r.id))!;
    expect(d.order.total_cents).toBe(4500);
    expect(d.cart.items[0]).toMatchObject({ productName: 'Fichiers numériques', variantName: 'Iris Léa HD, Iris Tom HD, photos n° 12, 15', unitPriceCents: 4500 });
    const [t] = await listTasks({ sessionId: x.sid });
    expect(t).toMatchObject({ kind: 'item', item_product: 'Fichiers numériques', item_variant: 'Iris Léa HD, Iris Tom HD, photos n° 12, 15', status: 'a_realiser' });
  });
});

describe('postproduction : suppression de tâches', () => {
  it('supprimée = retirée du suivi, pas recréée à la correction, restaurable', async () => {
    const { listTasks, deleteTasks, restoreTasks } = await import('../services/production');
    const x = await setupSale();
    const comp = () => ({ key: uid(), styleId: x.fusion.id, styleName: 'Fusion', irisCount: 2, feeCents: 0, participantIds: [], participantNames: '', instructions: '' });
    const r = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), compositions: [comp(), comp()], items: [] }, 'validee');
    const [a, b] = await listTasks({ sessionId: x.sid });
    await deleteTasks([a.id]);
    expect((await listTasks({ sessionId: x.sid })).map((t) => t.id)).toEqual([b.id]);
    expect((await listTasks({ sessionId: x.sid, deleted: true })).map((t) => t.id)).toEqual([a.id]);
    // correcting the order does not bring the task back
    await saveCart(await loadCart(r.id), 'validee', 'correction');
    expect(await listTasks({ sessionId: x.sid })).toHaveLength(1);
    await restoreTasks([a.id]);
    expect(await listTasks({ sessionId: x.sid })).toHaveLength(2);
    expect(await listTasks({ sessionId: x.sid, deleted: true })).toHaveLength(0);
  });
});

describe('tableau de bord : actions requises', () => {
  it('brouillon ancien, commande non livrée, tâche urgente, séance sans suite, sauvegarde ; reporter / ignorer', async () => {
    const A = await import('../services/actions');
    const { listTasks, setTaskPriority } = await import('../services/production');
    const { setSetting } = await import('../services/base');
    const x = await setupSale();
    const today = '2027-03-01';
    // no backup yet → backup action ; session in the past with a family received and no order
    await run('UPDATE sessions SET date=? WHERE id=?', ['2027-02-10', x.sid]);
    let r = await A.requiredActions(today);
    expect(r.list.map((a) => a.kind).sort()).toEqual(['sauvegarde', 'seance']);
    // a draft cart for that family, last touched 5 days ago (delay 3) → draft action, session no longer « sans suite »
    const comp = { key: uid(), styleId: x.fusion.id, styleName: 'Fusion', irisCount: 2, feeCents: 5000, participantIds: [], participantNames: '', instructions: '' };
    const d = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), compositions: [comp], items: [] }, 'brouillon');
    await run('UPDATE orders SET updated_at=? WHERE id=?', ['2027-02-24T10:00:00.000Z', d.id]);
    await setSetting('last_backup', '2027-02-28T09:00:00.000Z');
    r = await A.requiredActions(today);
    expect(r.list.map((a) => a.kind)).toEqual(['brouillon']);
    expect(r.list[0]).toMatchObject({ days: 5, late: false, link: `/vente/commande/${d.id}` });
    // validated 30 days ago (delay 21), not delivered, one task marked urgent
    await saveCart({ ...(await loadCart(d.id)) }, 'validee');
    await run('UPDATE orders SET validated_at=? WHERE id=?', ['2027-01-30T10:00:00.000Z', d.id]);
    const [t] = await listTasks({ sessionId: x.sid });
    await setTaskPriority([t.id], 2);
    r = await A.requiredActions(today);
    expect(r.list.map((a) => a.kind)).toEqual(['urgent', 'livraison']);
    expect(r.list[1]).toMatchObject({ days: 30, late: false });
    // snooze 7 days, ignore for good, show again
    await A.snoozeAction(r.list[1].key, 7, today);
    await A.snoozeAction(r.list[0].key, null, today);
    expect((await A.requiredActions(today))).toMatchObject({ list: [], hidden: 2 });
    expect((await A.requiredActions('2027-03-09')).list.map((a) => a.kind)).toContain('livraison');
    await A.showAllActions();
    expect((await A.requiredActions(today)).list).toHaveLength(2);
  });
});

describe('catalogue : produit dupliqué, coût fournisseur partagé', () => {
  it('la copie garde description, variantes et le même tarif fournisseur ; une variante peut pointer un tarif lié ailleurs', async () => {
    const { saveSupplier, saveSupplierProduct, addSupplierPrice, variantCosts } = await import('../services/suppliers');
    const { saveProduct, saveVariant, duplicateProduct } = await import('../services/catalog');
    const sup = await saveSupplier({ name: 'Labo test' });
    const pid = await saveProduct({ name: 'Tirage iris', category: 'impression', description: 'Papier mat 250 g', photos_per_unit: null, needs_composition: 1 });
    const [v] = (await listVariants(true)).filter((x) => x.product_id === pid);
    const sp = await saveSupplierProduct({ supplier_id: sup, name: 'Tirage 30x45', format: '30x45', variant_id: v.id });
    await addSupplierPrice(sp, { price_cents: 1000, price_is_ttc: true, vat_bp: 2000 }); // fictitious
    const base = (await variantCosts()).get(v.id)!.cost;
    expect(base).toBeGreaterThan(0);
    const nid = await duplicateProduct(pid);
    const copy = (await listProducts(true)).find((p) => p.id === nid)!;
    expect(copy).toMatchObject({ name: 'Tirage iris (copie)', description: 'Papier mat 250 g', needs_composition: 1 });
    const [cv] = (await listVariants(true)).filter((x) => x.product_id === nid);
    expect(cv.preferred_supplier_product_id).toBe(sp);
    expect((await variantCosts()).get(cv.id)!.cost).toBe(base);
    // a brand-new variant pointing to that same supplier price gets its cost too
    const nv = await saveVariant({ product_id: nid, name: 'Autre', preferred_supplier_product_id: sp });
    expect((await variantCosts()).get(nv)!.cost).toBe(base);
    // a new supplier price updates both
    await addSupplierPrice(sp, { price_cents: 2000, price_is_ttc: true, vat_bp: 2000 });
    const c = await variantCosts();
    expect(c.get(cv.id)!.cost).toBe(c.get(v.id)!.cost);
    expect(c.get(v.id)!.cost).toBeGreaterThan(base);
  });
});

describe('catalogue : supprimer un produit', () => {
  it('jamais vendu → supprimé (tarif fournisseur conservé, délié) ; vendu → archivé', async () => {
    const { saveProduct, removeProduct } = await import('../services/catalog');
    const { saveSupplier, saveSupplierProduct } = await import('../services/suppliers');
    const pid = await saveProduct({ name: 'Boule test', category: 'impression' });
    const [v] = (await listVariants(true)).filter((x) => x.product_id === pid);
    const sp = await saveSupplierProduct({ supplier_id: await saveSupplier({ name: 'Labo' }), name: 'Boule', variant_id: v.id });
    expect(await removeProduct(pid)).toBe('deleted');
    expect((await listProducts(true)).some((p) => p.id === pid)).toBe(false);
    expect((await one<{ variant_id: string | null }>('SELECT variant_id FROM supplier_products WHERE id=?', [sp]))!.variant_id).toBeNull();
    const x = await setupSale();
    const line = { key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', compositionKey: null, qty: 1, unitPriceCents: 18900, unitCostCents: 0 };
    await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), compositions: [], items: [line] }, 'validee');
    expect(await removeProduct(x.acry.id)).toBe('archived');
    expect((await listProducts(true)).find((p) => p.id === x.acry.id)).toMatchObject({ archived: 1, active: 0 });
  });
});

describe('catalogue : pack détaillé en parties (Boule 1 + Tirages 5)', () => {
  it('photos par pack = somme des parties ; une seule partie refusée ; chaque photo garde sa partie dans la commande', async () => {
    const { saveProduct, duplicateProduct } = await import('../services/catalog');
    const slots = JSON.stringify([{ label: 'Boule', count: 1 }, { label: 'Tirages', count: 5 }]);
    await expect(saveProduct({ name: 'Pack 1 partie', category: 'impression', photos_per_unit: 3, photo_slots: JSON.stringify([{ label: 'Tirages', count: 3 }]) })).rejects.toThrow(/deux parties/);
    const pid = await saveProduct({ name: 'Pack magie de Noël', category: 'impression', photos_per_unit: 2, photo_slots: slots });
    const get = async (id: string) => (await listProducts(true)).find((p) => p.id === id)!;
    expect(await get(pid)).toMatchObject({ photos_per_unit: 6, photo_slots: slots });
    expect((await get(await duplicateProduct(pid))).photo_slots).toBe(slots);
    // 1 photo per unit → no parts kept
    expect((await get(await saveProduct({ name: 'Tirage seul', category: 'impression', photos_per_unit: 1, photo_slots: slots }))).photo_slots).toBeNull();
    const [v] = (await listVariants(true)).filter((x) => x.product_id === pid);
    const x = await setupSale();
    const photos = ['12', '3', '15', '', '', ''];
    const id = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [{ key: uid(), variantId: v.id, productId: pid, category: 'impression', productName: 'Pack magie de Noël', variantName: v.name, compositionKey: null, qty: 1, unitPriceCents: 5000, unitCostCents: 0, photos }] }, 'brouillon');
    const [it] = (await loadCart(id.id)).items;
    expect(it.photos).toEqual(photos);
    expect(it.photoSlots).toEqual(JSON.parse(slots));
    expect(it.photosPerUnit).toBe(6);
  });
});

describe('catalogue : cadre proposé sous des impressions', () => {
  it('frame_for enregistré sur un produit Options, ignoré pour les autres catégories, copié à la duplication', async () => {
    const { saveProduct, frameFor, duplicateProduct } = await import('../services/catalog');
    const print = await saveProduct({ name: 'Tirage Noël', category: 'impression' });
    const frame = await saveProduct({ name: 'Cadre Flybox', category: 'option', frame_for: JSON.stringify([print]) });
    const get = async (id: string) => (await listProducts(true)).find((p) => p.id === id)!;
    expect(frameFor(await get(frame))).toEqual([print]);
    const other = await saveProduct({ name: 'Boule', category: 'impression', frame_for: JSON.stringify([print]) });
    expect(frameFor(await get(other))).toEqual([]);
    expect(frameFor(await get(await duplicateProduct(frame)))).toEqual([print]);
  });
});

describe('catalogue : photos de produit et catalogues PDF', () => {
  it('photo principale + défilé ; retirer / promouvoir ; duplication ; catalogue PDF lié à une page', async () => {
    const C = await import('../services/catalog');
    const { batch } = await import('../services/base');
    const now = new Date().toISOString();
    await batch([{ sql: 'INSERT INTO media (id, thumb, full, created_at) VALUES (?,?,?,?),(?,?,?,?),(?,?,?,?)', params: ['m1', 't1', 'f', now, 'm2', 't2', 'f', now, 'm3', 't3', 'f', now] }]);
    const pid = await C.saveProduct({ name: 'Boule', category: 'impression', media_id: 'm1' });
    await batch([{ sql: 'INSERT INTO product_media (id, product_id, media_id, sort) VALUES (?,?,?,?),(?,?,?,?)', params: ['pm2', pid, 'm2', 1, 'pm3', pid, 'm3', 2] }]);
    expect((await C.listProductPhotos(pid)).map((x) => x.media_id)).toEqual(['m1', 'm2', 'm3']);
    expect((await C.productGalleries()).get(pid)!.map((g) => g.mediaId)).toEqual(['m2', 'm3']);
    await C.setProductCover(pid, 'pm3');
    expect((await C.listProductPhotos(pid)).map((x) => x.media_id)).toEqual(['m3', 'm2', 'm1']);
    await C.removeProductPhoto(pid, 'cover');
    expect((await C.listProductPhotos(pid)).map((x) => x.media_id)).toEqual(['m2', 'm1']);
    const copy = await C.duplicateProduct(pid);
    expect((await C.listProductPhotos(copy)).map((x) => x.media_id)).toEqual(['m2', 'm1']);
    // supplier catalogue
    await expect(C.addCatalogDoc('X', 'x.jpg', new Uint8Array([1]))).rejects.toThrow('PDF');
    const doc = await C.addCatalogDoc('Catalogue Noël', 'noel.pdf', new TextEncoder().encode('%PDF-1.4 test'));
    await C.saveProduct({ ...(await listProducts(true)).find((p) => p.id === pid)!, catalog_doc_id: doc, catalog_page: 4 });
    expect((await listProducts(true)).find((p) => p.id === pid)).toMatchObject({ catalog_doc_id: doc, catalog_page: 4 });
    expect(new TextDecoder().decode((await C.catalogDocBytes(doc))!)).toBe('%PDF-1.4 test');
    expect((await C.listCatalogDocs())[0]).toMatchObject({ name: 'Catalogue Noël', products: 1 });
    await C.deleteCatalogDoc(doc);
    expect((await listProducts(true)).find((p) => p.id === pid)).toMatchObject({ catalog_doc_id: null, catalog_page: null });
  });
});

describe('univers : thème du mode présentation', () => {
  it('enregistré et relu', async () => {
    const { saveUniverse, getUniverse } = await import('../services/universes');
    const id = await saveUniverse({ name: 'Noël test', present_theme: 'noel' });
    expect((await getUniverse(id))!.present_theme).toBe('noel');
    await saveUniverse({ ...(await getUniverse(id))!, present_theme: null });
    expect((await getUniverse(id))!.present_theme).toBeNull();
  });
});

describe('séances : mariages exclus de la liste', () => {
  it('la séance d’un mariage n’apparaît pas avec excludeWeddings', async () => {
    const W = await import('../services/weddings');
    const id = await W.createWedding({ partner1: 'Julie', services: 'photo' });
    const w = (await W.getWedding(id))!;
    await createSession({ name: 'Iris de printemps' });
    expect((await listSessions()).some((s) => s.id === w.session_id)).toBe(true);
    const list = await listSessions({ excludeWeddings: true });
    expect(list.some((s) => s.id === w.session_id)).toBe(false);
    expect(list.some((s) => s.name === 'Iris de printemps')).toBe(true);
  });
});

describe('tableau de bord : cette semaine', () => {
  it('séance dans 2 jours, RDV de vente aujourd’hui, rien hors de la semaine', async () => {
    const { weekAhead } = await import('../services/agenda');
    const x = await setupSale();
    const today = new Date().toISOString().slice(0, 10);
    const plus = (n: number) => { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    await run('UPDATE sessions SET date=?, start_time=? WHERE id=?', [plus(2), '10:00', x.sid]);
    await run('UPDATE session_registrations SET appt_date=?, appt_time=? WHERE id=?', [today, '14:30', x.reg.id]);
    const late = await createSession({ name: 'Plus tard' });
    await run('UPDATE sessions SET date=? WHERE id=?', [plus(9), late]);
    const w = await weekAhead(today);
    expect(w.days).toHaveLength(7);
    expect(w.days[0].items.map((i) => i.source)).toEqual(['rdv']);
    expect(w.days[2].items.map((i) => i.title)).toContain('Vente');
    expect(w.totals).toMatchObject({ appointments: 1, sessions: 1 });
    expect(w.days.flatMap((d) => d.items).some((i) => i.title === 'Plus tard')).toBe(false);
  });
});

describe('tableau de bord : trésorerie à venir', () => {
  it('échéance en retard, échéances à venir, reste dû sans échéancier', async () => {
    const { cashForecast } = await import('../services/agenda');
    const x = await setupSale();
    const today = new Date().toISOString().slice(0, 10);
    const minus30 = (() => { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 30); return d.toISOString().slice(0, 10); })();
    const line = (cents: number) => ({ key: uid(), variantId: null, productId: null, category: 'numerique', productName: 'Fichiers', variantName: null, compositionKey: null, qty: 1, unitPriceCents: cents, unitCostCents: 0 });
    await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), compositions: [], items: [line(30000)], paymentPlan: { count: 3, first_date: minus30, deposit_bp: 0 } }, 'validee');
    const b = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), compositions: [], items: [line(20000)] }, 'validee');
    await addPayment(b.id, { amount_cents: 5000, method: 'especes', paid_at: today });
    const c = await cashForecast(today);
    expect(c.overdue_cents).toBe(10000);
    expect(c.overdue_cents + c.d30_cents + c.d60_cents + c.d90_cents).toBe(30000);
    expect(c).toMatchObject({ no_plan_cents: 15000, no_plan_orders: 1 });
  });
});

describe('BAT : e-mail devis + BAT + RIB', () => {
  it('demande le devis signé et la confirmation du BAT, mentionne le RIB', async () => {
    const { proofMailBody, DEFAULT_PROOF_QUOTE_MAIL } = await import('../services/proofs');
    const body = proofMailBody(DEFAULT_PROOF_QUOTE_MAIL, { bonjour: 'Bonjour Melanie,', numero: '2026-0021', devis: 'D2026-0007', seance: 'Noël', liste: '• Montage explosion', rib: 'Vous trouverez également mon RIB en pièce jointe si vous souhaitez régler par virement.', signature: 'Mathieu', client: 'Melanie Simon', lien_avis: '' });
    expect(body).toContain('devis D2026-0007');
    expect(body).toContain('le devis signé');
    expect(body).toContain('confirmation du BAT');
    expect(body).toContain('lancer la commande');
    expect(body).toContain('RIB en pièce jointe');
  });
});

describe('postproduction : statut « En attente validation client »', () => {
  it('accepté par la base, dans le flux numérique, données conservées par la reconstruction de la table', async () => {
    const { listTasks, setTaskStatus, setTaskPriority, DIGITAL_FLOW, TASK_STATUS } = await import('../services/production');
    const { MIGRATIONS } = await import('../lib/db/migrations');
    const { db: getDb } = await import('../lib/db');
    const x = await setupSale();
    const comp = { key: uid(), styleId: x.fusion.id, styleName: 'Fusion', irisCount: 2, feeCents: 0, participantIds: [], participantNames: '', instructions: '' };
    await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), compositions: [comp], items: [] }, 'validee');
    const [t] = await listTasks({ sessionId: x.sid });
    await setTaskStatus([t.id], 'attente_validation');
    await setTaskPriority([t.id], 2);
    expect(DIGITAL_FLOW.indexOf('attente_validation')).toBe(DIGITAL_FLOW.indexOf('montage_termine') + 1);
    expect(Object.keys(TASK_STATUS).indexOf('attente_validation')).toBe(Object.keys(TASK_STATUS).indexOf('fichier_pret') - 1);
    // re-running the rebuild keeps every column
    await getDb().batch([{ sql: MIGRATIONS[26] }]); // migration 27 = rebuild of production_tasks
    expect((await listTasks({ sessionId: x.sid }))[0]).toMatchObject({ id: t.id, status: 'attente_validation', priority: 2 });
  });
});

describe('postproduction suit le BAT', () => {
  it('corrections → En cours ; tous les BAT validés → Fichier prêt', async () => {
    const { listTasks, setTaskStatus } = await import('../services/production');
    const { setProofStatus } = await import('../services/proofs');
    const { batch } = await import('../services/base');
    const x = await setupSale();
    const comp = { key: uid(), styleId: x.fusion.id, styleName: 'Fusion', irisCount: 2, feeCents: 0, participantIds: [], participantNames: '', instructions: '' };
    const r = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), compositions: [comp], items: [] }, 'validee');
    const [t] = await listTasks({ sessionId: x.sid });
    const now = new Date().toISOString();
    await batch([{ sql: "INSERT INTO proofs (id, order_id, label, version, file_name, data, status, sent_at, created_at) VALUES ('p1',?,'A',1,'a.jpg','',?,?,?),('p2',?,'B',1,'b.jpg','',?,?,?)", params: [r.id, 'envoye', now.slice(0, 10), now, r.id, 'envoye', now.slice(0, 10), now] }]);
    await setTaskStatus([t.id], 'attente_validation');
    await setProofStatus('p1', 'corrections', 'plus clair');
    expect((await listTasks({ sessionId: x.sid }))[0].status).toBe('en_cours');
    await setTaskStatus([t.id], 'attente_validation');
    await setProofStatus('p1', 'valide');
    expect((await listTasks({ sessionId: x.sid }))[0].status).toBe('attente_validation'); // B still waiting
    await setProofStatus('p2', 'valide');
    expect((await listTasks({ sessionId: x.sid }))[0].status).toBe('fichier_pret');
    // a print item: back to « Impression à commander » once validated
    const line = { key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', compositionKey: null, qty: 1, unitPriceCents: 18900, unitCostCents: 0 };
    const r2 = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), compositions: [], items: [line] }, 'validee');
    const t2 = (await listTasks({ sessionId: x.sid })).find((k) => k.order_id === r2.id)!;
    expect(t2.status).toBe('impression_a_commander');
    await setTaskStatus([t2.id], 'attente_validation');
    await batch([{ sql: "INSERT INTO proofs (id, order_id, label, version, file_name, data, status, sent_at, created_at) VALUES ('p3',?,'C',1,'c.jpg','','envoye',?,?)", params: [r2.id, now.slice(0, 10), now] }]);
    await setProofStatus('p3', 'valide');
    expect((await listTasks({ sessionId: x.sid })).find((k) => k.id === t2.id)!.status).toBe('impression_a_commander');
  });
});

describe('commande : coût fournisseur réel', () => {
  it('remplace l’estimation dans la marge, la rentabilité et les dépenses de la compta ; retour possible à l’estimation', async () => {
    const { setOrderSupplierCost } = await import('../services/orders');
    const { dashboard, profitability } = await import('../services/finance');
    const { purchases } = await import('../services/compta');
    const x = await setupSale();
    const line = { key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', compositionKey: null, qty: 1, unitPriceCents: 18900, unitCostCents: 6000 };
    const r = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), compositions: [], items: [line] }, 'validee');
    expect((await profitability(x.sid)).margin_cents).toBe(18900 - 6000);
    await setOrderSupplierCost(r.id, { cents: 7250, date: '2026-12-01', note: 'Onelab' });
    const d = (await getOrderDetail(r.id))!.order;
    expect(d).toMatchObject({ supplier_cost_cents: 7250, supplier_cost_note: 'Onelab' });
    expect((await profitability(x.sid))).toMatchObject({ margin_cents: 18900 - 7250, supplier_actual_cents: 7250 });
    expect((await dashboard({ sessionId: x.sid })).margin).toBe(18900 - 7250);
    const pu = await purchases('2026-12-01', '2026-12-31');
    expect(pu.supplier.find((p) => p.reference === `commande ${d.number}`)).toMatchObject({ amount_cents: 7250, supplier: 'Onelab', real: 1 });
    await setOrderSupplierCost(r.id, { cents: null });
    expect((await profitability(x.sid)).margin_cents).toBe(18900 - 6000);
  });
});

describe('clients : libellés et absences sans prévenir', () => {
  it('levels, period, labels, warning, e-mail text, merge', async () => {
    const { noShowLevel, periodStart, parseFlagSettings } = await import('../lib/flags');
    expect(noShowLevel(0, [{ min: 1, color: '#f59e0b' }, { min: 2, color: '#ef4444' }])).toBeNull();
    expect(noShowLevel(3, [{ min: 2, color: '#ef4444' }, { min: 1, color: '#f59e0b' }])?.color).toBe('#ef4444');
    expect(periodStart(0, '2026-12-03')).toBeNull();
    expect(periodStart(24, '2026-12-03')).toBe('2024-12-03');
    expect(periodStart(1, '2026-03-31')).toBe('2026-02-28');
    expect(parseFlagSettings('{"levels":[{"min":0,"color":"#fff"}],"statusColors":{"present":"#123456","x":"#000000"}}')).toMatchObject({ levels: [], status: { appt: { present: { color: '#123456' } } }, customAppt: [] });

    const F = await import('../services/flags');
    const { addRegistration, updateRegistration } = await import('../services/registrations');
    const { mergeFamilies } = await import('../services/families');
    await F.saveFlagSettings({ periodMonths: 0, levels: [{ min: 1, color: '#f59e0b' }, { min: 2, color: '#ef4444', label: 'Attention' }], status: { appt: { annule: { color: '#888888' } } }, customAppt: [] });
    await expect(F.saveFlagSettings({ periodMonths: 0, levels: [{ min: 1, color: '#f59e0b' }, { min: 1, color: '#ef4444' }], status: {}, customAppt: [] })).rejects.toThrow();
    const s1 = await createSession({ name: 'Halloween', date: '2024-10-30' });
    const s2 = await createSession({ name: 'Noël', date: '2026-11-28' });
    const s3 = await createSession({ name: 'Printemps', date: '2027-04-10' });
    const a = await addRegistration(s1, { input: { name: 'Durand', contact_first_name: 'Léa', email: 'lea@example.test' } });
    const fam = a.familyId;
    await updateRegistration(a.id, { appt_status: 'absent' });
    const b = await addRegistration(s2, { id: fam });
    await updateRegistration(b.id, { appt_status: 'annule' }); // prévenu : non compté
    expect((await F.familyFlags([fam], '2026-12-03')).get(fam)?.level?.color).toBe('#f59e0b');
    await updateRegistration(b.id, { appt_status: 'absent', appt_time: '14:30' });
    const fl = (await F.familyFlags(undefined, '2026-12-03')).get(fam)!;
    expect(fl.absences.map((x) => x.session)).toEqual(['Noël', 'Halloween']);
    expect(fl.level).toMatchObject({ color: '#ef4444', label: 'Attention' });
    // over the last 12 months only the Noël absence counts
    await F.saveFlagSettings({ periodMonths: 12, levels: [{ min: 1, color: '#f59e0b' }, { min: 2, color: '#ef4444' }], status: {}, customAppt: [] });
    expect((await F.familyFlags([fam], '2026-12-03')).get(fam)?.absences).toHaveLength(1);
    expect(await F.registrationWarning(fam)).toMatch(/1 fois — Noël/);
    // labels
    const t1 = await F.saveTag({ name: 'Client fidèle', color: '#22c55e' });
    await expect(F.saveTag({ name: 'client fidèle', color: '#22c55e' })).rejects.toThrow();
    await expect(F.saveTag({ name: 'X', color: 'rouge' })).rejects.toThrow();
    const t2 = await F.saveTag({ name: 'Retard', color: '#f59e0b' });
    await F.setFamilyTags(fam, [t1, t2, t1]);
    expect((await F.familyFlags([fam])).get(fam)?.tags.map((t) => t.name)).toEqual(['Client fidèle', 'Retard']);
    expect((await F.listTags()).find((t) => t.id === t1)?.families).toBe(1);
    // a family with only a label is flagged; merging keeps the labels
    const other = await addRegistration(s3, { input: { name: 'Durand bis' } });
    await F.setFamilyTags(other.familyId, [t2]);
    await mergeFamilies(other.familyId, fam);
    expect((await F.familyFlags([other.familyId])).get(other.familyId)?.tags.map((t) => t.name).sort()).toEqual(['Client fidèle', 'Retard']);
    await F.deleteTag(t2);
    expect((await F.familyFlags([other.familyId])).get(other.familyId)?.tags.map((t) => t.name)).toEqual(['Client fidèle']);
    // e-mail text
    const { noshowMailBody, noshowMailSubject } = await import('../lib/invoiceMail');
    const body = noshowMailBody({ firstName: 'Léa', client: 'Léa Durand', session: 'Noël', date: '28/11/2026', time: '14:30', signature: 'MF/1.2' });
    expect(body).toContain('Bonjour Léa,');
    expect(body).toContain('le 28/11/2026 à 14h30 pour la séance « Noël »');
    expect(noshowMailSubject('Noël')).toBe('Votre rendez-vous – Noël – MF/1.2');
    await F.saveFlagSettings({ periodMonths: 0, levels: [{ min: 1, color: '#f59e0b' }, { min: 2, color: '#ef4444' }], status: {}, customAppt: [] });
  });

  it('statuses renamed everywhere, custom appointment statuses behave like their base status', async () => {
    const F = await import('../services/flags');
    const { APPT_STATUS, addRegistration, updateRegistration, listRegistrations } = await import('../services/registrations');
    const { TASK_STATUS } = await import('../services/production');
    const { customApptOf } = await import('../lib/flags');
    const base = { periodMonths: 0, levels: [{ min: 1, color: '#f59e0b' }] };
    await F.saveFlagSettings({ ...base, status: { appt: { present: { label: 'Arrivé', color: '#00ff00' } }, task: { livre: { label: 'Remis au client' } } },
      customAppt: [{ id: 'rep', name: 'Reporté', color: '#3b82f6', base: 'annule' }, { id: 'ret', name: 'Pas venu (excusé)', color: '#999999', base: 'absent' }] });
    expect(APPT_STATUS.present).toBe('Arrivé');
    expect(TASK_STATUS.livre).toBe('Remis au client');
    await expect(F.saveFlagSettings({ ...base, status: {}, customAppt: [{ id: 'x', name: 'Absent', color: '#999999', base: 'absent' }] })).rejects.toThrow(/même nom/);
    await expect(F.saveFlagSettings({ ...base, status: {}, customAppt: [{ id: 'x', name: ' ', color: '#999999', base: 'absent' }] })).rejects.toThrow();
    const sid = await createSession({ name: 'Séance', date: '2026-11-01' });
    const r = await addRegistration(sid, { input: { name: 'Leroy' } });
    await updateRegistration(r.id, { appt_status: 'annule', appt_custom: 'rep' });
    const row = (await listRegistrations(sid))[0];
    expect(customApptOf(F.flagSettingsSnapshot(), row.appt_status, row.appt_custom)?.name).toBe('Reporté');
    expect((await F.familyFlags([r.familyId])).get(r.familyId)).toBeUndefined(); // « Reporté » = annulé : pas une absence
    // custom status based on « Absent » counts as an absence
    await updateRegistration(r.id, { appt_status: 'absent', appt_custom: 'ret' });
    expect((await F.familyFlags([r.familyId])).get(r.familyId)?.absences).toHaveLength(1);
    // base status changed elsewhere (e.g. order validated → Terminé): the custom name is no longer shown
    expect(customApptOf(F.flagSettingsSnapshot(), 'termine', 'ret')).toBeNull();
    // removing the custom status and the renames: registrations fall back to their base status, built-in names come back
    await F.saveFlagSettings({ ...base, status: {}, customAppt: [] });
    expect((await listRegistrations(sid))[0].appt_custom).toBeNull();
    expect([APPT_STATUS.present, TASK_STATUS.livre]).toEqual(['Présent', 'Livré']);
    await F.saveFlagSettings({ periodMonths: 0, levels: [{ min: 1, color: '#f59e0b' }, { min: 2, color: '#ef4444' }], status: {}, customAppt: [] });
  });
});

describe('postproduction : clients à relancer', () => {
  it('one row per order awaiting client validation, with contact details and BAT date', async () => {
    const PR = await import('../services/production');
    const x = await setupSale();
    await run("UPDATE families SET phone='06 12 34 56 78', email='famille@example.test', contact_first_name='Léa', notes='Préfère les SMS' WHERE id=?", [x.reg.family_id]);
    const o = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', qty: 1, unitPriceCents: 18900, unitCostCents: 6000 }] }, 'validee');
    expect(await PR.awaitingValidationRows()).toEqual([]);
    const tasks = await PR.listTasks({ sessionId: x.sid });
    await PR.setTaskStatus(tasks.map((t) => t.id), 'attente_validation');
    await run("INSERT INTO proofs (id, order_id, label, data, status, sent_at, created_at) VALUES ('p1', ?, 'Acrylique', 'x', 'envoye', '2026-11-20', '2026-11-20')", [o.id]);
    const rows = await PR.awaitingValidationRows(x.sid, '2026-12-03');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ phone: '06 12 34 56 78', email: 'famille@example.test', first: 'Léa', bat_sent: '2026-11-20', waiting_days: 13, order_number: o.number });
    expect(rows[0].tasks).toContain('Acrylique');
    const line = PR.awaitingCsvRow(rows[0], (d) => d ?? '', (c) => String(c / 100));
    expect(line.slice(0, 4)).toEqual([rows[0].family, 'Léa', '06 12 34 56 78', 'famille@example.test']);
    expect(line).toContain('Préfère les SMS');
    expect(line).toHaveLength(PR.AWAITING_CSV_HEADERS.length);
    // reminders noted (call / SMS) -> last one per order
    const FU = await import('../services/followups');
    expect((await FU.lastValidationReminders()).get(o.id)).toBeUndefined();
    await FU.noteValidationReminder(o.id, 'tel');
    await FU.noteValidationReminder(o.id, 'sms');
    expect((await FU.lastValidationReminders()).get(o.id)).toMatchObject({ via: 'sms' });
    const { DEFAULT_BAT_FOLLOWUP, fillMail } = await import('../lib/followUpMail');
    expect(fillMail(DEFAULT_BAT_FOLLOWUP, { bonjour: 'Bonjour Léa,', numero: o.number, seance: 'Noël', date: '20/11/2026', liste: 'Acrylique', signature: 'MF' })).toContain('Acrylique');
    // other session filter, deleted tasks not listed
    expect(await PR.awaitingValidationRows('autre')).toEqual([]);
    await PR.deleteTasks(tasks.map((t) => t.id));
    expect(await PR.awaitingValidationRows(x.sid)).toEqual([]);
  });
});

describe('bons cadeaux', () => {
  it('vente (recette), numérotation, règlement d’une commande (hors recettes), solde, validité, annulation', async () => {
    const G = await import('../services/giftCards');
    const { receipts } = await import('../services/compta');
    const { getOrderDetail, deletePayment } = await import('../services/orders');
    expect(G.defaultExpiry('2026-12-03', 12)).toBe('2027-12-03');
    expect(G.defaultExpiry('2026-01-31', 1)).toBe('2026-02-28');
    expect(G.defaultExpiry('2026-12-03', 0)).toBeNull();
    expect(await G.giftMonths()).toBe(12);
    await expect(G.saveGiftCard({ kind: 'prestation', amount_cents: 15000, sold_at: '2026-12-03', method: 'carte' })).rejects.toThrow(/prestation/);
    const a = await G.saveGiftCard({ kind: 'montant', amount_cents: 10000, sold_at: '2026-12-03', method: 'carte', buyer_name: 'Marie Durand', beneficiary: 'Léa', expires_at: '2027-12-03' });
    const b = await G.saveGiftCard({ kind: 'prestation', amount_cents: 15000, price_cents: 13500, label: 'Séance iris famille', sold_at: '2026-12-05', method: 'especes' });
    const ga = (await G.getGiftCard(a))!, gb = (await G.getGiftCard(b))!;
    expect([ga.number, gb.number]).toEqual(['BC2026-0001', 'BC2026-0002']);
    expect((await G.findGiftCard('bc2026-1'))?.id).toBe(a);
    expect((await G.findGiftCard('2026-0002'))?.id).toBe(b);
    expect(await G.findGiftCard('xyz')).toBeNull();
    // the book: sale price on the sale date
    let book = await receipts('2026-12-01', '2026-12-31');
    expect(book.filter((r) => r.gift).map((r) => [r.date, r.amount_cents])).toEqual([['2026-12-03', 10000], ['2026-12-05', 13500]]);
    // pay an order with the card: not a new receipt, balance decreases
    const x = await setupSale();
    const o = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', qty: 1, unitPriceCents: 18900, unitCostCents: 6000 }] }, 'validee');
    await expect(G.payWithGiftCard(o.id, a, 12000, '2026-12-10')).rejects.toThrow(/solde du bon/);
    await G.payWithGiftCard(o.id, a, 6000, '2026-12-10');
    expect((await G.getGiftCard(a))).toMatchObject({ used_cents: 6000, balance_cents: 4000, status: 'partiel', uses: 1 });
    book = await receipts('2026-12-01', '2026-12-31');
    expect(book.map((r) => r.amount_cents).sort()).toEqual([10000, 13500].sort());
    const det = (await getOrderDetail(o.id))!;
    expect(det.payments[0]).toMatchObject({ amount_cents: 6000, gift_card_id: a, note: 'Bon cadeau BC2026-0001' });
    expect((await G.giftCardUses(a))[0].order_id).toBe(o.id);
    // locked once used
    await expect(G.saveGiftCard({ ...G.giftInputOf(ga), amount_cents: 20000 })).rejects.toThrow(/déjà été utilisé/);
    await G.saveGiftCard({ ...G.giftInputOf(ga), beneficiary: 'Léa et Tom', design: { theme: 'noel' } });
    expect((await G.getGiftCard(a))!.beneficiary).toBe('Léa et Tom');
    await expect(G.cancelGiftCard(a, true)).rejects.toThrow(/utilisé/);
    // expiry
    await G.payWithGiftCard(o.id, a, 4000, '2026-12-11');
    expect((await G.getGiftCard(a))!.status).toBe('utilise');
    await deletePayment(det.payments[0].id); // balance back
    expect((await G.getGiftCard(a))!.balance_cents).toBe(6000);
    await expect(G.payWithGiftCard(o.id, a, 1000, '2028-01-01')).rejects.toThrow(/expiré/);
    expect((await G.getGiftCard(a, '2028-01-01'))!.status).toBe('expire');
    // cancel an unused card with refund: negative receipt on the cancellation date
    await G.cancelGiftCard(b, true, '2026-12-20');
    expect((await G.getGiftCard(b))).toMatchObject({ status: 'annule', balance_cents: 0 });
    book = await receipts('2026-12-01', '2026-12-31');
    expect(book.filter((r) => r.gift).map((r) => r.amount_cents)).toEqual([10000, 13500, -13500]);
    await expect(G.payWithGiftCard(o.id, b, 1000, '2026-12-21')).rejects.toThrow(/annulé/);
    // PDF visual: value, number, no sale price
    const { pdf, name } = await G.giftCardPdfOf(a);
    const txt = new TextDecoder('latin1').decode(pdf);
    for (const w of ['Bon cadeau', 'BC2026-0001', '100,00', 'Léa et Tom', 'Marie Durand']) expect(txt).toContain(w);
    expect(name).toBe('bon-cadeau-BC2026-0001-lea-et-tom.pdf');
    const tb = new TextDecoder('latin1').decode((await G.giftCardPdfOf(b)).pdf);
    expect(tb).toContain('ance iris famille');
    expect(tb).not.toContain('135,00');
  });
});

describe('rappels de rendez-vous', () => {
  it('familles attendues un jour (RDV ou date de séance), textes, rappel noté', async () => {
    const RM = await import('../services/reminders');
    const x = await setupSale();
    await run("UPDATE sessions SET date='2026-12-12', start_time='10:00', location='Studio' WHERE id=?", [x.sid]);
    await run("UPDATE families SET contact_first_name='Léa', phone='06 00 00 00 01', email='lea@example.test' WHERE id=?", [x.reg.family_id]);
    let rows = await RM.appointmentsOn('2026-12-12');
    expect(rows.map((r) => r.reg_id)).toEqual([x.reg.id]);
    expect(rows[0]).toMatchObject({ time: '10:00', location: 'Studio', reminder_at: null });
    // own appointment on another day
    await run("UPDATE session_registrations SET appt_date='2026-12-13', appt_time='14:30' WHERE id=?", [x.reg.id]);
    expect(await RM.appointmentsOn('2026-12-12')).toEqual([]);
    rows = await RM.appointmentsOn('2026-12-13');
    expect(rows[0].time).toBe('14:30');
    expect(RM.whenLabel('2026-12-13', '2026-12-12')).toMatch(/^demain \(dimanche 13 décembre\)$/);
    const t = await RM.reminderTexts(rows[0], '2026-12-12');
    expect(t.mail).toContain('Bonjour Léa,');
    expect(t.mail).toContain('demain (dimanche 13 décembre) à 14h30');
    expect(t.mail).toContain('(Studio)');
    expect(t.sms).toMatch(/^Bonjour Léa, petit rappel/);
    await run("INSERT INTO settings (key, value) VALUES ('appt_reminder_sms', 'Coucou {prenom} {heure}') ON CONFLICT(key) DO UPDATE SET value=excluded.value");
    expect((await RM.reminderTexts(rows[0])).sms).toBe('Coucou Léa 14h30');
    await RM.noteReminder(x.reg.id, 'sms', '2026-12-12');
    expect((await RM.appointmentsOn('2026-12-13'))[0]).toMatchObject({ reminder_at: '2026-12-12', reminder_via: 'sms' });
    // absent / cancelled: not listed
    await run("UPDATE session_registrations SET appt_status='annule' WHERE id=?", [x.reg.id]);
    expect(await RM.appointmentsOn('2026-12-13')).toEqual([]);
  });
});

describe('relance des anciens clients', () => {
  it('familles des séances passées non inscrites, filtres, invitation notée, texte', async () => {
    const I = await import('../services/invitations');
    const F = await import('../services/flags');
    const { saveUniverse } = await import('../services/universes');
    const { addRegistration, updateRegistration } = await import('../services/registrations');
    const noel = await saveUniverse({ name: 'Noël', present_theme: 'noel' });
    const iris = await saveUniverse({ name: 'Iris essai' });
    const n24 = await createSession({ name: 'Noël 2024', date: '2024-12-01' });
    const n25 = await createSession({ name: 'Noël 2025', date: '2025-12-01' });
    const i25 = await createSession({ name: 'Iris 2025', date: '2025-06-01' });
    const n26 = await createSession({ name: 'Noël 2026', date: '2026-12-12' });
    await run('UPDATE sessions SET universe_id=? WHERE id IN (?,?,?)', [noel, n24, n25, n26]);
    await run('UPDATE sessions SET universe_id=? WHERE id=?', [iris, i25]);
    await run("UPDATE sessions SET location='Studio' WHERE id=?", [n26]);
    const a = await addRegistration(n24, { input: { name: 'Durand', contact_first_name: 'Léa', email: 'lea@example.test' } });
    await addRegistration(n25, { id: a.familyId });
    const b = await addRegistration(n25, { input: { name: 'Martin' } });
    await addRegistration(n26, { id: b.familyId }); // already registered: never listed
    const c = await addRegistration(i25, { input: { name: 'Petit', phone: '06 00 00 00 02' } });
    const d = await addRegistration(n24, { input: { name: 'Leroy' } });
    await updateRegistration(d.id, { appt_status: 'absent' });
    const names = async (f: Parameters<typeof I.pastClients>[1]) => (await I.pastClients(n26, f, '2026-12-03')).map((r) => r.family);
    expect(await names({ universeId: noel })).toEqual(['Durand', 'Leroy']);
    expect(await names({})).toEqual(['Durand', 'Petit', 'Leroy']);
    expect(await names({ universeId: noel, years: 2 })).toEqual(['Durand']);
    expect(await names({ universeId: noel, excludeAbsents: true })).toEqual(['Durand']);
    expect(await names({ onlyBuyers: true })).toEqual([]);
    const t = await F.saveTag({ name: 'Fidèle', color: '#22c55e' });
    await F.setFamilyTags(c.familyId, [t]);
    expect(await names({ tagIds: [t] })).toEqual(['Petit']);
    const durand = (await I.pastClients(n26, { universeId: noel }, '2026-12-03'))[0];
    expect(durand).toMatchObject({ last_session: 'Noël 2025', last_date: '2025-12-01', sessions: 2, invited_at: null });
    const txt = await I.invitationText(durand, n26);
    expect(txt.body).toContain('Bonjour Léa,');
    expect(txt.body).toContain('« Noël 2025 »');
    expect(txt.body).toContain('« Noël 2026 » aura lieu le samedi 12 décembre (Studio)');
    await I.noteInvitation(durand.family_id, n26, 'sms');
    expect((await I.pastClients(n26, { universeId: noel }, '2026-12-03'))[0]).toMatchObject({ invited_via: 'sms' });
    expect((await I.pastClients(n25, {}, '2026-12-03')).find((r) => r.family === 'Durand')?.invited_at ?? null).toBeNull(); // per target session
  });
});

describe('suivi des livraisons', () => {
  it('commandes à livrer, validité du lien saisie, alerte d’expiration, e-mail du lien', async () => {
    const DL = await import('../services/deliveries');
    const { requiredActions } = await import('../services/actions');
    const { setDelivery } = await import('../services/orders');
    const x = await setupSale();
    await run("UPDATE families SET contact_first_name='Léa', email='lea@example.test' WHERE id=?", [x.reg.family_id]);
    const o = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', qty: 1, unitPriceCents: 18900, unitCostCents: 6000 }] }, 'validee');
    await run('UPDATE orders SET validated_at=? WHERE id=?', ['2026-11-01T10:00:00.000Z', o.id]);
    let p = await DL.pendingDeliveries('2026-11-21');
    expect(p.find((r) => r.order_id === o.id)).toMatchObject({ days: 20, paid: false, first: 'Léa' });
    await addPayment(o.id, { amount_cents: 18900, method: 'carte', paid_at: '2026-11-02' });
    expect((await DL.pendingDeliveries('2026-11-21')).find((r) => r.order_id === o.id)?.paid).toBe(true);
    // sent with a link valid 7 days (WeTransfer, TransferNow… : the user enters the duration)
    expect(await DL.defaultLinkDays()).toBeNull();
    await run("INSERT INTO settings (key, value) VALUES ('delivery_link_days', '7') ON CONFLICT(key) DO UPDATE SET value=excluded.value");
    expect(await DL.defaultLinkDays()).toBe(7);
    await setDelivery(o.id, 'https://we.tl/t-abc', '2026-11-20', 7);
    p = await DL.pendingDeliveries('2026-11-21');
    expect(p.find((r) => r.order_id === o.id)).toBeUndefined();
    expect(DL.linkExpiry('2026-11-20', 7)).toBe('2026-11-27');
    expect(await DL.sentLinks('2026-11-21')).toEqual([]); // 6 days left: not yet
    let l = (await DL.sentLinks('2026-11-25')).find((r) => r.order_id === o.id)!;
    expect(l).toMatchObject({ state: 'bientot', days_left: 2, expires_at: '2026-11-27' });
    expect((await requiredActions('2026-11-25')).list.some((a) => a.key === `lien:${o.id}:2026-11-27`)).toBe(true);
    const txt = await DL.deliveryMailText(l);
    expect(txt).toContain('Bonjour Léa,');
    expect(txt).toContain('https://we.tl/t-abc');
    expect(txt).toContain('jusqu’au 27 novembre 2026');
    await DL.noteResend(o.id, 'sms');
    l = (await DL.sentLinks('2026-11-25')).find((r) => r.order_id === o.id)!;
    expect(l.resent_at).toBeTruthy();
    expect((await requiredActions('2026-11-25')).list.some((a) => a.kind === 'lien')).toBe(false); // client already told
    expect((await DL.sentLinks('2026-11-30')).find((r) => r.order_id === o.id)?.state).toBe('expire');
    // no duration entered: no alert, and the expiry line disappears from the e-mail
    await setDelivery(o.id, 'https://we.tl/t-abc', '2026-11-20', null);
    expect(await DL.sentLinks('2026-11-30')).toEqual([]);
    l = (await DL.sentLinks('2026-11-30', true)).find((r) => r.order_id === o.id)!;
    expect(l.state).toBe('inconnu');
    expect(await DL.deliveryMailText(l)).not.toContain('valable');
  });
});

describe('devis : variantes et image de référence', () => {
  it('variante affichée hors total (création ou article), total si retenue, validation refusée ; référence gardée et reprise en postproduction et sur le devis', async () => {
    const O = await import('../services/orders');
    const { buildQuoteData } = await import('../services/quotes');
    const P = await import('../services/production');
    const x = await setupSale();
    const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
    const media = { id: uid() };
    await run("INSERT INTO media (id, mime, thumb, full, created_at) VALUES (?, 'image/jpeg', ?, ?, ?)", [media.id, JPG, JPG, new Date().toISOString()]);
    const line = (cents: number, alternative = false) => ({ key: uid(), variantId: null, productId: null, category: 'impression', productName: 'Acrylique', variantName: alternative ? '40 × 60 cm' : '30 × 45 cm', compositionKey: null, qty: 1, unitPriceCents: cents, unitCostCents: 0, alternative });
    const cart = { ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [line(8000), line(12000, true)] };
    expect(O.totalsOf(cart, []).total_cents).toBe(8000);
    expect(O.totalIfChosen(cart, cart.items[1].key, [])).toBe(20000);
    await expect(saveCart(cart, 'validee')).rejects.toThrow('variantes');
    const o = await saveCart(cart, 'brouillon');
    let c = await loadCart(o.id, false);
    expect(c.items.map((i) => !!i.alternative)).toEqual([false, true]);
    expect((await one<{ total_cents: number }>('SELECT total_cents FROM orders WHERE id=?', [o.id]))!.total_cents).toBe(8000);
    const q = await buildQuoteData(o.id, 'APERÇU');
    expect(q.total).toBe(8000);
    expect(q.lines.map((l) => [l.total, !!l.alternative, l.altTotal ?? null])).toEqual([[8000, false, null], [12000, true, 20000]]);
    // a variant creation takes its products with it
    const comp = { key: uid(), styleId: null, styleName: 'Fusion', irisCount: 2, feeCents: 2000, participantIds: [], participantNames: '', instructions: '', alternative: true, refMediaId: media.id };
    const withComp = { ...c, compositions: [comp], items: [...c.items, { ...line(5000), compositionKey: comp.key }] };
    expect(O.totalsOf(withComp, []).total_cents).toBe(8000);
    expect(O.totalIfChosen(withComp, comp.key, [])).toBe(15000);
    // keep the variant creation, drop the variant print → can be validated
    const kept = { ...withComp, compositions: [{ ...comp, alternative: false }], items: withComp.items.filter((i) => !i.alternative) };
    await saveCart(kept, 'validee');
    c = await loadCart(o.id, false);
    expect(c.compositions[0]).toMatchObject({ refMediaId: media.id });
    expect(c.compositions[0].alternative).toBeFalsy();
    {
      const t = (await P.listTasks({ sessionId: x.sid })).find((r) => r.kind === 'composition')!;
      expect(t.is_reference).toBe(true);
      expect(t.example_thumb).toBeTruthy();
      const q2 = await buildQuoteData(o.id, 'APERÇU');
      expect(q2.sketches?.[0].image).toBeTruthy();
      const { invoicePdf } = await import('../lib/pdf');
      expect(invoicePdf(q2).length).toBeGreaterThan(1000);
      expect(invoicePdf(q).length).toBeGreaterThan(1000);
    }
  });
});

describe('aperçu de commande (Compta)', () => {
  it('lignes, total, règlements et reste à payer', async () => {
    const { orderPreview } = await import('../services/orders');
    const x = await setupSale();
    const items = [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression' as const, productName: 'Acrylique', variantName: '40 × 40 cm', qty: 1, unitPriceCents: 18900, unitCostCents: 0 }];
    const o = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items }, 'validee');
    await addPayment(o.id, { amount_cents: 5000, method: 'virement', paid_at: '2026-12-02' });
    const p = (await orderPreview(o.id))!;
    expect(p.order.number).toBe(o.number);
    expect(p.items.map((i) => [i.product_name, i.qty])).toEqual([['Acrylique', 1]]);
    expect(p.paid_cents).toBe(5000);
    expect(p.order.total_cents - p.paid_cents).toBe(p.order.total_cents - 5000);
    expect(await orderPreview('nope')).toBeNull();
  });
});

describe('tâche manuelle en postproduction', () => {
  it('ajoutée sur une commande, suit le kanban, gardée à la correction, hors liste de réception', async () => {
    const P = await import('../services/production');
    const x = await setupSale();
    const items = [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression' as const, productName: 'Acrylique', variantName: '40 × 40 cm', qty: 1, unitPriceCents: 18900, unitCostCents: 0 }];
    const o = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items }, 'validee');
    await expect(P.createManualTask({ orderId: o.id, title: '  ' })).rejects.toThrow('faire');
    expect((await P.ordersForTask(x.sid)).map((r) => r.id)).toContain(o.id);
    const id = await P.createManualTask({ orderId: o.id, title: 'Refaire le montage', priority: 2, notes: 'photo floue' });
    let t = (await P.listTasks({ sessionId: x.sid })).find((r) => r.id === id)!;
    expect(t).toMatchObject({ kind: 'manuel', title: 'Refaire le montage', status: 'a_realiser', priority: 2, notes: 'photo floue', hasPrint: true });
    expect(P.taskLabel(t)).toBe('Refaire le montage');
    await P.setTaskStatus([id], 'en_cours');
    await P.renameTask(id, 'Refaire le montage Galaxie');
    await saveCart({ ...(await loadCart(o.id, false)) }, 'validee'); // correction de la commande : la tâche reste
    t = (await P.listTasks({ sessionId: x.sid })).find((r) => r.id === id)!;
    expect(t).toMatchObject({ status: 'en_cours', title: 'Refaire le montage Galaxie' });
    expect(await P.setOrderStep(o.id, 'commande_fournisseur')).toBe(2);
    const g = P.receptionGroups(await P.listTasks({ sessionId: x.sid }));
    expect(g[0].lines.map((l) => l.article)).toEqual(['Acrylique 40 × 40 cm']);
  });
});

describe('fichiers HD Iris', () => {
  it('séance Iris : modèle « Fichiers HD Iris » avec le lien du client, envoi depuis la commande', async () => {
    const DL = await import('../services/deliveries');
    const { saveUniverse, IRIS_UNIVERSE } = await import('../services/universes');
    const x = await setupSale();
    await run("UPDATE families SET contact_first_name='Léa', email='lea@example.test' WHERE id=?", [x.reg.family_id]);
    const o = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', qty: 1, unitPriceCents: 18900, unitCostCents: 6000 }] }, 'validee');
    const other = await saveUniverse({ name: 'Noël' });
    await run('UPDATE sessions SET universe_id=? WHERE id=?', [other, x.sid]);
    expect((await DL.deliveryDraft(o.id, 'https://we.tl/t-1', null)).iris).toBe(false);
    const iris = (await sel<{ id: string }>('SELECT id FROM universes WHERE name=?', [IRIS_UNIVERSE]))[0]?.id ?? await saveUniverse({ name: IRIS_UNIVERSE });
    await run('UPDATE sessions SET universe_id=? WHERE id=?', [iris, x.sid]);
    const d = await DL.deliveryDraft(o.id, 'https://www.transfernow.net/dl/ABC', null);
    expect(d).toMatchObject({ iris: true, to: 'lea@example.test', subject: 'Vos créations Iris en haute définition' });
    expect(d.body).toContain('Bonjour Léa,');
    expect(d.body).toContain('vos créations Iris en haute définition, sans filigrane :\n\nhttps://www.transfernow.net/dl/ABC\n');
    expect(d.body).toContain('https://g.page/r/CTnLU0faNma0EAE/review');
    await expect(DL.sendDelivery(o.id, { ...d, link: 'pas un lien', linkDays: null })).rejects.toThrow('https');
    const g = globalThis as unknown as { window?: { location: { href: string } } };
    g.window = { location: { href: '' } };
    await DL.sendDelivery(o.id, { ...d, link: 'https://www.transfernow.net/dl/ABC', linkDays: 14 });
    expect(decodeURIComponent(g.window.location.href)).toContain('mailto:lea@example.test');
    delete g.window;
    const row = (await sel<{ delivery_link: string; delivered_at: string; delivery_link_days: number }>('SELECT delivery_link, delivered_at, delivery_link_days FROM orders WHERE id=?', [o.id]))[0];
    expect(row).toMatchObject({ delivery_link: 'https://www.transfernow.net/dl/ABC', delivery_link_days: 14 });
    expect(row.delivered_at).toBeTruthy();
  });
});

describe('bilan de séance', () => {
  it('fréquentation, taux de commande, panier moyen, meilleures ventes, coûts et marge ; PDF', async () => {
    const BR = await import('../services/sessionReport');
    const { addExpense } = await import('../services/finance');
    const x = await setupSale();
    await run("UPDATE session_registrations SET appt_status='termine' WHERE id=?", [x.reg.id]);
    const fam2 = await one<{ id: string }>("SELECT id FROM families WHERE id<>? LIMIT 1", [x.reg.family_id]);
    const { addRegistration } = await import('../services/registrations');
    if (fam2) { await addRegistration(x.sid, { id: fam2.id }); await run("UPDATE session_registrations SET appt_status='absent' WHERE session_id=? AND family_id=?", [x.sid, fam2.id]); }
    await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', qty: 2, unitPriceCents: 18900, unitCostCents: 6000 }] }, 'validee');
    await addExpense({ session_id: x.sid, category: 'location', label: 'Salle', amount_cents: 5000, date: '2026-11-30' });
    const r = await BR.sessionReport(x.sid);
    expect(r).toMatchObject({ present: 1, buyers: 1, orderRate: 1, avgBasket: 37800 });
    expect(r.absent).toBe(fam2 ? 1 : 0);
    expect(r.products[0]).toMatchObject({ name: 'Acrylique — 40 × 40 cm', qty: 2, sales_cents: 37800, orders: 1 });
    expect(r.categories[0]).toMatchObject({ category: 'impression', qty: 2 });
    expect(r.expenses).toEqual([{ label: 'Location', amount_cents: 5000 }]);
    expect(r.profit.margin_cents).toBe(37800 - 12000);
    const { pdf } = await BR.sessionReportPdfOf(x.sid, '2026-12-04');
    const txt = new TextDecoder('latin1').decode(pdf);
    expect(txt.startsWith('%PDF')).toBe(true);
    expect(txt).toContain('Bilan de s');
  });
});

describe('codes promo et parrainage', () => {
  it('code promo : conditions, une fois par famille, maximum, univers', async () => {
    const PC = await import('../services/promoCodes');
    const x = await setupSale();
    const line = { key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', qty: 1, unitPriceCents: 18900, unitCostCents: 6000 };
    await expect(PC.savePromoCode({ code: 'n', label: null, pct_bp: 1000, amount_cents: null, min_cents: 0, starts_at: null, ends_at: null, max_uses: null, once_per_family: 1, universe_id: null, notes: null })).rejects.toThrow('3 caractères');
    const id = await PC.savePromoCode({ code: ' noël 26 ', label: 'Noël', pct_bp: 1000, amount_cents: null, min_cents: 10000, starts_at: '2026-11-01', ends_at: '2099-12-31', max_uses: 2, once_per_family: 1, universe_id: null, notes: null });
    expect((await PC.getPromoCode(id))!.code).toBe('NOEL26');
    const ctx = { familyId: x.reg.family_id, orderId: null, sessionId: x.sid, subtotalCents: 18900, manual: [], today: '2026-12-04' };
    expect(await PC.checkCode('nope', ctx)).toEqual({ ok: false, error: 'Code inconnu.' });
    expect(await PC.checkCode('noel26', { ...ctx, subtotalCents: 5000 })).toMatchObject({ ok: false });
    expect(await PC.checkCode('noel26', { ...ctx, today: '2100-01-02' })).toMatchObject({ ok: false, error: expect.stringContaining('expiré') });
    const ok = await PC.checkCode('Noel26', ctx);
    if (!ok.ok) throw new Error(ok.error);
    expect(ok.discount).toMatchObject({ pct_bp: 1000, promoCodeId: id, label: 'Noël — NOEL26 (− 10 %)' });
    const o = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [line], manual: [ok.discount] }, 'validee');
    const d = await getOrderDetail(o.id);
    expect(d!.order.total_cents).toBe(18900 - 1890);
    expect(d!.cart.manual[0]).toMatchObject({ pct_bp: 1000, promoCodeId: id }); // % kept on reload
    expect(await PC.checkCode('NOEL26', ctx)).toMatchObject({ ok: false, error: 'Cette famille a déjà utilisé ce code.' });
    expect(await PC.checkCode('NOEL26', { ...ctx, orderId: o.id })).toMatchObject({ ok: true }); // the same order (correction)
    expect((await PC.listPromoCodes('promo'))[0]).toMatchObject({ uses: 1, discount_cents: 1890, sales_cents: 17010 });
    await expect(PC.deletePromoCode(id)).rejects.toThrow('désactivez');
    await PC.setPromoActive(id, false);
    expect(await PC.checkCode('NOEL26', { ...ctx, familyId: 'autre' })).toMatchObject({ ok: false, error: 'Ce code n’est plus actif.' });
  });

  it('parrainage : remise au filleul, récompense au parrain, usage unique, annulation', async () => {
    const PC = await import('../services/promoCodes');
    const { addRegistration } = await import('../services/registrations');
    const x = await setupSale();
    const sponsor = x.reg.family_id;
    const ref = await PC.ensureReferralCode(sponsor);
    expect((await PC.ensureReferralCode(sponsor)).id).toBe(ref.id);
    const r2 = await addRegistration(x.sid, { input: { name: 'Filleul', contact_first_name: 'Zoé' } });
    const line = () => ({ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', qty: 1, unitPriceCents: 18900, unitCostCents: 6000 });
    const ctx = { familyId: r2.familyId, orderId: null, sessionId: x.sid, subtotalCents: 18900, manual: [] };
    expect(await PC.checkCode(ref.code, { ...ctx, familyId: sponsor })).toMatchObject({ ok: false, error: expect.stringContaining('propre code') });
    const ok = await PC.checkCode(ref.code, ctx);
    if (!ok.ok) throw new Error(ok.error);
    expect(ok.discount.pct_bp).toBe(1000); // default: 10 % for the referred family
    const o = await saveCart({ ...emptyCart(x.sid, r2.familyId, r2.id), items: [line()], manual: [ok.discount] }, 'validee');
    let fr = await PC.familyReferral(sponsor);
    expect(fr.referred.map((r) => r.family)).toEqual(['Filleul']);
    expect(fr.rewards).toHaveLength(1);
    const reward = fr.rewards[0];
    expect(reward).toMatchObject({ amount_cents: 1500, max_uses: 1, source_order_id: o.id, used: 0 });
    expect((await PC.familyReferral(r2.familyId)).sponsor?.id).toBe(sponsor);
    // second order of the referred family: no more referral, no second reward
    expect(await PC.checkCode(ref.code, { ...ctx, orderId: 'x' })).toMatchObject({ ok: false });
    // the reward is for the sponsor only, once
    expect(await PC.checkCode(reward.code, ctx)).toMatchObject({ ok: false, error: expect.stringContaining('réservée') });
    expect((await PC.availableRewards(sponsor)).map((r) => r.id)).toEqual([reward.id]);
    const rw = await PC.checkCode(reward.code, { ...ctx, familyId: sponsor });
    if (!rw.ok) throw new Error(rw.error);
    await saveCart({ ...emptyCart(x.sid, sponsor, x.reg.id), items: [line()], manual: [rw.discount] }, 'validee');
    expect(await PC.availableRewards(sponsor)).toEqual([]);
    expect(await PC.checkCode(reward.code, { ...ctx, familyId: sponsor })).toMatchObject({ ok: false, error: 'Cette récompense a déjà été utilisée.' });
    // a draft holding a used reward cannot be validated
    const draft = await saveCart({ ...emptyCart(x.sid, sponsor, x.reg.id), items: [line()], manual: [rw.discount] }, 'brouillon');
    await expect(saveCart({ ...(await (await import('../services/orders')).loadCart(draft.id)) }, 'validee')).rejects.toThrow('déjà été utilisée');
    // cancelling the referred family's order withdraws an unused reward
    const r3 = await addRegistration(x.sid, { input: { name: 'Filleul deux' } });
    const ok3 = await PC.checkCode(ref.code, { ...ctx, familyId: r3.familyId });
    if (!ok3.ok) throw new Error(ok3.error);
    const o3 = await saveCart({ ...emptyCart(x.sid, r3.familyId, r3.id), items: [line()], manual: [ok3.discount] }, 'validee');
    expect(await PC.availableRewards(sponsor)).toHaveLength(1);
    await cancelOrder(o3.id, 'test');
    expect(await PC.availableRewards(sponsor)).toEqual([]);
    fr = await PC.familyReferral(sponsor);
    expect(fr.referred).toHaveLength(2);
    expect((await PC.sponsorsOverview())[0]).toMatchObject({ family_id: sponsor, referred: 2, rewards: 2, rewards_used: 1 });
  });
});

describe('rendez-vous de l’iPhone', () => {
  it('reconnaissance de la famille, lien avec l’inscription, déplacement, suppression', async () => {
    const PH = await import('../services/phoneCalendar');
    const x = await setupSale();
    await run("UPDATE sessions SET date='2026-12-12' WHERE id=?", [x.sid]);
    await run("UPDATE families SET name='Martin', contact_first_name='Léa', phone='06 12 34 56 78' WHERE id=?", [x.reg.family_id]);
    expect(PH.matchFamily('Séance Noël Léa 06.12.34.56.78', [{ id: 'a', name: 'Martin', first: 'Léa', phone: '+33 6 12 34 56 78', email: null }])).toEqual({ family_id: 'a', suggested_family_id: null });
    expect(PH.matchFamily('RDV famille MARTIN', [{ id: 'a', name: 'Martin', first: null, phone: null, email: null }])).toEqual({ family_id: null, suggested_family_id: 'a' });
    expect(PH.matchFamily('Martin', [{ id: 'a', name: 'Martin', first: 'Léa', phone: null, email: null }, { id: 'b', name: 'Martin', first: 'Paul', phone: null, email: null }]).suggested_family_id).toBeNull();
    expect(PH.matchFamily('Martin Paul', [{ id: 'a', name: 'Martin', first: 'Léa', phone: null, email: null }, { id: 'b', name: 'Martin', first: 'Paul', phone: null, email: null }]).suggested_family_id).toBe('b');
    const ts = (d: string, t: string) => new Date(`${d}T${t}:00`).getTime() / 1000;
    const ev = (id: string, title: string, d: string, t: string, notes: string | null = null) => ({ id, calendar_id: 'c1', calendar: 'Pro', title, start: ts(d, t), end: ts(d, t) + 1800, all_day: false, location: null, notes, recurring: false });
    let r = await PH.syncEvents([ev('E1', 'Noël Léa', '2026-12-12', '10:30', 'tel 06 12 34 56 78'), ev('E2', 'Dentiste', '2026-12-13', '09:00')], '2026-11-01', '2027-12-31');
    expect(r).toMatchObject({ added: 2, linked: 1 });
    let reg = await one<{ appt_date: string | null; appt_time: string | null }>('SELECT appt_date, appt_time FROM session_registrations WHERE id=?', [x.reg.id]);
    expect(reg).toEqual({ appt_date: '2026-12-12', appt_time: '10:30' }); // empty time filled from the iPhone
    let rows = await PH.listPhoneEvents('2026-12-01', '2026-12-31');
    expect(rows.find((e) => e.title === 'Noël Léa')).toMatchObject({ family: 'Martin', session_id: x.sid });
    expect((await PH.phoneCounts('2026-12-01')).todo).toBe(1); // the dentist
    // agenda: the linked registration is shown once (as the iPhone event)
    const { agenda } = await import('../services/agenda');
    const ag = await agenda('2026-12-12', '2026-12-12');
    expect(ag.filter((a) => a.source === 'iphone').map((a) => a.title)).toEqual(['Noël Léa']);
    expect(ag.some((a) => a.source === 'rdv')).toBe(false);
    // moved on the iPhone → the appointment follows; deleted → hidden
    r = await PH.syncEvents([ev('E1', 'Noël Léa', '2026-12-12', '11:00', 'tel 06 12 34 56 78')], '2026-11-01', '2027-12-31');
    expect(r).toMatchObject({ updated: 1, moved: 1, removed: 1 });
    reg = await one('SELECT appt_date, appt_time FROM session_registrations WHERE id=?', [x.reg.id]);
    expect(reg).toEqual({ appt_date: '2026-12-12', appt_time: '11:00' });
    rows = await PH.listPhoneEvents('2026-12-01', '2026-12-31');
    expect(rows.map((e) => e.title)).toEqual(['Noël Léa']);
    // nothing changed: no write
    expect(await PH.syncEvents([ev('E1', 'Noël Léa', '2026-12-12', '11:00', 'tel 06 12 34 56 78')], '2026-11-01', '2027-12-31')).toMatchObject({ added: 0, updated: 0, removed: 0 });
    // manual: family by suggestion, registration by « Inscrire »
    await PH.syncEvents([ev('E1', 'Noël Léa', '2026-12-12', '11:00', 'tel 06 12 34 56 78'), ev('E3', 'Photos famille Durand', '2026-12-20', '15:00')], '2026-11-01', '2027-12-31');
    const { addRegistration } = await import('../services/registrations');
    const other = await addRegistration(x.sid, { input: { name: 'Durand' } });
    await run('DELETE FROM session_registrations WHERE id=?', [other.id]);
    await PH.syncEvents([ev('E1', 'Noël Léa', '2026-12-12', '11:00', 'tel 06 12 34 56 78'), ev('E3', 'Photos famille Durand', '2026-12-20', '15:00'), ev('E4', 'Photos Durand', '2026-12-21', '15:00')], '2026-11-01', '2027-12-31');
    const e4 = (await PH.listPhoneEvents('2026-12-21', '2026-12-21'))[0];
    expect(e4.suggested).toBe('Durand');
    await PH.linkFamily(e4.id, e4.suggested_family_id);
    await PH.registerFromEvent(e4.id, x.sid);
    expect(await one('SELECT appt_date, appt_time FROM session_registrations WHERE family_id=? AND session_id=?', [other.familyId, x.sid])).toEqual({ appt_date: '2026-12-21', appt_time: '15:00' });
  });
});

describe('brochures mariage', () => {
  it('une brochure photo / vidéo, jointe selon la prestation, remplaçable, PDF seulement', async () => {
    const B = await import('../services/weddingBrochures');
    const pdf = (t: string) => new TextEncoder().encode(`%PDF-1.4 ${t}`);
    expect(await B.brochureFiles('photo_video')).toEqual([]);
    await expect(B.setBrochure('photo', 'image.jpg', new Uint8Array([0xff, 0xd8]))).rejects.toThrow('PDF');
    await expect(B.setBrochure('photo', 'gros.pdf', new Uint8Array(B.BROCHURE_MAX_BYTES + 1))).rejects.toThrow('25 Mo');
    await B.setBrochure('photo', 'Brochure photo.pdf', pdf('v1'));
    await B.setBrochure('photo', 'Brochure photo 2027.pdf', pdf('v2')); // replaces
    await B.setBrochure('video', 'Brochure vidéo', pdf('video'));
    expect((await B.listBrochures()).map((b) => [b.kind, b.name])).toEqual([['photo', 'Brochure photo 2027.pdf'], ['video', 'Brochure vidéo']]);
    expect((await B.brochureFiles('photo')).map((f) => f.name)).toEqual(['Brochure photo 2027.pdf']);
    expect((await B.brochureFiles('video')).map((f) => f.name)).toEqual(['Brochure vidéo.pdf']);
    const both = await B.brochureFiles('photo_video');
    expect(both).toHaveLength(2);
    expect(new TextDecoder().decode(both[0].bytes)).toBe('%PDF-1.4 v2');
    await B.removeBrochure('video');
    expect((await B.brochureFiles('photo_video')).map((f) => f.name)).toEqual(['Brochure photo 2027.pdf']);
  });
});

describe('liste « À faire »', () => {
  it('ajout, tri (prioritaire puis échéance), terminer / reprendre, rappel au tableau de bord, client supprimé', async () => {
    const T = await import('../services/todos');
    const { reminders } = await import('../services/agenda');
    const { saveFamily } = await import('../services/families');
    await expect(T.saveTodo({ title: '  ' })).rejects.toThrow(/tâche/);
    const day = '2026-12-08';
    const fam = await saveFamily(null, { name: 'Famille Todo' } as never);
    const late = await T.saveTodo({ title: 'Relancer le labo', due_date: '2026-12-01' });
    const later = await T.saveTodo({ title: 'Commander les boules', due_date: '2026-12-20', family_id: fam });
    const urgent = await T.saveTodo({ title: 'Payer URSSAF', priority: 3, label_id: 'tl_admin' });
    const free = await T.saveTodo({ title: 'Ranger le studio', priority: 9 });
    const mid = await T.saveTodo({ title: 'Retoucher Dupont', priority: 2, label_id: 'tl_postprod' });
    const open = await T.listTodos('open');
    expect(open.filter((t) => [late, later, urgent, free, mid].includes(t.id)).map((t) => t.id)).toEqual([urgent, free, mid, late, later]); // priority clamped to 3
    expect(open.find((t) => t.id === urgent)).toMatchObject({ label: 'Administration', label_color: '#3b82f6' });
    // labels: default ones, create, rename, delete keeps the tasks
    const labels = await T.listTodoLabels();
    expect(labels.map((l) => l.name)).toEqual(['Postproduction', 'Administration', 'Commandes', 'Clients', 'Communication', 'Fidélité']);
    expect(labels.find((l) => l.id === 'tl_postprod')!.open).toBe(1);
    await expect(T.saveTodoLabel({ name: ' ', color: '#000000' })).rejects.toThrow(/obligatoire/);
    const perso = await T.saveTodoLabel({ name: 'Perso', color: '#ec4899' });
    await T.saveTodoLabel({ id: perso, name: 'Personnel', color: '#14b8a6' });
    expect((await T.listTodoLabels()).at(-1)).toMatchObject({ name: 'Personnel', color: '#14b8a6' });
    await T.deleteTodoLabel('tl_postprod');
    expect((await T.listTodos('open')).find((t) => t.id === mid)).toMatchObject({ label_id: null, label: null });
    await T.deleteTodo(mid);
    expect(open.find((t) => t.id === later)!.family).toBe('Famille Todo');
    expect(T.todoBucket({ due_date: '2026-12-01' }, day)).toBe('retard');
    expect(T.todoBucket({ due_date: day }, day)).toBe('aujourdhui');
    expect(T.todoBucket({ due_date: '2026-12-14' }, day)).toBe('semaine');
    expect(T.todoBucket({ due_date: '2026-12-20' }, day)).toBe('plus_tard');
    expect(T.todoBucket({ due_date: null }, day)).toBe('sans_date');
    const rem = (await reminders(day)).filter((r) => r.group === 'tache');
    expect(rem.map((r) => r.key)).toEqual([`todo:${late}`]);
    expect(rem[0].late).toBe(true);
    expect((await T.todoCounts(day))).toMatchObject({ due: 1 });
    await T.setTodoDone(late, true);
    expect((await reminders(day)).some((r) => r.group === 'tache')).toBe(false);
    expect((await T.listTodos('done')).map((t) => t.id)).toContain(late);
    await T.setTodoDone(late, false);
    expect((await T.listTodos('open')).map((t) => t.id)).toContain(late);
    await T.saveTodo({ id: later, title: 'Commander les boules (x12)', family_id: null });
    expect((await T.listTodos('open')).find((t) => t.id === later)).toMatchObject({ title: 'Commander les boules (x12)', family_id: null });
    await T.setTodoDone(free, true);
    await T.clearDoneTodos();
    expect((await T.listTodos('done')).length).toBe(0);
    await T.deleteTodo(urgent);
    expect((await T.listTodos('open')).some((t) => t.id === urgent)).toBe(false);
  });
});

describe('À faire : récurrence, sous-tâches, liens, listes toutes prêtes', () => {
  it('tâche répétée : la suivante est créée à la date suivante, supprimée si on décoche', async () => {
    const T = await import('../services/todos');
    expect(T.nextRepeatDate('2026-01-31', 'monthly')).toBe('2026-02-28');
    expect(T.nextRepeatDate('2026-12-08', 'weekly')).toBe('2026-12-15');
    expect(T.nextRepeatDate('2026-11-30', 'quarterly')).toBe('2027-02-28');
    expect(T.nextRepeatDate('2028-02-29', 'yearly')).toBe('2029-02-28');
    const id = await T.saveTodo({ title: 'Déclaration URSSAF', due_date: '2026-12-31', repeat: 'monthly', steps: [{ title: 'Relevé', done: true }, { title: 'Déclarer', done: false }] });
    const next = await T.setTodoDone(id, true);
    const n = (await T.getTodo(next!))!;
    expect(n).toMatchObject({ title: 'Déclaration URSSAF', due_date: '2027-01-31', repeat: 'monthly', prev_id: id, done_at: null });
    expect(T.parseSteps(n.steps).map((x) => x.done)).toEqual([false, false]);
    expect(await T.setTodoDone(id, true)).toBeNull(); // no second copy
    await T.setTodoDone(id, false);
    expect(await T.getTodo(next!)).toBeNull();
  });
  it('sous-tâches cochées une à une', async () => {
    const T = await import('../services/todos');
    const id = await T.saveTodo({ title: 'Matériel', steps: [{ title: 'Batteries', done: false }, { title: ' ', done: false }, { title: 'Cartes', done: false }] });
    await T.setStepDone(id, 1, true);
    expect(T.parseSteps((await T.getTodo(id))!.steps)).toEqual([{ title: 'Batteries', done: false }, { title: 'Cartes', done: true }]);
    await T.saveTodo({ id, title: 'Matériel !' }); // steps kept when not given
    expect(T.parseSteps((await T.getTodo(id))!.steps)).toHaveLength(2);
  });
  it('tâche d’une commande : le client est relié tout seul ; liste « mariage » datée depuis le jour J', async () => {
    const T = await import('../services/todos');
    const x = await setupSale();
    const o = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40', compositionKey: null, qty: 1, unitPriceCents: 1000, unitCostCents: 0 }] }, 'brouillon');
    const id = await T.saveTodo({ title: 'Appeler pour le format', order_id: o.id });
    expect((await T.getTodo(id))).toMatchObject({ family_id: x.reg.family_id, order_number: o.number });
    expect((await T.listTodos('open', { familyId: x.reg.family_id })).map((t) => t.id)).toContain(id);
    expect((await T.listTodos('open', { orderId: o.id })).map((t) => t.id)).toEqual([id]);
    const tpls = await T.listTodoTemplates();
    const mar = tpls.find((t) => t.kind === 'mariage')!;
    expect(mar.items.length).toBeGreaterThanOrEqual(10);
    const n = await T.applyTodoTemplate(mar.id, '2027-06-12', { sessionId: x.sid });
    const created = await T.listTodos('open', { sessionId: x.sid });
    expect(created).toHaveLength(n);
    expect(created.find((t) => t.title === 'Préparer le matériel')).toMatchObject({ due_date: '2027-06-10', label: 'Postproduction', priority: 3 });
    expect(T.parseSteps(created.find((t) => t.title === 'Préparer le matériel')!.steps).length).toBe(5);
    expect(T.offsetLabel(-30)).toBe('J-30');
    // own list
    const own = await T.saveTodoTemplate({ name: 'Livraison album', kind: 'libre', items: [{ title: 'Commander l’album', offset: 0, label_id: 'tl_commandes' }, { title: ' ', offset: 3 }, { title: 'Livrer', offset: 15, label_id: 'inconnu' }] });
    expect((await T.listTodoTemplates()).find((t) => t.id === own)!.items).toHaveLength(2);
    expect(await T.applyTodoTemplate(own, null)).toBe(2);
    expect((await T.listTodos('open')).find((t) => t.title === 'Livrer')).toMatchObject({ due_date: null, label_id: null });
    await T.deleteTodoTemplate(own);
  });
});

describe('recherche globale ⌘K', () => {
  it('trouve clients, commandes, séances, tâches ; rien sous 2 caractères', async () => {
    const { globalSearch } = await import('../services/search');
    const { saveTodo } = await import('../services/todos');
    const x = await setupSale();
    const o = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40', compositionKey: null, qty: 1, unitPriceCents: 1000, unitCostCents: 0 }] }, 'brouillon');
    await saveTodo({ title: 'Zorglub à rappeler' });
    expect(await globalSearch('z')).toEqual([]);
    expect((await globalSearch('zorglub')).map((h) => [h.kind, h.link.slice(0, 10)])).toEqual([['tache', '/a-faire?t']]);
    const hits = await globalSearch(o.number);
    expect(hits.some((h) => h.kind === 'commande' && h.id === o.id && h.link === `/commandes/${o.id}`)).toBe(true);
    expect((await globalSearch('Vente')).some((h) => h.kind === 'seance' && h.id === x.sid)).toBe(true);
  });
});

describe('enchaînements automatiques et dates de mariage', () => {
  it('mariage signé : liste + mail de bienvenue une seule fois ; devis concurrents à prévenir ; alerte de date', async () => {
    const W = await import('../services/weddings');
    const T = await import('../services/todos');
    const { dateConflicts } = await import('../services/agenda');
    const date = '2027-09-18';
    const a = await W.createWedding({ partner1: 'Léa', partner2: 'Hugo', services: 'photo', date });
    const b = await W.createWedding({ partner1: 'Inès', partner2: 'Marc', services: 'photo', date });
    expect((await dateConflicts(date, a)).options.map((o) => o.couple)).toEqual(['Inès & Marc']);
    await W.saveWeddingLines(a, [{ key: uid(), variantId: null, productId: null, category: 'service', productName: 'Reportage', variantName: null, compositionKey: null, qty: 1, unitPriceCents: 150000, unitCostCents: 0 }], '');
    const r = await W.signWedding(a, '2026-12-09');
    expect(r.warned).toEqual(['Inès & Marc']);
    const tasksA = await T.listTodos('open', { weddingId: a });
    expect(tasksA.some((t) => t.title === 'Envoyer le mail de bienvenue à Léa & Hugo' && t.label === 'Clients')).toBe(true);
    expect(tasksA.find((t) => t.title === 'Préparer le matériel')!.due_date).toBe('2027-09-16'); // list dated from the jour J
    const nA = tasksA.length;
    expect((await T.listTodos('open', { weddingId: b })).map((t) => t.title)).toEqual(['Prévenir Inès & Marc : la date du 18/09/2027 est prise']);
    expect((await dateConflicts(date, b)).booked.map((x) => x.title)).toEqual([expect.stringContaining('Léa & Hugo')]);
    // again (status set by hand): nothing duplicated
    await W.updateWedding(a, { status: 'devis' });
    await W.updateWedding(a, { status: 'signe' });
    expect((await T.listTodos('open', { weddingId: a })).length).toBe(nA);
    expect((await T.listTodos('open', { weddingId: b })).length).toBe(1);
  });
  it('commande validée / soldée ; règle désactivée ; règle créée par l’utilisatrice', async () => {
    const A = await import('../services/automations');
    const T = await import('../services/todos');
    const x = await setupSale();
    const line = { key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40', compositionKey: null, qty: 1, unitPriceCents: 18900, unitCostCents: 0 };
    const own = await A.saveAutomation({ name: 'Remercier', trigger: 'order_validated', action: 'task', task_title: 'Merci {client} pour {commande}', offset_days: 2, label_id: 'tl_com', priority: 1 });
    await A.setAutomationActive('au_commande_prod', false);
    const o = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [line] }, 'validee');
    let tasks = await T.listTodos('open', { orderId: o.id });
    expect(tasks.map((t) => t.title)).toEqual([expect.stringMatching(/^Merci .+ pour /)]);
    expect(tasks[0]).toMatchObject({ family_id: x.reg.family_id, label: 'Communication' });
    await addPayment(o.id, { amount_cents: 10000, method: 'especes', paid_at: '2026-12-09' });
    expect((await T.listTodos('open', { orderId: o.id })).length).toBe(1);
    await addPayment(o.id, { amount_cents: 8900, method: 'especes', paid_at: '2026-12-09' });
    tasks = await T.listTodos('open', { orderId: o.id });
    expect(tasks.some((t) => t.title.startsWith('Demander un avis à '))).toBe(true);
    await expect(A.saveAutomation({ name: 'x', trigger: 'order_paid', action: 'template' })).rejects.toThrow(/liste/);
    expect((await A.listAutomations()).find((r) => r.id === own)!.runs).toBe(1);
    await A.deleteAutomation(own);
    await A.setAutomationActive('au_commande_prod', true);
  });
});

describe('valeur du client, classement, historique', () => {
  it('fidèle (3 × 200 €) vs mariage unique ; bons cadeaux comptés pour l’acheteur ; rang ; historique ; code offert', async () => {
    const F = await import('../services/families');
    const R = await import('../services/clientRanking');
    const H = await import('../services/history');
    const G = await import('../services/giftCards');
    const P = await import('../services/promoCodes');
    const T = await import('../services/todos');
    const x = await setupSale();
    const fid = x.reg.family_id;
    const line = (cents: number) => ({ key: uid(), variantId: null, productId: null, category: 'service', productName: 'Séance', variantName: null, compositionKey: null, qty: 1, unitPriceCents: cents, unitCostCents: 0 });
    // fidèle : 3 séances à 200 €
    const o1 = await saveCart({ ...emptyCart(x.sid, fid, x.reg.id), items: [line(20000)] }, 'validee');
    for (const n of ['Noël', 'Printemps']) {
      const s = await createSession({ name: n, template_id: x.tpl.id });
      await saveCart({ ...emptyCart(s, fid, null), items: [line(20000)] }, 'validee');
    }
    await saveCart({ ...emptyCart(x.sid, fid, x.reg.id), items: [line(99900)] }, 'brouillon'); // brouillon : non compté
    await addPayment(o1.id, { amount_cents: 20000, method: 'carte', paid_at: '2026-12-01' });
    // l’autre client : un mariage à 2 000 €, dont 100 € payés avec un bon cadeau acheté par le fidèle
    const other = await F.saveFamily(null, { name: 'Martin' });
    const ws = await createSession({ name: 'Mariage Martin', template_id: x.tpl.id });
    const ow = await saveCart({ ...emptyCart(ws, other, null), items: [line(200000)] }, 'validee');
    const card = await G.saveGiftCard({ kind: 'montant', amount_cents: 10000, price_cents: 10000, sold_at: '2026-12-02', method: 'carte', buyer_family_id: fid });
    await G.payWithGiftCard(ow.id, card, 10000, '2026-12-03');

    const v = await F.clientValue(fid);
    expect(v).toMatchObject({ spent_cents: 70000, orders_cents: 60000, orders_count: 3, gift_cards_cents: 10000, sessions_count: 3, avg_cents: 20000, rank: 1, clients: 2 });
    expect(v.due_cents).toBe(40000);
    expect((await F.clientValue(other)).spent_cents).toBe(190000);
    expect((await F.searchFamilies('Martin'))[0].spent_cents).toBe(190000);

    expect(R.loyaltyScore(60000, 3)).toBe(1800);
    const rk = await R.clientRanking();
    expect(rk.map((r) => [r.family_id, r.score, r.rank, r.sessions])).toEqual([[fid, 2100, 1, 3], [other, 1900, 2, 1]]);
    expect((await R.clientRanking({ sort: 'spent' }))[0].family_id).toBe(other);
    expect(await R.clientRanking({ from: '2000-01-01', to: '2000-12-31' })).toEqual([]);

    // historique
    await run('UPDATE families SET email=? WHERE id=?', ['Fidele@Ex.fr', fid]);
    await H.logEmail('fidele@ex.fr ', 'Votre sélection', ['selection.pdf']);
    await H.logEmail('inconnu@ex.fr', 'Rien', []);
    const note = await H.saveClientEvent(fid, { kind: 'appel', title: 'Questions sur l’album', at: '2026-12-05T10:30:00' });
    await expect(H.saveClientEvent(fid, { kind: 'note', title: ' ' })).rejects.toThrow(/titre/);
    await T.saveTodo({ title: 'Rappeler', family_id: fid });
    const code = await P.offerClientCode(fid, { pct_bp: 1000 }, 6, 'Cadeau fidélité', '2026-12-09');
    expect(code).toMatchObject({ kind: 'recompense', family_id: fid, ends_at: '2027-06-09' });
    expect(P.codeLabel(code, { pct_bp: 1000 })).toBe(`Cadeau fidélité — ${code.code}`);
    expect((await P.availableRewards(fid, '2026-12-10')).map((c) => c.id)).toEqual([code.id]);
    const h = await H.clientHistory(fid);
    const kinds = new Set(h.map((i) => i.kind));
    for (const k of ['email', 'appel', 'commande', 'paiement', 'bon', 'tache', 'seance', 'autre']) expect(kinds.has(k as never)).toBe(true);
    expect(h.find((i) => i.kind === 'email')).toMatchObject({ title: 'Votre sélection', detail: expect.stringContaining('selection.pdf') });
    expect(h.some((i) => i.title.startsWith('Code offert : FIDELE-'))).toBe(true);
    expect(h.find((i) => i.eventId === note)!.at).toBe('2026-12-05T10:30:00');
    expect(h.every((a, i) => i === 0 || h[i - 1].at >= a.at)).toBe(true); // plus récent d’abord
    expect((await H.clientHistory(other)).filter((i) => i.eventId).map((i) => i.title)).toEqual(['Passage au palier Argent ✨']); // mariage 2 000 € → Argent
    await H.deleteClientEvent(note);
    // anonymisation : historique effacé
    await F.anonymizeFamily(fid);
    expect(await H.countClientEvents(fid)).toBe(0);
  });
});

describe('programme de fidélité', () => {
  it('paliers par score, lancement à valider, passage de palier (tâche, historique, cadeau), carte PDF, réglages', async () => {
    const L = await import('../services/loyalty');
    const T = await import('../services/todos');
    const H = await import('../services/history');
    const F = await import('../services/families');
    const { setSetting } = await import('../services/base');
    const x = await setupSale();
    const fid = x.reg.family_id;
    const line = (cents: number) => ({ key: uid(), variantId: null, productId: null, category: 'service', productName: 'Séance', variantName: null, compositionKey: null, qty: 1, unitPriceCents: cents, unitCostCents: 0 });
    const s = await L.loyaltySettings();
    expect(s.tiers.map((t) => [t.name, t.min, t.discount_bp, t.hd_files, t.priority])).toEqual([['Bronze', 500, 500, 0, false], ['Argent', 1500, 1000, 1, true], ['Or', 3000, 1500, 2, true]]);
    expect(L.tierOf(499, s.tiers)).toBeNull();
    expect(L.tierOf(1800, s.tiers)!.key).toBe('argent');
    // launch: a client already at Bronze before the programme → « à valider »
    await setSetting('loyalty_init', '');
    const old = await F.saveFamily(null, { name: 'Ancien' });
    const so = await createSession({ name: 'Ancienne', template_id: x.tpl.id });
    await saveCart({ ...emptyCart(so, old, null), items: [line(60000)] }, 'validee'); // 600 → Bronze
    expect(await L.initLoyalty()).toBe(1);
    expect(await L.initLoyalty()).toBe(0); // once
    expect((await L.giftRows()).map((r) => [r.family, r.tier, r.gift_state])).toEqual([['Ancien', 'bronze', 'a_valider']]);
    await L.setGiftState(old, 'bronze', 'ignore');
    // a new client goes up: 1 séance 300 € (300) → nothing ; 2nd séance 300 € (600 × 2 = 1 200) → Bronze ; 3rd (900 × 3 = 2 700) → Argent
    let ups: string[] = [];
    L.onLoyaltyUp((m) => ups.push(m));
    await saveCart({ ...emptyCart(x.sid, fid, x.reg.id), items: [line(30000)] }, 'validee');
    expect(ups).toEqual([]);
    const s2 = await createSession({ name: 'Noël', template_id: x.tpl.id });
    await saveCart({ ...emptyCart(s2, fid, null), items: [line(30000)] }, 'validee');
    expect(ups).toEqual([expect.stringMatching(/passe Bronze ✨$/)]);
    const s3 = await createSession({ name: 'Printemps', template_id: x.tpl.id });
    const o3 = await saveCart({ ...emptyCart(s3, fid, null), items: [line(30000)] }, 'validee');
    expect(ups[1]).toMatch(/passe Argent ✨$/);
    L.onLoyaltyUp(null);
    let l = await L.loyaltyOf(fid);
    expect(l).toMatchObject({ score: 2700, sessions: 3, toNext: 300 });
    expect(l.tier!.key).toBe('argent');
    expect(l.gifts.map((g) => [g.tier.key, g.state])).toEqual([['bronze', 'a_offrir'], ['argent', 'a_offrir']]);
    const tasks = await T.listTodos('open', { familyId: fid });
    expect(tasks.filter((t) => t.label === 'Fidélité').map((t) => t.title)).toEqual(expect.arrayContaining([expect.stringMatching(/passe Argent ✨ — à offrir : Tirage 30×30$/)]));
    await L.setGiftState(fid, 'argent', 'offert', o3.id);
    await L.setGiftState(fid, 'bronze', 'ignore');
    l = await L.loyaltyOf(fid);
    expect(l.gifts).toEqual([]);
    const h = (await H.clientHistory(fid)).map((i) => i.title);
    expect(h).toEqual(expect.arrayContaining(['Passage au palier Argent ✨', 'Cadeau fidélité remis : Tirage 30×30 offert']));
    // no repeat when an order is corrected
    await saveCart({ ...(await loadCart(o3.id)), notes: 'x' }, 'validee');
    expect((await sel('SELECT * FROM loyalty_tiers WHERE family_id=?', [fid])).length).toBe(2);
    expect(L.perksText(l.tier!, s)).toBe('−10 % sur les commandes · 1 fichier HD offert par commande · réservation en priorité (7 jours avant)');
    expect((await L.priorityClients()).map((m) => m.family_id)).toEqual([fid]);
    const card = await L.loyaltyCardPdf(fid);
    expect(card.name).toMatch(/^carte-fidelite-/);
    expect(await pdfText(card.pdf)).toMatch(/ARGENT[\s\S]*Carte de fidélité[\s\S]*10 % sur les commandes[\s\S]*Encore 300 points pour devenir Or/);
    await expect(L.loyaltyCardPdf(old === fid ? '' : (await F.saveFamily(null, { name: 'Nouveau' })))).rejects.toThrow(/palier/);
    // settings
    await expect(L.saveLoyaltySettings({ ...s, tiers: s.tiers.map((t, i) => (i === 1 ? { ...t, min: 400 } : t)) })).rejects.toThrow(/augmenter/);
    await L.saveLoyaltySettings({ ...s, tiers: s.tiers.map((t) => (t.key === 'or' ? { ...t, min: 2500 } : t)) });
    expect((await L.loyaltyOf(fid)).tier!.key).toBe('or');
    await L.saveLoyaltySettings({ ...s, enabled: false });
    expect((await L.loyaltyOf(fid)).tier).toBeNull();
  });
});

describe('fidélité ou code promo', () => {
  it('pas de cumul : la remise la plus avantageuse est gardée', async () => {
    const { addWithLoyaltyRule } = await import('../components/Loyalty');
    const loyal = { label: 'Fidélité Argent (−10 %)', pct_bp: 1000, reason: 'fidelite' };
    const code15 = { label: 'NOEL15', amount_cents: 1500, promoCodeId: 'c1' };
    const code30 = { label: 'NOEL30', amount_cents: 3000, promoCodeId: 'c2' };
    const manual = { label: 'Geste', amount_cents: 500 };
    // base 20 000 → fidélité = 2 000
    expect(addWithLoyaltyRule([manual, code15], loyal, 20000)).toEqual([manual, loyal]);
    expect(addWithLoyaltyRule([manual, code30], loyal, 20000)).toEqual([manual, code30]);
    expect(addWithLoyaltyRule([loyal], code30, 20000)).toEqual([code30]);
    expect(addWithLoyaltyRule([loyal], code15, 20000)).toEqual([loyal]);
    expect(addWithLoyaltyRule([manual], loyal, 20000)).toEqual([manual, loyal]);
  });
});

describe('modèles d’e-mails, fiche de la journée, reprise de commande', () => {
  it('modèles : texte d’origine, personnalisation, aperçu rempli, lignes vides retirées', async () => {
    const M = await import('../services/mailTemplates');
    const all = await M.mailTemplates();
    expect(all.length).toBe(M.MAIL_TEMPLATES.length);
    expect(all.every((t) => t.text.trim().length > 0)).toBe(true);
    const r = all.find((t) => t.key === 'review_mail')!;
    expect(r.custom).toBe(false);
    await M.saveMailTemplate('review_mail', 'Coucou {client}\nLien : {lien_avis}\nMerci');
    expect((await M.mailTemplates()).find((t) => t.key === 'review_mail')!.custom).toBe(true);
    expect(await M.renderTemplate('review_mail', { client: 'Julie', lien_avis: '' })).toBe('Coucou Julie\nMerci');
    await M.saveMailTemplate('review_mail', r.def); // remis à l’origine
    expect((await M.mailTemplates()).find((t) => t.key === 'review_mail')!.custom).toBe(false);
    await expect(M.saveMailTemplate('inconnu', 'x')).rejects.toThrow();
    const x = await setupSale();
    await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', compositionKey: null, qty: 1, unitPriceCents: 18900, unitCostCents: 0 }] }, 'validee');
    const v = await M.previewVars(x.reg.family_id);
    expect(v.seance).toBe('Vente');
    expect(M.fillPreview('{seance}', v)).toBe('Vente');
  });

  it('fiche de la journée : créneaux triés, participants, reste dû, produits repérés ; rappel la veille', async () => {
    const D = await import('../services/sessionDay');
    const F = await import('../services/families');
    const x = await setupSale();
    const other = await F.saveFamily(null, { name: 'Martin', notes: 'allergie chat' });
    const regId = uid();
    await run(`INSERT INTO session_registrations (id, session_id, family_id, appt_date, appt_time, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)`,
      [regId, x.sid, other, '2026-12-10', '09:00', 'arrive en avance', '2026-12-01', '2026-12-01']);
    await run(`UPDATE session_registrations SET appt_date='2026-12-10', appt_time='10:20' WHERE id=?`, [x.reg.id]);
    const o = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', compositionKey: null, qty: 1, unitPriceCents: 18900, unitCostCents: 0 }] }, 'validee');
    await addPayment(o.id, { amount_cents: 5000, method: 'carte', paid_at: '2026-12-01' });
    await saveCart({ ...emptyCart(x.sid, other, regId), items: [{ key: uid(), variantId: x.fusionHdV.id, productId: x.fusionHd.id, category: 'numerique', productName: 'Fusion HD', variantName: 'Fichier HD', compositionKey: null, qty: 2, unitPriceCents: 3000, unitCostCents: 0 }] }, 'brouillon');
    const d = await D.sessionDay(x.sid);
    expect(d.rows.map((r) => r.time)).toEqual(['09:00', '10:20']);
    expect(d.rows[0]).toMatchObject({ family: 'Martin', reg_notes: 'arrive en avance', family_notes: 'allergie chat', due_cents: 0, spotted_cents: 6000 });
    expect(d.rows[0].spotted).toEqual([{ name: 'Fusion HD — Fichier HD', qty: 2 }]);
    expect(d.rows[1].participants).toEqual(['A', 'B', 'C', 'D']);
    expect(d.rows[1].due_cents).toBe(13900);
    expect(d.totals).toMatchObject({ families: 2, due_cents: 13900, spotted_cents: 6000 });
    const { pdf } = await D.sessionDayPdfOf(x.sid);
    const text = await pdfText(pdf);
    expect(text).toContain('Fiche de la journée');
    expect(text).toContain('allergie chat');
    expect(text).not.toMatch(/marge|coût/i);
    const { reminders } = await import('../services/agenda');
    expect((await reminders('2026-12-09')).filter((r) => r.group === 'seance').map((r) => r.title)).toEqual(['Fiche de la journée à imprimer — Vente']);
    expect((await reminders('2026-12-05')).some((r) => r.group === 'seance')).toBe(false);
  });

  it('reprise de commande : dernière commande d’une autre séance, prix de la grille actuelle, lignes non tarifées écartées', async () => {
    const R = await import('../services/repeatOrder');
    const x = await setupSale();
    const fid = x.reg.family_id;
    const ck = uid();
    await saveCart({
      ...emptyCart(x.sid, fid, x.reg.id),
      compositions: [{ key: ck, styleId: x.fusion.id, styleName: 'Fusion', irisCount: 4, feeCents: 8000, participantIds: x.parts.map((p) => p.id), participantNames: 'A, B, C, D', instructions: 'fond noir' }],
      items: [
        { key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', compositionKey: ck, qty: 2, unitPriceCents: 18900, unitCostCents: 0, photos: ['12'] },
        { key: uid(), variantId: x.fusionHdV.id, productId: x.fusionHd.id, category: 'numerique', productName: 'Fusion HD', variantName: 'Fichier HD', compositionKey: ck, qty: 1, unitPriceCents: 3000, unitCostCents: 0 },
      ],
    }, 'validee');
    const next = await createSession({ name: 'Noël 2027', template_id: x.tpl.id });
    expect(await R.repeatCandidate(fid, x.sid)).toBeNull(); // même séance : rien
    const c = (await R.repeatCandidate(fid, next))!;
    expect(c).toMatchObject({ session_name: 'Vente', total_cents: 8000 + 2 * 18900 + 3000 });
    // nouvelle grille : la Fusion 4 iris passe à 9 000, le fichier HD n’est plus proposé
    const s = await getSession(next);
    await setPrice(s!.price_list_id!, 'style', x.fusion.id, 4, 9000);
    await run(`DELETE FROM price_list_items WHERE price_list_id=? AND ref_id=?`, [s!.price_list_id, x.fusionHdV.id]);
    const res = await R.repeatInto(emptyCart(next, fid, null), c.order_id);
    expect(res.dropped).toEqual(['Fusion HD — Fichier HD']);
    expect(res.cart.compositions).toHaveLength(1);
    expect(res.cart.compositions[0]).toMatchObject({ feeCents: 9000, instructions: 'fond noir', participantNames: 'A, B, C, D' });
    expect(res.cart.items).toHaveLength(1);
    expect(res.cart.items[0]).toMatchObject({ unitPriceCents: 18900, qty: 2, photos: null, compositionKey: res.cart.compositions[0].key });
    const saved = await saveCart(res.cart, 'brouillon');
    expect((await loadCart(saved.id)).items).toHaveLength(1);
  });
});

describe('commandes : filtre postproduction, relance du solde', () => {
  it('filtre par étape de postproduction ; texte de relance sans la phrase d’état si rien n’est reçu', async () => {
    const x = await setupSale();
    const item = () => ({ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', compositionKey: null, qty: 1, unitPriceCents: 18900, unitCostCents: 0 });
    const a = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [item()] }, 'validee');
    const b = await saveCart({ ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [item()] }, 'validee');
    expect((await sel('SELECT * FROM production_tasks WHERE order_id=?', [a.id])).length).toBeGreaterThan(0);
    await run("UPDATE production_tasks SET status='recu' WHERE order_id=?", [a.id]);
    await run("UPDATE production_tasks SET status='commande_fournisseur' WHERE order_id=?", [b.id]);
    const { listOrders } = await import('../services/orders');
    expect((await listOrders({ production: 'recu', payment: 'a_payer' })).map((r) => r.id)).toEqual([a.id]);
    expect((await listOrders({ production: 'commande_fournisseur' })).map((r) => r.prod_statuses)).toEqual(['commande_fournisseur']);
    await addPayment(a.id, { amount_cents: 18900, method: 'carte', paid_at: '2026-12-01' });
    expect(await listOrders({ production: 'recu', payment: 'a_payer' })).toEqual([]);
    const M = await import('../services/mailTemplates');
    const txt = await M.renderTemplate('balance_mail', { bonjour: 'Bonjour Julie,', montant: '189,00 €', numero: b.number, seance: 'Vente', etat: '', rib: '', signature: 'Iris' });
    expect(txt).toContain('Il reste 189,00 € à régler');
    expect(txt).not.toMatch(/\{etat\}|\{rib\}|arrivées/);
  });
});

describe('bons cadeaux offerts et design par univers', () => {
  it('offert : sans paiement ni recette ; design « Noir & or » retenu pour l’univers ; PDF', async () => {
    const G = await import('../services/giftCards');
    const { listUniverses } = await import('../services/universes');
    const { setSetting } = await import('../services/base');
    await setSetting('website', 'https://mf1-2.fr'); await setSetting('contact_phone', '06 00 00 00 00');
    const [u] = await listUniverses();
    const id = await G.saveGiftCard({ kind: 'prestation', label: 'Séance iris', amount_cents: 15000, price_cents: 9999, sold_at: '2026-12-14', method: G.GIFT_OFFERED, expires_at: '2027-12-31',
      design: { universeId: u.id, layout: 'noir', badge: '+ 1 impression offerte' } });
    const g = (await G.getGiftCard(id))!;
    expect(g).toMatchObject({ price_cents: 0, method: 'offert', balance_cents: 15000 });
    expect(await G.giftReceipts('2026-01-01', '2026-12-31')).toEqual([]);
    expect(await G.universeDesign(u.id)).toMatchObject({ layout: 'noir', badge: '+ 1 impression offerte' });
    const { pdf } = await G.giftCardPdfOf(id);
    const text = (await pdfText(pdf)).replace(/\s+/g, '');
    expect(text).toContain('BONCADEAU');
    expect(text).toContain('IMPRESSIONOFFERTE');
    expect(text).toContain('31décembre2027');
    expect(text).toContain('mf1-2.fr');
    expect(text).not.toMatch(/99,99/);
    const { shortGiftNumber } = await import('../lib/giftCardNoir');
    expect(shortGiftNumber('BC2026-0001')).toBe('001/2026');
    await expect(G.saveGiftCard({ kind: 'montant', amount_cents: 5000, sold_at: '2026-12-14', method: 'bitcoin' as never })).rejects.toThrow();
  });
  it('dupliquer / plusieurs bons identiques : numéros qui se suivent, même contenu', async () => {
    const G = await import('../services/giftCards');
    const src = await G.saveGiftCard({ kind: 'prestation', label: 'Séance Iris Famille', amount_cents: 8000, sold_at: '2026-12-15', method: G.GIFT_OFFERED, expires_at: '2027-12-15', beneficiary: 'Léa', design: { layout: 'noir' } });
    const g = (await G.getGiftCard(src))!;
    const copy = G.giftDuplicateOf(g, '2026-12-16');
    expect(copy).not.toHaveProperty('id');
    expect(copy).toMatchObject({ label: 'Séance Iris Famille', amount_cents: 8000, sold_at: '2026-12-16', expires_at: '2027-12-15', design: { layout: 'noir' } });
    await expect(G.saveGiftCard(copy, 0)).rejects.toThrow(/Nombre/);
    const first = await G.saveGiftCard(copy, 3);
    const all = await G.listGiftCards('2026-12-16');
    const n = (x: string) => Number(x.slice(-4));
    const made = all.filter((x) => x.label === 'Séance Iris Famille' && x.id !== src).sort((a, b) => a.number.localeCompare(b.number));
    expect(made).toHaveLength(3);
    expect(made[0].id).toBe(first);
    expect(made.map((x) => n(x.number))).toEqual([n(g.number) + 1, n(g.number) + 2, n(g.number) + 3]);
    expect(new Set(made.map((x) => x.design))).toEqual(new Set([g.design]));
    const f2 = await G.saveGiftCard(copy, 2, [{ mediaId: 'm1', photoSize: 80 }, { mediaId: 'm2' }]);
    const two = (await G.listGiftCards('2026-12-16')).filter((x) => x.label === 'Séance Iris Famille').sort((x, y) => x.number.localeCompare(y.number)).slice(-2);
    expect(two[0].id).toBe(f2);
    expect(two.map((x) => G.parseDesign(x.design))).toEqual([{ layout: 'noir', mediaId: 'm1', photoSize: 80 }, { layout: 'noir', mediaId: 'm2' }]);
  });
});

describe('tutoiement', () => {
  it('conversion « vous » → « tu » des textes de l’app', async () => {
    const { toTu } = await import('../lib/tutoiement');
    const M = await import('../services/mailTemplates');
    const F = await import('../lib/followUpMail');
    const I = await import('../lib/invoiceMail');
    const P = await import('../services/proofs');
    const V = await import('../services/invitations');
    const all = { ...M, ...F, ...I, DEFAULT_PROOF_MAIL: P.DEFAULT_PROOF_MAIL, DEFAULT_PROOF_QUOTE_MAIL: P.DEFAULT_PROOF_QUOTE_MAIL, DEFAULT_INVITE_MAIL: V.DEFAULT_INVITE_MAIL } as Record<string, unknown>;
    for (const [k, v] of Object.entries(all)) if (k.startsWith('DEFAULT_') && typeof v === 'string') expect(toTu(v).replace(/rendez-vous/gi, ''), k).not.toMatch(/\b(vous|votre|vos|Vous|Votre|Vos)\b|ez\b/);
    for (const t of M.MAIL_TEMPLATES) expect(toTu(t.subject).replace(/rendez-vous/gi, '')).not.toMatch(/\b(vous|votre|vos|Votre|Vos)\b/);
    expect(toTu('J’espère que vous allez bien ! Vous trouverez ci-joint votre devis.')).toBe('J’espère que tu vas bien ! Tu trouveras ci-joint ton devis.');
    expect(toTu('Avez-vous eu le temps ? Je reste à votre disposition, n’hésitez pas.')).toBe('As-tu eu le temps ? Je reste à ta disposition, n’hésite pas.');
    expect(toTu('Je vous attends pour votre séance. Dites-moi si vous ne pouvez pas venir.')).toBe('Je t’attends pour ta séance. Dis-moi si tu ne peux pas venir.');
    expect(toTu('Au plaisir de vous retrouver lors de notre prochain rendez-vous.')).toBe('Au plaisir de te retrouver lors de notre prochain rendez-vous.');
    expect(toTu('Je reviens vers vous au sujet de vos photos.')).toBe('Je reviens vers toi au sujet de tes photos.');
  });

  it('fiche client : e-mails, SMS et devis au « tu » ; version « tu » écrite à la main', async () => {
    const { setSetting } = await import('../services/base');
    const { setTutoiement, tutoieOf } = await import('../services/families');
    const M = await import('../services/mailTemplates');
    const { issueQuote } = await import('../services/quotes');
    const { invoicePdf } = await import('../lib/pdf');
    const x = await setupSale();
    const cart: Cart = { ...emptyCart(x.sid, x.reg.family_id, x.reg.id), items: [{ key: uid(), variantId: x.acry40.id, productId: x.acry.id, category: 'impression', productName: 'Acrylique', variantName: '40 × 40 cm', qty: 1, unitPriceCents: 18900, unitCostCents: 6000 }] };
    const o = await saveCart(cart, 'brouillon');
    await setSetting('legal_name', 'Mathieu Exemple'); await setSetting('legal_address', '1 rue des Iris, 75000 Paris'); await setSetting('siret', '123 456 789 00012');
    const fid = x.reg.family_id;
    expect(await tutoieOf({ orderId: o.id })).toBe(false);
    const q1 = await issueQuote(o.id);
    expect((await pdfText(invoicePdf(q1.data))).replace(/\s+/g, '')).toContain('Sicedevisvousconvient');
    await setTutoiement(fid, true);
    expect(await tutoieOf({ familyId: fid })).toBe(true);
    expect(await tutoieOf({ orderId: o.id })).toBe(true);
    // same quote (same number), only the wording follows
    const q2 = await issueQuote(o.id);
    expect(q2.row.number).toBe(q1.row.number);
    expect(q2.created).toBe(false);
    expect((await pdfText(invoicePdf(q2.data))).replace(/\s+/g, '')).toContain('Sicedevisteconvient');
    // « tu » version written by hand: used for this client only
    expect((await M.tuText('quote_mail_body')).custom).toBe(false);
    await M.saveTuText('quote_mail_body', 'Coucou {prenom} !');
    expect((await M.tuText('quote_mail_body')).custom).toBe(true);
    expect(await M.textFor('quote_mail_body', 'Bonjour', { orderId: o.id })).toBe('Coucou {prenom} !');
    await setTutoiement(fid, false);
    expect(await M.textFor('quote_mail_body', 'Bonjour', { orderId: o.id })).toBe('Bonjour');
  });
});
