/** Local PDF generation (jsPDF). Client documents NEVER include costs, suppliers or margins. */
import { salesDocPdf } from './salesDocPdf';
import { docTheme, MUTED, pageChrome, pageFooter, SANS, TEXT, useFonts } from './pdfTheme';
import { plainToRich } from './richText';
import { jsPDF } from 'jspdf';
import autoTable, { type RowInput } from 'jspdf-autotable';
import { eur } from './money';
import { fmtDate } from './format';
import type { InvoiceData } from '../services/invoices';
import { sketchesBlock, type CompositionSketch } from './pdfSketch';

export const GOLD: [number, number, number] = [184, 155, 104];
export const INK: [number, number, number] = [20, 20, 22];
export const GREY: [number, number, number] = [110, 110, 115];

export interface Brand { name: string; tagline?: string; contact?: string; email?: string; phone?: string; website?: string; address?: string; siret?: string }

export function header(doc: jsPDF, brand: Brand, title: string, subtitle?: string) {
  const w = doc.internal.pageSize.getWidth();
  doc.setFillColor(...INK);
  doc.rect(0, 0, w, 30, 'F');
  doc.setTextColor(...GOLD);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(brand.name || 'MF/1.2', 14, 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(200, 200, 200);
  doc.text((brand.tagline || 'IRIS STUDIO').toUpperCase(), 14, 22);
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(12);
  doc.text(title, w - 14, 15, { align: 'right' });
  if (subtitle) { doc.setFontSize(8.5); doc.setTextColor(200, 200, 200); doc.text(subtitle, w - 14, 22, { align: 'right' }); }
  doc.setTextColor(...INK);
}

export function footer(doc: jsPDF, brand: Brand) {
  const n = doc.getNumberOfPages();
  const w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight();
  const contact = [brand.contact, brand.phone, brand.email, brand.website].filter(Boolean).join('  ·  ');
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setDrawColor(...GOLD); doc.setLineWidth(0.3); doc.line(14, h - 14, w - 14, h - 14);
    doc.setFontSize(7.5); doc.setTextColor(...GREY);
    if (contact) doc.text(contact, 14, h - 9);
    doc.text(`${i} / ${n}`, w - 14, h - 9, { align: 'right' });
  }
}

export const tableStyle = {
  styles: { font: 'helvetica', fontSize: 9, cellPadding: 2.4, textColor: INK, lineColor: [225, 225, 228] as [number, number, number], lineWidth: 0.1 },
  headStyles: { fillColor: [38, 38, 42] as [number, number, number], textColor: [255, 255, 255] as [number, number, number], fontStyle: 'bold' as const },
  alternateRowStyles: { fillColor: [248, 247, 244] as [number, number, number] },
  margin: { left: 14, right: 14, top: 36, bottom: 20 },
};
/* ------------------------------------------------------------ documents clients : design MF/1.2 (pdfTheme) */
/** New client document: page background, logo block, title cartouche (+ subtitle), frame on every page. */
export function clientDoc(brand: Brand, title: string, subtitle?: string): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  useFonts(doc);
  pageChrome(doc, title.toUpperCase(), true, brand.name);
  if (subtitle) { doc.setFont(SANS, 'normal'); doc.setFontSize(9.5); doc.setTextColor(...TEXT); doc.text(subtitle, 190, 32, { align: 'right' }); }
  const add = doc.addPage.bind(doc);
  (doc as unknown as { addPage: () => jsPDF }).addPage = () => { add(); pageChrome(doc, title.toUpperCase(), false, brand.name); doc.setFont(SANS, 'normal'); return doc; };
  doc.setFont(SANS, 'normal'); doc.setTextColor(...TEXT);
  return doc;
}
/** Tables of client documents: Montserrat, header in the theme colour, inside the frame. */
export const clientTable = () => ({
  ...tableStyle,
  styles: { ...tableStyle.styles, font: SANS, textColor: TEXT },
  headStyles: { ...tableStyle.headStyles, fillColor: docTheme().color },
  alternateRowStyles: { fillColor: [250, 250, 250] as [number, number, number] },
  margin: { left: 18, right: 18, top: 22, bottom: 26 },
});
/** Footer of client documents: e-mail, SIRET, page numbers. */
export const clientFooter = (doc: jsPDF, brand: Brand, ref?: string) => pageFooter(doc, { email: brand.email, siret: brand.siret, ref });

