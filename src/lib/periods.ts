/** Quick periods of the dashboard figures (calendar month / quarter / year). */
export type Period = 'mois' | 'trimestre' | 'annee' | 'annee1' | 'tout' | 'perso';
export const PERIODS: { id: Period; label: string }[] = [{ id: 'mois', label: 'Ce mois' }, { id: 'trimestre', label: 'Trimestre' }, { id: 'annee', label: 'Cette année' }, { id: 'annee1', label: 'Année dernière' }, { id: 'tout', label: 'Tout' }, { id: 'perso', label: 'Dates…' }];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function periodRange(p: Period, now = new Date()): { from: string; to: string } {
  const y = now.getFullYear(), m = now.getMonth();
  if (p === 'mois') return { from: iso(new Date(y, m, 1)), to: iso(new Date(y, m + 1, 0)) };
  if (p === 'trimestre') { const q0 = Math.floor(m / 3) * 3; return { from: iso(new Date(y, q0, 1)), to: iso(new Date(y, q0 + 3, 0)) }; }
  if (p === 'annee') return { from: `${y}-01-01`, to: `${y}-12-31` };
  if (p === 'annee1') return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
  return { from: '', to: '' };
}

