/**
 * Client labels (created by the user, with a colour) and « absent sans prévenir » flags.
 * An absence = a registration with the status « Absent » (« Annulé » = cancelled with notice, not counted).
 */
import { auditStmt, batch, getSetting, insertStmt, nowIso, one, sel, setSetting, uid, updateStmt } from './base';
import { DEFAULT_FLAGS, isHex, noShowLevel, parseFlagSettings, periodStart, type FlagSettings, type NoShowLevel } from '../lib/flags';
import { todayIso } from '../lib/ids';

export interface Tag { id: string; name: string; color: string; sort: number; families?: number }
export interface Absence { regId: string; sessionId: string; session: string; date: string | null; mailAt: string | null }
export interface FamilyFlag { absences: Absence[]; level: NoShowLevel | null; tags: Tag[] }

/* ---------- settings (cached for the badges, refreshed on save) */
let cache: FlagSettings = DEFAULT_FLAGS;
const subs = new Set<() => void>();
export const flagSettingsSnapshot = () => cache;
export const subscribeFlagSettings = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export async function loadFlagSettings(): Promise<FlagSettings> {
  cache = parseFlagSettings(await getSetting('flag_settings'));
  subs.forEach((f) => f());
  return cache;
}
export async function saveFlagSettings(s: FlagSettings) {
  if (s.levels.some((l) => !Number.isInteger(l.min) || l.min < 1)) throw new Error('Chaque seuil doit être un nombre d’absences (1 ou plus).');
  if (new Set(s.levels.map((l) => l.min)).size !== s.levels.length) throw new Error('Deux seuils ont le même nombre d’absences.');
  if ([...s.levels.map((l) => l.color), ...Object.values(s.statusColors)].some((c) => !isHex(c))) throw new Error('Couleur invalide.');
  if (!Number.isInteger(s.periodMonths) || s.periodMonths < 0) throw new Error('Période invalide.');
  await setSetting('flag_settings', JSON.stringify(s));
  return loadFlagSettings();
}

/* ---------- labels */
export const listTags = () => sel<Tag>('SELECT t.*, (SELECT count(*) FROM family_tags ft WHERE ft.tag_id=t.id) families FROM tags t ORDER BY t.sort, t.name COLLATE NOCASE');
export async function saveTag(t: { id?: string; name: string; color: string }) {
  const name = t.name.trim();
  if (!name) throw new Error('Nom du libellé obligatoire.');
  if (!isHex(t.color)) throw new Error('Couleur invalide.');
  const same = await one<{ id: string }>('SELECT id FROM tags WHERE lower(name)=lower(?) AND id<>?', [name, t.id ?? '']);
  if (same) throw new Error(`Le libellé « ${name} » existe déjà.`);
  if (t.id) { await batch([updateStmt('tags', t.id, { name, color: t.color })]); return t.id; }
  const id = uid();
  const n = await one<{ n: number }>('SELECT COALESCE(max(sort),0)+1 n FROM tags');
  await batch([insertStmt('tags', { id, name, color: t.color, sort: n?.n ?? 0, created_at: nowIso() })]);
  return id;
}
/** Removes the label from every client. */
export const deleteTag = (id: string) => batch([{ sql: 'DELETE FROM family_tags WHERE tag_id=?', params: [id] }, { sql: 'DELETE FROM tags WHERE id=?', params: [id] }]);
export const setFamilyTags = (familyId: string, tagIds: string[]) => batch([
  { sql: 'DELETE FROM family_tags WHERE family_id=?', params: [familyId] },
  ...[...new Set(tagIds)].map((t) => ({ sql: 'INSERT INTO family_tags (family_id, tag_id) VALUES (?,?)', params: [familyId, t] })),
  auditStmt('family', familyId, 'tags', { tagIds }),
]);

/**
 * Flags per family (all families, or the given ones): absences within the period, level reached, labels.
 * Only families with something to show are in the map.
 */
export async function familyFlags(familyIds?: string[], today = todayIso()): Promise<Map<string, FamilyFlag>> {
  const s = cache === DEFAULT_FLAGS ? await loadFlagSettings() : cache;
  const ids = familyIds ? [...new Set(familyIds)] : null;
  if (ids && !ids.length) return new Map();
  const inF = (col: string) => (ids ? `AND ${col} IN (${ids.map(() => '?').join(',')})` : '');
  const from = periodStart(s.periodMonths, today);
  const [abs, tags] = await Promise.all([
    sel<Absence & { family_id: string }>(
      `SELECT r.id regId, r.family_id, s.id sessionId, s.name session, COALESCE(r.appt_date, s.date) date, r.noshow_mail_at mailAt
       FROM session_registrations r JOIN sessions s ON s.id=r.session_id
       WHERE r.appt_status='absent' ${from ? 'AND COALESCE(r.appt_date, s.date, substr(r.created_at,1,10)) >= ?' : ''} ${inF('r.family_id')}
       ORDER BY COALESCE(r.appt_date, s.date) DESC`, [...(from ? [from] : []), ...(ids ?? [])]),
    sel<Tag & { family_id: string }>(`SELECT t.*, ft.family_id FROM family_tags ft JOIN tags t ON t.id=ft.tag_id WHERE 1=1 ${inF('ft.family_id')} ORDER BY t.sort, t.name`, ids ?? []),
  ]);
  const out = new Map<string, FamilyFlag>();
  const get = (id: string) => out.get(id) ?? (out.set(id, { absences: [], level: null, tags: [] }), out.get(id)!);
  for (const { family_id, ...a } of abs) get(family_id).absences.push(a);
  for (const { family_id, ...t } of tags) get(family_id).tags.push(t);
  for (const f of out.values()) f.level = noShowLevel(f.absences.length, s.levels);
  return out;
}

/** Warning shown when a client with absences registers again (null if nothing to say). */
export async function registrationWarning(familyId: string): Promise<string | null> {
  const f = (await familyFlags([familyId])).get(familyId);
  if (!f?.absences.length) return null;
  const list = f.absences.slice(0, 3).map((a) => `${a.session}${a.date ? ` (${a.date.split('-').reverse().join('/')})` : ''}`).join(', ');
  return `Attention : déjà absent sans prévenir ${f.absences.length} fois — ${list}${f.absences.length > 3 ? '…' : ''}`;
}
