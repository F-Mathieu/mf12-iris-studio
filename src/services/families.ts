import { auditStmt, batch, insertStmt, like, nowIso, one, sel, uid, updateStmt } from './base';
import type { Stmt } from '../lib/db/types';

export interface Participant { id: string; family_id: string; first_name: string; notes: string | null; sort: number; refs?: FileRef[] }
export interface FileRef { id: string; participant_id: string; session_id: string | null; reference: string; file_path: string | null; notes: string | null }
export interface Family {
  id: string; name: string; contact_first_name: string | null; phone: string | null; email: string | null;
  notes: string | null; created_at: string; updated_at: string;
  /** 1: the client is addressed with « tu » (e-mails, SMS, devis) */ tutoie?: number;
}
export interface FamilyRow extends Family { participants_count: number; sessions_count: number; orders_count: number; spent_cents: number }

/**
 * Money the client brought to the business, for a family id column (SQL): validated orders, minus what was paid with
 * gift cards (counted for the buyer), plus gift cards bought (price paid, minus refunds).
 */
const SPENT = (fid: string) => `(COALESCE((SELECT sum(o.total_cents) FROM orders o WHERE o.family_id=${fid} AND o.status='validee'),0)
  - COALESCE((SELECT sum(p.amount_cents) FROM payments p JOIN orders o ON o.id=p.order_id WHERE o.family_id=${fid} AND o.status='validee' AND p.gift_card_id IS NOT NULL),0)
  + COALESCE((SELECT sum(g.price_cents - g.refund_cents) FROM gift_cards g WHERE g.buyer_family_id=${fid}),0))`;

export interface ClientValue {
  spent_cents: number; orders_cents: number; orders_count: number; gift_paid_cents: number; gift_cards_cents: number; gift_cards_count: number;
  paid_cents: number; due_cents: number; avg_cents: number; sessions_count: number; first_date: string | null; last_date: string | null;
  rank: number; clients: number;
}

/** « Valeur du client » : what the family spent, paid, still owes, average order, since when, rank among clients. */
export async function clientValue(id: string): Promise<ClientValue> {
  const o = (await one<{ total: number; n: number; paid: number; gift: number; first: string | null; last: string | null }>(
    `SELECT COALESCE(sum(o.total_cents),0) total, count(*) n,
       COALESCE((SELECT sum(p.amount_cents) FROM payments p JOIN orders x ON x.id=p.order_id WHERE x.family_id=? AND x.status='validee'),0) paid,
       COALESCE((SELECT sum(p.amount_cents) FROM payments p JOIN orders x ON x.id=p.order_id WHERE x.family_id=? AND x.status='validee' AND p.gift_card_id IS NOT NULL),0) gift,
       min(substr(o.created_at,1,10)) first, max(substr(o.created_at,1,10)) last
     FROM orders o WHERE o.family_id=? AND o.status='validee'`, [id, id, id]))!;
  const g = (await one<{ cents: number; n: number; first: string | null; last: string | null }>(
    `SELECT COALESCE(sum(price_cents - refund_cents),0) cents, count(*) n, min(sold_at) first, max(sold_at) last
     FROM gift_cards WHERE buyer_family_id=?`, [id]))!;
  const s = (await one<{ n: number; first: string | null; last: string | null }>(
    `SELECT count(*) n, min(s.date) first, max(s.date) last FROM sessions s WHERE s.id IN
       (SELECT session_id FROM session_registrations WHERE family_id=? UNION SELECT session_id FROM orders WHERE family_id=? AND status='validee')`, [id, id]))!;
  const spent = o.total - o.gift + g.cents;
  // rank = same as Compta → Classement clients (loyalty score)
  const ranking = await (await import('./clientRanking')).clientRanking();
  const r = { rank: ranking.find((x) => x.family_id === id)?.rank ?? ranking.length + 1, clients: ranking.length };
  const dates = (xs: (string | null)[]) => xs.filter((x): x is string => !!x).map((x) => x.slice(0, 10)).sort();
  const all = dates([o.first, o.last, g.first, g.last, s.first, s.last]);
  return {
    spent_cents: spent, orders_cents: o.total, orders_count: o.n, gift_paid_cents: o.gift, gift_cards_cents: g.cents, gift_cards_count: g.n,
    paid_cents: o.paid - o.gift + g.cents, due_cents: Math.max(0, o.total - o.paid), avg_cents: o.n ? Math.round(o.total / o.n) : 0,
    sessions_count: s.n, first_date: all[0] ?? null, last_date: all[all.length - 1] ?? null, rank: r.rank, clients: r.clients,
  };
}

