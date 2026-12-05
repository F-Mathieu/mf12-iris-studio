/**
 * Lecture d'une fiche de renseignements mariage renvoyée remplie (PDF).
 * 1) cases à remplir (champs de formulaire « mf12_<clé> » créés par weddingSheetPdf) : lecture exacte ;
 * 2) sinon (fiche imprimée en PDF, champs aplatis) : le texte de la colonne de droite est rattaché
 *    à l'intitulé de la colonne de gauche sur la même ligne du tableau.
 * Fonctions pures : l'extraction du PDF (pdf.js) est faite par l'appelant.
 */
import { WEDDING_INFO } from './weddingTexts';

export const SHEET_FIELD_PREFIX = 'mf12_';
/** Text starting right of this x (pt) is an answer: labels start near the left margin (14–20 mm),
 *  answers after the 70 mm label column (≥ 86 mm), whatever the sheet's design version. */
const VALUE_X = 60 * 72 / 25.4;
const FOOTER_Y = 22 * 72 / 25.4;

export interface SheetAnnotation { fieldName?: string; fieldValue?: unknown }
export interface SheetTextItem { str: string; x: number; y: number; page: number }

const norm = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’']/g, "'").toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const clean = (v: string) => v.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').trim();

const LABELS = WEDDING_INFO.flatMap((s) => s.fields).map((f) => ({ key: f.key, n: norm(f.label) }));

/** Form fields (exact values). */
export function fromFields(annotations: SheetAnnotation[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of annotations) {
    if (!a.fieldName?.startsWith(SHEET_FIELD_PREFIX) || typeof a.fieldValue !== 'string') continue;
    const key = a.fieldName.slice(SHEET_FIELD_PREFIX.length);
    const v = clean(a.fieldValue);
    if (v && LABELS.some((l) => l.key === key)) out[key] = v;
  }
  return out;
}

/** Text of a flattened sheet: right-column lines attached to the label starting on the same row (or the closest above). */
export function fromText(items: SheetTextItem[]): Record<string, string> {
  const out: Record<string, string[]> = {};
  const pages = [...new Set(items.map((i) => i.page))].sort((a, b) => a - b);
  for (const page of pages) {
    const its = items.filter((i) => i.page === page && i.str.trim() && i.y > FOOTER_Y);
    // label anchors: left-column line starting a known label (labels may wrap: first line is enough)
    const anchors: { key: string; y: number }[] = [];
    for (const i of its.filter((x) => x.x < VALUE_X)) {
      const t = norm(i.str);
      if (t.length < 4) continue;
      const hit = LABELS.find((l) => l.n.startsWith(t) || (t.length > 12 && t.startsWith(l.n.slice(0, t.length))));
      if (hit && !anchors.some((a) => a.key === hit.key)) anchors.push({ key: hit.key, y: i.y });
    }
    if (!anchors.length) continue;
    anchors.sort((a, b) => b.y - a.y);
    // section titles (table heads) close a value block: they sit in the left column and match no label
    const heads = its.filter((x) => x.x < VALUE_X && WEDDING_INFO.some((s) => norm(s.title) === norm(x.str))).map((x) => x.y);
    const values = its.filter((x) => x.x >= VALUE_X).sort((a, b) => b.y - a.y || a.x - b.x);
    let lastY: number | null = null, lastKey: string | null = null;
    for (const v of values) {
      const owner = [...anchors].reverse().find((x) => x.y >= v.y - 2); // closest label at or above
      if (!owner) continue;
      if (heads.some((h) => h < owner.y - 2 && h > v.y + 2)) continue; // a new section started: not this label's value
      const list = (out[owner.key] ??= []);
      if (lastKey === owner.key && lastY != null && Math.abs(lastY - v.y) < 2) list[list.length - 1] += (/\s$/.test(list[list.length - 1]) || /^\s/.test(v.str) ? '' : ' ') + v.str;
      else list.push(v.str);
      lastY = v.y; lastKey = owner.key;
    }
  }
  const res: Record<string, string> = {};
  for (const [k, lines] of Object.entries(out)) { const v = clean(lines.join('\n')); if (v) res[k] = v; }
  return res;
}

/** Fields first; text only for what the fields did not give. */
export function readSheet(annotations: SheetAnnotation[], items: SheetTextItem[]): { values: Record<string, string>; how: 'champs' | 'texte' | 'mixte' | 'rien' } {
  const f = fromFields(annotations);
  const t = fromText(items);
  const values = { ...t, ...f };
  const nf = Object.keys(f).length, nt = Object.keys(t).filter((k) => !(k in f)).length;
  return { values, how: nf && nt ? 'mixte' : nf ? 'champs' : nt ? 'texte' : 'rien' };
}

export const SHEET_LABEL: Record<string, string> = Object.fromEntries(WEDDING_INFO.flatMap((s) => s.fields).map((f) => [f.key, f.label]));

/** Minimal pdf.js surface used to read a sheet (app: pdfjs-dist ; tests: legacy build). */
interface PdfJs { getDocument: (o: { data: Uint8Array }) => { promise: Promise<{ numPages: number; getPage: (n: number) => Promise<{
  getAnnotations: () => Promise<SheetAnnotation[]>;
  getTextContent: () => Promise<{ items: ({ str?: string; transform?: number[] })[] }>;
}> }> } }

export async function extractPdf(pdfjs: PdfJs, bytes: Uint8Array): Promise<{ annotations: SheetAnnotation[]; items: SheetTextItem[] }> {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const annotations: SheetAnnotation[] = [], items: SheetTextItem[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const p = await doc.getPage(n);
    annotations.push(...await p.getAnnotations());
    for (const it of (await p.getTextContent()).items) if (it.str && it.transform) items.push({ str: it.str, x: it.transform[4], y: it.transform[5], page: n });
  }
  return { annotations, items };
}
