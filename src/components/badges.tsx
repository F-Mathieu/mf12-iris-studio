import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { Badge, cx, type Tone } from './ui';
import { act } from '../lib/act';
import { SESSION_STATUS, updateSession, type SessionStatus } from '../services/sessions';
import { APPT_STATUS, updateRegistration, type ApptStatus } from '../services/registrations';
import { ORDER_STATUS, PAYMENT_STATUS, type OrderStatus } from '../services/orders';
import { SUPPLIER_ORDER_STATUS, TASK_STATUS, type TaskStatus } from '../services/production';
import { paymentStatus } from '../lib/pricing';
import { flagSettingsSnapshot, subscribeFlagSettings } from '../services/flags';
import { customApptOf, type FlagSettings, type StatusGroup } from '../lib/flags';

/** Settings → Clients : couleurs des statuts, seuils d’absence (rafraîchi à l’enregistrement). */
export const useFlagSettings = () => useSyncExternalStore(subscribeFlagSettings, flagSettingsSnapshot);

/** Colours chosen in Settings for one family of statuses ({key: hex}). */
const useColors = (g: StatusGroup) => { const o = useFlagSettings().status[g] ?? {}; return Object.fromEntries(Object.entries(o).filter(([, v]) => v.color).map(([k, v]) => [k, v.color!])); };

export const ST: Record<SessionStatus, Tone> = { preparation: 'blue', active: 'gold', terminee: 'green', archivee: 'neutral' };
export const SessionBadge = ({ s }: { s: SessionStatus }) => <Badge tone={ST[s]} color={useColors('session')[s]}>{SESSION_STATUS[s]}</Badge>;

export const AT: Record<ApptStatus, Tone> = { a_venir: 'neutral', present: 'blue', en_cours: 'gold', termine: 'green', absent: 'red', annule: 'red' };
/** Appointment status (custom one when chosen and still matching its base status). */
export const ApptBadge = ({ s, custom }: { s: ApptStatus; custom?: string | null }) => {
  const f = useFlagSettings(); const c = customApptOf(f, s, custom); const colors = useColors('appt');
  return c ? <Badge color={c.color}>{c.name}</Badge> : <Badge tone={AT[s]} color={colors[s]}>{APPT_STATUS[s]}</Badge>;
};

export const OT: Record<OrderStatus, Tone> = { brouillon: 'amber', validee: 'green', annulee: 'red' };
export const OrderBadge = ({ s }: { s: OrderStatus }) => <Badge tone={OT[s]} color={useColors('order')[s]}>{ORDER_STATUS[s]}</Badge>;

export const PT: Record<keyof typeof PAYMENT_STATUS, Tone> = { paye: 'green', partiel: 'amber', a_payer: 'red' };
export function PayBadge({ total, paid }: { total: number; paid: number }) {
  const s = paymentStatus(total, paid);
  return <Badge tone={PT[s]} color={useColors('payment')[s]}>{PAYMENT_STATUS[s]}</Badge>;
}
export const TT: Record<TaskStatus, Tone> = { a_realiser: 'neutral', en_cours: 'gold', montage_termine: 'blue', attente_validation: 'red', fichier_pret: 'violet', impression_a_commander: 'amber', commande_fournisseur: 'blue', recu: 'green', livre: 'green' };
export const TaskBadge = ({ s }: { s: TaskStatus }) => <Badge tone={TT[s]} color={useColors('task')[s]}>{TASK_STATUS[s]}</Badge>;
export const SOT: Record<keyof typeof SUPPLIER_ORDER_STATUS, Tone> = { brouillon: 'amber', commandee: 'blue', recue: 'green', annulee: 'red' };
export const SupplierOrderBadge = ({ s }: { s: keyof typeof SUPPLIER_ORDER_STATUS }) => <Badge tone={SOT[s]} color={useColors('supplier')[s]}>{SUPPLIER_ORDER_STATUS[s]}</Badge>;

/**
 * Clickable status badge: a click opens the list of statuses and changes it on the spot (any page).
 * The menu is rendered in a portal so it is never cut by a table or a card.
 */