export async function searchFamilies(q = '', limit = 200): Promise<FamilyRow[]> {
  const where = q.trim()
    ? `WHERE f.name LIKE ? OR f.contact_first_name LIKE ? OR replace(f.phone,' ','') LIKE ? OR f.email LIKE ?
       OR EXISTS (SELECT 1 FROM session_registrations r WHERE r.family_id=f.id AND r.external_ref LIKE ?)
       OR EXISTS (SELECT 1 FROM participants p JOIN file_references fr ON fr.participant_id=p.id WHERE p.family_id=f.id AND (fr.reference LIKE ? OR p.first_name LIKE ?))`
    : '';
  const l = like(q), lp = like(q.replace(/\s/g, ''));
  return sel<FamilyRow>(
    `SELECT f.*, (SELECT count(*) FROM participants p WHERE p.family_id=f.id) participants_count,
       (SELECT count(*) FROM session_registrations r WHERE r.family_id=f.id) sessions_count,
       (SELECT count(*) FROM orders o WHERE o.family_id=f.id AND o.status<>'annulee') orders_count,
       ${SPENT('f.id')} spent_cents
     FROM families f ${where} ORDER BY f.name COLLATE NOCASE LIMIT ${limit}`,
    q.trim() ? [l, l, lp, l, l, l, l] : [],
  );
}

export async function getFamily(id: string) {
  const f = await one<Family>('SELECT * FROM families WHERE id=?', [id]);
  if (!f) return null;
  const participants = await sel<Participant>('SELECT * FROM participants WHERE family_id=? ORDER BY sort, first_name', [id]);
  const refs = await sel<FileRef>(
    'SELECT fr.* FROM file_references fr JOIN participants p ON p.id=fr.participant_id WHERE p.family_id=? ORDER BY fr.reference', [id]);
  participants.forEach((p) => (p.refs = refs.filter((r) => r.participant_id === p.id)));
  const sessions = await sel<{ id: string; name: string; date: string; reg_id: string; appt_status: string; appt_custom: string | null; external_ref: string | null }>(
    `SELECT s.id, s.name, s.date, r.id reg_id, r.appt_status, r.appt_custom, r.external_ref FROM session_registrations r JOIN sessions s ON s.id=r.session_id
     WHERE r.family_id=? ORDER BY s.date DESC`, [id]);
  const orders = await sel<{ id: string; number: string; status: string; total_cents: number; session_name: string; created_at: string; paid_cents: number }>(
    `SELECT o.id, o.number, o.status, o.total_cents, o.created_at, s.name session_name,
       COALESCE((SELECT sum(amount_cents) FROM payments p WHERE p.order_id=o.id),0) paid_cents
     FROM orders o JOIN sessions s ON s.id=o.session_id WHERE o.family_id=? ORDER BY o.created_at DESC`, [id]);
  return { family: f, participants, sessions, orders };
}

export interface FamilyInput {
  name: string; contact_first_name?: string | null; phone?: string | null; email?: string | null; notes?: string | null;
  /** Adresse postale (devis / factures) ; non transmise = inchangée. */
  address?: string | null;
  participants?: { id?: string; first_name: string; notes?: string | null; refs?: { id?: string; reference: string; file_path?: string | null; session_id?: string | null }[] }[];
}

/** Statements to create or update a family with its participants (participants not listed are removed). */
export function familyStmts(id: string | null, input: FamilyInput, existingParticipantIds: string[] = []): { id: string; stmts: Stmt[] } {
  const now = nowIso();
  const fid = id ?? uid();
  const base = {
    name: input.name.trim(), contact_first_name: input.contact_first_name?.trim() || null,
    phone: input.phone?.trim() || null, email: input.email?.trim() || null, notes: input.notes?.trim() || null, updated_at: now,
    ...(input.address !== undefined && { address: input.address?.trim() || null }),
  };
  const stmts: Stmt[] = [id ? updateStmt('families', fid, base) : insertStmt('families', { id: fid, ...base, created_at: now })];
  if (input.participants) {
    const keep = new Set(input.participants.map((p) => p.id).filter(Boolean));
    for (const pid of existingParticipantIds) if (!keep.has(pid)) stmts.push({ sql: 'DELETE FROM participants WHERE id=?', params: [pid] });
    input.participants.forEach((p, i) => {
      const pid = p.id ?? uid();
      if (p.id) stmts.push(updateStmt('participants', pid, { first_name: p.first_name.trim(), notes: p.notes ?? null, sort: i }));
      else stmts.push(insertStmt('participants', { id: pid, family_id: fid, first_name: p.first_name.trim(), notes: p.notes ?? null, sort: i }));
      if (p.refs) {
        stmts.push({ sql: `DELETE FROM file_references WHERE participant_id=? AND id NOT IN (${p.refs.filter((r) => r.id).map(() => '?').join(',') || "''"})`, params: [pid, ...p.refs.filter((r) => r.id).map((r) => r.id!)] });
        for (const r of p.refs) {
          if (!r.reference.trim()) continue;
          if (r.id) stmts.push(updateStmt('file_references', r.id, { reference: r.reference.trim(), file_path: r.file_path ?? null }));
          else stmts.push(insertStmt('file_references', { id: uid(), participant_id: pid, session_id: r.session_id ?? null, reference: r.reference.trim(), file_path: r.file_path ?? null, created_at: now }));
        }
      }
    });
  }
  return { id: fid, stmts };
}