/** Rows whose designation is rich text (title in bold + formatted description), keyed by row index. */
export function richLineMap(lines: { label: string; detail?: string; rich?: boolean }[]): Map<number, string> {
  const m = new Map<number, string>();
  lines.forEach((l, n) => { if (l.rich && l.detail) m.set(n, `**${plainToRich(l.label)}**\n${l.detail}`); });
  return m;
}
export const lastY = (doc: jsPDF) => (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 40;
export const out = (doc: jsPDF) => new Uint8Array(doc.output('arraybuffer'));

function section(doc: jsPDF, y: number, text: string) {
  if (y > doc.internal.pageSize.getHeight() - 40) { doc.addPage(); y = 40; }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(...INK);
  doc.text(text, 14, y);
  doc.setDrawColor(...GOLD); doc.setLineWidth(0.6); doc.line(14, y + 1.8, 34, y + 1.8);
  doc.setFont('helvetica', 'normal');
  return y + 6;
}

/* ------------------------------------------------------------ client recap */
export interface RecapData {
  brand: Brand; number: string; date: string; status: string; session: string; family: string; contact?: string | null;
  /** Draft = « Votre sélection » (proposal, no payment block). */
  draft?: boolean;
  compositions: { style: string; iris: number; participants: string; fee: number; image?: string | null; orientation?: string | null; instructions?: string | null; items: { name: string; qty: number; unit: number }[] }[];
  looseItems: { name: string; qty: number; unit: number }[];
  subtotal: number; discounts: { label: string; amount: number }[]; total: number; paid: number; paymentStatus: string;
  payments: { date: string; method: string; amount: number }[]; dueDate?: string | null; notes?: string | null;
  instalments?: { n: number; date: string; amount: number; paid: boolean }[];
  sketches?: CompositionSketch[];
}
export function clientRecapPdf(d: RecapData): Uint8Array {
  const doc = clientDoc(d.brand, d.draft ? 'Votre sélection' : 'Récapitulatif', `N° ${d.number} — ${fmtDate(d.date)}`);
  doc.setFontSize(10);
  doc.setFont(SANS, 'bold'); doc.text(d.family, 18, 52);
  doc.setFont(SANS, 'normal'); doc.setTextColor(...MUTED);
  doc.text([d.contact ? `Contact : ${d.contact}` : '', `Séance : ${d.session}`, d.draft ? 'Proposition — non contractuelle' : `Statut : ${d.status}`].filter(Boolean), 18, 58);
  doc.setTextColor(...TEXT);
  // creations chosen, illustrated with the style's example
  let startY = 74;
  const pics = d.compositions.filter((c) => c.image).slice(0, 5);
  if (pics.length) {
    const sz = 30;
    pics.forEach((c, i) => {
      const x = 18 + i * (sz + 6);
      try { doc.addImage(c.image!, 'JPEG', x, 72, sz, sz, undefined, 'FAST'); } catch { /* skip */ }
      doc.setFontSize(7.8); doc.setFont(SANS, 'bold'); doc.text(doc.splitTextToSize(`${c.style} · ${c.iris} iris`, sz + 4)[0], x, 106);
      doc.setFont(SANS, 'normal');
    });
    doc.setFontSize(7); doc.setTextColor(...MUTED); doc.text('Visuels d’exemple : votre création sera réalisée avec vos propres iris.', 18, 111); doc.setTextColor(...TEXT);
    startY = 116;
  }
  const body: RowInput[] = [];
  for (const c of d.compositions) {
    body.push([{ content: `Création ${c.style} — ${c.iris} iris${c.participants ? ` (${c.participants})` : ''}`, styles: { fontStyle: 'bold' } }, '1', eur(c.fee), eur(c.fee)]);
    const extra = [c.orientation ? `Disposition : ${c.orientation}` : '', c.instructions ? `Souhaits : ${c.instructions}` : ''].filter(Boolean).join('\n');
    if (extra) body.push([{ content: extra, colSpan: 4, styles: { fontStyle: 'italic', textColor: MUTED, fontSize: 8.5 } }]);
    for (const i of c.items) body.push([`    ${i.name}`, String(i.qty), eur(i.unit), eur(i.unit * i.qty)]);
  }
  for (const i of d.looseItems) body.push([i.name, String(i.qty), eur(i.unit), eur(i.unit * i.qty)]);
  autoTable(doc, { ...clientTable(), startY, head: [['Désignation', 'Qté', 'Prix unitaire', 'Total']], body,
    columnStyles: { 1: { halign: 'center', cellWidth: 16 }, 2: { halign: 'right', cellWidth: 30 }, 3: { halign: 'right', cellWidth: 30 } } });
  const tot: RowInput[] = [['Sous-total', eur(d.subtotal)], ...d.discounts.map((x) => [x.label, `- ${eur(x.amount)}`]),
    [{ content: 'Total', styles: { fontStyle: 'bold', fontSize: 11 } }, { content: eur(d.total), styles: { fontStyle: 'bold', fontSize: 11 } }],
    ...(d.draft ? [] : [['Déjà réglé', eur(d.paid)], [{ content: 'Solde restant', styles: { fontStyle: 'bold' } }, { content: eur(d.total - d.paid), styles: { fontStyle: 'bold' } }]] as RowInput[])];
  autoTable(doc, { ...clientTable(), startY: lastY(doc) + 4, body: tot, theme: 'plain', margin: { left: 110, right: 18 }, columnStyles: { 1: { halign: 'right' } } });
  let y = lastY(doc) + 8;
  doc.setFontSize(9.5);
  if (d.draft) {
    doc.setTextColor(...MUTED);
    doc.text(doc.splitTextToSize('Récapitulatif de votre sélection, à titre indicatif : la commande est confirmée à sa validation. Toutes les créations, supports et formats proposés sont présentés dans la brochure des offres.', 174), 18, y);
    doc.setTextColor(...TEXT); y += 10;
  } else
  doc.text(`Règlement : ${d.paymentStatus}${d.dueDate ? ` — échéance prévue le ${fmtDate(d.dueDate)}` : ''}`, 18, y);
  if (d.payments.length) { y += 5; doc.setTextColor(...MUTED); doc.text(d.payments.map((p) => `${fmtDate(p.date)} · ${p.method} · ${eur(p.amount)}`), 18, y); y += d.payments.length * 4.2; doc.setTextColor(...TEXT); }
  if (d.instalments?.length) {
    y += 7; doc.setFont(SANS, 'bold'); doc.text(`Paiement en ${d.instalments.length} fois`, 18, y); doc.setFont(SANS, 'normal');
    d.instalments.forEach((x) => { y += 4.6; doc.text(`${x.n}. ${fmtDate(x.date)} : ${eur(x.amount)}${x.paid ? ' (réglé)' : ''}`, 18, y); });
  }
  if (d.notes) { y += 6; doc.setFontSize(8.5); doc.text(doc.splitTextToSize(`Notes : ${d.notes}`, 174), 18, y); y += 6; }
  if (d.sketches?.length) { y = sketchesBlock(doc, y + 6, d.sketches, { bottom: 30 }); doc.setFontSize(9.5); doc.setTextColor(...TEXT); }
  y = Math.max(y + 10, lastY(doc) + 30);
  doc.setFontSize(7.5); doc.setTextColor(...MUTED);
  doc.text('TVA non applicable, art. 293 B du CGI. Les visuels présentés lors de la séance sont des exemples de réalisations ; vos créations seront réalisées à partir de vos propres iris.', 18, Math.min(y, 262), { maxWidth: 174 });
  clientFooter(doc, d.brand, d.number);
  return out(doc);
}

/* ------------------------------------------------------------ production sheet (internal) */
export interface ProductionSheetData {
  brand: Brand; title: string;
  entries: { family: string; order: string; session: string; style: string; iris: number; participants: string; refs: string; instructions: string; products: string; orientation?: string | null; delivery?: string | null; status: string; thumb?: string | null }[];
}
export function productionSheetPdf(d: ProductionSheetData): Uint8Array {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  header(doc, d.brand, 'Fiche de production', d.title);
  let y = 40;
  for (const e of d.entries) {
    const lines = [
      `Commande ${e.order} · ${e.session}`, `Participants : ${e.participants || '—'}`, `Références iris : ${e.refs || '—'}`,
      `Produits : ${e.products || '—'}`, ...(e.orientation ? [`Disposition : ${e.orientation}`] : []), ...(e.instructions ? [`Instructions : ${e.instructions}`] : []), ...(e.delivery ? [`Livraison souhaitée : ${fmtDate(e.delivery)}`] : []),
    ];
    const wrapped = lines.flatMap((l) => doc.splitTextToSize(l, e.thumb ? 140 : 178) as string[]);
    const h = Math.max(e.thumb ? 34 : 0, 12 + wrapped.length * 4.4);
    if (y + h > 280) { doc.addPage(); y = 40; }
    doc.setDrawColor(225, 225, 228); doc.setLineWidth(0.2); doc.roundedRect(14, y, 182, h, 2, 2);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5);
    doc.text(`${e.family} — ${e.style} (${e.iris} iris)`, 18, y + 6.5);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...GOLD);
    doc.text(e.status, 192, y + 6.5, { align: 'right' });
    doc.setTextColor(...INK); doc.setFontSize(8.8);
    doc.text(wrapped, 18, y + 12.5);
    if (e.thumb) try { doc.addImage(e.thumb, 'JPEG', 164, y + 3, 28, 28); } catch { /* ignore broken image */ }
    y += h + 4;
  }
  if (!d.entries.length) { doc.setFontSize(10); doc.text('Aucune création à produire.', 14, 46); }
  footer(doc, d.brand);
  return out(doc);
}

