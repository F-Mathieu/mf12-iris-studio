import { like, sel } from './base';
import { searchFamilies } from './families';

export type SearchKind = 'client' | 'commande' | 'seance' | 'mariage' | 'tache';
export interface SearchHit { kind: SearchKind; id: string; title: string; sub: string | null; link: string }
export const SEARCH_KIND: Record<SearchKind, string> = { client: 'Clients', commande: 'Commandes', seance: 'Séances', mariage: 'Mariages', tache: 'Tâches' };

/** ⌘K search: clients (name, phone, e-mail, references), orders (number, client), sessions, weddings, tasks — from 2 characters. */
export async function globalSearch(q: string, per = 6): Promise<SearchHit[]> {
  const t = q.trim();
  if (t.length < 2) return [];
  const l = like(t);
  const [fams, orders, sessions, weddings, todos] = await Promise.all([
    searchFamilies(t, per),
    sel<{ id: string; number: string; family: string; session: string; status: string }>(
      `SELECT o.id, o.number, f.name family, s.name session, o.status FROM orders o JOIN families f ON f.id=o.family_id JOIN sessions s ON s.id=o.session_id
       WHERE o.number LIKE ? OR f.name LIKE ? ORDER BY o.created_at DESC LIMIT ${per}`, [l, l]),
    sel<{ id: string; name: string; date: string | null }>(
      `SELECT s.id, s.name, s.date FROM sessions s WHERE s.name LIKE ? AND NOT EXISTS (SELECT 1 FROM weddings w WHERE w.session_id=s.id) ORDER BY s.date DESC LIMIT ${per}`, [l]),
    sel<{ id: string; partner1: string; partner2: string | null; date: string | null }>(
      `SELECT w.id, w.partner1, w.partner2, w.date FROM weddings w JOIN sessions s ON s.id=w.session_id WHERE w.partner1 LIKE ? OR w.partner2 LIKE ? OR s.location LIKE ? ORDER BY w.date DESC LIMIT ${per}`, [l, l, l]),
    sel<{ id: string; title: string; due_date: string | null; done_at: string | null }>(
      `SELECT id, title, due_date, done_at FROM todos WHERE title LIKE ? OR notes LIKE ? ORDER BY done_at IS NOT NULL, due_date IS NULL, due_date LIMIT ${per}`, [l, l]),
  ]);
  const d = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : null);
  return [
    ...fams.map((f) => ({ kind: 'client' as const, id: f.id, title: f.name, sub: [f.contact_first_name, f.phone, f.email].filter(Boolean).join(' · ') || null, link: `/clients?f=${f.id}` })),
    ...orders.map((o) => ({ kind: 'commande' as const, id: o.id, title: `${o.number} — ${o.family}`, sub: `${o.session}${o.status === 'brouillon' ? ' · brouillon' : o.status === 'annulee' ? ' · annulée' : ''}`, link: `/commandes/${o.id}` })),
    ...sessions.map((s) => ({ kind: 'seance' as const, id: s.id, title: s.name, sub: d(s.date), link: `/seances/${s.id}` })),
    ...weddings.map((w) => ({ kind: 'mariage' as const, id: w.id, title: [w.partner1, w.partner2].filter(Boolean).join(' & '), sub: d(w.date), link: `/mariages/${w.id}` })),
    ...todos.map((x) => ({ kind: 'tache' as const, id: x.id, title: x.title, sub: x.done_at ? 'terminée' : x.due_date ? `échéance ${d(x.due_date)}` : null, link: `/a-faire?t=${x.id}` })),
  ];
}
