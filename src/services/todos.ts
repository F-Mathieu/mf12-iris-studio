import { batch, insertStmt, nowIso, one, run, sel, uid, updateStmt } from './base';
import type { Stmt } from '../lib/db/types';
import { addDays } from '../lib/weddingTexts';

/** Free task of the « À faire » list (optional due date, priority, label, client / order / wedding / session, repeat, steps). */
export interface Todo {
  id: string; title: string; notes: string | null; due_date: string | null; priority: number; label_id: string | null; family_id: string | null;
  order_id: string | null; wedding_id: string | null; session_id: string | null; repeat: TodoRepeat | null; prev_id: string | null; steps: string | null;
  done_at: string | null; created_at: string; updated_at: string;
  family?: string | null; label?: string | null; label_color?: string | null; order_number?: string | null; wedding?: string | null; session?: string | null;
}
export type TodoInput = {
  id?: string; title: string; notes?: string | null; due_date?: string | null; priority?: number; label_id?: string | null; family_id?: string | null;
  order_id?: string | null; wedding_id?: string | null; session_id?: string | null; repeat?: TodoRepeat | null; steps?: TodoStep[] | null;
};
export interface TodoStep { title: string; done: boolean }
export type TodoRepeat = 'weekly' | 'monthly' | 'quarterly' | 'yearly';
export const TODO_REPEAT: Record<TodoRepeat, string> = { weekly: 'Chaque semaine', monthly: 'Chaque mois', quarterly: 'Chaque trimestre', yearly: 'Chaque année' };

export function parseSteps(json: string | null | undefined): TodoStep[] {
  if (!json) return [];
  try { return (JSON.parse(json) as TodoStep[]).filter((x) => x && String(x.title ?? '').trim()).map((x) => ({ title: String(x.title).trim(), done: !!x.done })); } catch { return []; }
}
const stepsJson = (steps: TodoStep[] | null | undefined) => {
  const v = (steps ?? []).filter((x) => x.title.trim()).map((x) => ({ title: x.title.trim(), done: !!x.done }));
  return v.length ? JSON.stringify(v) : null;
};

/** Next date of a repeated task (end of month kept: 31/01 + 1 month → 28/02). */
export function nextRepeatDate(from: string, repeat: TodoRepeat): string {
  if (repeat === 'weekly') return addDays(from, 7);
  const months = repeat === 'monthly' ? 1 : repeat === 'quarterly' ? 3 : 12;
  const [y, m, d] = from.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}

/** Priority levels: 0 none … 3 high. */
export const TODO_PRIORITIES: { value: number; label: string; color: string }[] = [
  { value: 3, label: 'Haute', color: '#ef4444' }, { value: 2, label: 'Moyenne', color: '#f59e0b' }, { value: 1, label: 'Basse', color: '#3b82f6' }, { value: 0, label: 'Aucune', color: '#94a3b8' },
];
export const priorityOf = (p: number) => TODO_PRIORITIES.find((x) => x.value === p) ?? TODO_PRIORITIES[3];

/** Coloured labels of the tasks (Postproduction, Administration…), editable. */
export interface TodoLabel { id: string; name: string; color: string; sort: number; open?: number }
export const listTodoLabels = () => sel<TodoLabel>('SELECT l.*, (SELECT count(*) FROM todos t WHERE t.label_id=l.id AND t.done_at IS NULL) open FROM todo_labels l ORDER BY l.sort, l.name COLLATE NOCASE');
export async function saveTodoLabel(l: { id?: string; name: string; color: string }): Promise<string> {
  const name = l.name.trim();
  if (!name) throw new Error('Nom du libellé obligatoire.');
  if (l.id) { await run('UPDATE todo_labels SET name=?, color=? WHERE id=?', [name, l.color, l.id]); return l.id; }
  const id = uid();
  const n = await one<{ n: number }>('SELECT COALESCE(max(sort),0)+1 n FROM todo_labels');
  await batch([insertStmt('todo_labels', { id, name, color: l.color, sort: n?.n ?? 0 })]);
  return id;
}
/** Deleting a label keeps its tasks (without label). */
export const deleteTodoLabel = (id: string) => batch([{ sql: 'UPDATE todos SET label_id=NULL WHERE label_id=?', params: [id] }, { sql: 'DELETE FROM todo_labels WHERE id=?', params: [id] }]);

const today = () => nowIso().slice(0, 10);

const SELECT = `SELECT t.*, f.name family, l.name label, l.color label_color, o.number order_number, s.name session,
  CASE WHEN w.id IS NULL THEN NULL ELSE w.partner1 || COALESCE(' & ' || w.partner2, '') END wedding
  FROM todos t LEFT JOIN families f ON f.id=t.family_id LEFT JOIN todo_labels l ON l.id=t.label_id LEFT JOIN orders o ON o.id=t.order_id
  LEFT JOIN weddings w ON w.id=t.wedding_id LEFT JOIN sessions s ON s.id=t.session_id`;

/** What a task can be attached to (the client, an order, a wedding, a session). */
export type TodoLink = { familyId?: string; orderId?: string; weddingId?: string; sessionId?: string };