/* ------------------------------------------------------------ catalogue & price grid (client) */
export interface CatalogData {
  brand: Brand; session: string; conditions?: string | null;
  styles: { name: string; description: string | null; minIris: number; maxIris: number; images: string[]; prices: { label: string; price: number }[] }[];
  products: { category: string; name: string; description: string | null; variants: { name: string; price: number }[] }[];
  promotions: { name: string; description: string | null }[];
}
export function catalogPdf(d: CatalogData, compact = false): Uint8Array {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  header(doc, d.brand, compact ? 'Grille tarifaire' : 'Catalogue', d.session);
  let y = 42;
  if (!compact) {
    doc.setFontSize(9); doc.setTextColor(...GREY);
    doc.text('Exemples de réalisations. Chaque création est réalisée à la main à partir des iris photographiés lors de votre séance.', 14, y, { maxWidth: 182 });
    doc.setTextColor(...INK); y += 10;
    for (const s of d.styles) {
      const need = s.images.length ? 70 : 30;
      if (y + need > 278) { doc.addPage(); y = 40; }
      y = section(doc, y, s.name);
      doc.setFontSize(9);
      if (s.description) { const t = doc.splitTextToSize(s.description, 182); doc.text(t, 14, y); y += t.length * 4.2; }
      const imgs = s.images.slice(0, 4);
      if (imgs.length) {
        const size = 42;
        imgs.forEach((im, i) => { try { doc.addImage(im, 'JPEG', 14 + i * (size + 4), y + 1, size, size); } catch { /* skip */ } });
        y += size + 5;
      }
      if (s.prices.length) { doc.setFontSize(9); doc.text(s.prices.map((p) => `${p.label} : ${eur(p.price)}`).join('   ·   '), 14, y + 2, { maxWidth: 182 }); y += 9; }
      else y += 3;
    }
  } else {
    const rows: RowInput[] = d.styles.flatMap((s) => s.prices.map((p) => [`${s.name}`, p.label, eur(p.price)]));
    if (rows.length) {
      autoTable(doc, { ...tableStyle, startY: y, head: [['Création', 'Détail', 'Prix']], body: rows, columnStyles: { 2: { halign: 'right', cellWidth: 30 } } });
      y = lastY(doc) + 8;
    }
  }
  for (const cat of ['numerique', 'impression', 'option']) {
    const prods = d.products.filter((p) => p.category === cat && p.variants.length);
    if (!prods.length) continue;
    y = section(doc, y + 2, cat === 'numerique' ? 'Fichiers numériques' : cat === 'impression' ? 'Impressions & supports' : 'Options');
    autoTable(doc, { ...tableStyle, startY: y, head: [['Produit', 'Format / variante', 'Prix']],
      body: prods.flatMap((p) => p.variants.map((v, i) => [i === 0 ? p.name : '', v.name, eur(v.price)])), columnStyles: { 2: { halign: 'right', cellWidth: 30 } } });
    y = lastY(doc) + 8;
  }
  if (d.promotions.length) {
    y = section(doc, y + 2, 'Packs & offres');
    doc.setFontSize(9);
    for (const p of d.promotions) {
      const t = doc.splitTextToSize(`• ${p.name}${p.description ? ' — ' + p.description : ''}`, 182);
      if (y + t.length * 4.4 > 280) { doc.addPage(); y = 40; }
      doc.text(t, 14, y); y += t.length * 4.4 + 1;
    }
  }
  if (d.conditions) {
    y = section(doc, y + 4, 'Conditions');
    doc.setFontSize(8.5); const t = doc.splitTextToSize(d.conditions, 182); doc.text(t, 14, y);
  }
  doc.setFontSize(7.5); doc.setTextColor(...GREY);
  doc.text('Prix en euros, TVA non applicable, art. 293 B du CGI.', 14, 282);
  footer(doc, d.brand);
  return out(doc);
}

