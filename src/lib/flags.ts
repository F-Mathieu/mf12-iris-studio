/**
 * Client flags: « absent sans prévenir » levels (thresholds, colours, period) and appointment status colours.
 * Pure logic — the settings are stored as JSON in `settings` (`flag_settings`).
 */
import type { ApptStatus } from '../services/registrations';

export interface NoShowLevel { min: number; color: string; label?: string }
/** Status families whose names and colours can be changed (Settings → Clients). */
export type StatusGroup = 'appt' | 'session' | 'order' | 'payment' | 'task' | 'supplier';
export interface StatusOverride { label?: string; color?: string }
/** Extra appointment status chosen by the user; it behaves like `base` (absences, agenda, statistics…). */
export interface CustomAppt { id: string; name: string; color: string; base: ApptStatus }
export interface FlagSettings {
  /** Absences counted over the last N months (0 = always). */
  periodMonths: number;
  /** Sorted by min; the highest level reached wins. */
  levels: NoShowLevel[];
  /** Custom names / colours of the statuses, per family (absent = built-in name and badge colour). */
  status: Partial<Record<StatusGroup, Record<string, StatusOverride>>>;
  customAppt: CustomAppt[];
}
export const DEFAULT_FLAGS: FlagSettings = {
  periodMonths: 0,
  levels: [{ min: 1, color: '#f59e0b' }, { min: 2, color: '#ef4444' }],
  status: {},
  customAppt: [],
};
/** Hex colours matching the default status badges (shown in the settings until changed). */
export const STATUS_DEFAULT_COLORS: Record<ApptStatus, string> = {
  a_venir: '#cbd5e1', present: '#7dd3fc', en_cours: '#e2c58f', termine: '#6ee7b7', absent: '#fca5a5', annule: '#fca5a5',
};
/** Same for the badge tones (other status families). */
export const TONE_HEX: Record<string, string> = { neutral: '#cbd5e1', gold: '#e2c58f', green: '#6ee7b7', red: '#fca5a5', blue: '#7dd3fc', amber: '#fcd34d', violet: '#c4b5fd' };
export const TAG_COLORS = ['#ef4444', '#f59e0b', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899', '#94a3b8', '#d4af69'];

const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (c: unknown): c is string => typeof c === 'string' && HEX.test(c);
const BASES = Object.keys(STATUS_DEFAULT_COLORS);
const GROUPS: StatusGroup[] = ['appt', 'session', 'order', 'payment', 'task', 'supplier'];

function cleanOverrides(v: unknown): Record<string, StatusOverride> {
  const out: Record<string, StatusOverride> = {};
  for (const [k, o] of Object.entries((v && typeof v === 'object' ? v : {}) as Record<string, StatusOverride>)) {
    const label = typeof o?.label === 'string' && o.label.trim() ? o.label.trim() : undefined;
    const color = isHex(o?.color) ? o.color : undefined;
    if (label || color) out[k] = { ...(label && { label }), ...(color && { color }) };
  }
  return out;
}

export function parseFlagSettings(raw: string | null | undefined): FlagSettings {
  try {
    const v = raw ? JSON.parse(raw) : {};
    const levels = Array.isArray(v.levels)
      ? v.levels.filter((l: NoShowLevel) => Number.isInteger(l?.min) && l.min > 0 && isHex(l.color)).map((l: NoShowLevel) => ({ min: l.min, color: l.color, label: l.label?.trim() || undefined }))
      : DEFAULT_FLAGS.levels;
    const status: FlagSettings['status'] = {};
    for (const g of GROUPS) { const o = cleanOverrides(v.status?.[g]); if (Object.keys(o).length) status[g] = o; }
    // v2.11: appointment colours only (`statusColors`)
    for (const [k, c] of Object.entries(v.statusColors ?? {})) if (BASES.includes(k) && isHex(c)) status.appt = { ...status.appt, [k]: { ...status.appt?.[k], color: c } };
    if (status.appt) for (const k of Object.keys(status.appt)) if (!BASES.includes(k)) delete status.appt[k];
    const customAppt = Array.isArray(v.customAppt)
      ? v.customAppt.filter((c: CustomAppt) => typeof c?.id === 'string' && c.name?.trim() && isHex(c.color) && BASES.includes(c.base)).map((c: CustomAppt) => ({ id: c.id, name: c.name.trim(), color: c.color, base: c.base }))
      : [];
    return { periodMonths: Number.isInteger(v.periodMonths) && v.periodMonths > 0 ? v.periodMonths : 0, levels: sortLevels(levels), status, customAppt };
  } catch { return DEFAULT_FLAGS; }
}
/** Custom appointment status shown for a registration: only while its base status is still the current one. */
export const customApptOf = (s: Pick<FlagSettings, 'customAppt'>, status: string, customId: string | null | undefined) =>
  (customId ? s.customAppt.find((c) => c.id === customId && c.base === status) ?? null : null);
export const sortLevels = (l: NoShowLevel[]) => [...l].sort((a, b) => a.min - b.min);

/** Highest level reached by a number of absences (null below the first threshold). */
export function noShowLevel(count: number, levels: NoShowLevel[]): NoShowLevel | null {
  let r: NoShowLevel | null = null;
  for (const l of sortLevels(levels)) if (count >= l.min) r = l;
  return r;
}
/** First day counted (YYYY-MM-DD) for a period of N months before `today`; null = always. */
export function periodStart(months: number, today: string): string | null {
  if (!months) return null;
  const [y, m, d] = today.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 - months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}
export const levelLabel = (l: NoShowLevel, count: number) => l.label || `${count} absence${count > 1 ? 's' : ''} sans prévenir`;
