/**
 * Relancer les anciens clients pour une nouvelle séance : familles venues à des séances passées (univers, période, libellés au choix)
 * et pas encore inscrites à la séance visée ; e-mail d'invitation (modèle réglable), invitation notée (audit_logs).
 */
import { auditStmt, batch, getSettings, one, sel } from './base';
import { clientName, sellerInfo } from './invoices';
import { fillMail } from '../lib/followUpMail';
import { signatureOf } from '../lib/invoiceMail';

export type InviteVia = 'mail' | 'sms' | 'tel';
export const INVITE_VIA: Record<InviteVia, string> = { mail: 'e-mail', sms: 'SMS', tel: 'appel' };
export interface InviteFilter { universeId?: string | null; years?: number; tagIds?: string[]; excludeAbsents?: boolean; onlyBuyers?: boolean }
export interface PastClient {
  family_id: string; family: string; first: string | null; phone: string | null; email: string | null; notes: string | null;
  last_session: string; last_date: string | null; sessions: number; orders: number; spent_cents: number; absences: number;
  invited_at: string | null; invited_via: InviteVia | null;
}
export const INVITE_VARS = '{bonjour} {prenom} {client} {seance} {date} {lieu} {ancienne_seance} {signature}';
export const DEFAULT_INVITE_MAIL = `{bonjour}

Vous étiez venus pour « {ancienne_seance} » et j’espère que vous gardez un beau souvenir de ce moment.

La prochaine séance « {seance} » aura lieu {date}{lieu}. Si vous souhaitez réserver un créneau, il suffit de répondre à ce message.

{signature}`;

/** Past clients for a target session (never the families already registered to it). */
export async function pastClients(targetSessionId: string, f: InviteFilter = {}, today = new Date().toISOString().slice(0, 10)): Promise<PastClient[]> {
  const params: (string | number)[] = [targetSessionId];
  const where: string[] = ['s.id<>?'];
  if (f.universeId) { where.push('s.universe_id=?'); params.push(f.universeId); }
  if (f.years && f.years > 0) {
    const d = new Date(`${today}T12:00:00`); d.setFullYear(d.getFullYear() - f.years);
    where.push("COALESCE(r.appt_date, s.date, substr(s.created_at,1,10)) >= ?"); params.push(d.toISOString().slice(0, 10));
  }
  if (f.tagIds?.length) { where.push(`r.family_id IN (SELECT family_id FROM family_tags WHERE tag_id IN (${f.tagIds.map(() => '?').join(',')}))`); params.push(...f.tagIds); }
  const rows = await sel<Omit<PastClient, 'invited_at' | 'invited_via'>>(
    `SELECT f.id family_id, f.name family, f.contact_first_name first, f.phone, f.email, f.notes,
       count(DISTINCT s.id) sessions,
       (SELECT s2.name FROM session_registrations r2 JOIN sessions s2 ON s2.id=r2.session_id WHERE r2.family_id=f.id AND s2.id<>?
         ORDER BY COALESCE(r2.appt_date, s2.date, s2.created_at) DESC LIMIT 1) last_session,
       max(COALESCE(r.appt_date, s.date)) last_date,
       (SELECT count(*) FROM orders o WHERE o.family_id=f.id AND o.status='validee') orders,
       (SELECT COALESCE(sum(o.total_cents),0) FROM orders o WHERE o.family_id=f.id AND o.status='validee') spent_cents,
       (SELECT count(*) FROM session_registrations r3 WHERE r3.family_id=f.id AND r3.appt_status='absent') absences
     FROM session_registrations r JOIN sessions s ON s.id=r.session_id JOIN families f ON f.id=r.family_id
     WHERE ${where.map((w) => `(${w})`).join(' AND ')}
       AND s.id NOT IN (SELECT session_id FROM weddings)
       AND f.id NOT IN (SELECT family_id FROM session_registrations WHERE session_id=?)
     GROUP BY f.id ORDER BY last_date DESC, f.name COLLATE NOCASE`, [targetSessionId, ...params, targetSessionId]);
  const inv = await sel<{ entity_id: string; created_at: string; details: string | null }>(
    "SELECT entity_id, created_at, details FROM audit_logs WHERE entity='family' AND action='invitation' ORDER BY created_at");
  const last = new Map<string, { at: string; via: InviteVia }>();
  for (const i of inv) { let d: { session_id?: string; via?: InviteVia } = {}; try { d = JSON.parse(i.details ?? '{}'); } catch { /* ignore */ } if (d.session_id === targetSessionId) last.set(i.entity_id, { at: i.created_at.slice(0, 10), via: d.via ?? 'mail' }); }
  return rows.filter((r) => (!f.excludeAbsents || !r.absences) && (!f.onlyBuyers || r.orders > 0))
    .map((r) => ({ ...r, invited_at: last.get(r.family_id)?.at ?? null, invited_via: last.get(r.family_id)?.via ?? null }));
}

export const noteInvitation = (familyId: string, sessionId: string, via: InviteVia) => batch([auditStmt('family', familyId, 'invitation', { session_id: sessionId, via })]);

export async function invitationText(c: PastClient, sessionId: string) {
  const s = await one<{ name: string; date: string | null; start_time: string | null; location: string | null }>('SELECT name, date, start_time, location FROM sessions WHERE id=?', [sessionId]);
  if (!s) throw new Error('Séance introuvable');
  const [st, seller] = await Promise.all([getSettings(), sellerInfo()]);
  const date = s.date ? `le ${new Date(`${s.date}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}` : 'prochainement';
  const v = { bonjour: c.first ? `Bonjour ${c.first},` : 'Bonjour,', prenom: c.first ?? '', client: clientName(c.first, c.family), seance: s.name, date,
    lieu: s.location ? ` (${s.location})` : '', ancienne_seance: c.last_session, signature: signatureOf(seller) };
  return { subject: `${s.name} – MF/1.2`, body: fillMail(await (await import('./mailTemplates')).textFor('invite_mail', st.invite_mail || DEFAULT_INVITE_MAIL, { familyId: c.family_id }), v) };
}
export async function emailInvitation(c: PastClient, sessionId: string) {
  const { composeMail } = await import('./mail');
  const t = await invitationText(c, sessionId);
  const how = await composeMail({ to: (c.email ?? '').trim(), subject: t.subject, body: t.body, files: [], log: { familyId: c.family_id, sessionId } });
  await noteInvitation(c.family_id, sessionId, 'mail');
  return how;
}
export const INVITE_CSV_HEADERS = ['Famille', 'Prénom', 'Téléphone', 'E-mail', 'Dernière séance', 'Date', 'Séances', 'Commandes', 'Total commandé', 'Absences', 'Invité le', 'Notes'] as const;
