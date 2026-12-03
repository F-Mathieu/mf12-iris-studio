/**
 * Client flags: « absent sans prévenir » levels (thresholds, colours, period) and appointment status colours.
 * Pure logic — the settings are stored as JSON in `settings` (`flag_settings`).
 */
import type { ApptStatus } from '../services/registrations';

export interface NoShowLevel { min: number; color: string; label?: string }
export interface FlagSettings {
  /** Absences counted over the last N months (0 = always). */
  periodMonths: number;
  /** Sorted by min; the highest level reached wins. */
  levels: NoShowLevel[];
  /** Custom colours of the appointment statuses (absent = default badge colour). */
  statusColors: Partial<Record<ApptStatus, string>>;
}
export const DEFAULT_FLAGS: FlagSettings = {
  periodMonths: 0,
  levels: [{ min: 1, color: '#f59e0b' }, { min: 2, color: '#ef4444' }],
  statusColors: {},
};
/** Hex colours matching the default status badges (shown in the settings until changed). */
export const STATUS_DEFAULT_COLORS: Record<ApptStatus, string> = {
  a_venir: '#cbd5e1', present: '#7dd3fc', en_cours: '#e2c58f', termine: '#6ee7b7', absent: '#fca5a5', annule: '#fca5a5',
};
export const TAG_COLORS = ['#ef4444', '#f59e0b', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899', '#94a3b8', '#d4af69'];

const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (c: unknown): c is string => typeof c === 'string' && HEX.test(c);

export function parseFlagSettings(raw: string | null | undefined): FlagSettings {
  try {
    const v = raw ? JSON.parse(raw) : {};
    const levels = Array.isArray(v.levels)
      ? v.levels.filter((l: NoShowLevel) => Number.isInteger(l?.min) && l.min > 0 && isHex(l.color)).map((l: NoShowLevel) => ({ min: l.min, color: l.color, label: l.label?.trim() || undefined }))
      : DEFAULT_FLAGS.levels;
    const statusColors = Object.fromEntries(Object.entries(v.statusColors ?? {}).filter(([k, c]) => k in STATUS_DEFAULT_COLORS && isHex(c)));
    return { periodMonths: Number.isInteger(v.periodMonths) && v.periodMonths > 0 ? v.periodMonths : 0, levels: sortLevels(levels), statusColors };
  } catch { return DEFAULT_FLAGS; }
}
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
