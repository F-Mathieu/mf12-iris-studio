import { auditStmt, batch, insertStmt, like, nowIso, one, sel, uid, updateStmt } from './base';
import { copyPriceListStmts } from './pricing';
import type { Stmt } from '../lib/db/types';

export type SessionStatus = 'preparation' | 'active' | 'terminee' | 'archivee';
export const SESSION_STATUS: Record<SessionStatus, string> = {
  preparation: 'En préparation', active: 'Active', terminee: 'Terminée', archivee: 'Archivée',
};
export interface Session {
  id: string; name: string; date: string | null; start_time: string | null; end_time: string | null;
  location: string | null; organizer: string | null; description: string | null; status: SessionStatus;
  price_list_id: string | null; slot_minutes: number; slot_capacity: number; universe_id: string | null; created_at: string; updated_at: string;
  /** Brochure cover photo of this session (media id), before the universe's one. */ brochure_cover_media_id?: string | null;
  /** « Bon à savoir » of the brochure for this session only (one point per line; null = default text). */ brochure_notes?: string | null;
}
export interface SessionRow extends Session {
  registrations: number; orders: number; sales_cents: number; price_list_name: string | null; universe_name: string | null;
}

export async function listSessions(opts: { q?: string; status?: string; includeArchived?: boolean; universeId?: string; excludeWeddings?: boolean } = {}): Promise<SessionRow[]> {
  const w: string[] = [], p: string[] = [];
  if (opts.q?.trim()) { w.push('(s.name LIKE ? OR s.location LIKE ? OR s.organizer LIKE ?)'); p.push(like(opts.q), like(opts.q), like(opts.q)); }
  if (opts.status) { w.push('s.status=?'); p.push(opts.status); }
  else if (!opts.includeArchived) w.push("s.status<>'archivee'");
  if (opts.universeId) { w.push('s.universe_id=?'); p.push(opts.universeId); }
  // a wedding has its own « séance » (planning, orders): it is managed from Mariages
  if (opts.excludeWeddings) w.push('NOT EXISTS (SELECT 1 FROM weddings wd WHERE wd.session_id=s.id)');
  return sel<SessionRow>(
    `SELECT s.*, pl.name price_list_name, (SELECT name FROM universes u WHERE u.id=s.universe_id) universe_name,
       (SELECT count(*) FROM session_registrations r WHERE r.session_id=s.id) registrations,
       (SELECT count(*) FROM orders o WHERE o.session_id=s.id AND o.status='validee') orders,
       COALESCE((SELECT sum(total_cents) FROM orders o WHERE o.session_id=s.id AND o.status='validee'),0) sales_cents
     FROM sessions s LEFT JOIN price_lists pl ON pl.id=s.price_list_id
     ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY COALESCE(s.date,'9999') DESC, s.created_at DESC`, p);
}

export const getSession = (id: string) =>
  one<Session & { price_list_name: string | null; source_template_id: string | null; source_template_name: string | null; universe_name: string | null }>(
    `SELECT s.*, pl.name price_list_name, pl.source_template_id, pl.source_template_name, u.name universe_name FROM sessions s
     LEFT JOIN price_lists pl ON pl.id=s.price_list_id LEFT JOIN universes u ON u.id=s.universe_id WHERE s.id=?`, [id]);

export type SessionInput = Partial<Omit<Session, 'id' | 'created_at' | 'updated_at' | 'price_list_id'>> & { name: string; template_id?: string | null };

export async function createSession(input: SessionInput): Promise<string> {
  if (!input.name?.trim()) throw new Error('Le nom de la séance est obligatoire.');
  const id = uid(), now = nowIso();
  const stmts: Stmt[] = [];
  let priceListId: string | null = null;
  // Template not chosen (undefined): the universe's default template.
  const templateId = input.template_id !== undefined ? input.template_id
    : input.universe_id ? (await one<{ t: string | null }>('SELECT default_template_id t FROM universes WHERE id=?', [input.universe_id]))?.t ?? null : null;
  if (templateId) {
    const c = await copyPriceListStmts({ fromTemplateId: templateId });
    priceListId = c.id; stmts.push(...c.stmts);
  }
  const { template_id: _t, ...rest } = input;
  stmts.push(insertStmt('sessions', {
    id, ...rest, universe_id: input.universe_id || null, name: input.name.trim(), status: input.status ?? 'preparation', price_list_id: priceListId,
    slot_minutes: input.slot_minutes ?? 20, slot_capacity: input.slot_capacity ?? 1, created_at: now, updated_at: now,
  }));
  stmts.push(auditStmt('session', id, 'create', { name: input.name }));
  await batch(stmts);
  return id;
}

