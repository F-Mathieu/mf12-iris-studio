import { Select, cx } from './ui';
import { FULL_FLOW, TASK_STATUS, orderStep, setOrderStep, type TaskStatus } from '../services/production';
import { act } from '../lib/act';

/** Étape de postproduction d’une commande (la moins avancée), modifiable : s’applique à toutes ses tâches. */
export function OrderStepSelect({ orderId, statuses, onChanged, className }: { orderId: string; statuses: string | null | undefined; onChanged: () => void; className?: string }) {
  const cur = orderStep(statuses);
  if (!cur) return null;
  const all = FULL_FLOW.filter((k) => (statuses ?? '').split(',').includes(k));
  return (
    <span onClick={(e) => e.stopPropagation()} title={all.length > 1 ? `Étapes en cours : ${all.map((k) => TASK_STATUS[k]).join(' · ')}` : 'Étape de postproduction (toutes les tâches de la commande)'}>
      <Select className={cx('h-8 w-[200px] text-[12px]', all.length > 1 && 'italic', className)} value={cur}
        onChange={(e) => { const s = e.target.value as TaskStatus; act(() => setOrderStep(orderId, s).then(onChanged), `Commande passée à « ${TASK_STATUS[s]} »`); }}>
        {FULL_FLOW.map((k) => <option key={k} value={k}>{TASK_STATUS[k]}{all.length > 1 && k === cur ? ' (+ autres)' : ''}</option>)}
      </Select>
    </span>
  );
}
