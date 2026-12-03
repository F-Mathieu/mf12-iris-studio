import { Flag } from 'lucide-react';
import { Badge, useAsync, cx } from './ui';
import { useFlagSettings } from './badges';
import { familyFlags, type FamilyFlag } from '../services/flags';
import { levelLabel } from '../lib/flags';
import { fmtDate } from '../lib/format';

/** Flags of many families at once (reloaded when the thresholds / period change). `key` = anything that changes the list. */
export function useFamilyFlags(familyIds: string[] | undefined, key: unknown = '') {
  const s = useFlagSettings();
  const ids = familyIds ? [...new Set(familyIds)].sort() : undefined;
  return useAsync(() => familyFlags(ids), [ids?.join(','), s, key]);
}

/** « Absent sans prévenir » badge (colour of the level reached) + the client's labels. Admin only, never in client mode. */
export function FamilyFlags({ flag, className, compact }: { flag: FamilyFlag | undefined; className?: string; compact?: boolean }) {
  if (!flag || (!flag.level && !flag.tags.length)) return null;
  const n = flag.absences.length;
  const detail = flag.absences.map((a) => `• ${a.session}${a.date ? ` — ${fmtDate(a.date)}` : ''}${a.mailAt ? ` (e-mail envoyé le ${fmtDate(a.mailAt)})` : ''}`).join('\n');
  return (
    <span className={cx('inline-flex flex-wrap items-center gap-1 align-middle', className)}>
      {flag.level && <Badge color={flag.level.color} title={`Absent sans prévenir :\n${detail}`}><Flag className="size-3" fill="currentColor" />{compact ? n : levelLabel(flag.level, n)}</Badge>}
      {flag.tags.map((t) => <Badge key={t.id} color={t.color}>{t.name}</Badge>)}
    </span>
  );
}
