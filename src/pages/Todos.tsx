import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Flag, ListTodo, Pencil, Plus, Tag, Trash2, User, X } from 'lucide-react';
import { Badge, Button, Card, Empty, Field, IconButton, Input, Loading, Modal, PageHeader, Segmented, Select, Tabs, Textarea, cx, useAsync, useConfirm, useDebounced } from '../components/ui';
import { ColorInput } from '../components/ClientFlagsSettings';
import {
  clearDoneTodos, deleteTodo, deleteTodoLabel, listTodoLabels, listTodos, priorityOf, saveTodo, saveTodoLabel, setTodoDone, todoBucket, todoCounts,
  TODO_BUCKETS, TODO_PRIORITIES, type Todo, type TodoBucket, type TodoInput, type TodoLabel,
} from '../services/todos';
import { searchFamilies } from '../services/families';
import { TAG_COLORS } from '../lib/flags';
import { fmtDate } from '../lib/format';
import { todayIso } from '../lib/ids';
import { act } from '../lib/act';

type GroupBy = 'date' | 'priority' | 'label';
const dueLabel = (d: string, today: string) => {
  const diff = Math.round((Date.parse(d) - Date.parse(today)) / 864e5);
  return diff === 0 ? 'aujourd’hui' : diff === 1 ? 'demain' : diff === -1 ? 'hier' : fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short' });
};
const readGroup = (): GroupBy => { try { return (localStorage.getItem('todo_group') as GroupBy) || 'date'; } catch { return 'date'; } };