const EDITABLE = ['name', 'date', 'start_time', 'end_time', 'location', 'organizer', 'description', 'status', 'slot_minutes', 'slot_capacity', 'universe_id'] as const;
export async function updateSession(id: string, input: Partial<SessionInput>) {
  const rest = Object.fromEntries(EDITABLE.filter((k) => k in input).map((k) => [k, (input as Record<string, unknown>)[k] ?? null])) as Record<string, string | number | null>;
  if ('name' in rest && !String(rest.name ?? '').trim()) throw new Error('Le nom de la séance est obligatoire.');
  await batch([updateStmt('sessions', id, { ...rest, updated_at: nowIso() }), auditStmt('session', id, 'update', rest)]);
  if (rest.status === 'terminee') await (await import('./automations')).runAutomations('session_done', id);
}

/** « Bon à savoir » of this session's brochure; empty / null = back to the default text. */
export const setSessionBrochureNotes = (id: string, text: string | null) => {
  const t = text?.split('\n').map((l) => l.replace(/^[-•·*]\s*/, '').trim()).filter(Boolean).join('\n') || null;
  return batch([updateStmt('sessions', id, { brochure_notes: t, updated_at: nowIso() }), auditStmt('session', id, 'brochure_notes', { text: t })]);
};
export const setSessionBrochureCover = (id: string, mediaId: string | null) =>
  batch([updateStmt('sessions', id, { brochure_cover_media_id: mediaId, updated_at: nowIso() }), auditStmt('session', id, 'brochure_cover', { mediaId })]);

/** Applies a template: creates a NEW session-specific copy. Existing orders keep their own price snapshots. */
export async function applyTemplateToSession(sessionId: string, templateId: string) {
  const c = await copyPriceListStmts({ fromTemplateId: templateId });
  await batch([
    ...c.stmts,
    { sql: 'UPDATE sessions SET price_list_id=?, updated_at=? WHERE id=?', params: [c.id, nowIso(), sessionId] },
    auditStmt('session', sessionId, 'apply_template', { templateId, priceListId: c.id }),
  ]);
}

/** Duplicates the session settings and its own price list (not families nor orders). */
export async function duplicateSession(id: string): Promise<string> {
  const s = await getSession(id);
  if (!s) throw new Error('Séance introuvable');
  const nid = uid(), now = nowIso();
  const stmts: Stmt[] = [];
  let pl: string | null = null;
  if (s.price_list_id) { const c = await copyPriceListStmts({ fromPriceListId: s.price_list_id }); pl = c.id; stmts.push(...c.stmts); }
  stmts.push(insertStmt('sessions', {
    id: nid, name: `${s.name} (copie)`, date: s.date, start_time: s.start_time, end_time: s.end_time, location: s.location,
    organizer: s.organizer, description: s.description, status: 'preparation', price_list_id: pl,
    slot_minutes: s.slot_minutes, slot_capacity: s.slot_capacity, universe_id: s.universe_id, created_at: now, updated_at: now,
  }), auditStmt('session', nid, 'duplicate', { from: id }));
  await batch(stmts);
  return nid;
}

export async function deleteSession(id: string) {
  const o = await one<{ n: number }>("SELECT count(*) n FROM orders WHERE session_id=?", [id]);
  if (o && o.n > 0) throw new Error(`Cette séance contient ${o.n} commande(s). Archivez-la plutôt que de la supprimer.`);
  const s = await getSession(id);
  await batch([
    { sql: 'DELETE FROM sessions WHERE id=?', params: [id] },
    ...(s?.price_list_id ? [{ sql: 'DELETE FROM price_lists WHERE id=? AND template_id IS NULL', params: [s.price_list_id] }] : []),
    auditStmt('session', id, 'delete', { name: s?.name }),
  ]);
  await (await import('./photos')).removeFiles(id);
}
