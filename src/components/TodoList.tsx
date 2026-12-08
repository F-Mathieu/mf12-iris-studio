import { useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Camera, Check, ChevronDown, ClipboardList, Flag, Heart, ListChecks, Pencil, Plus, Repeat, ShoppingBag, Trash2, User, X } from 'lucide-react';
import { Badge, Button, Card, CardHeader, Field, IconButton, Input, Modal, Select, Textarea, cx, useAsync, useConfirm, useDebounced } from './ui';
import {
  applyTodoTemplate, deleteTodo, deleteTodoTemplate, listTodoLabels, listTodoTemplates, listTodos, offsetLabel, parseSteps, priorityOf, saveTodo, saveTodoTemplate,
  setStepDone, setTodoDone, TEMPLATE_KIND, TODO_PRIORITIES, TODO_REPEAT,
  type Todo, type TodoInput, type TodoLabel, type TodoLink, type TodoRepeat, type TodoStep, type TodoTemplate, type TodoTemplateItem, type TodoTemplateKind,
} from '../services/todos';
import { searchFamilies } from '../services/families';
import { fmtDate } from '../lib/format';
import { todayIso } from '../lib/ids';
import { act } from '../lib/act';

export const dueLabel = (d: string, today: string) => {
  const diff = Math.round((Date.parse(d) - Date.parse(today)) / 864e5);
  return diff === 0 ? 'aujourd’hui' : diff === 1 ? 'demain' : diff === -1 ? 'hier' : fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short' });
};

function PriorityFlag({ p }: { p: number }) {
  if (!p) return null;
  const x = priorityOf(p);
  return <span title={`Priorité ${x.label.toLowerCase()}`} className="inline-flex"><Flag className="size-3.5" style={{ color: x.color }} fill={x.color} /></span>;
}

/** Done / not done; a repeated task announces its next date. */
export const toggleTodo = (t: Todo) => act(async () => {
  const next = await setTodoDone(t.id, !t.done_at);
  return next;
}, t.done_at ? 'Tâche remise à faire' : t.repeat ? 'Tâche terminée — la prochaine est créée' : 'Tâche terminée');