/** « À faire » list: free tasks with due date, priority (Haute → Basse), coloured label and client; late / today ones also on the dashboard. */
export default function Todos() {
  const [tab, setTab] = useState<'open' | 'done'>('open');
  const [group, setGroupState] = useState<GroupBy>(readGroup);
  const setGroup = (g: GroupBy) => { setGroupState(g); try { localStorage.setItem('todo_group', g); } catch { /* ignore */ } };
  const [labelFilter, setLabelFilter] = useState<string | null>(null);
  const [manage, setManage] = useState(false);
  const list = useAsync(() => listTodos(tab), [tab]);
  const labels = useAsync(() => listTodoLabels(), [list.data, manage]);
  const counts = useAsync(() => todoCounts(), [list.data]);
  const confirm = useConfirm();
  const [edit, setEdit] = useState<Todo | null>(null);
  const today = todayIso();
  const reload = () => { void list.reload(); };
  const rows = (list.data ?? []).filter((t) => !labelFilter || (labelFilter === 'none' ? !t.label_id : t.label_id === labelFilter));
  const toggle = (t: Todo) => act(() => setTodoDone(t.id, !t.done_at), t.done_at ? 'Tâche remise à faire' : 'Tâche terminée').then(reload);
  const remove = async (t: Todo) => { if (await confirm({ title: 'Supprimer la tâche ?', text: t.title, confirm: 'Supprimer', danger: true })) act(() => deleteTodo(t.id), 'Tâche supprimée').then(reload); };
  const clear = async () => { if (await confirm({ title: 'Effacer les tâches terminées ?', text: 'Elles disparaissent de la liste.', confirm: 'Effacer', danger: true })) act(() => clearDoneTodos(), 'Tâches terminées effacées').then(reload); };
  const sections: { key: string; title: string; color?: string; items: Todo[] }[] =
    group === 'priority' ? TODO_PRIORITIES.map((p) => ({ key: `p${p.value}`, title: p.value ? `Priorité ${p.label.toLowerCase()}` : 'Sans priorité', color: p.value ? p.color : undefined, items: rows.filter((t) => t.priority === p.value) }))
    : group === 'label' ? [...(labels.data ?? []).map((l) => ({ key: l.id, title: l.name, color: l.color, items: rows.filter((t) => t.label_id === l.id) })), { key: 'none', title: 'Sans libellé', items: rows.filter((t) => !t.label_id) }]
    : (Object.keys(TODO_BUCKETS) as TodoBucket[]).map((b) => ({ key: b, title: TODO_BUCKETS[b], color: b === 'retard' ? '#fcd34d' : undefined, items: rows.filter((t) => todoBucket(t, today) === b) }));
  const rowProps = { today, onToggle: toggle, onEdit: setEdit, onRemove: remove };
  return (
    <>
      <PageHeader title="À faire" subtitle="Vos tâches : celles en retard, du jour et du lendemain apparaissent aussi sur le tableau de bord." />
      <QuickAdd labels={labels.data ?? []} defaultLabel={labelFilter && labelFilter !== 'none' ? labelFilter : null} onAdded={reload} />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Tabs value={tab} onChange={(v) => setTab(v as typeof tab)} tabs={[{ id: 'open', label: 'À faire', count: counts.data?.open }, { id: 'done', label: 'Terminées' }]} />
        <div className="flex items-center gap-2">
          {tab === 'open' && <><span className="text-[12px] text-mist-400">Grouper par</span>
            <Segmented value={group} onChange={setGroup} options={[{ id: 'date', label: 'Échéance' }, { id: 'priority', label: 'Priorité' }, { id: 'label', label: 'Libellé' }]} /></>}
          {tab === 'done' && !!rows.length && <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={clear}>Effacer les terminées</Button>}
        </div>
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        <Chip active={!labelFilter} onClick={() => setLabelFilter(null)}>Tous</Chip>
        {labels.data?.map((l) => (
          <Chip key={l.id} active={labelFilter === l.id} color={l.color} onClick={() => setLabelFilter(labelFilter === l.id ? null : l.id)}>{l.name}{l.open ? <span className="opacity-70"> {l.open}</span> : null}</Chip>
        ))}
        <Chip active={labelFilter === 'none'} onClick={() => setLabelFilter(labelFilter === 'none' ? null : 'none')}>Sans libellé</Chip>
        <Button size="sm" variant="ghost" icon={<Tag className="size-3.5" />} onClick={() => setManage(true)}>Gérer les libellés</Button>
      </div>
      {!list.data ? <Loading /> : !rows.length ? (
        <Card><Empty icon={<ListTodo className="size-5" />} title={tab === 'open' ? 'Rien à faire' : 'Aucune tâche terminée'} text={tab === 'open' ? 'Ajoutez une tâche ci-dessus (Entrée pour valider).' : undefined} /></Card>
      ) : tab === 'done' ? (
        <Card className="divide-y divide-ink-700/60">{rows.map((t) => <TodoRow key={t.id} t={t} {...rowProps} />)}</Card>
      ) : (
        <div className="space-y-4">
          {sections.filter((x) => x.items.length).map((x) => (
            <div key={x.key}>
              <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-medium tracking-wider text-mist-400 uppercase" style={x.color ? { color: x.color } : undefined}>
                {group !== 'date' && x.color && <span className="size-2 rounded-full" style={{ background: x.color }} />}{x.title} · {x.items.length}</div>
              <Card className="divide-y divide-ink-700/60">{x.items.map((t) => <TodoRow key={t.id} t={t} {...rowProps} />)}</Card>
            </div>
          ))}
        </div>
      )}
      {edit && <TodoDialog todo={edit} labels={labels.data ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {manage && <LabelsDialog onClose={() => { setManage(false); reload(); }} />}
    </>
  );
}

function Chip({ active, color, onClick, children }: { active: boolean; color?: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick}
      className={cx('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12.5px] transition', active ? 'border-gold-400 bg-gold-400/10 text-mist-100' : 'border-ink-600 text-mist-300 hover:border-ink-500')}>
      {color && <span className="size-2 rounded-full" style={{ background: color }} />}{children}
    </button>
  );
}

function PriorityFlag({ p }: { p: number }) {
  if (!p) return null;
  const x = priorityOf(p);
  return <span title={`Priorité ${x.label.toLowerCase()}`} className="inline-flex"><Flag className="size-3.5" style={{ color: x.color }} fill={x.color} /></span>;
}

function TodoRow({ t, today, onToggle, onEdit, onRemove }: { t: Todo; today: string; onToggle: (t: Todo) => void; onEdit: (t: Todo) => void; onRemove: (t: Todo) => void }) {
  const nav = useNavigate();
  const late = !t.done_at && !!t.due_date && t.due_date < today;
  return (
    <div className="group flex items-start gap-3 px-4 py-2.5" style={t.label_color ? { boxShadow: `inset 3px 0 0 ${t.label_color}` } : undefined}>
      <button type="button" title={t.done_at ? 'Remettre à faire' : 'Terminer'} onClick={() => onToggle(t)}
        className={cx('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border', t.done_at ? 'border-green-500 bg-green-500/20 text-green-400' : 'border-ink-500 hover:border-gold-400')}
        style={!t.done_at && t.priority ? { borderColor: priorityOf(t.priority).color } : undefined}>
        {t.done_at && <Check className="size-3.5" />}
      </button>
      <div className="min-w-0 flex-1 cursor-pointer" onDoubleClick={() => onEdit(t)}>
        <div className={cx('flex items-center gap-1.5 text-[13.5px]', t.done_at && 'text-mist-500 line-through')}><PriorityFlag p={t.priority} />{t.title}</div>
        {t.notes && <div className="mt-0.5 whitespace-pre-line text-[12px] text-mist-400">{t.notes}</div>}
        <div className="mt-1 flex flex-wrap items-center gap-2 empty:hidden">
          {t.label && <Badge color={t.label_color}>{t.label}</Badge>}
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

const PrioritySelect = ({ value, onChange, className }: { value: number; onChange: (v: number) => void; className?: string }) => (
  <Select className={className} title="Priorité" value={value} onChange={(e) => onChange(Number(e.target.value))} style={value ? { color: priorityOf(value).color } : undefined}>
    {TODO_PRIORITIES.map((p) => <option key={p.value} value={p.value}>{p.value ? `Priorité ${p.label.toLowerCase()}` : 'Sans priorité'}</option>)}
  </Select>
);
const LabelSelect = ({ value, labels, onChange, className }: { value: string | null; labels: TodoLabel[]; onChange: (v: string | null) => void; className?: string }) => (
  <Select className={className} title="Libellé" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} style={value ? { color: labels.find((l) => l.id === value)?.color } : undefined}>
    <option value="">Sans libellé</option>{labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
  </Select>
);

/** One line to add a task: title (Entrée), optional date, priority, label and client. */
function QuickAdd({ labels, defaultLabel, onAdded }: { labels: TodoLabel[]; defaultLabel: string | null; onAdded: () => void }) {
  const empty: TodoInput = { title: '', due_date: null, priority: 0, label_id: null, family_id: null };
  const [t, setT] = useState<TodoInput>(empty);
  const [family, setFamily] = useState<string | null>(null);
  const label = t.label_id != null ? t.label_id : defaultLabel;
  const add = () => { if (t.title.trim()) act(() => saveTodo({ ...t, label_id: label }), 'Tâche ajoutée').then(() => { setT({ ...empty, label_id: t.label_id }); setFamily(null); onAdded(); }); };
  return (
    <Card className="mb-5 flex flex-wrap items-center gap-2 px-4 py-3">
      <Plus className="size-4 text-mist-400" />
      <Input className="min-w-[260px] flex-1" placeholder="Nouvelle tâche… (ex. Commander les boules de Noël)" value={t.title}
        onChange={(e) => setT({ ...t, title: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
      <Input type="date" className="w-40" title="Échéance (facultatif)" value={t.due_date ?? ''} onChange={(e) => setT({ ...t, due_date: e.target.value || null })} />
      <PrioritySelect className="w-40" value={t.priority ?? 0} onChange={(v) => setT({ ...t, priority: v })} />
      <LabelSelect className="w-40" value={label ?? null} labels={labels} onChange={(v) => setT({ ...t, label_id: v ?? '' })} />
      <FamilyPick value={t.family_id ?? null} name={family} onChange={(id, name) => { setT({ ...t, family_id: id }); setFamily(name); }} />
      <Button variant="gold" onClick={add} disabled={!t.title.trim()}>Ajouter</Button>
    </Card>
  );
}

function TodoDialog({ todo, labels, onClose, onSaved }: { todo: Todo; labels: TodoLabel[]; onClose: () => void; onSaved: () => void }) {
  const [t, setT] = useState<TodoInput>({ id: todo.id, title: todo.title, notes: todo.notes, due_date: todo.due_date, priority: todo.priority, label_id: todo.label_id, family_id: todo.family_id });
  const [family, setFamily] = useState(todo.family ?? null);
  return (
    <Modal open onClose={onClose} title="Modifier la tâche"
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="gold" onClick={() => act(() => saveTodo(t), 'Tâche enregistrée').then(onSaved)}>Enregistrer</Button></>}>
      <div className="space-y-4">
        <Field label="Tâche"><Input autoFocus value={t.title} onChange={(e) => setT({ ...t, title: e.target.value })} /></Field>
        <Field label="Notes"><Textarea rows={3} value={t.notes ?? ''} onChange={(e) => setT({ ...t, notes: e.target.value })} /></Field>
        <div className="grid grid-cols-3 gap-4">
          <Field label="Échéance"><Input type="date" value={t.due_date ?? ''} onChange={(e) => setT({ ...t, due_date: e.target.value || null })} /></Field>
          <Field label="Priorité"><PrioritySelect value={t.priority ?? 0} onChange={(v) => setT({ ...t, priority: v })} /></Field>
          <Field label="Libellé"><LabelSelect value={t.label_id ?? null} labels={labels} onChange={(v) => setT({ ...t, label_id: v })} /></Field>
        </div>
        <Field label="Client"><FamilyPick value={t.family_id ?? null} name={family} onChange={(id, name) => { setT({ ...t, family_id: id }); setFamily(name); }} /></Field>
      </div>
    </Modal>
  );
}

/** Labels: name + colour, created / renamed / deleted (tasks are kept, without label). */
function LabelsDialog({ onClose }: { onClose: () => void }) {
  const labels = useAsync(() => listTodoLabels(), []);
  const confirm = useConfirm();
  const [n, setN] = useState({ name: '', color: TAG_COLORS[5] });
  const create = () => n.name.trim() && act(() => saveTodoLabel(n), 'Libellé créé').then(() => { setN({ name: '', color: TAG_COLORS[((labels.data?.length ?? 0) + 3) % TAG_COLORS.length] }); labels.reload(); });
  return (
    <Modal open onClose={onClose} title="Libellés des tâches" subtitle="Pour distinguer postproduction, administration, commandes…" footer={<Button onClick={onClose}>Fermer</Button>}>
      <div className="space-y-2 text-[13px]">
        {labels.data?.map((l) => (
          <div key={l.id} className="flex items-center gap-2">
            <ColorInput value={l.color} onChange={(c) => act(() => saveTodoLabel({ ...l, color: c })).then(labels.reload)} />
            <Input defaultValue={l.name} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== l.name && act(() => saveTodoLabel({ ...l, name: e.target.value }), 'Libellé renommé').then(labels.reload)} />
            <Badge color={l.color} className="shrink-0">{l.name}</Badge>
            <span className="w-16 shrink-0 text-right text-[11.5px] text-mist-400">{l.open} tâche(s)</span>
            <IconButton title="Supprimer ce libellé" onClick={async () => (await confirm({ title: `Supprimer le libellé « ${l.name} » ?`, text: l.open ? `Ses ${l.open} tâche(s) sont gardées, sans libellé.` : undefined, danger: true, confirm: 'Supprimer' })) && act(() => deleteTodoLabel(l.id), 'Libellé supprimé').then(labels.reload)}><Trash2 className="size-4" /></IconButton>
          </div>
        ))}
        <div className="flex items-center gap-2 pt-2">
          <ColorInput value={n.color} onChange={(c) => setN({ ...n, color: c })} />
          <Input placeholder="Nouveau libellé (ex. Mariages, Perso…)" value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') create(); }} />
          <Button icon={<Plus className="size-4" />} disabled={!n.name.trim()} onClick={create}>Créer</Button>
        </div>
        <div className="flex flex-wrap gap-1">{TAG_COLORS.map((c) => <button key={c} type="button" title="Couleur rapide" onClick={() => setN({ ...n, color: c })} className="size-5 rounded-full ring-offset-2 ring-offset-ink-900 hover:ring-2 hover:ring-mist-400" style={{ background: c }} />)}</div>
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
