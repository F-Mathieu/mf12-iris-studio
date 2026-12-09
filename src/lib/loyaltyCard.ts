/**
 * Carte de fidélité (A6 paysage, à imprimer ou envoyer) : palier, nom du client, avantages, progression vers le palier
 * suivant. Aucun montant dépensé n'est imprimé (seulement les points).
 */
import { jsPDF } from 'jspdf';
import { GREY, INK, out, type Brand } from './pdf';
import type { Tier } from '../services/loyalty';

export interface LoyaltyCardPdf { brand: Brand; client: string; tier: Tier; perks: string[]; next: Tier | null; toNext: number; score: number; tiers: Tier[] }

const hex = (c: string): [number, number, number] => { const m = c.replace('#', ''); return [0, 2, 4].map((i) => parseInt(m.slice(i, i + 2), 16) || 0) as [number, number, number]; };
const W = 148, H = 105, PW = 48;

export function loyaltyCard(d: LoyaltyCardPdf): Uint8Array {
  const doc = new jsPDF({ unit: 'mm', format: 'a6', orientation: 'landscape' });
  const acc = hex(d.tier.color);
  const t = (size: number, color: [number, number, number], style: 'normal' | 'bold' | 'italic' = 'normal') => { doc.setFont('helvetica', style); doc.setFontSize(size); doc.setTextColor(...color); };
  // left band: tier colour + tier name
  doc.setFillColor(...acc); doc.rect(0, 0, PW, H, 'F');
  doc.setDrawColor(255, 255, 255); doc.setLineWidth(0.35); doc.rect(5, 5, PW - 10, H - 10);
  t(7.5, [255, 255, 255]); doc.text('FIDÉLITÉ', PW / 2, H / 2 - 9, { align: 'center', charSpace: 1.2 });
  t(22, [255, 255, 255], 'bold'); doc.text(d.tier.name.toUpperCase(), PW / 2, H / 2 + 2, { align: 'center' });
  const n = ['bronze', 'argent', 'or'].indexOf(d.tier.key) + 1;
  doc.setFillColor(255, 255, 255);
  for (let i = 0; i < n; i++) doc.circle(PW / 2 + (i - (n - 1) / 2) * 4, H / 2 + 9, 0.9, 'F');
  // right: brand, title, client
  const x = PW + 9, tw = W - x - 8;
  t(8, acc, 'bold'); doc.text(d.brand.name || 'MF/1.2', x, 13);
  t(17, INK, 'bold'); doc.text('Carte de fidélité', x, 23);
  doc.setDrawColor(...acc); doc.setLineWidth(0.6); doc.line(x, 26, x + 18, 26);
  t(11.5, INK, 'bold'); doc.text(doc.splitTextToSize(d.client, tw)[0], x, 34);
  // perks
  t(7, GREY); doc.text('VOS AVANTAGES', x, 43, { charSpace: 0.7 });
  let y = 48.5;
  t(8.5, INK);
  for (const p of [...d.perks, d.tier.gift ? `${d.tier.gift} (cadeau de bienvenue ${d.tier.name})` : ''].filter(Boolean).slice(0, 5)) {
    const txt = p.replace(/\u2212/g, '-'); // the PDF font has no minus sign
    const lines = (doc.splitTextToSize(txt.charAt(0).toUpperCase() + txt.slice(1), tw - 4) as string[]).slice(0, 2);
    doc.setFillColor(...acc); doc.circle(x + 1, y - 1.1, 0.7, 'F');
    doc.text(lines, x + 4, y, { lineHeightFactor: 1.25 }); y += lines.length * 3.8 + 1.4;
  }
  // progress to next tier
  const py = Math.max(y + 3, 80);
  if (d.next) {
    const prev = d.tier.min, pct = Math.max(0, Math.min(1, (d.score - prev) / (d.next.min - prev)));
    t(7.5, GREY); doc.text(`Encore ${d.toNext.toLocaleString('fr-FR')} points pour devenir ${d.next.name}`, x, py);
    doc.setFillColor(236, 233, 227); doc.roundedRect(x, py + 2, tw, 2.4, 1.2, 1.2, 'F');
    doc.setFillColor(...hex(d.next.color)); if (pct > 0) doc.roundedRect(x, py + 2, Math.max(2.4, tw * pct), 2.4, 1.2, 1.2, 'F');
  } else {
    t(7.5, acc, 'bold'); doc.text('Le plus haut palier — merci pour votre fidélité !', x, py);
  }
  t(6.3, GREY); doc.text('Points = montant de vos achats (€) × nombre de séances.', x, H - 10.5);
  const contact = [d.brand.phone, d.brand.email, d.brand.website].filter(Boolean).join('  ·  ');
  if (contact) { t(6.5, acc); doc.text(doc.splitTextToSize(contact, tw)[0], x, H - 6); }
  return out(doc);
}