/** One task: priority, label (coloured edge), due date, links (client, order, wedding, session), repeat, steps to tick. */
export function TodoRow({ t, today, onChanged, onEdit, hideLinks, hideFamily }: { t: Todo; today: string; onChanged: () => void; onEdit: (t: Todo) => void; hideLinks?: boolean; hideFamily?: boolean }) {
  const nav = useNavigate();
  const confirm = useConfirm();
  const steps = parseSteps(t.steps);
  const [open, setOpen] = useState(false);
  const late = !t.done_at && !!t.due_date && t.due_date < today;
  const doneSteps = steps.filter((x) => x.done).length;
  const remove = async () => { if (await confirm({ title: 'Supprimer la tâche ?', text: t.title, confirm: 'Supprimer', danger: true })) act(() => deleteTodo(t.id), 'Tâche supprimée').then(onChanged); };
  const link = (icon: ReactNode, label: string, to: string) => (
    <button type="button" onClick={() => nav(to)} className="inline-flex items-center gap-1 text-[12px] text-mist-300 hover:text-gold-200">{icon}{label}</button>
  );
  return (
    <div className="group px-4 py-2.5" style={t.label_color ? { boxShadow: `inset 3px 0 0 ${t.label_color}` } : undefined}>
      <div className="flex items-start gap-3">
        <button type="button" title={t.done_at ? 'Remettre à faire' : 'Terminer'} onClick={() => toggleTodo(t).then(onChanged)}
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
            {t.repeat && <span className="inline-flex items-center gap-1 text-[12px] text-mist-400" title="Tâche répétée"><Repeat className="size-3" />{TODO_REPEAT[t.repeat].toLowerCase()}</span>}
            {!!steps.length && (
              <button type="button" onClick={() => setOpen(!open)} className={cx('inline-flex items-center gap-1 text-[12px]', doneSteps === steps.length ? 'text-green-400' : 'text-mist-300 hover:text-mist-100')}>
                <ListChecks className="size-3.5" />{doneSteps}/{steps.length}<ChevronDown className={cx('size-3 transition', open && 'rotate-180')} /></button>
            )}
            {!hideLinks && <>
              {!hideFamily && t.family && t.family_id && link(<User className="size-3" />, t.family, `/clients?f=${t.family_id}`)}
              {t.order_number && t.order_id && link(<ShoppingBag className="size-3" />, t.order_number, `/commandes/${t.order_id}`)}
              {t.wedding && t.wedding_id && link(<Heart className="size-3" />, t.wedding, `/mariages/${t.wedding_id}`)}
              {t.session && t.session_id && link(<Camera className="size-3" />, t.session, `/seances/${t.session_id}`)}
            </>}
            {t.done_at && <span className="text-[11.5px] text-mist-500">terminée le {fmtDate(t.done_at)}</span>}
          </div>
        </div>
        <div className="flex shrink-0 gap-1 opacity-0 transition group-hover:opacity-100">
          <IconButton title="Modifier" onClick={() => onEdit(t)}><Pencil className="size-4" /></IconButton>
          <IconButton title="Supprimer" onClick={remove}><Trash2 className="size-4" /></IconButton>
        </div>
      </div>
      {open && !!steps.length && (
        <div className="mt-2 ml-8 space-y-1">
          {steps.map((s, k) => (
            <label key={k} className="flex cursor-pointer items-center gap-2 text-[12.5px]">
              <input type="checkbox" checked={s.done} onChange={(e) => act(() => setStepDone(t.id, k, e.target.checked)).then(onChanged)} />
              <span className={cx(s.done && 'text-mist-500 line-through')}>{s.title}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export const PrioritySelect = ({ value, onChange, className }: { value: number; onChange: (v: number) => void; className?: string }) => (
  <Select className={className} title="Priorité" value={value} onChange={(e) => onChange(Number(e.target.value))} style={value ? { color: priorityOf(value).color } : undefined}>
    {TODO_PRIORITIES.map((p) => <option key={p.value} value={p.value}>{p.value ? `Priorité ${p.label.toLowerCase()}` : 'Sans priorité'}</option>)}
  </Select>
);
export const LabelSelect = ({ value, labels, onChange, className }: { value: string | null; labels: TodoLabel[]; onChange: (v: string | null) => void; className?: string }) => (
  <Select className={className} title="Libellé" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} style={value ? { color: labels.find((l) => l.id === value)?.color } : undefined}>
    <option value="">Sans libellé</option>{labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
  </Select>
);
const RepeatSelect = ({ value, onChange }: { value: TodoRepeat | null; onChange: (v: TodoRepeat | null) => void }) => (
  <Select value={value ?? ''} onChange={(e) => onChange((e.target.value || null) as TodoRepeat | null)}>
    <option value="">Une seule fois</option>{(Object.keys(TODO_REPEAT) as TodoRepeat[]).map((r) => <option key={r} value={r}>{TODO_REPEAT[r]}</option>)}
  </Select>
);

/** Steps of a task (or of a ready-made list item): one line each, added / removed. */
function StepsEditor({ steps, onChange }: { steps: TodoStep[]; onChange: (s: TodoStep[]) => void }) {
  const [n, setN] = useState('');
  const add = () => { if (n.trim()) { onChange([...steps, { title: n.trim(), done: false }]); setN(''); } };
  return (
    <div className="space-y-1.5">
      {steps.map((s, k) => (
        <div key={k} className="flex items-center gap-2">
          <input type="checkbox" checked={s.done} onChange={(e) => onChange(steps.map((x, j) => (j === k ? { ...x, done: e.target.checked } : x)))} />
          <Input value={s.title} onChange={(e) => onChange(steps.map((x, j) => (j === k ? { ...x, title: e.target.value } : x)))} />
          <IconButton title="Retirer" onClick={() => onChange(steps.filter((_, j) => j !== k))}><X className="size-4" /></IconButton>
        </div>
      ))}
      <div className="flex items-center gap-2">
        <Input placeholder="Ajouter une sous-tâche (Entrée)" value={n} onChange={(e) => setN(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
        <Button size="sm" icon={<Plus className="size-3.5" />} disabled={!n.trim()} onClick={add}>Ajouter</Button>
      </div>
    </div>
  );
}

/** Create / edit a task (all its details). `init` = new task prefilled (e.g. linked to an order). */
export function TodoDialog({ todo, init, familyName, onClose, onSaved }: { todo?: Todo | null; init?: TodoInput; familyName?: string | null; onClose: () => void; onSaved: () => void }) {
  const labels = useAsync(() => listTodoLabels(), []);
  const [t, setT] = useState<TodoInput>(() => todo ? {
    id: todo.id, title: todo.title, notes: todo.notes, due_date: todo.due_date, priority: todo.priority, label_id: todo.label_id, family_id: todo.family_id,
    order_id: todo.order_id, wedding_id: todo.wedding_id, session_id: todo.session_id, repeat: todo.repeat, steps: parseSteps(todo.steps),
  } : { title: '', priority: 0, steps: [], ...init });
  const [family, setFamily] = useState<string | null>(todo?.family ?? familyName ?? null);
  const [typed, setTyped] = useState('');
  const links = todo ? [todo.order_number && `commande ${todo.order_number}`, todo.wedding && `mariage ${todo.wedding}`, todo.session && `séance ${todo.session}`].filter(Boolean) : [];
  return (
    <Modal open onClose={onClose} title={todo ? 'Modifier la tâche' : 'Nouvelle tâche'} size="lg"
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="gold" disabled={!t.title.trim()} onClick={() => act(async () => saveTodo({ ...t, family_id: await resolveFamily(t.family_id, typed) }), 'Tâche enregistrée').then((r) => { if (r !== undefined) onSaved(); })}>Enregistrer</Button></>}>
      <div className="space-y-4">
        <Field label="Tâche"><Input autoFocus value={t.title} onChange={(e) => setT({ ...t, title: e.target.value })} /></Field>
        <Field label="Notes"><Textarea rows={2} value={t.notes ?? ''} onChange={(e) => setT({ ...t, notes: e.target.value })} /></Field>
        <div className="grid grid-cols-4 gap-3">
          <Field label="Échéance"><Input type="date" value={t.due_date ?? ''} onChange={(e) => setT({ ...t, due_date: e.target.value || null })} /></Field>
          <Field label="Répéter"><RepeatSelect value={t.repeat ?? null} onChange={(v) => setT({ ...t, repeat: v })} /></Field>
          <Field label="Priorité"><PrioritySelect value={t.priority ?? 0} onChange={(v) => setT({ ...t, priority: v })} /></Field>
          <Field label="Libellé"><LabelSelect value={t.label_id ?? null} labels={labels.data ?? []} onChange={(v) => setT({ ...t, label_id: v })} /></Field>
        </div>
        {t.repeat && <div className="-mt-2 text-[12px] text-mist-400">Une fois terminée, la tâche revient {TODO_REPEAT[t.repeat].toLowerCase()} (à partir de son échéance, sinon de la date du jour).</div>}
        <Field label="Sous-tâches"><StepsEditor steps={t.steps ?? []} onChange={(s) => setT({ ...t, steps: s })} /></Field>
        <div className="flex flex-wrap items-end gap-4">
          {!t.order_id && !t.wedding_id && <Field label="Client"><FamilyPick value={t.family_id ?? null} name={family} onTyped={setTyped} onChange={(id, name) => { setT({ ...t, family_id: id }); setFamily(name); }} /></Field>}
          {!!links.length && <div className="pb-2 text-[12.5px] text-mist-400">Liée à : {links.join(' · ')}</div>}
        </div>
      </div>
    </Modal>
  );
}

/** Client typed but not picked in the list: the only match (or exact name) is taken, otherwise the user is asked to choose. */
export async function resolveFamily(familyId: string | null | undefined, typed: string): Promise<string | null> {
  return (await resolveFamilyName(familyId, typed))?.id ?? null;
}
export async function resolveFamilyName(familyId: string | null | undefined, typed: string): Promise<{ id: string; name: string | null } | null> {
  if (familyId || !typed.trim()) return familyId ? { id: familyId, name: null } : null;
  const found = await searchFamilies(typed, 20);
  const exact = found.filter((f) => f.name.trim().toLowerCase() === typed.trim().toLowerCase());
  if (found.length === 1) return { id: found[0].id, name: found[0].name };
  if (exact.length === 1) return { id: exact[0].id, name: exact[0].name };
  throw new Error(found.length ? `Plusieurs clients correspondent à « ${typed.trim()} » : choisissez-le dans la liste.` : `Aucun client « ${typed.trim()} » : vérifiez le nom ou créez la fiche dans Clients.`);
}

/**
 * Optional client of a task: search by name, phone, e-mail; click or Entrée picks it.
 * The list floats above the page (not cut by a window); `onTyped` reports text typed but not picked yet.
 */
export function FamilyPick({ value, name, onChange, onTyped }: { value: string | null; name: string | null; onChange: (id: string | null, name: string | null) => void; onTyped?: (q: string) => void }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const found = useAsync(async () => (dq.trim().length >= 2 ? searchFamilies(dq, 8) : []), [dq]);
  const [box, setBox] = useState<DOMRect | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const type = (v: string) => { setQ(v); onTyped?.(v); setBox(ref.current?.getBoundingClientRect() ?? null); };
  const pick = (id: string, n: string) => { onChange(id, n); setQ(''); onTyped?.(''); };
  if (value) return (
    <span className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-gold-500/40 bg-gold-500/10 px-2.5 text-[13px]"><User className="size-3.5 text-gold-300" />{name ?? 'Client'}
      <button type="button" title="Retirer le client" className="text-mist-500 hover:text-red-300" onClick={() => onChange(null, null)}><X className="size-3.5" /></button></span>
  );
  const list = q.trim().length >= 2 ? found.data ?? [] : [];
  return (
    <div className="relative">
      <Input ref={ref} className="w-48" placeholder="Client (facultatif)" value={q} onChange={(e) => type(e.target.value)} onFocus={() => setBox(ref.current?.getBoundingClientRect() ?? null)}
        onKeyDown={(e) => { if (e.key === 'Enter' && list.length) { e.preventDefault(); e.stopPropagation(); pick(list[0].id, list[0].name); } }} />
      {!!list.length && box && createPortal(
        <div className="fixed z-[80] w-64 overflow-hidden rounded-lg border border-ink-600 bg-ink-850 shadow-xl" style={{ top: box.bottom + 4, left: box.left }}>
          {list.map((f) => (
            <button key={f.id} type="button" onMouseDown={(e) => { e.preventDefault(); pick(f.id, f.name); }}
              className="block w-full px-3 py-1.5 text-left text-[13px] hover:bg-ink-700">{f.name}{f.contact_first_name ? <span className="text-mist-400"> · {f.contact_first_name}</span> : null}</button>
          ))}
        </div>, document.body)}
      {q.trim().length >= 2 && found.data && !found.data.length && <div className="absolute mt-1 text-[11.5px] text-amber-300">Aucun client trouvé</div>}
    </div>
  );
}

/** Applies a ready-made list: tasks dated from the reference date (jour J, date of the session or chosen date). */
export function ApplyTemplateDialog({ link, refDate, kind, onClose, onDone }: { link?: TodoLink; refDate?: string | null; kind?: TodoTemplateKind; onClose: () => void; onDone: () => void }) {
  const tpls = useAsync(() => listTodoTemplates(), []);
  const list = (tpls.data ?? []).sort((a, b) => Number(b.kind === kind) - Number(a.kind === kind));
  const [id, setId] = useState('');
  const sel = list.find((x) => x.id === (id || list[0]?.id));
  const [date, setDate] = useState(refDate ?? '');
  return (
    <Modal open onClose={onClose} title="Appliquer une liste toute prête" size="lg"
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button>
        <Button variant="gold" disabled={!sel} onClick={() => act(() => applyTodoTemplate(sel!.id, date || null, link), `${sel!.items.length} tâche(s) ajoutée(s)`).then(onDone)}>Créer les {sel?.items.length ?? ''} tâches</Button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Liste"><Select value={sel?.id ?? ''} onChange={(e) => setId(e.target.value)}>{list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
          <Field label={sel?.kind === 'mariage' ? 'Jour J' : sel?.kind === 'seance' ? 'Date de la séance' : 'Date de référence'} hint={!date ? 'Sans date : les tâches sont créées sans échéance.' : undefined}>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
        {sel && (
          <div className="max-h-[320px] space-y-1 overflow-y-auto rounded-lg bg-ink-800/60 p-3 text-[12.5px]">
            {sel.items.map((it, k) => (
              <div key={k} className="flex items-center gap-3">
                <span className="w-14 shrink-0 text-mist-400 tabular">{offsetLabel(it.offset)}</span>
                <span className="w-24 shrink-0 text-mist-300 tabular">{date ? fmtDate(addDaysIso(date, it.offset)) : '—'}</span>
                <span className="flex-1">{it.title}{it.steps?.length ? <span className="text-mist-500"> · {it.steps.length} sous-tâche(s)</span> : null}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
const addDaysIso = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Ready-made lists: name, kind (reference date) and steps (title, J-x / J+x, label, priority, sub-tasks). */
export function TemplatesDialog({ onClose }: { onClose: () => void }) {
  const tpls = useAsync(() => listTodoTemplates(), []);
  const labels = useAsync(() => listTodoLabels(), []);
  const confirm = useConfirm();
  const [edit, setEdit] = useState<(Omit<TodoTemplate, 'id' | 'sort'> & { id?: string }) | null>(null);
  if (edit) {
    const setItem = (k: number, v: Partial<TodoTemplateItem>) => setEdit({ ...edit, items: edit.items.map((x, j) => (j === k ? { ...x, ...v } : x)) });
    return (
      <Modal open onClose={() => setEdit(null)} size="xl" title={edit.id ? `Liste « ${edit.name} »` : 'Nouvelle liste'}
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Retour</Button><Button variant="gold" onClick={() => act(() => saveTodoTemplate(edit), 'Liste enregistrée').then(() => { setEdit(null); tpls.reload(); })}>Enregistrer</Button></>}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Nom"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Date de référence"><Select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value as TodoTemplateKind })}>
              {(Object.keys(TEMPLATE_KIND) as TodoTemplateKind[]).map((k) => <option key={k} value={k}>{TEMPLATE_KIND[k]}</option>)}</Select></Field>
          </div>
          <div className="space-y-2">
            <div className="grid grid-cols-[1fr_90px_150px_150px_1fr_32px] gap-2 text-[11.5px] text-mist-400"><span>Étape</span><span>Jours (−avant / +après)</span><span>Libellé</span><span>Priorité</span><span>Sous-tâches (séparées par ;)</span><span /></div>
            {edit.items.map((it, k) => (
              <div key={k} className="grid grid-cols-[1fr_90px_150px_150px_1fr_32px] items-center gap-2">
                <Input value={it.title} onChange={(e) => setItem(k, { title: e.target.value })} />
                <Input type="number" value={it.offset} onChange={(e) => setItem(k, { offset: Math.round(Number(e.target.value) || 0) })} title={offsetLabel(it.offset)} />
                <LabelSelect value={it.label_id ?? null} labels={labels.data ?? []} onChange={(v) => setItem(k, { label_id: v })} />
                <PrioritySelect value={it.priority ?? 0} onChange={(v) => setItem(k, { priority: v })} />
                <Input value={(it.steps ?? []).join(' ; ')} onChange={(e) => setItem(k, { steps: e.target.value.split(';').map((x) => x.trimStart()) })} placeholder="ex. Batteries ; Cartes" />
                <IconButton title="Retirer" onClick={() => setEdit({ ...edit, items: edit.items.filter((_, j) => j !== k) })}><Trash2 className="size-4" /></IconButton>
              </div>
            ))}
            <Button size="sm" variant="subtle" icon={<Plus className="size-3.5" />} onClick={() => setEdit({ ...edit, items: [...edit.items, { title: '', offset: 0, priority: 0 }] })}>Ajouter une étape</Button>
          </div>
        </div>
      </Modal>
    );
  }
  return (
    <Modal open onClose={onClose} title="Listes toutes prêtes" subtitle="Des étapes datées avant / après une date (jour J d’un mariage, date d’une séance…), créées en un clic."
      footer={<><Button icon={<Plus className="size-4" />} onClick={() => setEdit({ name: '', kind: 'libre', items: [{ title: '', offset: 0, priority: 0 }] })}>Nouvelle liste</Button><Button onClick={onClose}>Fermer</Button></>}>
      <div className="space-y-2">
        {tpls.data?.map((x) => (
          <div key={x.id} className="flex items-center gap-3 rounded-lg border border-ink-700 px-3 py-2 text-[13px]">
            <ClipboardList className="size-4 text-mist-400" />
            <div className="flex-1"><div className="font-medium">{x.name}</div><div className="text-[12px] text-mist-400">{TEMPLATE_KIND[x.kind]} · {x.items.length} étape(s)</div></div>
            <IconButton title="Modifier" onClick={() => setEdit(x)}><Pencil className="size-4" /></IconButton>
            <IconButton title="Supprimer" onClick={async () => (await confirm({ title: `Supprimer la liste « ${x.name} » ?`, text: 'Les tâches déjà créées sont gardées.', danger: true, confirm: 'Supprimer' })) && act(() => deleteTodoTemplate(x.id), 'Liste supprimée').then(tpls.reload)}><Trash2 className="size-4" /></IconButton>
          </div>
        ))}
      </div>
    </Modal>
  );
}

/**
 * « À faire » card of a client, an order, a wedding or a session: its tasks, quick add (linked automatically),
 * ready-made list dated from the jour J / session date.
 */
export function TodoPanel({ link, refDate, kind, title = 'À faire', className }: { link: TodoLink; refDate?: string | null; kind?: TodoTemplateKind; title?: string; className?: string }) {
  const [showDone, setShowDone] = useState(false);
  const list = useAsync(() => listTodos(showDone ? 'all' : 'open', link), [JSON.stringify(link), showDone]);
  const [edit, setEdit] = useState<Todo | null>(null);
  const [n, setN] = useState('');
  const [apply, setApply] = useState(false);
  const today = todayIso();
  const reload = () => { void list.reload(); };
  const init: TodoInput = { title: '', family_id: link.familyId, order_id: link.orderId, wedding_id: link.weddingId, session_id: link.sessionId };
  const add = () => { if (n.trim()) act(() => saveTodo({ ...init, title: n }), 'Tâche ajoutée').then(() => { setN(''); reload(); }); };
  const rows = list.data ?? [];
  const open = rows.filter((t) => !t.done_at).length;
  return (
    <Card className={className}>
      <CardHeader title={`${title}${open ? ` · ${open}` : ''}`}
        actions={<>
          <Button size="sm" variant="ghost" onClick={() => setShowDone(!showDone)}>{showDone ? 'Masquer les terminées' : 'Voir les terminées'}</Button>
          {kind && <Button size="sm" variant="subtle" icon={<ClipboardList className="size-3.5" />} onClick={() => setApply(true)}>Liste toute prête</Button>}
        </>} />
      <div className="flex items-center gap-2 px-4 pb-3">
        <Input placeholder="Nouvelle tâche… (Entrée)" value={n} onChange={(e) => setN(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
        <Button size="sm" icon={<Plus className="size-3.5" />} disabled={!n.trim()} onClick={add}>Ajouter</Button>
      </div>
      {!!rows.length && <div className="divide-y divide-ink-700/60 border-t border-ink-700/60">
        {rows.map((t) => <TodoRow key={t.id} t={t} today={today} onChanged={reload} onEdit={setEdit} hideLinks={!!link.orderId || !!link.weddingId} hideFamily={!!link.familyId} />)}</div>}
      {edit && <TodoDialog todo={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {apply && <ApplyTemplateDialog link={link} refDate={refDate} kind={kind} onClose={() => setApply(false)} onDone={() => { setApply(false); reload(); }} />}
    </Card>
  );
}
