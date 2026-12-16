/**
 * Rappel de rendez-vous la veille : les familles attendues un jour donné (RDV ce jour-là, ou séance ce jour-là sans autre date),
 * leurs coordonnées, l'e-mail / le SMS de rappel (modèles réglables) et le rappel noté (date + moyen).
 */
import { auditStmt, batch, getSettings, nowIso, sel, updateStmt } from './base';
import { clientName, sellerInfo } from './invoices';
import { DEFAULT_REMINDER_MAIL, DEFAULT_REMINDER_SMS, fillMail } from '../lib/followUpMail';
import { signatureOf } from '../lib/invoiceMail';

export type ReminderVia = 'mail' | 'sms' | 'tel';
export const REMINDER_VIA: Record<ReminderVia, string> = { mail: 'e-mail', sms: 'SMS', tel: 'appel' };
export interface ApptRow {
  reg_id: string; session_id: string; session: string; location: string | null; family_id: string; family: string; first: string | null;
  phone: string | null; email: string | null; date: string; time: string | null; duration: number | null; participants: string | null;
  reminder_at: string | null; reminder_via: ReminderVia | null;
}

/** Families expected on a date (not cancelled / absent), by time. */
export const appointmentsOn = (date: string) => sel<ApptRow>(
  `SELECT r.id reg_id, s.id session_id, s.name session, s.location, f.id family_id, f.name family, f.contact_first_name first, f.phone, f.email,
     COALESCE(r.appt_date, s.date) date, COALESCE(r.appt_time, s.start_time) time, r.appt_duration duration, r.reminder_at, r.reminder_via,
     (SELECT group_concat(first_name, ', ') FROM (SELECT first_name FROM participants p WHERE p.family_id=f.id ORDER BY sort)) participants
   FROM session_registrations r JOIN sessions s ON s.id=r.session_id JOIN families f ON f.id=r.family_id
   WHERE COALESCE(r.appt_date, s.date)=? AND r.appt_status NOT IN ('annule','absent') AND s.status<>'archivee'
     AND r.session_id NOT IN (SELECT session_id FROM weddings)
   ORDER BY COALESCE(r.appt_time, s.start_time, '99'), f.name`, [date]);

const longDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
/** « demain », « aujourd’hui » or « lundi 7 décembre ». */
export function whenLabel(date: string, today = nowIso().slice(0, 10)) {
  const t = new Date(`${today}T12:00:00`); t.setDate(t.getDate() + 1);
  return date === today ? 'aujourd’hui' : date === t.toISOString().slice(0, 10) ? `demain (${longDate(date)})` : `le ${longDate(date)}`;
}
async function vars(r: ApptRow, today?: string) {
  const seller = await sellerInfo();
  return { bonjour: r.first ? `Bonjour ${r.first},` : 'Bonjour,', prenom: r.first ?? '', client: clientName(r.first, r.family), seance: r.session,
    date: whenLabel(r.date, today), heure: r.time ? r.time.replace(':', 'h') : 'l’heure convenue', lieu: r.location ? ` (${r.location})` : '', signature: signatureOf(seller) };
}
export async function reminderTexts(r: ApptRow, today?: string) {
  const [s, v] = await Promise.all([getSettings(), vars(r, today)]);
  const { textFor } = await import('./mailTemplates');
  const ref = { familyId: r.family_id };
  const t = { subject: `Rappel : votre séance ${r.session} – MF/1.2`,
    mail: fillMail(await textFor('appt_reminder_mail', s.appt_reminder_mail || DEFAULT_REMINDER_MAIL, ref), v), sms: fillMail(await textFor('appt_reminder_sms', s.appt_reminder_sms || DEFAULT_REMINDER_SMS, ref), v) };
  // client addressed with « tu »: the SMS (copied for Messages) too — the e-mail is converted when composed
  if (await (await import('./families')).tutoieOf(ref)) { const { toTu } = await import('../lib/tutoiement'); return { subject: toTu(t.subject), mail: toTu(t.mail), sms: toTu(t.sms) }; }
  return t;
}
export const noteReminder = (regId: string, via: ReminderVia, date = nowIso().slice(0, 10)) =>
  batch([updateStmt('session_registrations', regId, { reminder_at: date, reminder_via: via }), auditStmt('registration', regId, 'rappel_rdv', { via })]);
export async function emailReminder(r: ApptRow) {
  const { composeMail } = await import('./mail');
  const t = await reminderTexts(r);
  const how = await composeMail({ to: (r.email ?? '').trim(), subject: t.subject, body: t.mail, files: [], log: { familyId: r.family_id, sessionId: r.session_id } });
  await noteReminder(r.reg_id, 'mail');
  return how;
}
