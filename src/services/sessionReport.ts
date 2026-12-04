/**
 * Bilan de séance (document interne, jamais pour le client) : fréquentation, ventes, produits les plus vendus,
 * coûts, marge et résultat estimé. Chiffres repris de `profitability()` (onglet Finances).
 */
import { one, sel } from './base';
import { profitability, EXPENSE_CATEGORIES, type Profitability } from './finance';
import { brand } from './documents';
import { CATEGORY_LABEL } from './catalog';
import { sessionReportPdf } from '../lib/sessionReport';

export interface SessionReport {
  session: { id: string; name: string; date: string | null; location: string | null; universe: string | null };
  /** Families: registered (not cancelled), present (came), absent (no-show), cancelled, still to come. */
  registered: number; present: number; absent: number; cancelled: number; upcoming: number;
  /** Families with at least one validated order; rate = buyers / present (or / registered when nobody was marked present). */
  buyers: number; orderRate: number | null; drafts: number; avgBasket: number | null;
  categories: { category: string; qty: number; sales_cents: number }[];
  products: { name: string; qty: number; sales_cents: number; orders: number }[];
  creations: { name: string; count: number; sales_cents: number }[];
  expenses: { label: string; amount_cents: number }[];
  profit: Profitability;
}


export async function sessionReport(sessionId: string): Promise<SessionReport> {
  const s = await one<{ id: string; name: string; date: string | null; location: string | null; universe: string | null }>(
    'SELECT s.id, s.name, s.date, s.location, u.name universe FROM sessions s LEFT JOIN universes u ON u.id=s.universe_id WHERE s.id=?', [sessionId]);
  if (!s) throw new Error('Séance introuvable');
  const regs = await sel<{ appt_status: string; n: number }>('SELECT appt_status, count(*) n FROM session_registrations WHERE session_id=? GROUP BY appt_status', [sessionId]);
  const c = (...k: string[]) => regs.filter((r) => k.includes(r.appt_status)).reduce((t, r) => t + r.n, 0);
  const present = c('present', 'en_cours', 'termine'), absent = c('absent'), cancelled = c('annule'), upcoming = c('a_venir');
  const registered = present + absent + upcoming;
  const v = await one<{ buyers: number; drafts: number }>(
    `SELECT count(DISTINCT CASE WHEN status='validee' THEN family_id END) buyers, sum(CASE WHEN status='brouillon' THEN 1 ELSE 0 END) drafts FROM orders WHERE session_id=?`, [sessionId]);
  const profit = await profitability(sessionId);
  const buyers = v?.buyers ?? 0;
  const base = present || registered;
  const validated = `JOIN orders o ON o.id=i.order_id WHERE o.session_id=? AND o.status='validee'`;
  const [categories, products, creations] = await Promise.all([
    sel<{ category: string; qty: number; sales_cents: number }>(`SELECT i.category, sum(i.qty) qty, sum(i.line_total_cents) sales_cents FROM order_items i ${validated} GROUP BY i.category ORDER BY sales_cents DESC`, [sessionId]),
    sel<{ name: string; qty: number; sales_cents: number; orders: number }>(
      `SELECT i.product_name || COALESCE(' — ' || i.variant_name, '') name, sum(i.qty) qty, sum(i.line_total_cents) sales_cents, count(DISTINCT i.order_id) orders
       FROM order_items i ${validated} GROUP BY name ORDER BY sales_cents DESC, qty DESC LIMIT 12`, [sessionId]),
    sel<{ name: string; count: number; sales_cents: number }>(`SELECT c.style_name name, count(*) count, sum(c.fee_cents) sales_cents FROM order_compositions c JOIN orders o ON o.id=c.order_id
       WHERE o.session_id=? AND o.status='validee' GROUP BY c.style_name ORDER BY count DESC, name LIMIT 10`, [sessionId]),
  ]);
  const fees = creations.reduce((t, x) => t + x.sales_cents, 0);
  if (fees) { categories.push({ category: 'creation', qty: creations.reduce((t, x) => t + x.count, 0), sales_cents: fees }); categories.sort((a, b) => b.sales_cents - a.sales_cents); }
  const expenses = Object.entries(profit.expenses).filter(([, a]) => a).map(([k, a]) => ({ label: EXPENSE_CATEGORIES[k as keyof typeof EXPENSE_CATEGORIES] ?? k, amount_cents: a }));
  return {
    session: s, registered, present, absent, cancelled, upcoming, buyers,
    orderRate: base ? buyers / base : null, drafts: v?.drafts ?? 0, avgBasket: profit.orders ? Math.round(profit.sales_cents / profit.orders) : null,
    categories, products, creations, expenses, profit,
  };
}

export async function sessionReportPdfOf(sessionId: string, today?: string) {
  const r = await sessionReport(sessionId);
  return { pdf: sessionReportPdf(await brand(), r, CATEGORY_LABEL as Record<string, string>, today), report: r };
}
