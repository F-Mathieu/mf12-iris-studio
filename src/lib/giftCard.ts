/**
 * Visual of a gift card (« Bon cadeau »), A5 landscape: photo on the left, text on the right, accent colour of the theme.
 * Sale price never shown (only the value or the prestation).
 */
import { jsPDF } from 'jspdf';
import { eur } from './money';
import { fmtDate } from './format';
import { ACCENTS } from './brochure';
import { GOLD, GREY, INK, out, type Brand } from './pdf';

export interface GiftCardPdf {
  brand: Brand; number: string; kind: 'montant' | 'prestation'; amount_cents: number; label: string | null;
  beneficiary: string | null; from: string | null; message: string | null; expires_at: string | null;
  /** Photo already cropped to 92:148 (JPEG data URL). */ photo?: string | null;
  /** Photo shown whole (not cropped), smaller than its frame: scale 0.5–1, offsets −1…1 in the free space. */ photoWhole?: WholePhoto | null;
  theme?: string | null; showValue?: boolean; conditions?: string | null;
}

export interface WholePhoto { scale: number; x: number; y: number }
/** Draws a whole photo (no crop) fitted inside a box, scaled and moved in the free space. Returns false if the image cannot be read. */
export function placeWholePhoto(doc: jsPDF, src: string, bx: number, by: number, bw: number, bh: number, p: WholePhoto): boolean {
  try {
    const { width, height } = doc.getImageProperties(src);
    const fit = Math.min(bw / width, bh / height) * Math.max(0.5, Math.min(1, p.scale));
    const w = width * fit, h = height * fit;
    const cl = (v: number) => Math.max(-1, Math.min(1, v));
    doc.addImage(src, 'JPEG', bx + ((bw - w) / 2) * (1 + cl(p.x)), by + ((bh - h) / 2) * (1 + cl(p.y)), w, h, undefined, 'FAST');
    return true;
  } catch { return false; }
}

export const GIFT_CONDITIONS = 'À présenter lors de votre commande. Utilisable en une ou plusieurs fois, non remboursable, non échangeable contre des espèces.';
const W = 210, H = 148, PW = 92;

export function giftCardPdf(d: GiftCardPdf): Uint8Array {
  const doc = new jsPDF({ unit: 'mm', format: 'a5', orientation: 'landscape' });
  const acc = ACCENTS[d.theme ?? ''] ?? GOLD;
  const t = (size: number, color: [number, number, number], style: 'normal' | 'bold' | 'italic' = 'normal') => { doc.setFont('helvetica', style); doc.setFontSize(size); doc.setTextColor(...color); };
  // left: photo, or the accent colour with the brand
  let photo = false;
  if (d.photo && d.photoWhole) { doc.setFillColor(...acc); doc.rect(0, 0, PW, H, 'F'); photo = placeWholePhoto(doc, d.photo, 6, 6, PW - 12, H - 12, d.photoWhole); }
  else if (d.photo) { try { doc.addImage(d.photo, 'JPEG', 0, 0, PW, H, undefined, 'FAST'); photo = true; } catch { photo = false; } }
  if (!photo) {
    doc.setFillColor(...acc); doc.rect(0, 0, PW, H, 'F');
    doc.setDrawColor(255, 255, 255); doc.setLineWidth(0.4); doc.rect(8, 8, PW - 16, H - 16);
    t(30, [255, 255, 255], 'bold'); doc.text(d.brand.name || 'MF/1.2', PW / 2, H / 2, { align: 'center' });
    t(8.5, [255, 255, 255]); doc.text('PHOTOGRAPHIE', PW / 2, H / 2 + 9, { align: 'center' });
  }
  doc.setFillColor(...acc); doc.rect(PW, 0, 2.2, H, 'F');
  const x = PW + 13, tw = W - x - 12;
  t(10, acc, 'bold'); doc.text(d.brand.name || 'MF/1.2', x, 19);
  t(30, INK, 'bold'); doc.text('Bon cadeau', x, 36);
  doc.setDrawColor(...acc); doc.setLineWidth(0.8); doc.line(x, 40, x + 26, 40);
  let y = 51;
  if (d.beneficiary) { t(8.5, GREY); doc.text('OFFERT À', x, y, { charSpace: 0.8 }); t(15, INK, 'bold'); doc.text(doc.splitTextToSize(d.beneficiary, tw)[0], x, y + 7); y += 15; }
  if (d.from) { t(8.5, GREY); doc.text('DE LA PART DE', x, y, { charSpace: 0.8 }); t(11.5, INK); doc.text(doc.splitTextToSize(d.from, tw)[0], x, y + 6); y += 13; }
  if (d.message) { t(10, GREY, 'italic'); const m = (doc.splitTextToSize(`« ${d.message} »`, tw) as string[]).slice(0, 3); doc.text(m, x, y + 1, { lineHeightFactor: 1.35 }); y += m.length * 4.8 + 4; }
  // value box
  const bh = d.kind === 'prestation' ? 22 : 18, by = Math.max(y + 2, 92);
  doc.setDrawColor(...acc); doc.setLineWidth(0.6); doc.setFillColor(250, 248, 244); doc.roundedRect(x, by, tw, bh, 2.5, 2.5, 'FD');
  if (d.kind === 'prestation') {
    t(8.5, GREY); doc.text('PRESTATION OFFERTE', x + 5, by + 6.5, { charSpace: 0.8 });
    t(12.5, INK, 'bold'); doc.text((doc.splitTextToSize(d.label ?? '', tw - 10) as string[]).slice(0, 2), x + 5, by + 13, { lineHeightFactor: 1.2 });
    if (d.showValue) { t(9.5, acc, 'bold'); doc.text(`Valeur ${eur(d.amount_cents)}`, x + tw - 5, by + 6.5, { align: 'right' }); }
  } else {
    t(8.5, GREY); doc.text('VALEUR', x + 5, by + 7.5, { charSpace: 0.8 });
    t(22, acc, 'bold'); doc.text(eur(d.amount_cents), x + tw - 5, by + 12.5, { align: 'right' });
  }
  // footer: number, validity, conditions, contact
  t(8.5, INK, 'bold'); doc.text(`N° ${d.number}`, x, H - 24);
  t(8.5, GREY); doc.text(d.expires_at ? `Valable jusqu’au ${fmtDate(d.expires_at, { day: 'numeric', month: 'long', year: 'numeric' })}` : 'Sans date limite', x + tw, H - 24, { align: 'right' });
  t(7, GREY); doc.text(doc.splitTextToSize(d.conditions || GIFT_CONDITIONS, tw) as string[], x, H - 18.5, { lineHeightFactor: 1.3 });
  const contact = [d.brand.phone, d.brand.email, d.brand.website].filter(Boolean).join('  ·  ');
  if (contact) { t(7.5, acc); doc.text(contact, x, H - 8); }
  return out(doc);
}
