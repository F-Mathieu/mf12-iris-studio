import { batch, insertStmt, nowIso, one, run, sel, uid } from './base';
import { addDays } from '../lib/weddingTexts';
import { applyTodoTemplate, saveTodo, type TodoLink } from './todos';

/**
 * Enchaînements automatiques: an event (wedding signed, order validated / fully paid, session finished) creates tasks
 * or applies a ready-made list. Nothing is sent by itself: the tasks land in « À faire ». Each rule runs once per wedding /
 * order / session (automation_runs), even if the event happens again.
 */
export type AutoTrigger = 'wedding_signed' | 'order_validated' | 'order_paid' | 'session_done';
export const AUTO_TRIGGERS: Record<AutoTrigger, string> = {
  wedding_signed: 'Mariage signé', order_validated: 'Commande validée (hors mariage)', order_paid: 'Commande soldée', session_done: 'Séance terminée',
};
export type AutoAction = 'task' | 'template';
/** Reference of the date: the day of the event, or the date of the wedding / session. */
export type AutoRef = 'event' | 'date';
export interface Automation {
  id: string; name: string; trigger: AutoTrigger; action: AutoAction; template_id: string | null; task_title: string | null;
  offset_days: number; ref: AutoRef; label_id: string | null; priority: number; active: number; sort: number; template_name?: string | null; runs?: number;
}
export const AUTO_PLACEHOLDERS = '{client}, {commande}, {seance}, {date}';

export const listAutomations = () => sel<Automation>(`SELECT a.*, t.name template_name, (SELECT count(*) FROM automation_runs r WHERE r.automation_id=a.id) runs
  FROM automations a LEFT JOIN todo_templates t ON t.id=a.template_id ORDER BY a.sort, a.name COLLATE NOCASE`);

export async function saveAutomation(a: Partial<Automation> & { name: string; trigger: AutoTrigger; action: AutoAction }): Promise<string> {
  const name = a.name.trim();
  if (!name) throw new Error('Nom de l’enchaînement obligatoire.');
  if (!(a.trigger in AUTO_TRIGGERS)) throw new Error('Déclencheur inconnu.');
  if (a.action === 'template' && !a.template_id) throw new Error('Choisissez la liste toute prête.');
  if (a.action === 'task' && !a.task_title?.trim()) throw new Error('Écrivez la tâche à créer.');
  const row = {
    name, trigger: a.trigger, action: a.action, template_id: a.action === 'template' ? a.template_id ?? null : null, task_title: a.action === 'task' ? a.task_title!.trim() : null,
    offset_days: Math.round(Number(a.offset_days) || 0), ref: a.ref === 'date' ? 'date' : 'event', label_id: a.label_id || null,
    priority: Math.max(0, Math.min(3, Number(a.priority) || 0)), active: a.active === 0 ? 0 : 1,
  };
  if (a.id) {
    await run(`UPDATE automations SET ${Object.keys(row).map((k) => `${k}=?`).join(',')} WHERE id=?`, [...Object.values(row), a.id]);
    return a.id;
  }
  const id = uid();
  const n = await one<{ n: number }>('SELECT COALESCE(max(sort),0)+1 n FROM automations');
  await batch([insertStmt('automations', { id, ...row, sort: n?.n ?? 0, created_at: nowIso() })]);
  return id;
}
export const setAutomationActive = (id: string, active: boolean) => run('UPDATE automations SET active=? WHERE id=?', [active ? 1 : 0, id]);
export const deleteAutomation = (id: string) => run('DELETE FROM automations WHERE id=?', [id]);

interface Ctx { link: TodoLink; entityId: string; date: string | null; vars: Record<string, string> }