export function StatusPicker<S extends string>({ value, labels, tones, colors, onChange, disabled }: {
  value: S; labels: Record<S, string>; tones: Record<S, Tone>; colors?: Partial<Record<S, string>>; onChange: (s: S) => void | Promise<unknown>; disabled?: boolean;
}) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!pos) return;
    const close = () => setPos(null);
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('scroll', close, true); window.addEventListener('resize', close); window.addEventListener('keydown', k);
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); window.removeEventListener('keydown', k); };
  }, [pos]);
  if (disabled) return <Badge tone={tones[value]} color={colors?.[value]}>{labels[value]}</Badge>;
  return (
    <>
      <button type="button" title="Changer le statut" className="rounded-full transition hover:ring-2 hover:ring-gold-500/40"
        onClick={(e) => { e.stopPropagation(); e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); setPos(pos ? null : { x: r.left, y: r.bottom + 4 }); }}>
        <Badge tone={tones[value]} color={colors?.[value]}>{labels[value]} <ChevronDown className="size-3 opacity-60" /></Badge>
      </button>
      {pos && createPortal(
        <div className="fixed inset-0 z-[70]" onMouseDown={(e) => { e.stopPropagation(); setPos(null); }} onClick={(e) => e.stopPropagation()}>
          <div className="fixed min-w-[170px] rounded-xl border border-ink-600 bg-ink-850 p-1 shadow-2xl animate-pop"
            style={{ left: Math.min(pos.x, window.innerWidth - 190), top: Math.min(pos.y, window.innerHeight - 40 * Object.keys(labels).length) }} onMouseDown={(e) => e.stopPropagation()}>
            {(Object.keys(labels) as S[]).map((s) => (
              <button key={s} type="button" className={cx('flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-[13px] hover:bg-ink-700', s === value && 'bg-ink-800')}
                onClick={async (e) => { e.stopPropagation(); setPos(null); if (s !== value) await onChange(s); }}>
                <Badge tone={tones[s]} color={colors?.[s]}>{labels[s]}</Badge>{s === value && <Check className="size-3.5 text-gold-300" />}
              </button>
            ))}
          </div>
        </div>, document.body)}
    </>
  );
}

/** Appointment status of a registration, editable in place. */
export function ApptStatusPicker({ id, s, custom, onChanged }: { id: string; s: ApptStatus; custom?: string | null; onChanged?: () => void }) {
  const f = useFlagSettings(); const colors = useColors('appt');
  const cur = customApptOf(f, s, custom);
  const labels: Record<string, string> = { ...APPT_STATUS }, tones: Record<string, Tone> = { ...AT }, cols: Record<string, string> = { ...colors };
  for (const c of f.customAppt) { labels[`c:${c.id}`] = c.name; tones[`c:${c.id}`] = 'neutral'; cols[`c:${c.id}`] = c.color; }
  return <StatusPicker value={cur ? `c:${cur.id}` : s} labels={labels} tones={tones} colors={cols} onChange={(v) => {
    const c = v.startsWith('c:') ? f.customAppt.find((x) => `c:${x.id}` === v) : null;
    return act(() => updateRegistration(id, c ? { appt_status: c.base, appt_custom: c.id } : { appt_status: v as ApptStatus, appt_custom: null }).then(() => onChanged?.()), `Statut : ${labels[v]}`);
  }} />;
}
/** Options of an appointment-status <select>: built-in statuses then custom ones (value « c:id »). */
export function apptOptions(f: FlagSettings) {
  return [...(Object.keys(APPT_STATUS) as ApptStatus[]).map((k) => ({ value: k, label: APPT_STATUS[k] })), ...f.customAppt.map((c) => ({ value: `c:${c.id}`, label: `${c.name} (comme « ${APPT_STATUS[c.base]} »)` }))];
}
/** « c:id » or a built-in status → fields of the registration. */
export const apptFromOption = (f: FlagSettings, v: string): { appt_status: ApptStatus; appt_custom: string | null } => {
  const c = v.startsWith('c:') ? f.customAppt.find((x) => `c:${x.id}` === v) : null;
  return c ? { appt_status: c.base, appt_custom: c.id } : { appt_status: v as ApptStatus, appt_custom: null };
};

/** Status of a session, editable in place. */
export const SessionStatusPicker = ({ id, s, onChanged }: { id: string; s: SessionStatus; onChanged?: () => void }) =>
  <StatusPicker value={s} labels={SESSION_STATUS} tones={ST} colors={useColors('session')} onChange={(v) => act(() => updateSession(id, { status: v }).then(() => onChanged?.()), `Séance : ${SESSION_STATUS[v]}`)} />;
