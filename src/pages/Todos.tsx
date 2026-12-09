import { useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ClipboardList, ListTodo, Zap, Plus, SlidersHorizontal, Tag, Trash2 } from 'lucide-react';
import { Badge, Button, Card, Empty, IconButton, Input, Loading, Modal, PageHeader, Segmented, Tabs, cx, useAsync, useConfirm } from '../components/ui';
import { ColorInput } from '../components/ClientFlagsSettings';
import { AutomationsDialog } from '../components/Automations';
import { ApplyTemplateDialog, FamilyPick, resolveFamily, resolveFamilyName, LabelSelect, PrioritySelect, TemplatesDialog, TodoDialog, TodoRow } from '../components/TodoList';
import {
  clearDoneTodos, deleteTodoLabel, getTodo, listTodoLabels, listTodos, saveTodo, saveTodoLabel, todoBucket, todoCounts,
  TODO_BUCKETS, TODO_PRIORITIES, type Todo, type TodoBucket, type TodoInput, type TodoLabel,
} from '../services/todos';
import { TAG_COLORS } from '../lib/flags';
import { todayIso } from '../lib/ids';
import { act } from '../lib/act';

type GroupBy = 'date' | 'priority' | 'label';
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
  // ?t=<id> (⌘K search, links): opens that task
  const [params, setParams] = useSearchParams();
  const openId = params.get('t');
  useEffect(() => { if (openId) void getTodo(openId).then((t) => { if (t) setEdit(t); setParams({}, { replace: true }); }); }, [openId, setParams]);
  const today = todayIso();
  const reload = () => { void list.reload(); };
  const rows = (list.data ?? []).filter((t) => !labelFilter || (labelFilter === 'none' ? !t.label_id : t.label_id === labelFilter));
  const clear = async () => { if (await confirm({ title: 'Effacer les tâches terminées ?', text: 'Elles disparaissent de la liste.', confirm: 'Effacer', danger: true })) act(() => clearDoneTodos(), 'Tâches terminées effacées').then(reload); };
  const sections: { key: string; title: string; color?: string; items: Todo[] }[] =
    group === 'priority' ? TODO_PRIORITIES.map((p) => ({ key: `p${p.value}`, title: p.value ? `Priorité ${p.label.toLowerCase()}` : 'Sans priorité', color: p.value ? p.color : undefined, items: rows.filter((t) => t.priority === p.value) }))
    : group === 'label' ? [...(labels.data ?? []).map((l) => ({ key: l.id, title: l.name, color: l.color, items: rows.filter((t) => t.label_id === l.id) })), { key: 'none', title: 'Sans libellé', items: rows.filter((t) => !t.label_id) }]
    : (Object.keys(TODO_BUCKETS) as TodoBucket[]).map((b) => ({ key: b, title: TODO_BUCKETS[b], color: b === 'retard' ? '#fcd34d' : undefined, items: rows.filter((t) => todoBucket(t, today) === b).sort((x, y) => (x.due_date ?? '').localeCompare(y.due_date ?? '') || y.priority - x.priority) }));
  const rowProps = { today, onChanged: reload, onEdit: setEdit };
  const [details, setDetails] = useState<{ init: TodoInput; name: string | null } | null>(null);
  const [templates, setTemplates] = useState<'manage' | 'apply' | null>(null);
  const [autos, setAutos] = useState(false);
  return (
    <>
      <PageHeader title="À faire" subtitle="Vos tâches : celles en retard, du jour et du lendemain apparaissent aussi sur le tableau de bord."
        actions={<>
          <Button variant="outline" icon={<ClipboardList className="size-4" />} onClick={() => setTemplates('apply')}>Appliquer une liste</Button>
          <Button variant="ghost" icon={<Zap className="size-4" />} onClick={() => setAutos(true)}>Enchaînements</Button>
          <Button variant="ghost" onClick={() => setTemplates('manage')}>Listes toutes prêtes</Button>
        </>} />
      <QuickAdd labels={labels.data ?? []} defaultLabel={labelFilter && labelFilter !== 'none' ? labelFilter : null} onAdded={reload} onDetails={setDetails} />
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
      {edit && <TodoDialog todo={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {details && <TodoDialog init={details.init} familyName={details.name} onClose={() => setDetails(null)} onSaved={() => { setDetails(null); reload(); }} />}
      {templates === 'manage' && <TemplatesDialog onClose={() => setTemplates(null)} />}
      {autos && <AutomationsDialog onClose={() => setAutos(false)} />}
      {templates === 'apply' && <ApplyTemplateDialog onClose={() => setTemplates(null)} onDone={() => { setTemplates(null); reload(); }} />}
      {manage && <LabelsDialog onClose={() => { setManage(false); reload(); }} />}
    </>
  );
}

function Chip({ active, color, onClick, children }: { active: boolean; color?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick}
      className={cx('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12.5px] transition', active ? 'border-gold-400 bg-gold-400/10 text-mist-100' : 'border-ink-600 text-mist-300 hover:border-ink-500')}>
      {color && <span className="size-2 rounded-full" style={{ background: color }} />}{children}
    </button>
  );
}

/** One line to add a task: title (Entrée), optional date, priority, label and client; « options » opens the full form (repeat, sub-tasks). */
function QuickAdd({ labels, defaultLabel, onAdded, onDetails }: { labels: TodoLabel[]; defaultLabel: string | null; onAdded: () => void; onDetails: (d: { init: TodoInput; name: string | null }) => void }) {
  const empty: TodoInput = { title: '', due_date: null, priority: 0, label_id: null, family_id: null };
  const [t, setT] = useState<TodoInput>(empty);
  const [family, setFamily] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [k, setK] = useState(0); // remounts the client field after adding
  const label = t.label_id != null ? t.label_id : defaultLabel;
  const reset = () => { setT({ ...empty, label_id: t.label_id }); setFamily(null); setTyped(''); setK((x) => x + 1); };
  const add = () => { if (t.title.trim()) act(async () => saveTodo({ ...t, label_id: label, family_id: await resolveFamily(t.family_id, typed) }), 'Tâche ajoutée').then((r) => { if (r !== undefined) { reset(); onAdded(); } }); };
  return (
    <Card className="mb-5 flex flex-wrap items-center gap-2 px-4 py-3">
      <Plus className="size-4 text-mist-400" />
      <Input className="min-w-[260px] flex-1" placeholder="Nouvelle tâche… (ex. Commander les boules de Noël)" value={t.title}
        onChange={(e) => setT({ ...t, title: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
      <Input type="date" className="w-40" title="Échéance (facultatif)" value={t.due_date ?? ''} onChange={(e) => setT({ ...t, due_date: e.target.value || null })} />
      <PrioritySelect className="w-40" value={t.priority ?? 0} onChange={(v) => setT({ ...t, priority: v })} />
      <LabelSelect className="w-40" value={label ?? null} labels={labels} onChange={(v) => setT({ ...t, label_id: v ?? '' })} />
      <FamilyPick key={k} value={t.family_id ?? null} name={family} onTyped={setTyped} onChange={(id, name) => { setT({ ...t, family_id: id }); setFamily(name); }} />
      <IconButton title="Plus d’options : répétition, sous-tâches, notes" onClick={() => act(async () => { const f = await resolveFamilyName(t.family_id, typed); onDetails({ init: { ...t, label_id: label, family_id: f?.id ?? null }, name: f?.name ?? family }); }).then((r) => { if (r !== undefined) reset(); })}><SlidersHorizontal className="size-4" /></IconButton>
      <Button variant="gold" onClick={add} disabled={!t.title.trim()}>Ajouter</Button>
    </Card>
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

