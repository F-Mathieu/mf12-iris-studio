/**
 * Fiche « journée séance » (document interne, à imprimer la veille) : créneaux, clients, participants, notes,
 * reste dû et produits déjà repérés (brouillons de la séance). Pas de coût ni de marge.
 */
import { one, sel } from './base';
import { brand } from './documents';
import { sessionDayPdf } from '../lib/sessionDaySheet';
import { addDays } from '../lib/compta';
import { todayIso } from '../lib/ids';

export interface DayRow {
  regId: string; family_id: string; date: string | null; time: string | null; duration: number | null; status: string;
  family: string; first: string | null; phone: string | null; email: string | null;
  participants: string[]; participants_count: number | null;
  reg_notes: string | null; family_notes: string | null;
  tier: string | null; absences: number; tags: string[];
  due_cents: number; spotted: { name: string; qty: number }[]; spotted_cents: number; validated_cents: number;
}
export interface SessionDay {
  session: { id: string; name: string; date: string | null; start_time: string | null; end_time: string | null; location: string | null; universe: string | null };
  rows: DayRow[];
  totals: { families: number; participants: number; due_cents: number; spotted_cents: number };
}

export async function sessionDay(sessionId: string, day?: string | null): Promise<SessionDay> {
  const session = await one<SessionDay['session']>(
    `SELECT s.id, s.name, s.date, s.start_time, s.end_time, s.location, u.name universe FROM sessions s LEFT JOIN universes u ON u.id=s.universe_id WHERE s.id=?`, [sessionId]);
  if (!session) throw new Error('Séance introuvable');
  const regs = await sel<{ id: string; family_id: string; date: string | null; time: string | null; duration: number | null; status: string; participants_count: number | null; notes: string | null;
    name: string; first: string | null; phone: string | null; email: string | null; fnotes: string | null }>(
    `SELECT r.id, r.family_id, COALESCE(r.appt_date, s.date) date, r.appt_time time, r.appt_duration duration, r.appt_status status, r.participants_count, r.notes,
       f.name, f.contact_first_name first, f.phone, f.email, f.notes fnotes
     FROM session_registrations r JOIN families f ON f.id=r.family_id JOIN sessions s ON s.id=r.session_id
     WHERE r.session_id=? AND r.appt_status<>'annule' ${day ? 'AND COALESCE(r.appt_date, s.date)=?' : ''}
     ORDER BY COALESCE(r.appt_date, s.date) IS NULL, COALESCE(r.appt_date, s.date), r.appt_time IS NULL, r.appt_time, f.name COLLATE NOCASE`,
    day ? [sessionId, day] : [sessionId]);
  const ids = [...new Set(regs.map((r) => r.family_id))];
  if (!ids.length) return { session, rows: [], totals: { families: 0, participants: 0, due_cents: 0, spotted_cents: 0 } };
  const q = ids.map(() => '?').join(',');
  const [parts, dues, items, comps, validated, ranking, ls, flags] = await Promise.all([
    sel<{ family_id: string; first_name: string }>(`SELECT family_id, first_name FROM participants WHERE family_id IN (${q}) ORDER BY sort, first_name`, ids),
    sel<{ family_id: string; due: number }>(
      `SELECT o.family_id, sum(o.total_cents - COALESCE((SELECT sum(p.amount_cents) FROM payments p WHERE p.order_id=o.id),0)) due
       FROM orders o WHERE o.status='validee' AND o.family_id IN (${q}) GROUP BY o.family_id`, ids),
    sel<{ family_id: string; name: string; qty: number; total: number }>(
      `SELECT o.family_id, i.product_name || COALESCE(' — ' || i.variant_name, '') name, sum(i.qty) qty, sum(i.line_total_cents) total
       FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.session_id=? AND o.status='brouillon' AND o.family_id IN (${q})
       GROUP BY o.family_id, name ORDER BY min(i.sort)`, [sessionId, ...ids]),
    sel<{ family_id: string; name: string; n: number; fee: number }>(
      `SELECT o.family_id, 'Création ' || c.style_name name, count(*) n, sum(c.fee_cents) fee
       FROM order_compositions c JOIN orders o ON o.id=c.order_id WHERE o.session_id=? AND o.status='brouillon' AND o.family_id IN (${q})
       GROUP BY o.family_id, c.style_name`, [sessionId, ...ids]),
    sel<{ family_id: string; total: number }>(`SELECT family_id, sum(total_cents) total FROM orders WHERE session_id=? AND status='validee' AND family_id IN (${q}) GROUP BY family_id`, [sessionId, ...ids]),
    import('./clientRanking').then((m) => m.clientRanking()),
    import('./loyalty').then((m) => m.loyaltySettings()),
    import('./flags').then((m) => m.familyFlags(ids)),
  ]);
  const { tierOf } = await import('./loyalty');
  const rows: DayRow[] = regs.map((r) => {
    const sp = [...comps.filter((c) => c.family_id === r.family_id).map((c) => ({ name: c.name, qty: c.n, total: c.fee })), ...items.filter((i) => i.family_id === r.family_id)];
    const score = ranking.find((x) => x.family_id === r.family_id)?.score ?? 0;
    const tier = ls.enabled ? tierOf(score, ls.tiers) : null;
    const fl = flags.get(r.family_id);
    return {
      regId: r.id, family_id: r.family_id, date: r.date, time: r.time, duration: r.duration, status: r.status,
      family: r.name, first: r.first, phone: r.phone, email: r.email,
      participants: parts.filter((p) => p.family_id === r.family_id).map((p) => p.first_name), participants_count: r.participants_count,
      reg_notes: r.notes?.trim() || null, family_notes: r.fnotes?.trim() || null,
      tier: tier?.name ?? null, absences: fl?.absences.length ?? 0, tags: fl?.tags.map((t) => t.name) ?? [],
      due_cents: Math.max(0, dues.find((d) => d.family_id === r.family_id)?.due ?? 0),
      spotted: sp.map(({ name, qty }) => ({ name, qty })), spotted_cents: sp.reduce((t, x) => t + x.total, 0),
      validated_cents: validated.find((v) => v.family_id === r.family_id)?.total ?? 0,
    };
  });
  return {
    session, rows,
    totals: {
      families: rows.length,
      participants: rows.reduce((t, r) => t + (r.participants_count ?? r.participants.length), 0),
      due_cents: rows.reduce((t, r) => t + r.due_cents, 0),
      spotted_cents: rows.reduce((t, r) => t + r.spotted_cents, 0),
    },
  };
}

