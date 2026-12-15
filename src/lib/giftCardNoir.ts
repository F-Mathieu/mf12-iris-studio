/**
 * Bon cadeau « Noir & or » (modèle iris) : A5 paysage, fond noir, cadre doré fin, photo à gauche,
 * à droite logo blanc, « BON CADEAU », surtitre, grand titre, mot en italique, bandeau doré, validité, contact, numéro.
 * Prix payé jamais affiché.
 */
import { jsPDF } from 'jspdf';
import { eur } from './money';
import { fmtDate } from './format';
import { out, type Brand } from './pdf';
import { DISPLAY, logo, SANS, useFonts } from './pdfTheme';
import { placeWholePhoto, type WholePhoto } from './giftCard';

type RGB = [number, number, number];
const GOLD: RGB = [205, 170, 110], FRAME: RGB = [110, 92, 64], WHITE: RGB = [245, 240, 232], GREYT: RGB = [170, 165, 158];
const W = 210, H = 148;

export interface GiftCardNoir {
  brand: Brand; number: string; kind: 'montant' | 'prestation'; amount_cents: number; label: string | null;
  beneficiary: string | null; message: string | null; expires_at: string | null;
  /** Photo already cropped to 104:136 (JPEG data URL). */ photo?: string | null;
  /** Photo shown whole (not cropped) inside its frame. */ photoWhole?: WholePhoto | null;
  universe?: string | null; overline?: string | null; title?: string | null; script?: string | null; badge?: string | null; showValue?: boolean;
}

/** BC2026-0001 → 001/2026 */
export const shortGiftNumber = (n: string) => { const m = /^BC(\d{4})-0*(\d+)$/.exec(n); if (m) return `${m[2].padStart(3, '0')}/${m[1]}`; const y = /^BC(\d{4})-/.exec(n); return y ? `···/${y[1]}` : n; };

/** Default texts of the layout (used when a field is left empty). */
export function noirTexts(d: Pick<GiftCardNoir, 'kind' | 'amount_cents' | 'universe' | 'overline' | 'title' | 'script' | 'badge'>) {
  const presta = d.kind === 'prestation';
  return {
    overline: d.overline ?? (presta ? 'SÉANCE PHOTO' : 'D’UNE VALEUR DE'),
    title: d.title ?? (presta ? (d.universe || 'IRIS').toUpperCase() : eur(d.amount_cents)),
    script: d.script ?? (presta ? 'offerte' : 'à valoir sur une séance'),
    badge: d.badge ?? '',
  };
}

export function giftCardNoirPdf(d: GiftCardNoir): Uint8Array {
  const doc = new jsPDF({ unit: 'mm', format: 'a5', orientation: 'landscape' });
  useFonts(doc);
  doc.setFillColor(0, 0, 0); doc.rect(0, 0, W, H, 'F');
  // photo (left), then the frame on top
  if (d.photo) {
    if (d.photoWhole) placeWholePhoto(doc, d.photo, 6, 6, 104, 136, d.photoWhole);
    else try { doc.addImage(d.photo, 'JPEG', 6, 6, 104, 136, undefined, 'FAST'); } catch { /* no photo */ }
  }
  doc.setDrawColor(...FRAME); doc.setLineWidth(0.35); doc.rect(4.8, 4.8, W - 9.6, H - 9.6);

  const cx = 151;
  /** centred text with letter spacing (jsPDF's align ignores charSpace) */
  const spaced = (t: string, y: number, font: string, style: string, size: number, color: RGB, cs: number) => {
    doc.setFont(font, style); doc.setFontSize(size); doc.setTextColor(...color);
    const w = doc.getTextWidth(t) + cs * Math.max(0, t.length - 1);
    doc.text(t, cx - w / 2, y, { charSpace: cs });
    return w;
  };
  const fit = (t: string, font: string, style: string, size: number, max: number, cs = 0) => {
    doc.setFont(font, style);
    let s = size;
    while (s > 8) { doc.setFontSize(s); if (doc.getTextWidth(t) + cs * (t.length - 1) * (s / size) <= max) break; s -= 1; }
    return s;
  };
  const tx = noirTexts(d);

  logo(doc, 'white', cx, 20, 34, 18, d.brand.name || 'MF/1.2');
  spaced('BON CADEAU', 44, SANS, 'bold', 12.5, GOLD, 2.6);
  if (tx.overline) spaced(tx.overline.toUpperCase(), 54.5, SANS, 'normal', 10, WHITE, 2);
  // big title (serif)
  const ts = fit(tx.title, 'times', 'normal', 60, 86, 3);
  spaced(tx.title, 73 + (60 - ts) * 0.12, 'times', 'normal', ts, WHITE, 3 * (ts / 60));
  if (tx.script) { const ss = fit(tx.script, 'times', 'italic', 22, 86); spaced(tx.script, 83, 'times', 'italic', ss, WHITE, 0); }
  doc.setDrawColor(...GOLD); doc.setLineWidth(0.3); doc.line(cx - 8.5, 88.5, cx + 8.5, 88.5);

  let y = 95;
  if (tx.badge) {
    const t = tx.badge.toUpperCase();
    const bs = fit(t, SANS, 'bold', 11.5, 76, 1.5);
    doc.setFont(SANS, 'bold'); doc.setFontSize(bs);
    const w = doc.getTextWidth(t) + 1.5 * (bs / 11.5) * (t.length - 1) + 11;
    doc.setFillColor(...GOLD); doc.rect(cx - w / 2, y, w, 9.2, 'F');
    spaced(t, y + 6.3, SANS, 'bold', bs, [18, 16, 14], 1.5 * (bs / 11.5));
    y += 14;
  } else y += 3;
  if (d.kind === 'prestation' && d.showValue) { spaced(`Valeur ${eur(d.amount_cents)}`, y + 2, SANS, 'normal', 8.5, GOLD, 0.6); y += 6; }
  if (d.beneficiary) { const t = `Pour ${d.beneficiary}`; spaced(t, Math.max(y + 3, 109), 'times', 'italic', fit(t, 'times', 'italic', 13, 86), WHITE, 0); }
  if (d.message) { doc.setFont('times', 'italic'); doc.setFontSize(9); doc.setTextColor(...GREYT); doc.text((doc.splitTextToSize(`« ${d.message} »`, 84) as string[]).slice(0, 1), cx, 114, { align: 'center' }); }

  spaced(d.expires_at ? `Valable jusqu’au ${fmtDate(d.expires_at, { day: 'numeric', month: 'long', year: 'numeric' })}` : 'Sans date limite', 121, SANS, 'bold', 10, WHITE, 0.3);
  const site = d.brand.website?.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const contact = ['Sur rendez-vous', d.brand.phone, site].filter(Boolean).join('  ·  ');
  spaced(contact, 128.5, SANS, 'normal', fit(contact, SANS, 'normal', 8.5, 88, 0.3), GREYT, 0.3);
  spaced(`N° ${shortGiftNumber(d.number)}`, 137, SANS, 'bold', 10, GOLD, 1);
  void DISPLAY;
  return out(doc);
}
