/**
 * Design des documents clients (devis, factures, avoirs, récapitulatifs, contrat, fiche, bons cadeaux) :
 * bloc logo bleu nuit en haut à gauche, titre en capitales étroites dans un cartouche, cadre fin, pied SIRET.
 * Polices Montserrat (texte) et Bebas Neue (titres), libres (OFL), embarquées réduites au latin.
 * Le logo et la couleur viennent des Paramètres (base locale) via setDocTheme().
 */
import type { jsPDF } from 'jspdf';
import * as F from './fonts/pdfFonts';

export type RGB = [number, number, number];
export interface DocTheme {
  /** Main colour (blocks, bands, frame). */
  color: RGB;
  /** PNG data URLs (transparent): white logo for dark blocks, dark logo for light background. */
  logoWhite?: string | null; logoDark?: string | null;
  /** Width / height ratio of the logo images. */
  logoRatio?: number;
  /** Logo size in the top-left block, % of the maximum (40–100). */
  logoScale?: number;
}
export const NAVY: RGB = [14, 31, 42];
export const PAGE_BG: RGB = [242, 242, 242];
export const TEXT: RGB = [22, 30, 38];
export const MUTED: RGB = [96, 104, 112];

let current: DocTheme = { color: NAVY };
export const setDocTheme = (t: Partial<DocTheme>) => { current = { color: NAVY, ...t }; };
export const docTheme = () => current;

export const hexToRgb = (hex: string | null | undefined): RGB | null => {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

export const SANS = 'Montserrat';
export const SEMI = 'MontserratSemi';
export const DISPLAY = 'Bebas';

/** Registers the embedded fonts on a document (once per document). */
export function useFonts(doc: jsPDF) {
  const d = doc as jsPDF & { __mf12Fonts?: boolean };
  if (d.__mf12Fonts) return;
  const add = (file: string, data: string, name: string, style: string) => { doc.addFileToVFS(file, data); doc.addFont(file, name, style); };
  add('Montserrat-Regular.ttf', F.MontserratRegular, SANS, 'normal');
  add('Montserrat-Bold.ttf', F.MontserratBold, SANS, 'bold');
  add('Montserrat-Italic.ttf', F.MontserratItalic, SANS, 'italic');
  add('Montserrat-BoldItalic.ttf', F.MontserratBoldItalic, SANS, 'bolditalic');
  add('Montserrat-SemiBold.ttf', F.MontserratSemiBold, SEMI, 'normal');
  add('BebasNeue-Regular.ttf', F.BebasNeue, DISPLAY, 'normal');
  d.__mf12Fonts = true;
}

const W = 210, H = 297;
/** Geometry (mm) of the A4 layout, taken from the reference quote. */
export const G = {
  blockW: 90, blockH: 42, titleX: 137, titleY: 6, titleH: 18,
  frameL: 12.6, frameR: 198, frameB: 284, topLineY: 13,
};

/** Light page background + frame. First page: logo block and title cartouche; next pages: thin top band. */
export function pageChrome(doc: jsPDF, title: string, first: boolean, fallbackName = 'MF/1.2') {
  const c = current.color;
  doc.setFillColor(...PAGE_BG); doc.rect(0, 0, W, H, 'F');
  doc.setDrawColor(...c); doc.setLineWidth(0.6);
  if (first) {
    doc.setFillColor(...c); doc.rect(0, 0, G.blockW, G.blockH, 'F');
    const k = Math.min(100, Math.max(40, current.logoScale ?? 100)) / 100;
    logo(doc, 'white', G.blockW / 2, G.blockH / 2, 64 * k, 30 * k, fallbackName);
    doc.line(G.blockW, G.topLineY, G.titleX, G.topLineY);
    doc.setFillColor(...c); doc.rect(G.titleX, G.titleY, W - G.titleX, G.titleH, 'F');
    useFonts(doc); doc.setFont(DISPLAY, 'normal'); doc.setTextColor(255, 255, 255);
    let size = 46; doc.setFontSize(size);
    while (doc.getTextWidth(title) > W - G.titleX - 10 && size > 20) doc.setFontSize(--size);
    doc.text(title, G.titleX + (W - G.titleX) / 2, G.titleY + G.titleH / 2 + 0.6, { align: 'center', baseline: 'middle' });
    // frame: left from under the block, right from under the cartouche
    doc.line(G.frameL, G.blockH, G.frameL, G.frameB);
    doc.line(G.frameR, G.titleY + G.titleH, G.frameR, G.frameB);
  } else {
    doc.setFillColor(...c); doc.rect(0, 0, W, 14, 'F');
    logo(doc, 'white', 24, 7, 26, 10, fallbackName);
    useFonts(doc); doc.setFont(DISPLAY, 'normal'); doc.setFontSize(18); doc.setTextColor(255, 255, 255);
    doc.text(title, W - 14, 7.6, { align: 'right', baseline: 'middle' });
    doc.line(G.frameL, 14, G.frameL, G.frameB);
    doc.line(G.frameR, 14, G.frameR, G.frameB);
  }
  doc.line(G.frameL, G.frameB, G.frameR, G.frameB);
  doc.setTextColor(...TEXT);
}

/** Draws the logo centred on (cx, cy) inside a w × h box; without a logo, the trade name in the display font. */
export function logo(doc: jsPDF, tone: 'white' | 'dark', cx: number, cy: number, w: number, h: number, fallbackName: string) {
  const img = tone === 'white' ? current.logoWhite : current.logoDark;
  if (img) {
    const r = current.logoRatio || 1.4;
    let lw = w, lh = w / r;
    if (lh > h) { lh = h; lw = h * r; }
    try { doc.addImage(img, 'PNG', cx - lw / 2, cy - lh / 2, lw, lh, undefined, 'FAST'); return; } catch { /* fallback below */ }
  }
  useFonts(doc); doc.setFont(DISPLAY, 'normal'); doc.setFontSize(Math.min(40, h * 2.2));
  doc.setTextColor(...(tone === 'white' ? [255, 255, 255] as RGB : current.color));
  doc.text(fallbackName, cx, cy, { align: 'center', baseline: 'middle' });
}

/** Footer line inside the frame: e-mail (left), SIRET (centre), page (right) + small legal line above. */
export function pageFooter(doc: jsPDF, o: { email?: string; siret?: string; legal?: string[]; ref?: string }) {
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    useFonts(doc);
    if (o.legal?.length) {
      doc.setFont(SANS, 'normal'); doc.setFontSize(6.4); doc.setTextColor(...MUTED);
      const lines = o.legal.flatMap((l) => doc.splitTextToSize(l, G.frameR - G.frameL - 12) as string[]);
      doc.text(lines, W / 2 - 3, G.frameB - 9 - (lines.length - 1) * 2.6, { align: 'center' });
    }
    doc.setFont(SANS, 'bolditalic'); doc.setFontSize(8.5); doc.setTextColor(...TEXT);
    if (o.email) doc.text(o.email, 19, G.frameB - 3);
    doc.setFont(SANS, 'italic'); doc.setTextColor(...MUTED);
    if (o.siret) doc.text(`SIRET : ${o.siret}`, 94, G.frameB - 3);
    doc.setFontSize(7); doc.text(`${o.ref ? o.ref + ' — ' : ''}${i} / ${n}`, G.frameR - 3, G.frameB + 5, { align: 'right' });
  }
}
