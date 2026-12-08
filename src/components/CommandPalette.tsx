import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Camera, Heart, ListTodo, Search, ShoppingBag, User } from 'lucide-react';
import { cx, useAsync, useDebounced } from './ui';
import { globalSearch, SEARCH_KIND, type SearchKind } from '../services/search';

const ICON: Record<SearchKind, typeof User> = { client: User, commande: ShoppingBag, seance: Camera, mariage: Heart, tache: ListTodo };

/** ⌘K (Ctrl+K) from any page: clients, orders, sessions, weddings, tasks; arrows + Entrée to open. */
export function CommandPalette({ open, onOpen, onClose }: { open: boolean; onOpen: () => void; onClose: () => void }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (open) onClose(); else onOpen(); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onOpen, onClose]);
  return open ? <Palette onClose={onClose} /> : null;
}

function Palette({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 150);
  const res = useAsync(() => globalSearch(dq), [dq]);
  const hits = res.data ?? [];
  const [i, setI] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => setI(0), [dq]);
  useEffect(() => { listRef.current?.querySelector(`[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest' }); }, [i]);
  const go = (k: number) => { const h = hits[k]; if (h) { onClose(); nav(h.link); } };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(hits.length - 1, x + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); go(i); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };
  let last: SearchKind | null = null;
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-black/55 pt-[12vh] backdrop-blur-[2px]" onMouseDown={onClose}>
      <div className="w-[620px] max-w-[92vw] overflow-hidden rounded-2xl border border-ink-600 bg-ink-900 shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-ink-700 px-4">
          <Search className="size-4 text-mist-400" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={key} placeholder="Rechercher un client, une commande, une séance, un mariage, une tâche…"
            className="h-12 flex-1 bg-transparent text-[14.5px] text-mist-100 outline-none placeholder:text-mist-500" />
          <kbd className="rounded border border-ink-600 px-1.5 text-[11px] text-mist-400">Échap</kbd>
        </div>
        <div ref={listRef} className="max-h-[56vh] overflow-y-auto py-1.5">
          {dq.trim().length < 2 ? <div className="px-4 py-6 text-center text-[13px] text-mist-400">Tapez au moins 2 lettres (nom, téléphone, n° de commande…).</div>
            : !hits.length && !res.loading ? <div className="px-4 py-6 text-center text-[13px] text-mist-400">Aucun résultat.</div>
            : hits.map((h, k) => {
              const Icon = ICON[h.kind];
              const head = h.kind !== last ? SEARCH_KIND[h.kind] : null;
              last = h.kind;
              return (
                <div key={`${h.kind}:${h.id}`}>
                  {head && <div className="px-4 pt-2 pb-1 text-[10.5px] font-semibold tracking-[0.14em] text-mist-500 uppercase">{head}</div>}
                  <button type="button" data-i={k} onMouseEnter={() => setI(k)} onClick={() => go(k)}
                    className={cx('flex w-full items-center gap-3 px-4 py-2 text-left', k === i ? 'bg-ink-750' : 'hover:bg-ink-800')}>
                    <Icon className={cx('size-4 shrink-0', k === i ? 'text-gold-400' : 'text-mist-400')} />
                    <span className="min-w-0 flex-1 truncate text-[13.5px]">{h.title}</span>
                    {h.sub && <span className="max-w-[45%] shrink-0 truncate text-[12px] text-mist-400">{h.sub}</span>}
                  </button>
                </div>
              );
            })}
        </div>
      </div>
    </div>, document.body);
}
