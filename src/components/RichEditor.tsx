import { useEffect, useRef, useState } from 'react';
import { Bold, Highlighter, Italic, List } from 'lucide-react';
import { cx } from './ui';
import { richToHtml, serializeRich, type Run } from '../lib/richText';

const MARK = 'rgb(253, 230, 138)';

/** DOM of the editor → runs (b/strong/font-weight, i/em/font-style, mark/background, br and blocks = new line). */
function domToRuns(root: HTMLElement): Run[] {
  const runs: Run[] = [];
  const nl = () => { const last = runs[runs.length - 1]; if (runs.length && !last.text.endsWith('\n')) runs.push({ text: '\n' }); };
  const walk = (n: Node, st: Omit<Run, 'text'>, first: boolean) => {
    if (n.nodeType === Node.TEXT_NODE) { const t = (n.textContent ?? '').replace(/ /g, ' ').replace(/​/g, ''); if (t) runs.push({ text: t, ...st }); return; }
    if (!(n instanceof HTMLElement)) return;
    const tag = n.tagName;
    if (tag === 'BR') { runs.push({ text: '\n' }); return; }
    const block = /^(DIV|P|LI|UL|OL|H\d)$/.test(tag);
    if (block && !first) nl();
    const css = n.style;
    const bg = css.backgroundColor;
    const next = {
      b: st.b || tag === 'B' || tag === 'STRONG' || css.fontWeight === 'bold' || Number(css.fontWeight) >= 600 || undefined,
      i: st.i || tag === 'I' || tag === 'EM' || css.fontStyle === 'italic' || undefined,
      h: st.h || tag === 'MARK' || (!!bg && !/transparent|rgba\(0, 0, 0, 0\)|initial|inherit/.test(bg)) || undefined,
    };
    if (css.fontWeight === 'normal' || css.fontWeight === '400') next.b = undefined;
    if (css.fontStyle === 'normal') next.i = undefined;
    if (bg && /transparent|rgba\(0, 0, 0, 0\)/.test(bg)) next.h = undefined;
    n.childNodes.forEach((c, k) => walk(c, next, k === 0 && (first || block)));
  };
  root.childNodes.forEach((c, k) => walk(c, {}, k === 0));
  // trailing empty lines (the <br> WebKit keeps in an empty last block) are not content
  while (runs.length) {
    const r = runs[runs.length - 1];
    r.text = r.text.replace(/\n+$/, '');
    if (r.text) break;
    runs.pop();
  }
  return runs;
}

/**
 * Petit éditeur de texte : gras (⌘B), italique (⌘I), surligné, puces ; Entrée = nouvelle ligne.
 * Valeur = texte balisé de lib/richText (stocké tel quel, interprété par le PDF).
 */
export function RichEditor({ value, onChange, placeholder, minRows = 2, className }: { value: string; onChange: (v: string) => void; placeholder?: string; minRows?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    if (ref.current && value !== last.current) { ref.current.innerHTML = richToHtml(value); last.current = value; }
  }, [value]);
  const emit = () => { if (!ref.current) return; const v = serializeRich(domToRuns(ref.current)); last.current = v; if (v !== value) onChange(v); };
  const cmd = (name: string, arg?: string) => { ref.current?.focus(); document.execCommand(name, false, arg); emit(); };
  const highlight = () => {
    ref.current?.focus();
    const on = String(document.queryCommandValue('backColor')).replace(/\s/g, '') === MARK.replace(/\s/g, '');
    document.execCommand('styleWithCSS', false, 'true');
    document.execCommand('hiliteColor', false, on ? 'transparent' : MARK);
    document.execCommand('styleWithCSS', false, 'false');
    emit();
  };
  const empty = !value.trim();
  const btn = 'grid size-7 place-items-center rounded-md text-mist-300 hover:bg-white/8 hover:text-mist-100';
  return (
    <div className={cx('rounded-lg border bg-ink-850 transition', focus ? 'border-gold-500/70 ring-2 ring-gold-500/15' : 'border-ink-600', className)}>
      <div className="flex items-center gap-0.5 border-b border-white/6 px-1.5 py-1" onMouseDown={(e) => e.preventDefault()}>
        <button type="button" title="Gras (⌘B)" className={btn} onClick={() => cmd('bold')}><Bold className="size-3.5" /></button>
        <button type="button" title="Italique (⌘I)" className={btn} onClick={() => cmd('italic')}><Italic className="size-3.5" /></button>
        <button type="button" title="Surligner" className={btn} onClick={highlight}><Highlighter className="size-3.5" /></button>
        <button type="button" title="Puce" className={btn} onClick={() => cmd('insertText', '• ')}><List className="size-3.5" /></button>
      </div>
      <div className="relative">
        {empty && !focus && placeholder && <div className="pointer-events-none absolute inset-x-3 top-2 whitespace-pre-line text-[13.5px] leading-relaxed text-mist-500">{placeholder}</div>}
        <div ref={ref} contentEditable suppressContentEditableWarning role="textbox" aria-multiline
          className="rich-editor px-3 py-2 text-[13.5px] leading-relaxed text-mist-100 outline-none"
          style={{ minHeight: `${minRows * 1.625 + 1}rem` }}
          onInput={emit} onFocus={() => setFocus(true)} onBlur={() => { setFocus(false); emit(); }}
          onPaste={(e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); }}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'b') { e.preventDefault(); cmd('bold'); }
            else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'i') { e.preventDefault(); cmd('italic'); }
          }} />
      </div>
    </div>
  );
}

/** Read-only rendering of rich text (same look as the editor). */
export function RichView({ value, className }: { value: string; className?: string }) {
  return <div className={cx('rich-editor whitespace-pre-wrap', className)} dangerouslySetInnerHTML={{ __html: richToHtml(value) }} />;
}