/** Open tasks: high priority first, then by due date (without date last), then oldest first. Done: most recent first.
 * With a link: the tasks of that client (including those of its orders / weddings), order, wedding or session. */
export async function listTodos(show: 'open' | 'done' | 'all' = 'open', link: TodoLink = {}): Promise<Todo[]> {
  const w: string[] = [], p: string[] = [];
  if (show !== 'all') w.push(show === 'open' ? 't.done_at IS NULL' : 't.done_at IS NOT NULL');
  if (link.familyId) { w.push('t.family_id=?'); p.push(link.familyId); }
  if (link.orderId) { w.push('t.order_id=?'); p.push(link.orderId); }
  if (link.weddingId) { w.push('t.wedding_id=?'); p.push(link.weddingId); }
  if (link.sessionId) { w.push('t.session_id=?'); p.push(link.sessionId); }
  return sel<Todo>(`${SELECT} ${w.length ? `WHERE ${w.join(' AND ')}` : ''}
    ORDER BY t.done_at IS NOT NULL, ${show === 'done' ? 't.done_at DESC' : 't.priority DESC, t.due_date IS NULL, t.due_date, t.created_at'} LIMIT 500`, p);
}
export const getTodo = (id: string) => one<Todo>(`${SELECT} WHERE t.id=?`, [id]);

/** Client of an order / a wedding (so that its tasks also show on the client file). */
async function familyOf(t: TodoInput): Promise<string | null> {
  if (t.family_id) return t.family_id;
  if (t.order_id) return (await one<{ f: string }>('SELECT family_id f FROM orders WHERE id=?', [t.order_id]))?.f ?? null;
  if (t.wedding_id) return (await one<{ f: string | null }>('SELECT o.family_id f FROM weddings w LEFT JOIN orders o ON o.id=w.order_id WHERE w.id=?', [t.wedding_id]))?.f ?? null;
  return null;
}

export async function saveTodo(t: TodoInput): Promise<string> {
  const title = t.title.trim();
  if (!title) throw new Error('Écrivez la tâche.');
  const row = {
    title, notes: t.notes?.trim() || null, due_date: t.due_date || null, priority: Math.max(0, Math.min(3, Math.round(Number(t.priority) || 0))), label_id: t.label_id || null,
    family_id: await familyOf(t), order_id: t.order_id || null, wedding_id: t.wedding_id || null, session_id: t.session_id || null,
    repeat: t.repeat && t.repeat in TODO_REPEAT ? t.repeat : null, steps: t.steps === undefined ? undefined : stepsJson(t.steps), updated_at: nowIso(),
  };
  if (t.id) { await batch([updateStmt('todos', t.id, row)]); return t.id; }
  const id = uid();
  await batch([insertStmt('todos', { id, ...row, created_at: row.updated_at })]);
  return id;
}

/**
 * Done / not done. A repeated task, once done, creates the next one (date + week / month / quarter / year from its due date,
 * or from today without date; steps unticked). Un-done: the next one is removed if it is still to do.
 * Returns the id of the next task created, if any.
 */
export async function setTodoDone(id: string, done: boolean): Promise<string | null> {
  const t = await one<Todo>('SELECT * FROM todos WHERE id=?', [id]);
  if (!t) return null;
  const now = nowIso();
  if (!done) {
    await batch([{ sql: 'UPDATE todos SET done_at=NULL, updated_at=? WHERE id=?', params: [now, id] }, { sql: 'DELETE FROM todos WHERE prev_id=? AND done_at IS NULL', params: [id] }]);
    return null;
  }
  const stmts: Stmt[] = [{ sql: 'UPDATE todos SET done_at=?, updated_at=? WHERE id=?', params: [now, now, id] }];
  let next: string | null = null;
  if (t.repeat && !(await one('SELECT 1 x FROM todos WHERE prev_id=?', [id]))) {
    next = uid();
    stmts.push(insertStmt('todos', {
      id: next, title: t.title, notes: t.notes, due_date: nextRepeatDate(t.due_date ?? today(), t.repeat), priority: t.priority, label_id: t.label_id, family_id: t.family_id,
      order_id: t.order_id, wedding_id: t.wedding_id, session_id: t.session_id, repeat: t.repeat, prev_id: id,
      steps: stepsJson(parseSteps(t.steps).map((x) => ({ ...x, done: false }))), created_at: now, updated_at: now,
    }));
  }
  await batch(stmts);
  return next;
}

/** Ticks / unticks a step of a task. */
export async function setStepDone(id: string, index: number, done: boolean) {
  const t = await one<{ steps: string | null }>('SELECT steps FROM todos WHERE id=?', [id]);
  const steps = parseSteps(t?.steps);
  if (!steps[index]) return;
  steps[index].done = done;
  await run('UPDATE todos SET steps=?, updated_at=? WHERE id=?', [stepsJson(steps), nowIso(), id]);
}

export const deleteTodo = (id: string) => run('DELETE FROM todos WHERE id=?', [id]);
/** Removes the tasks done for more than `days` days (all done tasks with 0). */
export const clearDoneTodos = (days = 0) => (days
  ? run('DELETE FROM todos WHERE done_at IS NOT NULL AND done_at < ?', [addDays(today(), -days)])
  : run('DELETE FROM todos WHERE done_at IS NOT NULL'));