/* ------------------------------------------------------------ supplier order recap (internal) */
export function supplierOrderPdf(brand: Brand, supplier: string, ref: string | null, lines: { product: string; variant: string | null; qty: number; family: string; order: string; style: string | null }[]): Uint8Array {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  header(doc, brand, `Commande ${supplier}`, ref ? `Réf. ${ref}` : fmtDate(new Date().toISOString()));
  autoTable(doc, { ...tableStyle, startY: 40, head: [['Produit', 'Format', 'Qté', 'Famille', 'Commande', 'Création']],
    body: lines.map((l) => [l.product, l.variant ?? '', String(l.qty), l.family, l.order, l.style ?? '']), columnStyles: { 2: { halign: 'center' } } });
  doc.setFontSize(10);
  doc.text(`Total : ${lines.reduce((s, l) => s + l.qty, 0)} tirage(s)`, 14, lastY(doc) + 8);
  footer(doc, brand);
  return out(doc);
}

/** Liste de réception : articles attendus du fournisseur, classés par client, avec une case à cocher par article. Document interne. */
export function receptionPdf(brand: Brand, subtitle: string, groups: { family: string; orders: string; sessions: string; contact?: string; lines: { article: string; qty: number; detail: string }[] }[]): Uint8Array {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  header(doc, brand, 'Liste de réception', subtitle);
  let y = 38;
  const total = groups.reduce((s, g) => s + g.lines.reduce((t, l) => t + l.qty, 0), 0);
  doc.setFontSize(9); doc.setTextColor(...GREY);
  doc.text(`${groups.length} client(s) · ${total} article(s) — cocher chaque article reçu, puis le client quand tout est là. Document interne.`, 14, y);
  y += 4;
  for (const g of groups) {
    // Un client ne doit pas être coupé entre deux pages (sauf s’il dépasse une page).
    if (y + 12 + (g.contact ? 7 : 0) + g.lines.length * 7.5 > doc.internal.pageSize.getHeight() - 22 && y > 40) { doc.addPage(); y = 20; }
    autoTable(doc, { ...tableStyle, startY: y + 2, margin: { ...tableStyle.margin, top: 20 },
      head: [[{ content: '', styles: { cellWidth: 9 } }, { content: `${g.family.toUpperCase()}   ·   Cde ${g.orders}`, colSpan: 2, styles: { fontSize: 10.5 } }, { content: g.sessions, styles: { halign: 'right', valign: 'middle', fontStyle: 'normal', fontSize: 8 } }],
        ...(g.contact ? [[{ content: '', styles: { cellWidth: 9 } }, { content: g.contact, colSpan: 3, styles: { fontStyle: 'normal' as const, fontSize: 9, fillColor: [60, 60, 66] as [number, number, number] } }]] : [])],
      body: g.lines.map((l) => ['', l.article, `× ${l.qty}`, l.detail]) as RowInput[],
      columnStyles: { 0: { cellWidth: 9 }, 1: { cellWidth: 70, fontStyle: 'bold' }, 2: { cellWidth: 14, halign: 'center' }, 3: { textColor: GREY, fontSize: 8.5 } },
      rowPageBreak: 'avoid',
      didDrawCell: (d) => {
        if (d.column.index !== 0 || (d.section === 'head' && d.row.index > 0)) return;
        const s = 3.6, x = d.cell.x + (d.cell.width - s) / 2, yy = d.cell.y + (d.cell.height - s) / 2;
        doc.setDrawColor(d.section === 'head' ? 255 : 90); doc.setLineWidth(0.3); doc.rect(x, yy, s, s);
      } });
    y = lastY(doc) + 4;
  }
  footer(doc, brand);
  return out(doc);
}