/** Days of the session with at least one appointment (a session can span several days). */
export async function sessionDays(sessionId: string): Promise<string[]> {
  return (await sel<{ d: string }>(
    `SELECT DISTINCT COALESCE(r.appt_date, s.date) d FROM session_registrations r JOIN sessions s ON s.id=r.session_id
     WHERE r.session_id=? AND r.appt_status<>'annule' AND COALESCE(r.appt_date, s.date) IS NOT NULL ORDER BY d`, [sessionId])).map((x) => x.d);
}

export async function sessionDayPdfOf(sessionId: string, day?: string | null) {
  const d = await sessionDay(sessionId, day);
  return { pdf: sessionDayPdf(await brand(), d, day ?? null), day: d };
}

/** Sessions with appointments today or tomorrow (Dashboard reminder « Fiche de la journée »). */
export async function upcomingSessionDays(today = todayIso()) {
  return sel<{ session_id: string; name: string; d: string; n: number }>(
    `SELECT r.session_id, s.name, COALESCE(r.appt_date, s.date) d, count(*) n FROM session_registrations r JOIN sessions s ON s.id=r.session_id
     WHERE r.appt_status IN ('a_venir','present','en_cours') AND COALESCE(r.appt_date, s.date) BETWEEN ? AND ?
     GROUP BY r.session_id, d ORDER BY d, s.name`, [today, addDays(today, 1)]);
}
