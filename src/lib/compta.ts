/**
 * Micro-entreprise bookkeeping helpers (pure): declaration periods, due dates, prorated ceilings.
 * URSSAF: the CA to declare is the CA ENCAISSÉ during the period (deposits included, on their date).
 */
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parse = (iso: string) => new Date(iso.slice(0, 10) + 'T12:00:00Z');

export const lastDayOfMonth = (iso: string) => { const d = parse(iso); return ymd(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 12))); };
export const addDays = (iso: string, n: number) => { const d = parse(iso); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
/** Declaration (monthly or quarterly) due by the last day of the month following the period. */
export const dueDateOf = (periodEnd: string) => { const d = parse(periodEnd); return ymd(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 0, 12))); };

/**
 * Next period to declare: starts the day after the last declared period (or at the activity start),
 * ends at the end of the last complete month (monthly) or quarter (quarterly) before `today`.
 */
export function suggestPeriod(lastEnd: string | null, activityStart: string, today: string, frequency: 'mensuelle' | 'trimestrielle') {
  const start = lastEnd ? addDays(lastEnd, 1) : activityStart;
  const t = parse(today);
  let end = ymd(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 0, 12))); // end of previous month
  if (frequency === 'trimestrielle') { const q = Math.floor(t.getUTCMonth() / 3) * 3; end = ymd(new Date(Date.UTC(t.getUTCFullYear(), q, 0, 12))); }
  if (end < start) end = lastDayOfMonth(start);
  return { start, end, due: dueDateOf(end) };
}

const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
export interface DeclPeriod { key: string; label: string; start: string; end: string; due: string }
/**
 * Calendar periods to declare (one per month, or per quarter), from the activity start up to the period containing `today`.
 * The first one starts at the activity start (e.g. 13 août → 31 août = « Août 2026 »).
 */
export function declarationPeriods(activityStart: string, today: string, frequency: 'mensuelle' | 'trimestrielle'): DeclPeriod[] {
  const out: DeclPeriod[] = [];
  const step = frequency === 'trimestrielle' ? 3 : 1;
  const a = parse(activityStart);
  let y = a.getUTCFullYear(), m = Math.floor(a.getUTCMonth() / step) * step;
  for (let guard = 0; guard < 400; guard++) {
    const first = ymd(new Date(Date.UTC(y, m, 1, 12)));
    if (first > today) break;
    const end = ymd(new Date(Date.UTC(y, m + step, 0, 12)));
    const start = first < activityStart ? activityStart : first;
    const label = step === 3 ? `T${m / 3 + 1} ${y} (${MONTHS[m].toLowerCase()} – ${MONTHS[m + 2].toLowerCase()})` : `${MONTHS[m]} ${y}`;
    out.push({ key: `${y}-${pad(m + 1)}`, label, start, end, due: dueDateOf(end) });
    m += step; if (m >= 12) { m -= 12; y++; }
  }
  return out;
}
/** Readable name of a declared period: « Août 2026 », « T1 2027 » or the dates. */
export function periodLabel(start: string, end: string) {
  const s = parse(start), e = parse(end);
  const sameMonth = s.getUTCFullYear() === e.getUTCFullYear() && s.getUTCMonth() === e.getUTCMonth();
  if (sameMonth && end === lastDayOfMonth(end)) return `${MONTHS[e.getUTCMonth()]} ${e.getUTCFullYear()}`;
  const q = s.getUTCMonth() % 3 === 0 && s.getUTCDate() === 1 && e.getUTCMonth() === s.getUTCMonth() + 2 && s.getUTCFullYear() === e.getUTCFullYear() && end === lastDayOfMonth(end);
  if (q) return `T${s.getUTCMonth() / 3 + 1} ${s.getUTCFullYear()}`;
  return null;
}

/** A yearly ceiling is prorated in the year the activity started (days of activity / days of the year). */
export function proratedCeiling(ceiling: number, year: number, activityStart?: string | null) {
  if (!activityStart || !activityStart.startsWith(String(year))) return ceiling;
  const daysInYear = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86400000;
  const days = (Date.UTC(year + 1, 0, 1) - parse(activityStart).getTime()) / 86400000 + 0.5;
  return Math.round((ceiling * Math.min(daysInYear, Math.max(0, Math.round(days)))) / daysInYear);
}

/** URSSAF asks for amounts in whole euros. */
export const toEuros = (cents: number) => Math.round(cents / 100);
