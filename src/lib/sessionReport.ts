/** Bilan de séance — document INTERNE (coûts, marges) : jamais remis au client. */
import { jsPDF } from 'jspdf';
import autoTable, { type RowInput } from 'jspdf-autotable';
import { eur, fmtRate } from './money';
import { fmtDate } from './format';
import { footer, GOLD, GREY, header, INK, lastY, out, tableStyle, type Brand } from './pdf';
import type { SessionReport } from '../services/sessionReport';

export function sessionReportPdf(brand: Brand, r: SessionReport, catLabel: Record<string, string>, today = new Date().toISOString().slice(0, 10)): Uint8Array {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const p = r.profit;
  header(doc, brand, 'Bilan de séance', `Document interne · ${fmtDate(today)}`);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(...INK);
  doc.text(r.session.name, 14, 43);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...GREY);
  doc.text([r.session.date ? fmtDate(r.session.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : null, r.session.location, r.session.universe].filter(Boolean).join('  ·  '), 14, 49.5);

  // key figures (2 rows of 4 tiles)
  const tiles: [string, string, string?][] = [
    ['Inscrits', String(r.registered), r.cancelled ? `+ ${r.cancelled} annulé(s)` : undefined],
    ['Présents', String(r.present), r.upcoming ? `${r.upcoming} à venir` : undefined],
    ['Absents', String(r.absent), r.registered ? fmtRate(r.absent / r.registered) : undefined],
    ['Taux de commande', fmtRate(r.orderRate), `${r.buyers} famille(s) cliente(s)`],
    ['Chiffre d’affaires', eur(p.sales_cents), `${p.orders} commande(s)${r.drafts ? ` · ${r.drafts} brouillon(s)` : ''}`],
    ['Panier moyen', r.avgBasket == null ? '—' : eur(r.avgBasket)],
    ['Marge commerciale', eur(p.margin_cents), p.sales_cents ? `${fmtRate(p.margin_cents / p.sales_cents)} du CA` : undefined],
    ['Résultat net estimé', eur(p.net_cents), 'après frais et cotisations'],
  ];
  const tw = (W - 28 - 9) / 4, th = 21;
  tiles.forEach(([l, v, sub], i) => {
    const x = 14 + (i % 4) * (tw + 3), y = 56 + Math.floor(i / 4) * (th + 3);
    const accent = i === 7;
    doc.setFillColor(...(accent ? INK : [248, 247, 244] as [number, number, number])); doc.setDrawColor(225, 225, 228); doc.setLineWidth(0.2);
    doc.roundedRect(x, y, tw, th, 2, 2, accent ? 'F' : 'FD');
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...(accent ? [200, 200, 200] as [number, number, number] : GREY)); doc.text(l.toUpperCase(), x + 3.5, y + 5.5);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(...(accent ? GOLD : INK)); doc.text(v, x + 3.5, y + 13);
    if (sub) { doc.setFont('helvetica', 'normal'); doc.setFontSize(7.2); doc.setTextColor(...(accent ? [200, 200, 200] as [number, number, number] : GREY)); doc.text(doc.splitTextToSize(sub, tw - 7)[0], x + 3.5, y + 18); }
  });
  let y = 56 + 2 * (th + 3) + 6;

  const title = (t: string) => {
    if (y > doc.internal.pageSize.getHeight() - 45) { doc.addPage(); y = 40; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(...INK); doc.text(t, 14, y);
    doc.setDrawColor(...GOLD); doc.setLineWidth(0.6); doc.line(14, y + 1.8, 34, y + 1.8); y += 5;
  };
  const right = { halign: 'right' as const };
  const R = (t: string) => ({ content: t, styles: right });

  // best sellers
  title('Produits les plus vendus');
  if (r.products.length) {
    autoTable(doc, { ...tableStyle, startY: y, head: [['Produit', R('Commandes'), R('Quantité'), R('CA')]],
      body: r.products.map((x) => [x.name, x.orders, x.qty, eur(x.sales_cents)]) as RowInput[],
      columnStyles: { 1: { ...right, cellWidth: 24 }, 2: { ...right, cellWidth: 22 }, 3: { ...right, cellWidth: 28 } } });
    y = lastY(doc) + 8;
  } else { doc.setFont('helvetica', 'italic'); doc.setFontSize(9); doc.setTextColor(...GREY); doc.text('Aucune commande validée.', 14, y + 4); y += 12; }

  // sales by category + creations side by side
  if (r.categories.length || r.creations.length) {
    title('Répartition des ventes');
    const half = (W - 28 - 6) / 2, top = y;
    if (r.categories.length) autoTable(doc, { ...tableStyle, startY: top, tableWidth: half, margin: { ...tableStyle.margin, right: W - 14 - half },
      head: [['Catégorie', R('Qté'), R('CA'), R('%')]], body: r.categories.map((c) => [catLabel[c.category] ?? c.category, c.qty, eur(c.sales_cents), p.gross_cents ? fmtRate(c.sales_cents / p.gross_cents) : '—']) as RowInput[],
      columnStyles: { 1: { ...right, cellWidth: 12 }, 2: { ...right, cellWidth: 24 }, 3: { ...right, cellWidth: 19 } } });
    const leftEnd = r.categories.length ? lastY(doc) : top;
    if (r.creations.length) autoTable(doc, { ...tableStyle, startY: top, tableWidth: half, margin: { ...tableStyle.margin, left: 14 + half + 6 },
      head: [['Créations choisies', R('Nombre'), R('Frais')]], body: r.creations.map((c) => [c.name, c.count, eur(c.sales_cents)]) as RowInput[],
      columnStyles: { 1: { ...right, cellWidth: 16 }, 2: { ...right, cellWidth: 22 } } });
    y = Math.max(leftEnd, r.creations.length ? lastY(doc) : top) + 8;
  }

  // costs & result
  title('Coûts et résultat (estimation)');
  const neg = (c: number) => (c ? `- ${eur(c)}` : eur(0));
  const supplierLabel = p.supplier_actual_cents != null ? 'Coûts fournisseurs (factures réelles)' : 'Coûts fournisseurs (estimés)';
  const rows: RowInput[] = [
    ['Ventes brutes', eur(p.gross_cents)],
    ...(p.discounts_cents ? [['Remises et promotions', neg(p.discounts_cents)]] : []),
    [{ content: 'Chiffre d’affaires', styles: { fontStyle: 'bold' } }, { content: eur(p.sales_cents), styles: { fontStyle: 'bold' } }],
    [supplierLabel + (p.supplier_shipping_cents ? ` dont port ${eur(p.supplier_shipping_cents)}` : ''), neg(p.sales_cents - p.margin_cents)],
    [{ content: 'Marge commerciale', styles: { fontStyle: 'bold' } }, { content: eur(p.margin_cents), styles: { fontStyle: 'bold' } }],
    ...r.expenses.filter((e) => !/temps/i.test(e.label)).map((e) => [`Frais : ${e.label}`, neg(e.amount_cents)]),
    [{ content: 'Résultat de la séance', styles: { fontStyle: 'bold' } }, { content: eur(p.result_cents), styles: { fontStyle: 'bold' } }],
    [`Cotisations URSSAF${p.tax_cents ? ' et impôt (versement libératoire)' : ''}${p.other_charges_cents ? ' et autres' : ''}`, neg(p.charges_cents)],
    [{ content: 'Résultat net estimé', styles: { fontStyle: 'bold', fillColor: [241, 236, 226] } }, { content: eur(p.net_cents), styles: { fontStyle: 'bold', fillColor: [241, 236, 226] } }],
    ...(p.time_cents ? [[`Après temps de travail estimé (${eur(p.time_cents)})`, eur(p.net_with_time_cents)]] : []),
  ];
  autoTable(doc, { ...tableStyle, startY: y, body: rows, columnStyles: { 1: { ...right, cellWidth: 36 } }, alternateRowStyles: {} });
  y = lastY(doc) + 6;
  autoTable(doc, { ...tableStyle, startY: y, body: [['Encaissé', eur(p.collected_cents)], ['Reste à encaisser', eur(p.balance_cents)]] as RowInput[], columnStyles: { 1: { ...right, cellWidth: 36 } }, alternateRowStyles: {} });
  y = lastY(doc) + 6;
  doc.setFont('helvetica', 'italic'); doc.setFontSize(7.5); doc.setTextColor(...GREY);
  doc.text(doc.splitTextToSize('Commandes validées uniquement. Coûts fournisseurs réels quand la facture est saisie, sinon estimés d’après le catalogue. Taux de commande = familles ayant commandé / familles présentes. Document interne : ne pas remettre au client.', W - 28), 14, y);
  footer(doc, brand);
  return out(doc);
}
