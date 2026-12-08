import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, ListTodo, Pencil, Plus, Star, Trash2, User, X } from 'lucide-react';
import { Badge, Button, Card, Empty, Field, IconButton, Input, Loading, Modal, PageHeader, Tabs, Textarea, cx, useAsync, useConfirm, useDebounced } from '../components/ui';
import { clearDoneTodos, deleteTodo, listTodos, saveTodo, setTodoDone, todoBucket, todoCounts, TODO_BUCKETS, type Todo, type TodoBucket, type TodoInput } from '../services/todos';
import { searchFamilies } from '../services/families';
import { fmtDate } from '../lib/format';
import { todayIso } from '../lib/ids';
import { act } from '../lib/act';

const dueLabel = (d: string, today: string) => {
  const diff = Math.round((Date.parse(d) - Date.parse(today)) / 864e5);
  return diff === 0 ? 'aujourd’hui' : diff === 1 ? 'demain' : diff === -1 ? 'hier' : fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short' });
};

/** « À faire » list: free tasks with optional due date, priority and client; late / today ones also on the dashboard. */
export default function Todos() {
  const [tab, setTab] = useState<'open' | 'done'>('open');
  const list = useAsync(() => listTodos(tab), [tab]);
  const counts = useAsync(() => todoCounts(), [list.data]);
  const confirm = useConfirm();
  const [edit, setEdit] = useState<Todo | null>(null);
  const today = todayIso();
  const reload = () => { void list.reload(); };
  const rows = list.data ?? [];
  const toggle = (t: Todo) => act(() => setTodoDone(t.id, !t.done_at), t.done_at ? 'Tâche remise à faire' : 'Tâche terminée').then(reload);
  const remove = async (t: Todo) => { if (await confirm({ title: 'Supprimer la tâche ?', text: t.title, confirm: 'Supprimer', danger: true })) act(() => deleteTodo(t.id), 'Tâche supprimée').then(reload); };
  const clear = async () => { if (await confirm({ title: 'Effacer les tâches terminées ?', text: 'Elles disparaissent de la liste.', confirm: 'Effacer', danger: true })) act(() => clearDoneTodos(), 'Tâches terminées effacées').then(reload); };
  const buckets = (Object.keys(TODO_BUCKETS) as TodoBucket[]).map((b) => ({ b, items: rows.filter((t) => todoBucket(t, today) === b) })).filter((x) => x.items.length);
  return (
    <>
      <PageHeader title="À faire" subtitle="Vos tâches : celles en retard, du jour et du lendemain apparaissent aussi sur le tableau de bord." />
      <QuickAdd onAdded={reload} />
      <div className="mb-4 flex items-center justify-between gap-3">
        <Tabs value={tab} onChange={(v) => setTab(v as typeof tab)} tabs={[{ id: 'open', label: 'À faire', count: counts.data?.open }, { id: 'done', label: 'Terminées' }]} />
        {tab === 'done' && !!rows.length && <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={clear}>Effacer les terminées</Button>}
      </div>
      {!list.data ? <Loading /> : !rows.length ? (
        <Card><Empty icon={<ListTodo className="size-5" />} title={tab === 'open' ? 'Rien à faire' : 'Aucune tâche terminée'} text={tab === 'open' ? 'Ajoutez une tâche ci-dessus (Entrée pour valider).' : undefined} /></Card>
      ) : tab === 'done' ? (
        <Card className="divide-y divide-ink-700/60">{rows.map((t) => <TodoRow key={t.id} t={t} today={today} onToggle={toggle} onEdit={setEdit} onRemove={remove} />)}</Card>
      ) : (
        <div className="space-y-4">
          {buckets.map(({ b, items }) => (
            <div key={b}>
              <div className={cx('mb-1.5 text-[11.5px] font-medium tracking-wider uppercase', b === 'retard' ? 'text-amber-300' : 'text-mist-400')}>{TODO_BUCKETS[b]} · {items.length}</div>
              <Card className="divide-y divide-ink-700/60">{items.map((t) => <TodoRow key={t.id} t={t} today={today} onToggle={toggle} onEdit={setEdit} onRemove={remove} />)}</Card>
            </div>
          ))}
        </div>
      )}
      {edit && <TodoDialog todo={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </>
  );
}

function TodoRow({ t, today, onToggle, onEdit, onRemove }: { t: Todo; today: string; onToggle: (t: Todo) => void; onEdit: (t: Todo) => void; onRemove: (t: Todo) => void }) {
  const nav = useNavigate();
  const late = !t.done_at && !!t.due_date && t.due_date < today;
  return (
    <div className="group flex items-start gap-3 px-4 py-2.5">
      <button type="button" title={t.done_at ? 'Remettre à faire' : 'Terminer'} onClick={() => onToggle(t)}
        className={cx('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border', t.done_at ? 'border-green-500 bg-green-500/20 text-green-400' : 'border-ink-500 hover:border-gold-400')}>
        {t.done_at && <Check className="size-3.5" />}
      </button>
      <div className="min-w-0 flex-1 cursor-pointer" onDoubleClick={() => onEdit(t)}>
        <div className={cx('text-[13.5px]', t.done_at && 'text-mist-500 line-through')}>
          {!!t.priority && <Star className="mr-1 inline size-3.5 -translate-y-px fill-gold-400 text-gold-400" />}{t.title}
        </div>
        {t.notes && <div className="mt-0.5 whitespace-pre-line text-[12px] text-mist-400">{t.notes}</div>}
        <div className="mt-1 flex flex-wrap items-center gap-2 empty:hidden">
          {t.due_date && <Badge tone={late ? 'amber' : t.due_date === today && !t.done_at ? 'blue' : 'neutral'}>{dueLabel(t.due_date, today)}</Badge>}
          {t.family && t.family_id && <button type="button" onClick={() => nav(`/clients?f=${t.family_id}`)} className="inline-flex items-center gap-1 text-[12px] text-mist-300 hover:text-gold-200"><User className="size-3" />{t.family}</button>}
          {t.done_at && <span className="text-[11.5px] text-mist-500">terminée le {fmtDate(t.done_at)}</span>}
        </div>
      </div>
      <div className="flex shrink-0 gap-1 opacity-0 transition group-hover:opacity-100">
        <IconButton title="Modifier" onClick={() => onEdit(t)}><Pencil className="size-4" /></IconButton>
        <IconButton title="Supprimer" onClick={() => onRemove(t)}><Trash2 className="size-4" /></IconButton>
      </div>
    </div>
  );
}

/** One line to add a task: title (Entrée), optional date, priority and client. */
function QuickAdd({ onAdded }: { onAdded: () => void }) {
  const empty: TodoInput = { title: '', due_date: null, priority: 0, family_id: null };
  const [t, setT] = useState<TodoInput>(empty);
  const [family, setFamily] = useState<string | null>(null);
  const add = () => { if (t.title.trim()) act(() => saveTodo(t), 'Tâche ajoutée').then(() => { setT(empty); setFamily(null); onAdded(); }); };
  return (
    <Card className="mb-5 flex flex-wrap items-center gap-2 px-4 py-3">
      <Plus className="size-4 text-mist-400" />
      <Input className="min-w-[260px] flex-1" placeholder="Nouvelle tâche… (ex. Commander les boules de Noël)" value={t.title}
        onChange={(e) => setT({ ...t, title: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
      <Input type="date" className="w-40" title="Échéance (facultatif)" value={t.due_date ?? ''} onChange={(e) => setT({ ...t, due_date: e.target.value || null })} />
      <button type="button" title="Prioritaire" onClick={() => setT({ ...t, priority: t.priority ? 0 : 1 })}
        className={cx('rounded-lg border p-2', t.priority ? 'border-gold-400 text-gold-300' : 'border-ink-600 text-mist-400 hover:border-ink-500')}>
        <Star className={cx('size-4', !!t.priority && 'fill-gold-400')} /></button>
      <FamilyPick value={t.family_id ?? null} name={family} onChange={(id, name) => { setT({ ...t, family_id: id }); setFamily(name); }} />
      <Button variant="gold" onClick={add} disabled={!t.title.trim()}>Ajouter</Button>
    </Card>
  );
}

function TodoDialog({ todo, onClose, onSaved }: { todo: Todo; onClose: () => void; onSaved: () => void }) {
  const [t, setT] = useState<TodoInput>({ id: todo.id, title: todo.title, notes: todo.notes, due_date: todo.due_date, priority: todo.priority, family_id: todo.family_id });
  const [family, setFamily] = useState(todo.family ?? null);
  return (
    <Modal open onClose={onClose} title="Modifier la tâche"
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="gold" onClick={() => act(() => saveTodo(t), 'Tâche enregistrée').then(onSaved)}>Enregistrer</Button></>}>
      <div className="space-y-4">
        <Field label="Tâche"><Input autoFocus value={t.title} onChange={(e) => setT({ ...t, title: e.target.value })} /></Field>
        <Field label="Notes"><Textarea rows={3} value={t.notes ?? ''} onChange={(e) => setT({ ...t, notes: e.target.value })} /></Field>
        <div className="flex flex-wrap items-end gap-4">
          <Field label="Échéance"><Input type="date" className="w-44" value={t.due_date ?? ''} onChange={(e) => setT({ ...t, due_date: e.target.value || null })} /></Field>
          <Field label="Client"><FamilyPick value={t.family_id ?? null} name={family} onChange={(id, name) => { setT({ ...t, family_id: id }); setFamily(name); }} /></Field>
          <label className="mb-2 flex items-center gap-2 text-[13px]"><input type="checkbox" checked={!!t.priority} onChange={(e) => setT({ ...t, priority: e.target.checked ? 1 : 0 })} /> Prioritaire</label>
        </div>
      </div>
    </Modal>
  );
}

/** Optional client of a task: search by name, phone, e-mail. */
function FamilyPick({ value, name, onChange }: { value: string | null; name: string | null; onChange: (id: string | null, name: string | null) => void }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const found = useAsync(async () => (dq.trim().length >= 2 ? searchFamilies(dq, 8) : []), [dq]);
  if (value) return (
    <span className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-ink-600 px-2.5 text-[13px]"><User className="size-3.5 text-mist-400" />{name ?? 'Client'}
      <button type="button" title="Retirer le client" className="text-mist-500 hover:text-red-300" onClick={() => onChange(null, null)}><X className="size-3.5" /></button></span>
  );
  return (
    <div className="relative">
      <Input className="w-48" placeholder="Client (facultatif)" value={q} onChange={(e) => setQ(e.target.value)} />
      {!!found.data?.length && (
        <div className="absolute z-20 mt-1 w-64 overflow-hidden rounded-lg border border-ink-600 bg-ink-850 shadow-xl">
          {found.data.map((f) => (
            <button key={f.id} type="button" onClick={() => { onChange(f.id, f.name); setQ(''); }}
              className="block w-full px-3 py-1.5 text-left text-[13px] hover:bg-ink-700">{f.name}{f.contact_first_name ? <span className="text-mist-400"> · {f.contact_first_name}</span> : null}</button>
          ))}
        </div>
      )}
    </div>
  );
}
