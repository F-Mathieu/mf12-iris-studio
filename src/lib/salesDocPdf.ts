/**
 * Devis, factures et avoirs au design MF/1.2 (modèle de l'utilisatrice) avec toutes les mentions obligatoires
 * (micro-entrepreneur en franchise de TVA, clients particuliers) :
 * identité EI (nom, nom commercial, adresse, SIRET, dispense d'immatriculation), n° et date, client,
 * détail des prestations (quantité, prix unitaire), total, « TVA non applicable, art. 293 B du CGI »,
 * devis : validité, gratuité, modalités de paiement, délai de livraison, signature « Bon pour accord » ;
 * facture : date de la prestation, nature de l'opération, règlements, conditions de règlement ;
 * avoir : facture annulée et motif ; médiateur de la consommation.
 */
import { jsPDF } from 'jspdf';
import type { InvoiceData } from '../services/invoices';
import { eur } from './money';
import { fmtDate } from './format';
import { layoutRich, drawRich, lineHeight, type Seg } from './richPdf';
import { sketchesBlock } from './pdfSketch';
import { docTheme, G, logo, MUTED, pageChrome, pageFooter, SANS, SEMI, DISPLAY, TEXT, useFonts } from './pdfTheme';

const BOX_L = 26, BOX_R = 184, BOX_W = BOX_R - BOX_L, PAD = 5;
const PRICE_W = 34;
/** Airy line spacing of descriptions (as on the reference quote). */
const DESC_LH = 1.42;
const LIMIT = G.frameB - 22; // lowest y for content (legal lines + footer below)

interface Block { h: number; draw: (y: number) => void }

