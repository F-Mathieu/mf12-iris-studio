/**
 * Classement des clients (Compta → Clients) : ce que chaque famille a dépensé, en combien de séances, et un score de
 * fidélité = dépensé × nombre de séances, pour qu'un client fidèle (3 séances à 200 €) compte autant qu'un gros achat
 * unique (un mariage à 2 000 €).
 */
import { sel } from './base';

export interface RankingRow {
  family_id: string; family: string; first: string | null; email: string | null; phone: string | null;
  /** distinct sessions with a validated order (a wedding = 1) */
  sessions: number; orders: number;
  /** validated orders − paid with gift cards (counted for the buyer) + gift cards bought */
  spent_cents: number; gift_cards_cents: number;
  avg_cents: number; last_date: string | null; score: number; rank: number;
}
export type RankingSort = 'score' | 'spent' | 'sessions' | 'avg' | 'last';
export const RANKING_SORT: Record<RankingSort, string> = { score: 'Score fidélité', spent: 'Dépensé', sessions: 'Nombre de séances', avg: 'Moyenne par séance', last: 'Dernier achat' };

/** Score = dépensé (en euros) × nombre de séances (au moins 1). */
export const loyaltyScore = (spentCents: number, sessions: number) => Math.round((spentCents / 100) * Math.max(1, sessions));

export async function clientRanking(opts: { from?: string | null; to?: string | null; sort?: RankingSort } = {}): Promise<RankingRow[]> {
  const from = opts.from || '0000-00-00', to = opts.to || '9999-12-31';
  const rows = await sel<{ family_id: string; family: string; first: string | null; email: string | null; phone: string | null; sessions: number; orders: number;
    orders_cents: number; gift_paid: number; gift_cards: number; last_order: string | null; last_gift: string | null }>(
    `WITH o AS (SELECT * FROM orders WHERE status='validee' AND substr(COALESCE(validated_at, created_at),1,10) BETWEEN ? AND ?),
          g AS (SELECT * FROM gift_cards WHERE sold_at BETWEEN ? AND ?)
     SELECT f.id family_id, f.name family, f.contact_first_name first, f.email, f.phone,
       (SELECT count(DISTINCT o.session_id) FROM o WHERE o.family_id=f.id) sessions,
       (SELECT count(*) FROM o WHERE o.family_id=f.id) orders,
       COALESCE((SELECT sum(o.total_cents) FROM o WHERE o.family_id=f.id),0) orders_cents,
       COALESCE((SELECT sum(p.amount_cents) FROM payments p JOIN o ON o.id=p.order_id WHERE o.family_id=f.id AND p.gift_card_id IS NOT NULL),0) gift_paid,
       COALESCE((SELECT sum(g.price_cents - g.refund_cents) FROM g WHERE g.buyer_family_id=f.id),0) gift_cards,
       (SELECT max(substr(COALESCE(o.validated_at, o.created_at),1,10)) FROM o WHERE o.family_id=f.id) last_order,
       (SELECT max(g.sold_at) FROM g WHERE g.buyer_family_id=f.id) last_gift
     FROM families f`, [from, to, from, to]);
  const out: RankingRow[] = rows.map((r) => {
    const spent = r.orders_cents - r.gift_paid + r.gift_cards;
    const last = [r.last_order, r.last_gift].filter((x): x is string => !!x).sort().pop() ?? null;
    return { family_id: r.family_id, family: r.family, first: r.first, email: r.email, phone: r.phone, sessions: r.sessions, orders: r.orders,
      spent_cents: spent, gift_cards_cents: r.gift_cards, avg_cents: r.sessions ? Math.round((r.orders_cents - r.gift_paid) / r.sessions) : 0,
      last_date: last, score: loyaltyScore(spent, r.sessions), rank: 0 };
  }).filter((r) => r.spent_cents > 0);
  // rank = by score (the medals), whatever the display order
  out.sort((a, b) => b.score - a.score || b.spent_cents - a.spent_cents || a.family.localeCompare(b.family));
  out.forEach((r, i) => (r.rank = i + 1));
  const key: Record<RankingSort, (r: RankingRow) => number | string> = {
    score: (r) => r.score, spent: (r) => r.spent_cents, sessions: (r) => r.sessions * 1e9 + r.spent_cents, avg: (r) => r.avg_cents, last: (r) => r.last_date ?? '',
  };
  const k = key[opts.sort ?? 'score'];
  return out.sort((a, b) => { const x = k(a), y = k(b); return x < y ? 1 : x > y ? -1 : a.rank - b.rank; });
}
