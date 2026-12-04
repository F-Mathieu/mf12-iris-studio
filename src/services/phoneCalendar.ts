/**
 * Rendez-vous de l’iPhone : lus dans le Calendrier du Mac (EventKit, lecture seule) — iCloud, Google… synchronisés avec l’iPhone.
 * Synchronisation automatique (ouverture de l’app puis toutes les 15 min) dans une copie locale `phone_events` :
 * - reconnaissance de la famille (téléphone ou e-mail dans le titre / les notes = sûr ; nom de famille = suggestion à confirmer) ;
 * - lien avec l’inscription à une séance le même jour (heure de RDV reprise si elle est vide) ;
 * - un rendez-vous relié qui est déplacé sur l’iPhone déplace le RDV de l’inscription.
 */
import { invoke } from '@tauri-apps/api/core';
import { auditStmt, batch, getSettings, insertStmt, nowIso, one, sel, setSetting } from './base';
import type { Stmt } from '../lib/db/types';
import { isTauri } from '../lib/db';
import { addDays } from '../lib/compta';
import { todayIso } from '../lib/ids';

export interface NativeCalendar { id: string; title: string; source: string }
export interface NativeEvent { id: string; calendar_id: string; calendar: string; title: string; start: number; end: number; all_day: boolean; location: string | null; notes: string | null; recurring: boolean }
export type CalStatus = 'full' | 'notDetermined' | 'denied' | 'restricted' | 'writeOnly' | 'unsupported' | 'unknown';

/** Browser preview / tests: `window.__MF12_CAL_MOCK = { status, calendars, events }`. */
type Mock = { status: CalStatus; calendars: NativeCalendar[]; events: NativeEvent[] };
const mock = (): Mock | null => (typeof window !== 'undefined' ? ((window as unknown as { __MF12_CAL_MOCK?: Mock }).__MF12_CAL_MOCK ?? null) : null);
export const native = {
  status: async (): Promise<CalStatus> => (isTauri() ? invoke<CalStatus>('calendar_status') : mock()?.status ?? 'unsupported'),
  request: async (): Promise<boolean> => (isTauri() ? invoke<boolean>('calendar_request') : mock()?.status === 'full'),
  calendars: async (): Promise<NativeCalendar[]> => (isTauri() ? invoke<NativeCalendar[]>('calendar_list') : mock()?.calendars ?? []),
  events: async (from: number, to: number, ids: string[]): Promise<NativeEvent[]> => (isTauri() ? invoke<NativeEvent[]>('calendar_events', { from, to, ids })
    : (mock()?.events ?? []).filter((e) => e.start >= from && e.start < to && (!ids.length || ids.includes(e.calendar_id)))),
};

export interface PhoneSettings { enabled: boolean; calendars: string[]; pastDays: number; futureDays: number; lastSync: string | null; lastError: string | null }
export const PHONE_DEFAULT: PhoneSettings = { enabled: false, calendars: [], pastDays: 30, futureDays: 365, lastSync: null, lastError: null };
export async function phoneSettings(): Promise<PhoneSettings> {
  try { return { ...PHONE_DEFAULT, ...JSON.parse((await getSettings()).phone_calendar || '{}') }; } catch { return PHONE_DEFAULT; }
}
export const savePhoneSettings = async (p: Partial<PhoneSettings>) => setSetting('phone_calendar', JSON.stringify({ ...(await phoneSettings()), ...p }));