/** What the event is about: link of the tasks, date of the wedding / session, words for the task titles. */
async function context(trigger: AutoTrigger, id: string): Promise<Ctx | null> {
  const fmt = (d: string | null) => (d ? d.split('-').reverse().join('/') : '');
  if (trigger === 'wedding_signed') {
    const w = await one<{ partner1: string; partner2: string | null; date: string | null }>('SELECT partner1, partner2, date FROM weddings WHERE id=?', [id]);
    if (!w) return null;
    const couple = [w.partner1, w.partner2].filter(Boolean).join(' & ');
    return { link: { weddingId: id }, entityId: id, date: w.date, vars: { client: couple, commande: '', seance: `Mariage ${couple}`, date: fmt(w.date) } };
  }
  if (trigger === 'session_done') {
    const s = await one<{ name: string; date: string | null }>('SELECT name, date FROM sessions WHERE id=?', [id]);
    if (!s) return null;
    return { link: { sessionId: id }, entityId: id, date: s.date, vars: { client: '', commande: '', seance: s.name, date: fmt(s.date) } };
  }
  const o = await one<{ number: string; family: string; contact: string | null; session: string; sdate: string | null; wedding: string | null }>(
    `SELECT o.number, f.name family, f.contact_first_name contact, s.name session, s.date sdate, (SELECT w.id FROM weddings w WHERE w.order_id=o.id) wedding
     FROM orders o JOIN families f ON f.id=o.family_id JOIN sessions s ON s.id=o.session_id WHERE o.id=?`, [id]);
  if (!o) return null;
  return { link: { orderId: id }, entityId: id, date: o.sdate, vars: { client: [o.contact, o.family].filter(Boolean).join(' '), commande: o.number, seance: o.session, date: fmt(o.sdate), wedding: o.wedding ?? '' } };
}

const fill = (t: string, vars: Record<string, string>) => t.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)).replace(/\s+—\s*$|\(\s*\)/g, '').replace(/\s{2,}/g, ' ').trim();

let listener: ((n: number) => void) | null = null;
/** The app shows a message when tasks were created automatically. */
export const onAutomationTasks = (f: ((n: number) => void) | null) => { listener = f; };

/**
 * Runs the active rules of an event, once per rule and wedding / order / session. Returns the number of tasks created.
 * Never throws: an automation must not block the signature, the validation or the payment.
 */
export async function runAutomations(trigger: AutoTrigger, entityId: string, eventDay = nowIso().slice(0, 10)): Promise<number> {
  try {
    const rules = await sel<Automation>('SELECT * FROM automations WHERE trigger=? AND active=1 ORDER BY sort', [trigger]);
    if (!rules.length) return 0;
    const ctx = await context(trigger, entityId);
    if (!ctx) return 0;
    if (trigger === 'order_validated' && ctx.vars.wedding) return 0; // a wedding is followed by « Mariage signé »
    let n = 0;
    for (const r of rules) {
      if (await one('SELECT 1 x FROM automation_runs WHERE automation_id=? AND entity_id=?', [r.id, entityId])) continue;
      const ref = r.ref === 'date' ? ctx.date : eventDay;
      if (r.action === 'template' && r.template_id) n += await applyTodoTemplate(r.template_id, ref, ctx.link);
      else if (r.action === 'task' && r.task_title) {
        const label = r.label_id && (await one('SELECT 1 x FROM todo_labels WHERE id=?', [r.label_id])) ? r.label_id : null;
        await saveTodo({ title: fill(r.task_title, ctx.vars), due_date: ref ? addDays(ref, r.offset_days) : null, priority: r.priority, label_id: label,
          family_id: ctx.link.familyId, order_id: ctx.link.orderId, wedding_id: ctx.link.weddingId, session_id: ctx.link.sessionId });
        n++;
      }
      await run('INSERT OR IGNORE INTO automation_runs (automation_id, entity_id, run_at) VALUES (?,?,?)', [r.id, entityId, nowIso()]);
    }
    if (n) listener?.(n);
    return n;
  } catch (e) {
    console.error('automations', e);
    return 0;
  }
}