export function salesDocPdf(d: InvoiceData): Uint8Array {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  useFonts(doc);
  const devis = d.kind === 'devis', avoir = d.kind === 'avoir';
  const title = devis ? 'DEVIS' : avoir ? 'AVOIR' : 'FACTURE';
  const color = docTheme().color;
  const s = d.seller;
  pageChrome(doc, title, true, s.tradeName);

  /* ---- numéro / dates (droite) */
  const meta: [string, string][] = devis
    ? [['Devis n°', d.number], ['Date', fmtDate(d.date)], ['Valable jusqu’au', fmtDate(d.validUntil)]]
    : avoir
      ? [['Avoir n°', d.number], ['Date', fmtDate(d.date)], ...(d.ref ? [['Facture annulée', d.ref.number] as [string, string]] : [])]
      : [['Facture n°', d.number], ['Date', fmtDate(d.date)], ['Date de la prestation', fmtDate(d.saleDate)]];
  let my = 33;
  for (const [k, v] of meta) {
    doc.setFont(SANS, 'normal'); doc.setFontSize(11.5);
    const room = 190 - G.titleX - doc.getTextWidth(v) - 3;
    doc.setFont(SANS, 'bold'); doc.setTextColor(...TEXT);
    let fs = 11.5; doc.setFontSize(fs);
    while (doc.getTextWidth(k) > room && fs > 7.5) doc.setFontSize(fs -= 0.5);
    doc.text(k, G.titleX, my);
    doc.setFont(SANS, 'normal'); doc.setFontSize(11.5);
    doc.text(v, 190, my, { align: 'right' });
    my += 6.6;
  }
  doc.setFillColor(...color); doc.rect(164, my - 2.5, 32, 1.6, 'F');

  /* ---- émetteur (gauche) */
  let sy = 51;
  doc.setFont(SANS, 'normal'); doc.setFontSize(12.5); doc.setTextColor(...TEXT);
  const status = /^ei$/i.test(s.status.trim()) ? 'ENTREPRISE INDIVIDUELLE' : s.status.toUpperCase();
  for (const l of doc.splitTextToSize(`${status} ${s.tradeName}`.trim().toUpperCase(), 92) as string[]) { doc.text(l, 29, sy); sy += 6; }
  doc.setFontSize(10.5);
  if (s.legalName) { doc.text(`${s.legalName} (EI)`, 29, sy); sy += 5.4; }
  doc.setFontSize(11.5);
  for (const l of s.address.split(/\n|,\s*(?=\d{5})/).map((x) => x.trim()).filter(Boolean)) { doc.text(l, 29, sy); sy += 6; }
  doc.setFontSize(9); doc.setTextColor(...MUTED);
  const contact = [s.phone, s.website].filter(Boolean).join(' · ');
  if (contact) { doc.text(contact, 29, sy); sy += 4.6; }

  /* ---- destinataire (droite) */
  let cy = Math.max(my + 8, 58);
  doc.setFont(SANS, 'bold'); doc.setFontSize(16.5); doc.setTextColor(...TEXT);
  doc.text('Destinataire :', 124, cy); cy += 7.4;
  doc.setFont(SANS, 'normal'); doc.setFontSize(12.5);
  for (const l of doc.splitTextToSize(d.client.name.toUpperCase(), 70) as string[]) { doc.text(l, 124, cy); cy += 5.6; }
  doc.setFontSize(9); doc.setTextColor(...MUTED);
  const cl = [...(d.client.address ? d.client.address.split('\n') : []), [d.client.phone, d.client.email].filter(Boolean).join(' · ')].filter((x) => x.trim());
  for (const l of cl.flatMap((x) => doc.splitTextToSize(x, 70) as string[])) { doc.text(l, 124, cy); cy += 4.4; }

  /* ---- cadre « Description » */
  let boxTop = Math.max(74, sy + 4, cy + 2);
  const head = (top: number, suite: boolean) => {
    doc.setFillColor(...color); doc.rect(BOX_L, top, BOX_W, 10, 'F');
    doc.setFont(DISPLAY, 'normal'); doc.setFontSize(15); doc.setTextColor(255, 255, 255);
    doc.text(suite ? 'DESCRIPTION (SUITE)' : 'DESCRIPTION', BOX_L + BOX_W / 2, top + 5.4, { align: 'center', baseline: 'middle' });
    doc.setTextColor(...TEXT);
  };
  const frame = (top: number, bottom: number) => { doc.setDrawColor(...color); doc.setLineWidth(0.4); doc.rect(BOX_L, top, BOX_W, bottom - top); };
  head(boxTop, false);

  const blocks: Block[] = [];
  const textW = BOX_W - 2 * PAD - PRICE_W;
  // subtitle (session / wedding)
  if (d.order.session) {
    doc.setFont(SANS, 'bold'); doc.setFontSize(11);
    const t = doc.splitTextToSize(d.order.session, BOX_W - 2 * PAD) as string[];
    blocks.push({ h: t.length * 5 + 6, draw: (y) => { doc.setFont(SANS, 'bold'); doc.setFontSize(11); doc.setTextColor(...TEXT); doc.text(t, BOX_L + BOX_W / 2, y + 4, { align: 'center' }); } });
  }
  // lines
  for (const l of d.lines) {
    doc.setFont(SANS, 'bold'); doc.setFontSize(11.5);
    const tl = doc.splitTextToSize(l.label, textW) as string[];
    const th = tl.length * lineHeight(doc);
    let desc: Seg[][] = [];
    let plain: string[] = [];
    if (l.detail && l.rich) { doc.setFont(SANS, 'normal'); doc.setFontSize(10.5); desc = layoutRich(doc, l.detail, textW); }
    else if (l.detail) { doc.setFont(SANS, 'normal'); doc.setFontSize(9.5); plain = doc.splitTextToSize(l.detail, textW) as string[]; }
    doc.setFontSize(10.5); doc.setLineHeightFactor(DESC_LH); const dlh = lineHeight(doc); doc.setLineHeightFactor(1.15);
    doc.setFontSize(9.5); const plh = lineHeight(doc);
    const h = th + (desc.length ? 1.5 + desc.length * dlh : 0) + (plain.length ? 0.8 + plain.length * plh : 0) + 5;
    blocks.push({ h, draw: (y) => {
      doc.setFont(SANS, 'bold'); doc.setFontSize(11.5); doc.setTextColor(...TEXT);
      doc.text(tl, BOX_L + PAD, y, { baseline: 'top' });
      if (l.qty > 1) { doc.setFont(SANS, 'normal'); doc.setFontSize(9); doc.setTextColor(...MUTED); doc.text(`${l.qty} × ${eur(l.unit)}`, BOX_R - PAD, y + 0.6, { align: 'right', baseline: 'top' }); }
      let yy = y + th, lastTop = y + th - th / tl.length;
      if (desc.length) { doc.setFontSize(10.5); doc.setLineHeightFactor(DESC_LH); yy = drawRich(doc, desc, BOX_L + PAD, yy + 1.5, TEXT); doc.setLineHeightFactor(1.15); lastTop = yy - dlh; }
      if (plain.length) { doc.setFont(SANS, 'normal'); doc.setFontSize(9.5); doc.setTextColor(...MUTED); doc.text(plain, BOX_L + PAD, yy + 0.8, { baseline: 'top' }); yy += 0.8 + plain.length * plh; lastTop = yy - plh; }
      // amount on the last line of the block (as on the reference quote)
      doc.setFont(SANS, 'bold'); doc.setFontSize(12); doc.setTextColor(...TEXT);
      doc.text(eur(l.total), BOX_R - PAD, l.qty > 1 && lastTop < y + 5 ? y + 5 : lastTop, { align: 'right', baseline: 'top' });
    } });
  }
  // subtotal / discounts
  if (d.discounts.length) {
    const rows: [string, string][] = [['Total brut', eur(d.subtotal)], ...d.discounts.map((x) => [x.label, avoir ? `+ ${eur(Math.abs(x.amount))}` : `- ${eur(x.amount)}`] as [string, string])];
    blocks.push({ h: rows.length * 5.2 + 4, draw: (y) => {
      doc.setDrawColor(210, 212, 215); doc.setLineWidth(0.2); doc.line(BOX_L + PAD + 70, y, BOX_R - PAD, y);
      doc.setFont(SANS, 'normal'); doc.setFontSize(10); doc.setTextColor(...TEXT);
      rows.forEach(([k, v], n) => { doc.text(k, BOX_R - PAD - PRICE_W - 4, y + 5 + n * 5.2, { align: 'right' }); doc.text(v, BOX_R - PAD, y + 5 + n * 5.2, { align: 'right' }); });
    } });
  }
  // remarks (devis)
  if (devis && d.remarks) {
    doc.setFont(SANS, 'normal'); doc.setFontSize(10);
    const r = layoutRich(doc, d.remarks, BOX_W - 2 * PAD);
    const lh = lineHeight(doc);
    blocks.push({ h: r.length * lh + 5, draw: (y) => { doc.setFont(SANS, 'normal'); doc.setFontSize(10); drawRich(doc, r, BOX_L + PAD, y + 1, TEXT); } });
  }
  const delivery = devis && d.deliveryNote ? d.deliveryNote : null;

  /* ---- pied : total, conditions, signature */
  const leftW = 86;
  const terms: string[] = [];
  if (devis) {
    terms.push(`Devis gratuit, valable jusqu’au ${fmtDate(d.validUntil)} ; prix fermes pendant cette durée.`);
    if (d.instalments?.length) terms.push(`Paiement en ${d.instalments.length} fois : ${d.instalments.map((x) => `${eur(x.amount)} le ${fmtDate(x.date)}`).join(', ')}.`);
    if (d.quoteTerms) terms.push(...d.quoteTerms.split('\n').map((x) => x.replace(/^\s*[-•]\s*/, '').trim()).filter(Boolean));
  } else if (avoir) {
    terms.push(`Cet avoir annule la facture ${d.ref?.number ?? ''}${d.ref ? ` du ${fmtDate(d.ref.date)}` : ''}${d.reason ? ` — motif : ${d.reason}` : ''}.`);
    terms.push('Nature de l’opération : prestation de services.');
  } else {
    terms.push('Nature de l’opération : prestation de services.');
    for (const p of d.payments) terms.push(`Règlement reçu le ${fmtDate(p.date)} (${p.method}) : ${eur(p.amount)}.`);
    if (d.instalments?.length) terms.push(`Paiement en ${d.instalments.length} fois : ${d.instalments.map((x) => `${eur(x.amount)} le ${fmtDate(x.date)}${x.paid ? ' (réglé)' : ''}`).join(', ')}.`);
    else if (d.balance > 0) terms.push('Conditions de règlement : solde payable à réception de la facture. Pas d’escompte pour paiement anticipé.');
  }
  if (s.terms) terms.push(...s.terms.split('\n').map((x) => x.replace(/^\s*[-•]\s*/, '').trim()).filter(Boolean));
  const pay = [...(d.paymentInfo ? [d.paymentInfo] : []), ...(s.iban && (devis || d.balance > 0) ? [`IBAN : ${s.iban}`] : [])];
  doc.setFont(SANS, 'normal'); doc.setFontSize(8.6);
  const termLines = terms.map((t) => doc.splitTextToSize(t, leftW - 4) as string[]);
  doc.setFontSize(7.4);
  const payLines = pay.map((t) => doc.splitTextToSize(t, leftW - 4) as string[]);
  const termsH = 6 + termLines.reduce((a, l) => a + l.length * 3.7 + 0.8, 0) + (payLines.length ? 8 + payLines.reduce((a, l) => a + l.length * 3.2, 0) : 0);
  const closingH = 15 + Math.max(termsH, devis ? 44 : 30);

  /* ---- placement (pagination) */
  let page = 1;
  let y = boxTop + 10 + 5;
  const deliveryH = delivery ? 9 : 0;
  for (const b of blocks) {
    if (y + b.h + deliveryH > LIMIT) {
      frame(boxTop, y + 2); doc.addPage(); page++; pageChrome(doc, title, false, s.tradeName);
      boxTop = 22; head(boxTop, true); y = boxTop + 10 + 5;
    }
    b.draw(y); y += b.h;
  }
  let closingY: number;
  if (y + deliveryH + 4 + closingH <= LIMIT) {
    const bottom = Math.min(Math.max(y + deliveryH + 4, page === 1 ? 213 : 0), LIMIT - closingH);
    if (delivery) note(bottom - 4);
    frame(boxTop, bottom); closingY = bottom;
  } else {
    const bottom = y + deliveryH + 4;
    if (delivery) note(bottom - 4);
    frame(boxTop, bottom);
    doc.addPage(); page++; pageChrome(doc, title, false, s.tradeName); closingY = 24;
  }
  function note(yy: number) { doc.setFont(SANS, 'normal'); doc.setFontSize(10.5); doc.setTextColor(...TEXT); doc.text(delivery!, BOX_L + BOX_W / 2, yy, { align: 'center' }); }

  // TOTAL band (to the page edge)
  const by = closingY;
  doc.setFillColor(...color); doc.rect(119, by, 210 - 119, 8, 'F');
  doc.setFont(SEMI, 'normal'); doc.setFontSize(15); doc.setTextColor(255, 255, 255);
  doc.text(avoir ? 'TOTAL AVOIR' : 'TOTAL', 131, by + 4.3, { baseline: 'middle' });
  doc.text(eur(d.total), 187, by + 4.3, { align: 'right', baseline: 'middle' });
  doc.setFont(SANS, 'bold'); doc.setFontSize(8); doc.setTextColor(...TEXT);
  doc.text('TVA non applicable, art. 293 B du CGI', BOX_L, by + 5);
  // right column
  let ry = by + 13;
  doc.setFont(SANS, 'bold'); doc.setFontSize(7.8);
  if (devis) {
    const t = doc.splitTextToSize('Si ce devis vous convient, merci de le retourner daté et signé, suivi de la mention « Bon pour accord ».', 84) as string[];
    doc.text(t, 113, ry); ry += t.length * 3.6 + 9;
    doc.setFontSize(9.5); doc.text('Signature du client :', 150, ry);
    doc.setFont(SANS, 'normal'); doc.setFontSize(7.2); doc.setTextColor(...MUTED);
    doc.text(['Date, nom et mention', '« Bon pour accord »'], 150, ry + 4.2);
  } else if (!avoir) {
    doc.setFontSize(10);
    const rows: [string, string][] = d.balance > 0 ? [['Déjà réglé', eur(d.paid)], ['Reste à payer', eur(d.balance)]] : [['Facture acquittée', eur(d.paid)]];
    rows.forEach(([k, v], n) => { doc.setFont(SANS, n === rows.length - 1 ? 'bold' : 'normal'); doc.text(k, 131, ry + n * 5.6); doc.text(v, 187, ry + n * 5.6, { align: 'right' }); });
  }
  // left column: terms
  let ly = by + 15;
  doc.setFont(SANS, 'bold'); doc.setFontSize(10); doc.setTextColor(...TEXT);
  doc.text('Termes et conditions :', 17, ly); ly += 5;
  doc.setFont(SANS, 'normal'); doc.setFontSize(8.6);
  for (const l of termLines) { doc.text('-', 18, ly); doc.text(l, 21.5, ly, { lineHeightFactor: 1.2 }); ly += l.length * 3.7 + 0.8; }
  if (payLines.length) {
    ly += 3; doc.setFont(SANS, 'bold'); doc.setFontSize(7.6); doc.text('Informations paiement :', 17, ly); ly += 3.6;
    doc.setFont(SANS, 'normal'); doc.setFontSize(7.4);
    for (const l of payLines) { doc.text(`- ${l[0]}`, 17, ly); if (l.length > 1) doc.text(l.slice(1), 19.5, ly + 3.2); ly += l.length * 3.2; }
  }
  // small dark logo (bottom right)
  logo(doc, 'dark', 182, LIMIT - 6, 26, 15, s.tradeName);

  // sketches of the creations (devis) on their own page
  if (devis && d.sketches?.length) {
    doc.addPage(); pageChrome(doc, title, false, s.tradeName);
    doc.setFont('helvetica', 'normal');
    sketchesBlock(doc, 24, d.sketches, { left: 20, width: 170, bottom: 30 });
  }

  pageFooter(doc, {
    email: s.email, siret: s.siret, ref: d.number,
    legal: [
      [`${s.legalName ? s.legalName + ', ' : ''}entrepreneur individuel (EI) — ${s.tradeName}`, s.address.replace(/\n/g, ', '), `SIRET ${s.siret}`, s.registration, s.ape ? `APE ${s.ape}` : '', 'TVA non applicable, art. 293 B du CGI'].filter(Boolean).join(' — '),
      s.mediator ? `Médiateur de la consommation : ${s.mediator}` : '',
    ].filter(Boolean),
  });
  return new Uint8Array(doc.output('arraybuffer'));
}
