import { batch, insertStmt, nowIso, one, run, sel, uid, updateStmt } from './base';
import { addDays } from '../lib/weddingTexts';

/** Free task of the « À faire » list (optional due date, priority, linked client). */
export interface Todo {
  id: string; title: string; notes: string | null; due_date: string | null; priority: number; label_id: string | null; family_id: string | null;
  done_at: string | null; created_at: string; updated_at: string; family?: string | null; label?: string | null; label_color?: string | null;
}
export type TodoInput = { id?: string; title: string; notes?: string | null; due_date?: string | null; priority?: number; label_id?: string | null; family_id?: string | null };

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

/** Open tasks: urgent first, then by due date (without date last), then oldest first. Done: most recent first. */
export async function listTodos(show: 'open' | 'done' = 'open', familyId?: string): Promise<Todo[]> {
  const where = [show === 'open' ? 't.done_at IS NULL' : 't.done_at IS NOT NULL', familyId ? 't.family_id=?' : ''].filter(Boolean).join(' AND ');
  return sel<Todo>(`SELECT t.*, f.name family, l.name label, l.color label_color FROM todos t LEFT JOIN families f ON f.id=t.family_id LEFT JOIN todo_labels l ON l.id=t.label_id WHERE ${where}
    ORDER BY ${show === 'open' ? 't.priority DESC, t.due_date IS NULL, t.due_date, t.created_at' : 't.done_at DESC'} LIMIT 500`, familyId ? [familyId] : []);
}

export async function saveTodo(t: TodoInput): Promise<string> {
  const title = t.title.trim();
  if (!title) throw new Error('Écrivez la tâche.');
  const row = { title, notes: t.notes?.trim() || null, due_date: t.due_date || null, priority: Math.max(0, Math.min(3, Math.round(Number(t.priority) || 0))), label_id: t.label_id || null, family_id: t.family_id || null, updated_at: nowIso() };
  if (t.id) { await batch([updateStmt('todos', t.id, row)]); return t.id; }
  const id = uid();
  await batch([insertStmt('todos', { id, ...row, created_at: row.updated_at })]);
  return id;
}

export const setTodoDone = (id: string, done: boolean) => run('UPDATE todos SET done_at=?, updated_at=? WHERE id=?', [done ? nowIso() : null, nowIso(), id]);
export const deleteTodo = (id: string) => run('DELETE FROM todos WHERE id=?', [id]);
/** Removes the tasks done for more than `days` days (all done tasks with 0). */
export const clearDoneTodos = (days = 0) => (days
  ? run('DELETE FROM todos WHERE done_at IS NOT NULL AND done_at < ?', [addDays(today(), -days)])
  : run('DELETE FROM todos WHERE done_at IS NOT NULL'));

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