const pad = (n: number) => String(n).padStart(2, '0');
/** Local (Mac time zone) date and time of a timestamp in seconds. */
export function localOf(ts: number) { const d = new Date(ts * 1000); return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` }; }
const tsOf = (date: string) => new Date(`${date}T00:00:00`).getTime() / 1000;

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const digits9 = (s: string) => s.replace(/\D/g, '').slice(-9);

interface Fam { id: string; name: string; first: string | null; phone: string | null; email: string | null }
/** Family recognised in an event: by phone / e-mail (sure) or by family name (suggestion, only when a single family matches). */
export function matchFamily(text: string, fams: Fam[]): { family_id: string | null; suggested_family_id: string | null } {
  const t = norm(text);
  const phones = (text.match(/(?:\+33|0033|0)\s*[1-9](?:[\s.-]*\d{2}){4}/g) ?? []).map(digits9);
  const emails: string[] = t.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? [];
  const sure = fams.filter((f) => (f.phone && phones.includes(digits9(f.phone))) || (f.email && emails.includes(norm(f.email.trim()))));
  if (sure.length === 1) return { family_id: sure[0].id, suggested_family_id: null };
  const words = new Set(t.split(/[^a-z0-9]+/).filter(Boolean));
  const byName = fams.filter((f) => {
    const n = norm(f.name).split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
    return n.length > 0 && n.every((w) => words.has(w));
  });
  if (byName.length === 1) return { family_id: null, suggested_family_id: byName[0].id };
  if (byName.length > 1) { // same name: the first name decides
    const withFirst = byName.filter((f) => f.first && words.has(norm(f.first).split(/[^a-z0-9]+/)[0]));
    if (withFirst.length === 1) return { family_id: null, suggested_family_id: withFirst[0].id };
  }
  return { family_id: null, suggested_family_id: null };
}

interface Row { id: string; date: string; time: string | null; family_id: string | null; suggested_family_id: string | null; registration_id: string | null; ignored: number; removed_at: string | null }

/** Registration of the family on a session that day (session date or own appointment), not already linked to another event. */
async function registrationOn(familyId: string, date: string, exceptEvent: string) {
  return one<{ id: string; appt_date: string | null; appt_time: string | null }>(
    `SELECT r.id, r.appt_date, r.appt_time FROM session_registrations r JOIN sessions s ON s.id=r.session_id
     WHERE r.family_id=? AND r.appt_status NOT IN ('annule') AND (r.appt_date=? OR (r.appt_date IS NULL AND s.date=?))
       AND NOT EXISTS (SELECT 1 FROM phone_events p WHERE p.registration_id=r.id AND p.id<>? AND p.removed_at IS NULL)`, [familyId, date, date, exceptEvent]);
}
const apptStmts = (regId: string, date: string, time: string | null, eventId: string): Stmt[] => [
  { sql: 'UPDATE session_registrations SET appt_date=?, appt_time=?, updated_at=? WHERE id=?', params: [date, time, nowIso(), regId] },
  auditStmt('registration', regId, 'rdv_iphone', { date, time, event: eventId }),
];

export interface SyncResult { added: number; updated: number; removed: number; moved: number; linked: number }

/** Stores the events read between `from` and `to` (YYYY-MM-DD): upsert, removal of vanished events, matching, links. */
export async function syncEvents(events: NativeEvent[], from: string, to: string): Promise<SyncResult> {
  const res: SyncResult = { added: 0, updated: 0, removed: 0, moved: 0, linked: 0 };
  const [fams, existing] = await Promise.all([
    sel<Fam>('SELECT id, name, contact_first_name first, phone, email FROM families'),
    sel<Row & { title: string; end_date: string | null; end_time: string | null; location: string | null; notes: string | null; calendar: string | null }>('SELECT * FROM phone_events'),
  ]);
  const byId = new Map(existing.map((r) => [r.id, r]));
  const seen = new Set<string>();
  const stmts: Stmt[] = [];
  const now = nowIso();
  for (const e of events) {
    // a single event keeps its id when moved; each occurrence of a recurring one is keyed by its start
    const id = e.recurring ? `${e.id}|${Math.round(e.start)}` : e.id;
    if (seen.has(id)) continue;
    seen.add(id);
    const s = localOf(e.start), en = localOf(Math.max(e.start, e.all_day ? e.end - 1 : e.end));
    const f = { calendar_id: e.calendar_id, calendar: e.calendar, title: e.title.trim() || '(sans titre)', date: s.date, time: e.all_day ? null : s.time,
      end_date: en.date !== s.date ? en.date : null, end_time: e.all_day ? null : en.time, all_day: e.all_day ? 1 : 0, location: e.location, notes: e.notes, recurring: e.recurring ? 1 : 0 };
    const cur = byId.get(id);
    if (!cur) {
      const m = matchFamily([e.title, e.notes, e.location].filter(Boolean).join(' \n '), fams);
      stmts.push(insertStmt('phone_events', { id, ...f, ...m, ignored: 0, created_at: now, updated_at: now }));
      byId.set(id, { id, date: f.date, time: f.time, ...m, registration_id: null, ignored: 0, removed_at: null, title: f.title, end_date: f.end_date, end_time: f.end_time, location: f.location, notes: f.notes, calendar: f.calendar });
      res.added++;
      continue;
    }
    const changed = cur.title !== f.title || cur.date !== f.date || cur.time !== f.time || cur.end_time !== f.end_time || cur.location !== f.location || cur.notes !== f.notes || cur.removed_at;
    if (changed) {
      stmts.push({ sql: `UPDATE phone_events SET calendar_id=?, calendar=?, title=?, date=?, time=?, end_date=?, end_time=?, all_day=?, location=?, notes=?, recurring=?, removed_at=NULL, updated_at=? WHERE id=?`,
        params: [f.calendar_id, f.calendar, f.title, f.date, f.time, f.end_date, f.end_time, f.all_day, f.location, f.notes, f.recurring, now, id] });
      res.updated++;
      // moved on the iPhone: the linked appointment follows
      if (cur.registration_id && (cur.date !== f.date || cur.time !== f.time)) { stmts.push(...apptStmts(cur.registration_id, f.date, f.time, id)); res.moved++; }
      Object.assign(cur, { date: f.date, time: f.time, removed_at: null });
    }
  }
  // vanished from the calendar (deleted, or moved out of the window): hidden, links kept
  for (const r of existing) if (!seen.has(r.id) && !r.removed_at && r.date >= from && r.date <= to) { stmts.push({ sql: 'UPDATE phone_events SET removed_at=? WHERE id=?', params: [now, r.id] }); res.removed++; }
  if (stmts.length) await batch(stmts);
  res.linked = await autoLink();
  return res;
}

/** Sure family + registration that day → linked (appointment time copied when empty). Also retries the matching of unmatched events. */
async function autoLink(): Promise<number> {
  const rows = await sel<Row & { title: string; notes: string | null; location: string | null }>(
    "SELECT * FROM phone_events WHERE removed_at IS NULL AND ignored=0 AND registration_id IS NULL AND date >= ?", [addDays(todayIso(), -60)]);
  if (!rows.length) return 0;
  const fams = await sel<Fam>('SELECT id, name, contact_first_name first, phone, email FROM families');
  const stmts: Stmt[] = [];
  let n = 0;
  for (const r of rows) {
    let fam = r.family_id;
    if (!fam && !r.suggested_family_id) {
      const m = matchFamily([r.title, r.notes, r.location].filter(Boolean).join(' \n '), fams);
      if (m.family_id || m.suggested_family_id) stmts.push({ sql: 'UPDATE phone_events SET family_id=?, suggested_family_id=? WHERE id=?', params: [m.family_id, m.suggested_family_id, r.id] });
      fam = m.family_id;
    }
    if (!fam) continue;
    const reg = await registrationOn(fam, r.date, r.id);
    if (!reg) continue;
    stmts.push({ sql: 'UPDATE phone_events SET registration_id=? WHERE id=?', params: [reg.id, r.id] });
    if (!reg.appt_time && r.time) stmts.push(...apptStmts(reg.id, r.date, r.time, r.id));
    n++;
  }
  if (stmts.length) await batch(stmts);
  return n;
}

let running: Promise<SyncResult | null> | null = null;
/** Reads the chosen calendars and synchronises (manual button or automatic). Returns null when not enabled / not authorised. */
export function syncNow(force = false): Promise<SyncResult | null> {
  if (running) return running;
  running = (async () => {
    const s = await phoneSettings();
    if (!s.enabled && !force) return null;
    if ((await native.status()) !== 'full') { await savePhoneSettings({ lastError: 'Accès au Calendrier non autorisé' }); return null; }
    const today = todayIso();
    const from = addDays(today, -s.pastDays), to = addDays(today, s.futureDays);
    try {
      const evs = await native.events(tsOf(from), tsOf(addDays(to, 1)), s.calendars);
      const r = await syncEvents(evs, from, to);
      await savePhoneSettings({ lastSync: nowIso(), lastError: null });
      return r;
    } catch (e) {
      await savePhoneSettings({ lastError: String((e as Error)?.message ?? e) });
      throw e;
    }
  })().finally(() => { running = null; });
  return running;
}

export interface PhoneEventRow {
  id: string; calendar: string | null; title: string; date: string; time: string | null; end_time: string | null; all_day: number; location: string | null; notes: string | null;
  family_id: string | null; family: string | null; first: string | null; phone: string | null;
  suggested_family_id: string | null; suggested: string | null; registration_id: string | null; session_id: string | null; session: string | null; ignored: number;
}
export async function listPhoneEvents(from: string, to: string, opts: { ignored?: boolean } = {}): Promise<PhoneEventRow[]> {
  return sel<PhoneEventRow>(
    `SELECT p.id, p.calendar, p.title, p.date, p.time, p.end_time, p.all_day, p.location, p.notes, p.family_id, f.name family, f.contact_first_name first, f.phone,
       p.suggested_family_id, sf.name suggested, p.registration_id, r.session_id, s.name session, p.ignored
     FROM phone_events p LEFT JOIN families f ON f.id=p.family_id LEFT JOIN families sf ON sf.id=p.suggested_family_id
     LEFT JOIN session_registrations r ON r.id=p.registration_id LEFT JOIN sessions s ON s.id=r.session_id
     WHERE p.removed_at IS NULL AND p.date BETWEEN ? AND ? ${opts.ignored ? '' : 'AND p.ignored=0'} ORDER BY p.date, COALESCE(p.time,'00:00')`, [from, to]);
}
export async function phoneCounts(today = todayIso()) {
  return (await one<{ total: number; todo: number }>(
    `SELECT count(*) total, sum(CASE WHEN registration_id IS NULL AND (family_id IS NULL OR suggested_family_id IS NOT NULL) THEN 1 ELSE 0 END) todo
     FROM phone_events WHERE removed_at IS NULL AND ignored=0 AND date >= ?`, [today]))!;
}

export const linkFamily = async (id: string, familyId: string | null) => {
  await batch([{ sql: 'UPDATE phone_events SET family_id=?, suggested_family_id=NULL, registration_id=CASE WHEN ? IS NULL THEN NULL ELSE registration_id END WHERE id=?', params: [familyId, familyId, id] }]);
  if (familyId) await autoLink();
};
export const rejectSuggestion = (id: string) => batch([{ sql: 'UPDATE phone_events SET suggested_family_id=NULL WHERE id=?', params: [id] }]);
export const setIgnored = (id: string, ignored: boolean) => batch([{ sql: 'UPDATE phone_events SET ignored=? WHERE id=?', params: [ignored ? 1 : 0, id] }]);

/** Registrations of a family (to link an event): upcoming sessions first. */
export const familyRegistrations = (familyId: string) => sel<{ id: string; session_id: string; session: string; date: string | null; appt_date: string | null; appt_time: string | null }>(
  `SELECT r.id, r.session_id, s.name session, s.date, r.appt_date, r.appt_time FROM session_registrations r JOIN sessions s ON s.id=r.session_id
   WHERE r.family_id=? AND r.appt_status<>'annule' ORDER BY COALESCE(r.appt_date, s.date) DESC LIMIT 20`, [familyId]);

/** Links the event to a registration: the appointment takes the event's date and time. */
export async function linkRegistration(id: string, regId: string) {
  const e = await one<{ date: string; time: string | null }>('SELECT date, time FROM phone_events WHERE id=?', [id]);
  if (!e) throw new Error('Rendez-vous introuvable');
  await batch([{ sql: 'UPDATE phone_events SET registration_id=NULL WHERE registration_id=? AND id<>?', params: [regId, id] },
    { sql: 'UPDATE phone_events SET registration_id=? WHERE id=?', params: [regId, id] }, ...apptStmts(regId, e.date, e.time, id)]);
}
export const unlinkRegistration = (id: string) => batch([{ sql: 'UPDATE phone_events SET registration_id=NULL WHERE id=?', params: [id] }]);

/** Registers the family on a session with the appointment of the event, and links them. */
export async function registerFromEvent(id: string, sessionId: string) {
  const e = await one<{ family_id: string | null; date: string; time: string | null }>('SELECT family_id, date, time FROM phone_events WHERE id=?', [id]);
  if (!e?.family_id) throw new Error('Reliez d’abord le rendez-vous à une famille.');
  const { addRegistration } = await import('./registrations');
  const r = await addRegistration(sessionId, { id: e.family_id }, { appt_date: e.date, appt_time: e.time });
  await batch([{ sql: 'UPDATE phone_events SET registration_id=? WHERE id=?', params: [r.id, id] }]);
  return r.id;
}

/** Upcoming sessions (to register a family from an event). */
export const upcomingSessions = (from: string) => sel<{ id: string; name: string; date: string | null }>(
  "SELECT id, name, date FROM sessions WHERE status<>'archivee' AND (date IS NULL OR date >= ?) AND id NOT IN (SELECT session_id FROM weddings) ORDER BY COALESCE(date,'9999'), name LIMIT 60", [addDays(from, -30)]);