export async function saveFamily(id: string | null, input: FamilyInput): Promise<string> {
  if (!input.name.trim()) throw new Error('Le nom de famille est obligatoire.');
  const existing = id ? (await sel<{ id: string }>('SELECT id FROM participants WHERE family_id=?', [id])).map((r) => r.id) : [];
  const { id: fid, stmts } = familyStmts(id, input, existing);
  stmts.push(auditStmt('family', fid, id ? 'update' : 'create', { name: input.name }));
  await batch(stmts);
  return fid;
}

/** Tutoiement of a client: every e-mail, SMS and devis to them uses « tu ». */
export async function setTutoiement(id: string, tu: boolean) {
  await batch([{ sql: 'UPDATE families SET tutoie=?, updated_at=? WHERE id=?', params: [tu ? 1 : 0, nowIso(), id] }, auditStmt('family', id, tu ? 'tutoiement' : 'vouvoiement')]);
}
/** Is this family addressed with « tu »? (family id, else the family of an order / a wedding) */
export async function tutoieOf(ref: { familyId?: string | null; orderId?: string | null; weddingId?: string | null }): Promise<boolean> {
  const r = ref.familyId ? await one<{ t: number }>('SELECT tutoie t FROM families WHERE id=?', [ref.familyId])
    : ref.orderId ? await one<{ t: number }>('SELECT f.tutoie t FROM orders o JOIN families f ON f.id=o.family_id WHERE o.id=?', [ref.orderId])
    : ref.weddingId ? await one<{ t: number }>('SELECT f.tutoie t FROM weddings w JOIN orders o ON o.id=w.order_id JOIN families f ON f.id=o.family_id WHERE w.id=?', [ref.weddingId]) : null;
  return !!r?.t;
}

/** Deletes a family and all personal data, refused if orders exist (they are business records). */
export async function deleteFamily(id: string) {
  const o = await one<{ n: number }>('SELECT count(*) n FROM orders WHERE family_id=?', [id]);
  if (o && o.n > 0) throw new Error(`Cette famille possède ${o.n} commande(s) : suppression impossible. Vous pouvez anonymiser ses coordonnées.`);
  await batch([{ sql: 'DELETE FROM families WHERE id=?', params: [id] }, auditStmt('family', id, 'delete')]);
}

/** Removes personal contact data while keeping orders (droit à l'effacement compatible with accounting). */
export async function anonymizeFamily(id: string) {
  await batch([
    { sql: "UPDATE families SET name='Famille anonymisée', contact_first_name=NULL, phone=NULL, email=NULL, notes=NULL, updated_at=? WHERE id=?", params: [nowIso(), id] },
    { sql: "UPDATE participants SET first_name='—', notes=NULL WHERE family_id=?", params: [id] },
    { sql: 'DELETE FROM client_events WHERE family_id=?', params: [id] },
    auditStmt('family', id, 'anonymize'),
  ]);
}

/** Potential duplicates: same name with same phone or email, or same phone. */
export async function findDuplicateFamilies() {
  return sel<{ a: string; b: string; a_name: string; b_name: string; reason: string }>(
    `SELECT f1.id a, f2.id b, f1.name a_name, f2.name b_name,
       CASE WHEN f1.phone IS NOT NULL AND replace(f1.phone,' ','')=replace(f2.phone,' ','') THEN 'Même téléphone' ELSE 'Même nom et e-mail' END reason
     FROM families f1 JOIN families f2 ON f1.id < f2.id
     WHERE (f1.phone IS NOT NULL AND f1.phone<>'' AND replace(f1.phone,' ','')=replace(f2.phone,' ',''))
        OR (lower(f1.name)=lower(f2.name) AND f1.email IS NOT NULL AND lower(f1.email)=lower(f2.email))
     LIMIT 100`);
}

/** Merges family `drop` into `keep` (registrations, orders, participants move). */
export async function mergeFamilies(keep: string, drop: string) {
  await batch([
    { sql: 'UPDATE OR IGNORE session_registrations SET family_id=? WHERE family_id=?', params: [keep, drop] },
    { sql: 'UPDATE orders SET family_id=? WHERE family_id=?', params: [keep, drop] },
    { sql: 'UPDATE participants SET family_id=? WHERE family_id=?', params: [keep, drop] },
    { sql: 'UPDATE OR IGNORE family_tags SET family_id=? WHERE family_id=?', params: [keep, drop] },
    { sql: 'UPDATE client_events SET family_id=? WHERE family_id=?', params: [keep, drop] },
    { sql: 'UPDATE todos SET family_id=? WHERE family_id=?', params: [keep, drop] },
    { sql: 'UPDATE gift_cards SET buyer_family_id=? WHERE buyer_family_id=?', params: [keep, drop] },
    { sql: 'UPDATE calendar_events SET family_id=? WHERE family_id=?', params: [keep, drop] },
    { sql: 'DELETE FROM families WHERE id=?', params: [drop] },
    auditStmt('family', keep, 'merge', { merged: drop }),
  ]);
}