/* ------------------------------------------------------------ invoice / credit note (official) */

/** Official invoice (facture) or credit note (avoir) for a micro-entrepreneur en franchise de TVA. */
/** Devis / facture / avoir : design MF/1.2 et mentions obligatoires (lib/salesDocPdf.ts). */
export function invoicePdf(d: InvoiceData): Uint8Array {
  return salesDocPdf(d);
}

/* ------------------------------------------------------------ livre des recettes (micro-entreprise) */
export function receiptsBookPdf(brand: Brand, from: string, to: string, rows: { date: string; client: string; invoice: string | null; order_number: string; method: string; amount_cents: number; sales_cents: number }[]): Uint8Array {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  header(doc, brand, 'Livre des recettes', `Du ${fmtDate(from)} au ${fmtDate(to)}`);
  const total = rows.reduce((s, r) => s + r.amount_cents, 0);
  autoTable(doc, { ...tableStyle, startY: 40, head: [['Date', 'Client', 'Référence', 'Nature', 'Mode de règlement', 'Montant']],
    body: [...rows.map((r) => [fmtDate(r.date), r.client, r.invoice ?? `Commande ${r.order_number}`, r.sales_cents ? 'Prestation + vente' : 'Prestation de services', r.method, eur(r.amount_cents)]),
      [{ content: 'Total encaissé', colSpan: 5, styles: { fontStyle: 'bold' } }, { content: eur(total), styles: { fontStyle: 'bold' } }]] as RowInput[],
    columnStyles: { 5: { halign: 'right', cellWidth: 26 } } });
  footer(doc, brand);
  return out(doc);
}
