/** PDF des mariages : contrat d'engagement (+ CGV), fiche de renseignements à compléter, fiche du jour J remplie. */
import { AcroFormTextField, jsPDF } from 'jspdf';
import autoTable, { type CellHookData } from 'jspdf-autotable';
import { SHEET_FIELD_PREFIX } from './weddingSheetImport';
import { clientDoc, clientFooter, clientTable, lastY, out, richLineMap, type Brand } from './pdf';
import { DISPLAY, docTheme, MUTED, SANS, TEXT } from './pdfTheme';
import { richColumnHooks } from './richPdf';
import { richToPlain } from './richText';
import { eur } from './money';
import { fmtDate } from './format';
import { WEDDING_INFO } from './weddingTexts';

/** Characters missing from the PDF standard fonts. */
const safe = (t: string) => t.replace(/☐/g, '[  ]').replace(/[★☆]/g, '*').replace(/[  ]/g, ' ');

/** Flowing text with page breaks; « 1. Titre » / « Article 1 — … » lines are bold headings. */
function flow(doc: jsPDF, text: string, y: number, top = 24): number {
  const w = doc.internal.pageSize.getWidth() - 36, bottom = doc.internal.pageSize.getHeight() - 28;
  for (const raw of safe(text).split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) { y += 2.5; continue; }
    const heading = /^(\d+\.\s|Article \d+|Formulaire de rétractation|Conditions générales)/.test(line);
    doc.setFont(SANS, heading ? 'bold' : 'normal'); doc.setFontSize(heading ? 10 : 8.8); doc.setTextColor(...TEXT);
    const parts = doc.splitTextToSize(line, w) as string[];
    if (heading && y + 14 > bottom) { doc.addPage(); y = top; }
    for (const p of parts) {
      if (y > bottom) { doc.addPage(); y = top; }
      doc.text(p, 18, y); y += heading ? 5 : 4.2;
    }
    if (heading) y += 0.8;
  }
  return y;
}

export interface WeddingContractData {
  brand: Brand; seller: { name: string; siret: string; address: string };
  couple: string; email?: string | null; phone?: string | null; date: string | null; location: string | null; services: string;
  lines: { label: string; detail?: string; rich?: boolean; qty: number; unit: number; total: number }[]; total: number;
  schedule: { date: string; amount: number; label: string }[];
  contract: string; cgv: string; quoteNumber?: string | null;
}

export function weddingContractPdf(d: WeddingContractData): Uint8Array {
  const doc = clientDoc(d.brand, 'Contrat', `Mariage ${d.couple}${d.date ? ' — ' + fmtDate(d.date) : ''}`);
  let y = 52;
  doc.setFontSize(9); doc.setTextColor(...MUTED); doc.text('ENTRE', 18, y); doc.text('ET', 110, y);
  doc.setTextColor(...TEXT); doc.setFontSize(9.5); doc.setFont(SANS, 'bold');
  doc.text(safe(d.seller.name), 18, y + 5); doc.text(safe(d.couple), 110, y + 5);
  doc.setFont(SANS, 'normal'); doc.setFontSize(8.5);
  doc.text(doc.splitTextToSize(safe([`Entrepreneur individuel — SIRET ${d.seller.siret}`, d.seller.address].filter(Boolean).join('\n')), 85), 18, y + 10);
  doc.text(doc.splitTextToSize(safe(['les Mariés', d.email, d.phone].filter(Boolean).join('\n')), 85), 110, y + 10);
  y += 26;
  doc.setFillColor(255, 255, 255); doc.rect(18, y, doc.internal.pageSize.getWidth() - 36, 14, 'F');
  doc.setFontSize(9.5);
  doc.text(safe(`Mariage du ${d.date ? fmtDate(d.date) : '(date à préciser)'}${d.location ? ' — ' + d.location : ''}`), 22, y + 5.5);
  doc.text(safe(`Prestation : ${d.services}${d.quoteNumber ? ` — selon devis ${d.quoteNumber}` : ''}`), 22, y + 10.5);
  y += 20;
  const rich = new Map([...richLineMap(d.lines)].map(([k, v]) => [k, safe(v)]));
  autoTable(doc, { ...clientTable(), startY: y, head: [['Désignation', 'Qté', 'Prix unitaire', 'Total']],
    body: d.lines.map((l) => [safe(l.label + (l.detail ? `\n${l.rich ? richToPlain(l.detail) : l.detail}` : '')), String(l.qty), eur(l.unit), eur(l.total)]),
    ...(rich.size && { rowPageBreak: 'avoid' as const, ...richColumnHooks(doc, rich, doc.internal.pageSize.getWidth() - 28 - 14 - 34 - 28, TEXT) }),
    foot: [[{ content: 'Total — TVA non applicable, art. 293 B du CGI', colSpan: 3, styles: { halign: 'right' } }, { content: eur(d.total), styles: { halign: 'right' } }]],
    footStyles: { fillColor: [255, 255, 255], textColor: TEXT, fontStyle: 'bold' },
    columnStyles: { 1: { halign: 'right', cellWidth: 14 }, 2: { halign: 'right', cellWidth: 34 }, 3: { halign: 'right', cellWidth: 28 } } });
  y = lastY(doc) + 6;
  if (d.schedule.length) {
    autoTable(doc, { ...clientTable(), startY: y, head: [['Échéancier', 'Date', 'Montant']], body: d.schedule.map((s) => [s.label, fmtDate(s.date), eur(s.amount)]),
      columnStyles: { 1: { cellWidth: 34 }, 2: { halign: 'right', cellWidth: 28 } } });
    y = lastY(doc) + 8;
  }
  y = flow(doc, d.contract, y);
  // signatures
  if (y > doc.internal.pageSize.getHeight() - 66) { doc.addPage(); y = 24; }
  y += 6;
  doc.setFont(SANS, 'normal'); doc.setFontSize(9); doc.setTextColor(...TEXT);
  doc.text('Fait en deux exemplaires, à ........................................, le ......................', 18, y); y += 9;
  doc.setFont(SANS, 'bold');
  doc.text('Le Prestataire', 18, y); doc.text('Les Mariés', 110, y);
  doc.setFont(SANS, 'normal'); doc.setFontSize(8); doc.setTextColor(...MUTED);
  doc.text('« Lu et approuvé », signature', 18, y + 4.5); doc.text('« Lu et approuvé », signatures', 110, y + 4.5);
  doc.setDrawColor(...docTheme().color); doc.setLineWidth(0.3); doc.rect(14, y + 7, 80, 28); doc.rect(110, y + 7, 86, 28);
  // CGV
  doc.addPage();
  doc.setFont(DISPLAY, 'normal'); doc.setFontSize(20); doc.setTextColor(...docTheme().color);
  doc.text('CONDITIONS GÉNÉRALES DE VENTE', 18, 26);
  flow(doc, d.cgv, 34);
  clientFooter(doc, d.brand);
  return out(doc);
}

