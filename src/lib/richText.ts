/**
 * Mise en forme légère (devis mariage : descriptions de prestations, remarques).
 * Stockage texte : **gras**, *italique*, ==surligné==, \ pour échapper ; sauts de ligne conservés.
 * L'utilisatrice ne voit jamais ces marqueurs : l'éditeur (RichEditor) et le PDF les interprètent.
 */
export interface Run { text: string; b?: boolean; i?: boolean; h?: boolean }

/** Markup → runs (newlines stay inside the text). */
export function parseRich(src: string): Run[] {
  const out: Run[] = [];
  let b = false, it = false, h = false, buf = '';
  const flush = () => { if (buf) { out.push({ text: buf, ...(b && { b }), ...(it && { i: it }), ...(h && { h }) }); buf = ''; } };
  for (let k = 0; k < src.length; k++) {
    const c = src[k];
    if (c === '\\' && k + 1 < src.length) { buf += src[++k]; continue; }
    if (c === '*' && src[k + 1] === '*') { flush(); b = !b; k++; continue; }
    if (c === '*') { flush(); it = !it; continue; }
    if (c === '=' && src[k + 1] === '=') { flush(); h = !h; k++; continue; }
    buf += c;
  }
  flush();
  return merge(out);
}

const same = (a: Run, b: Run) => !!a.b === !!b.b && !!a.i === !!b.i && !!a.h === !!b.h;
function merge(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const last = out[out.length - 1];
    if (last && same(last, r)) last.text += r.text; else out.push({ ...r });
  }
  return out;
}

const esc = (t: string) => t.replace(/[\\*=]/g, (m) => `\\${m}`);

/** Runs → markup (canonical: markers toggled only where the style changes). */
export function serializeRich(runs: Run[]): string {
  let s = '', b = false, i = false, h = false;
  for (const r of merge(runs)) {
    if (!!r.b !== b) { s += '**'; b = !b; }
    if (!!r.i !== i) { s += '*'; i = !i; }
    if (!!r.h !== h) { s += '=='; h = !h; }
    s += esc(r.text);
  }
  if (h) s += '=='; if (i) s += '*'; if (b) s += '**';
  return s;
}

/** Plain text (e-mails, lists, search). */
export const richToPlain = (src: string) => parseRich(src).map((r) => r.text).join('');
export const plainToRich = (t: string) => esc(t);
export const isRichEmpty = (src: string | null | undefined) => !src || !richToPlain(src).trim();

/** Runs split into lines (on \n). */
export function richLines(runs: Run[]): Run[][] {
  const lines: Run[][] = [[]];
  for (const r of runs) {
    r.text.split('\n').forEach((part, n) => {
      if (n > 0) lines.push([]);
      if (part) lines[lines.length - 1].push({ ...r, text: part });
    });
  }
  return lines;
}

const html = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Markup → HTML for the editor / display (<b>, <i>, <mark>, <br>). */
export function richToHtml(src: string): string {
  return richLines(parseRich(src)).map((line) => line.map((r) => {
    let t = html(r.text);
    if (r.h) t = `<mark>${t}</mark>`;
    if (r.i) t = `<i>${t}</i>`;
    if (r.b) t = `<b>${t}</b>`;
    return t;
  }).join('')).join('<br>');
}
