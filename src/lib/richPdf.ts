/** Rendu PDF (jsPDF) du texte mis en forme de richText.ts : gras, italique, surligné, retour à la ligne automatique. */
import type { jsPDF } from 'jspdf';
import type { CellHookData } from 'jspdf-autotable';
import { parseRich, richLines, type Run } from './richText';

export interface Seg extends Run { w: number; /** font family */ f: string }
const PT = 25.4 / 72;
const HIGHLIGHT: [number, number, number] = [253, 230, 138];

const style = (r: Run) => (r.b && r.i ? 'bolditalic' : r.b ? 'bold' : r.i ? 'italic' : 'normal');
const measure = (doc: jsPDF, f: string, r: Run, t: string) => { doc.setFont(f, style(r)); return doc.getTextWidth(t); };

/** Wraps markup to `width` mm at the current font size: one array of segments per printed line. */
export function layoutRich(doc: jsPDF, src: string, width: number): Seg[][] {
  const out: Seg[][] = [];
  const f = doc.getFont().fontName; // family of the current font (helvetica, Montserrat…)
  for (const para of richLines(parseRich(src))) {
    let line: Seg[] = [], w = 0;
    const push = (r: Run, t: string) => {
      const last = line[line.length - 1];
      const tw = measure(doc, f, r, t);
      if (last && !!last.b === !!r.b && !!last.i === !!r.i && !!last.h === !!r.h) { last.text += t; last.w += tw; } else line.push({ ...r, text: t, w: tw, f });
      w += tw;
    };
    for (const r of para) {
      for (const tok of r.text.split(/(\s+)/).filter(Boolean)) {
        const space = /^\s+$/.test(tok);
        if (space && !line.length) continue;
        const tw = measure(doc, f, r, tok);
        if (!space && line.length && w + tw > width) {
          trimEnd(doc, line); out.push(line); line = []; w = 0;
        }
        push(r, tok);
      }
    }
    trimEnd(doc, line);
    out.push(line);
  }
  doc.setFont(f, 'normal');
  return out;
}
function trimEnd(doc: jsPDF, line: Seg[]) {
  const last = line[line.length - 1];
  if (last && /\s$/.test(last.text)) { last.text = last.text.replace(/\s+$/, ''); last.w = measure(doc, last.f, last, last.text); }
}

export const lineHeight = (doc: jsPDF) => doc.getFontSize() * PT * doc.getLineHeightFactor();

/** Draws laid-out lines from (x, y) = top-left of the first line. Returns the y below the last line. */
export function drawRich(doc: jsPDF, lines: Seg[][], x: number, y: number, ink: [number, number, number]): number {
  const lh = lineHeight(doc);
  for (const line of lines) {
    let cx = x;
    for (const s of line) {
      if (s.h) { doc.setFillColor(...HIGHLIGHT); doc.rect(cx - 0.3, y - 0.2, s.w + 0.6, lh, 'F'); }
      doc.setFont(s.f, style(s)); doc.setTextColor(...ink);
      doc.text(s.text, cx, y, { baseline: 'top' });
      cx += s.w;
    }
    y += lh;
  }
  const fam = lines.flat()[0]?.f;
  if (fam) doc.setFont(fam, 'normal');
  return y;
}

/** Flowing rich paragraph with page breaks (remarks under a quote). */
export function flowRich(doc: jsPDF, src: string, x: number, y: number, width: number, ink: [number, number, number], bottom = 280, top = 20): number {
  const lh = lineHeight(doc);
  for (const line of layoutRich(doc, src, width)) {
    if (y + lh > bottom) { doc.addPage(); y = top; }
    y = drawRich(doc, [line], x, y, ink);
  }
  return y;
}

/**
 * autoTable hooks drawing column 0 of the given rows as rich text (markup per row index).
 * `width` = column width in mm (fixed by the other columns). Use with rowPageBreak 'avoid'.
 */
export function richColumnHooks(doc: jsPDF, rich: Map<number, string>, width: number, ink: [number, number, number]) {
  const laid = new Map<number, Seg[][]>();
  return {
    didParseCell: (d: CellHookData) => {
      const src = d.section === 'body' && d.column.index === 0 ? rich.get(d.row.index) : undefined;
      if (src == null) return;
      const pad = typeof d.cell.styles.cellPadding === 'number' ? d.cell.styles.cellPadding : 2.4;
      doc.setFontSize(d.cell.styles.fontSize);
      const lines = layoutRich(doc, src, width - 2 * pad - 0.5);
      laid.set(d.row.index, lines);
      d.cell.text = lines.map((l) => l.map((s) => s.text).join('') || ' ');
    },
    willDrawCell: (d: CellHookData) => { if (d.section === 'body' && d.column.index === 0 && laid.has(d.row.index)) d.cell.text = []; },
    didDrawCell: (d: CellHookData) => {
      const lines = d.section === 'body' && d.column.index === 0 ? laid.get(d.row.index) : undefined;
      if (!lines) return;
      doc.setFontSize(d.cell.styles.fontSize);
      drawRich(doc, lines, d.cell.x + d.cell.padding('left'), d.cell.y + d.cell.padding('top'), ink);
    },
  };
}