export interface WeddingSheetData {
  brand: Brand; couple: string; date: string | null; location: string | null; services: string; video: boolean;
  info: Record<string, string>; contact?: string | null;
}

/** blank = questionnaire to send (answers already known pre-filled, room to write); otherwise the filled day sheet. */
export function weddingSheetPdf(d: WeddingSheetData, blank: boolean): Uint8Array {
  const doc = clientDoc(d.brand, blank ? 'Fiche mariage' : 'Fiche jour J', `Mariage ${d.couple}${d.date ? ' — ' + fmtDate(d.date) : ''}`);
  let y = 52;
  doc.setFontSize(9); doc.setTextColor(...TEXT);
  doc.text(safe(`${d.services}${d.location ? ' · ' + d.location : ''}${d.contact ? ' · ' + d.contact : ''}`), 18, y);
  if (blank) { y += 5; doc.setTextColor(...MUTED); doc.text('Merci de compléter cette fiche et de la renvoyer au plus tard un mois avant le mariage.', 18, y); }
  y += 4;
  for (const sec of WEDDING_INFO) {
    const fields = sec.fields.filter((f) => !f.video || d.video).filter((f) => blank || d.info[f.key]?.trim());
    if (!fields.length) continue;
    autoTable(doc, { ...clientTable(), startY: y + 3, head: [[sec.title, '']],
      body: fields.map((f) => [safe(f.label), safe(d.info[f.key] ?? '') + (blank ? (f.long ? '\n\n\n\n' : '\n\n') : '')]),
      columnStyles: { 0: { cellWidth: 70, textColor: MUTED }, 1: { cellWidth: 'auto' } }, alternateRowStyles: { fillColor: [255, 255, 255] },
      rowPageBreak: 'avoid',
      // fiche à compléter : chaque case est un champ de formulaire (rempli sur ordinateur, relu à l'import)
      ...(blank && {
        willDrawCell: (c: CellHookData) => { if (c.section === 'body' && c.column.index === 1) c.cell.text = []; },
        didDrawCell: (c: CellHookData) => {
          if (c.section !== 'body' || c.column.index !== 1) return;
          const f = fields[c.row.index];
          const tf = new AcroFormTextField();
          tf.fieldName = `${SHEET_FIELD_PREFIX}${f.key}`;
          tf.x = c.cell.x + 0.8; tf.y = c.cell.y + 0.8; tf.width = c.cell.width - 1.6; tf.height = c.cell.height - 1.6;
          tf.multiline = true; tf.fontSize = 9; tf.value = d.info[f.key] ?? '';
          doc.addField(tf);
        },
      }) });
    y = lastY(doc);
  }
  clientFooter(doc, d.brand);
  return out(doc);
}