/* ------------------------------------------------------------ ready-made lists */
export interface TodoTemplateItem { title: string; offset: number; label_id?: string | null; priority?: number; steps?: string[] }
export type TodoTemplateKind = 'mariage' | 'seance' | 'libre';
export interface TodoTemplate { id: string; name: string; kind: TodoTemplateKind; items: TodoTemplateItem[]; sort: number }
export const TEMPLATE_KIND: Record<TodoTemplateKind, string> = { mariage: 'Mariage (jour J)', seance: 'Séance (date de la séance)', libre: 'Libre (date choisie)' };

export async function listTodoTemplates(): Promise<TodoTemplate[]> {
  const rows = await sel<{ id: string; name: string; kind: TodoTemplateKind; items: string; sort: number }>('SELECT * FROM todo_templates ORDER BY sort, name COLLATE NOCASE');
  return rows.map((r) => ({ ...r, items: parseItems(r.items) }));
}
function parseItems(json: string): TodoTemplateItem[] {
  try {
    return (JSON.parse(json) as TodoTemplateItem[]).filter((x) => x && String(x.title ?? '').trim())
      .map((x) => ({ title: String(x.title).trim(), offset: Math.round(Number(x.offset) || 0), label_id: x.label_id || null, priority: Math.max(0, Math.min(3, Number(x.priority) || 0)),
        steps: (x.steps ?? []).map((s) => String(s).trim()).filter(Boolean) }));
  } catch { return []; }
}
export async function saveTodoTemplate(t: { id?: string; name: string; kind: TodoTemplateKind; items: TodoTemplateItem[] }): Promise<string> {
  const name = t.name.trim();
  if (!name) throw new Error('Nom de la liste obligatoire.');
  const items = JSON.stringify(parseItems(JSON.stringify(t.items)));
  if (t.id) { await run('UPDATE todo_templates SET name=?, kind=?, items=? WHERE id=?', [name, t.kind, items, t.id]); return t.id; }
  const id = uid();
  const n = await one<{ n: number }>('SELECT COALESCE(max(sort),0)+1 n FROM todo_templates');
  await batch([insertStmt('todo_templates', { id, name, kind: t.kind, items, sort: n?.n ?? 0, created_at: nowIso() })]);
  return id;
}
export const deleteTodoTemplate = (id: string) => run('DELETE FROM todo_templates WHERE id=?', [id]);

/** « J-30 », « Jour J », « J+7 ». */
export const offsetLabel = (n: number) => (n === 0 ? 'Jour J' : n < 0 ? `J-${-n}` : `J+${n}`);

/** Creates the tasks of a ready-made list: due date = reference date + offset (no date without reference), attached to the link. */
export async function applyTodoTemplate(templateId: string, refDate: string | null, link: TodoLink = {}): Promise<number> {
  const tpl = (await listTodoTemplates()).find((x) => x.id === templateId);
  if (!tpl) throw new Error('Liste introuvable.');
  const labels = new Set((await sel<{ id: string }>('SELECT id FROM todo_labels')).map((x) => x.id));
  const family = await familyOf({ title: '', family_id: link.familyId, order_id: link.orderId, wedding_id: link.weddingId });
  const now = nowIso();
  await batch(tpl.items.map((it) => insertStmt('todos', {
    id: uid(), title: it.title, due_date: refDate ? addDays(refDate, it.offset) : null, priority: it.priority ?? 0, label_id: it.label_id && labels.has(it.label_id) ? it.label_id : null,
    family_id: family, order_id: link.orderId ?? null, wedding_id: link.weddingId ?? null, session_id: link.sessionId ?? null,
    steps: stepsJson((it.steps ?? []).map((title) => ({ title, done: false }))), created_at: now, updated_at: now,
  })));
  return tpl.items.length;
}

/** Open tasks count and those late or due today (menu, dashboard). */
export async function todoCounts(day = today()) {
  const r = await one<{ open: number; due: number }>(`SELECT count(*) open, COALESCE(sum(CASE WHEN due_date IS NOT NULL AND due_date <= ? THEN 1 ELSE 0 END),0) due FROM todos WHERE done_at IS NULL`, [day]);
  return { open: r?.open ?? 0, due: r?.due ?? 0 };
}

/** Section of an open task: late, today, within 7 days, later, without date. */
export type TodoBucket = 'retard' | 'aujourdhui' | 'semaine' | 'plus_tard' | 'sans_date';
export const TODO_BUCKETS: Record<TodoBucket, string> = { retard: 'En retard', aujourdhui: 'Aujourd’hui', semaine: 'Cette semaine', plus_tard: 'Plus tard', sans_date: 'Sans date' };
export function todoBucket(t: Pick<Todo, 'due_date'>, day = today()): TodoBucket {
  if (!t.due_date) return 'sans_date';
  if (t.due_date < day) return 'retard';
  if (t.due_date === day) return 'aujourdhui';
  return t.due_date <= addDays(day, 7) ? 'semaine' : 'plus_tard';
}
