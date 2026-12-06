/** Logo et couleur des documents clients (Paramètres → Documents), appliqués au design des PDF. */
import { getSettings, setSetting } from './base';
import { hexToRgb, NAVY, setDocTheme, type RGB } from '../lib/pdfTheme';

export const DEFAULT_DOC_COLOR = '#0e1f2a';

export async function refreshDocTheme() {
  const s = await getSettings();
  setDocTheme({
    color: hexToRgb(s.doc_color) ?? NAVY,
    logoWhite: s.doc_logo_white || null, logoDark: s.doc_logo_dark || null, logoRatio: Number(s.doc_logo_ratio) || undefined,
    logoScale: Number(s.doc_logo_size) || 75,
  });
}

export async function saveDocLogo(l: { white: string; dark: string; ratio: number } | null) {
  await setSetting('doc_logo_white', l?.white ?? '');
  await setSetting('doc_logo_dark', l?.dark ?? '');
  await setSetting('doc_logo_ratio', l ? String(l.ratio) : '');
  await refreshDocTheme();
}

export const docColor = (hex: string | null | undefined): RGB => hexToRgb(hex) ?? NAVY;
