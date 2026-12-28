import { Fragment, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, ArrowUpToLine, CheckSquare, Copy, Mail, MessageSquare, Phone, ExternalLink, Download, PhoneCall, FileDown, Flag, ImageOff, PackagePlus, RotateCcw, Square, Trash2, Truck, Wand2 } from 'lucide-react';
import { Badge, Button, Card, CardHeader, DataTable, Empty, Field, Input, Loading, Modal, MoneyInput, PageHeader, SearchInput, Segmented, Select, Tabs, Textarea, useAsync, useConfirm, cx } from '../components/ui';
import { SupplierOrderBadge, TaskBadge } from '../components/badges';
import { AWAITING_CSV_HEADERS, awaitingCsvRow, awaitingValidationRows, taskPhotos, createSupplierOrder, flowFor, FULL_FLOW, listPrintLines, listSupplierOrders, deleteTasks, listTasks, restoreTasks, setTaskNotes, setTaskOrder, setTaskPriority, setTaskStatus, sortTasks, receptionList, taskLabel, ordersForTask, createManualTask, renameTask, PRIORITY_LABEL, TASK_SORT_LABEL, type TaskSort, supplierOrderLines, SUPPLIER_ORDER_STATUS, TASK_STATUS, updateSupplierOrder, type PrintLine, type SupplierOrder, type Task, type TaskStatus } from '../services/production';
import { listSessions } from '../services/sessions';
import { listSuppliers } from '../services/suppliers';
import { brand, productionPdf } from '../services/documents';
import { receptionPdf, supplierOrderPdf } from '../lib/pdf';
import { toCsv } from '../lib/csv';
import { saveFile, PDF_FILTER } from '../lib/files';
import { eur } from '../lib/money';
import { fmtDate, slug } from '../lib/format';
import { todayIso } from '../lib/ids';
import { ORIENTATION_LABEL } from '../lib/formatsGuide';
import { act } from '../lib/act';
import { FamilyFlags, useFamilyFlags } from '../components/FamilyFlags';
import { DeliveriesButton } from '../components/Deliveries';
import { lastValidationReminders, noteValidationReminder, sendValidationReminder, VIA_LABEL, type ValidationVia } from '../services/followups';

export default function Production() {
  const sessions = useAsync(() => listSessions({ includeArchived: true }), []);
  const [sid, setSid] = useState('');
  return (
    <>
      <PageHeader title="Postproduction" subtitle="Créations à réaliser dans Photoshop, fichiers, impressions et livraisons."
        actions={<Select className="w-64" value={sid} onChange={(e) => setSid(e.target.value)}><option value="">Toutes les séances</option>{sessions.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>} />
      <ProductionBoard key={sid} sessionId={sid || undefined} />
    </>
  );
}

type View = 'tableau' | 'kanban' | 'groupes';
type Group = 'session' | 'family' | 'style' | 'status';

export function ProductionBoard({ sessionId }: { sessionId?: string }) {
  const [tab, setTab] = useState<'taches' | 'impressions'>('taches');
  return (
    <>
      <Tabs className="mb-5" value={tab} onChange={setTab} tabs={[{ id: 'taches', label: 'Créations & tâches' }, { id: 'impressions', label: 'Impressions & fournisseurs' }]} />
      {tab === 'taches' ? <TasksView sessionId={sessionId} /> : <PrintsView sessionId={sessionId} />}
    </>
  );
}

function TasksView({ sessionId }: { sessionId?: string }) {
  const [params] = useSearchParams();
  const [status, setStatus] = useState(() => params.get('status') ?? '');
  const showDeleted = status === 'deleted';
  const [recOpen, setRecOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const data = useAsync(() => listTasks({ sessionId, deleted: showDeleted }), [sessionId, showDeleted]);
  const confirm = useConfirm();
  const nav = useNavigate();
  const [view, setView] = useState<View>('tableau');
  const [group, setGroup] = useState<Group>('family');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string[]>([]);
  const [noteTask, setNoteTask] = useState<Task | null>(null);
  const [awaitOpen, setAwaitOpen] = useState(false);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<TaskStatus | null>(null);
  const [overCard, setOverCard] = useState<string | null>(null);
  const [sortMode, setSortModeState] = useState<TaskSort>(() => { try { return (localStorage.getItem('production_sort') as TaskSort) || 'manuel'; } catch { return 'manuel'; } });
  const setSortMode = (m: TaskSort) => { setSortModeState(m); try { localStorage.setItem('production_sort', m); } catch { /* ignore */ } };
  const tasks = useMemo(() => {
    const s = q.trim().toLowerCase();
    return sortTasks((data.data ?? []).filter((t) => (!status || showDeleted || (status === 'open' ? t.status !== 'livre' : t.status === status)) &&
      (!s || [t.family_name, t.order_number, t.style_name, t.item_product, t.title, t.participant_names, ...t.refs.map((r) => r.reference)].some((x) => x?.toLowerCase().includes(s)))), sortMode);
  }, [data.data, q, status, sortMode]);
  if (!data.data) return <Loading />;
  const change = (ids: string[], s: TaskStatus) => act(() => setTaskStatus(ids, s).then(data.reload), `${ids.length} tâche(s) : ${TASK_STATUS[s]}`);
  /** Moves a task in the order of treatment: before `beforeId` (null = end of the column), in column `to` (status change if needed). */
  const reorder = (id: string, beforeId: string | null, to: TaskStatus) => act(async () => {
    const t = tasks.find((x) => x.id === id); if (!t || id === beforeId) return;
    if (t.status !== to) await setTaskStatus([id], to);
    const col = tasks.filter((x) => x.status === to && x.id !== id).map((x) => x.id);
    const at = beforeId ? col.indexOf(beforeId) : -1;
    col.splice(at < 0 ? col.length : at, 0, id);
    await setTaskOrder(col);
    if (sortMode !== 'manuel') setSortMode('manuel');
    await data.reload();
  });
  const label = (t: Task) => `${t.family_name} — ${taskLabel(t)}`;
  const removeTasks = async (ids: string[]) => {
    const one = ids.length === 1 ? tasks.find((t) => t.id === ids[0]) : null;
    if (!(await confirm({ title: one ? `Supprimer la tâche « ${label(one)} » ?` : `Supprimer ${ids.length} tâches ?`, danger: true, confirm: 'Supprimer',
      text: 'Elle disparaît de la postproduction (la commande n’est pas modifiée). Retrouvez-la avec le filtre « Tâches supprimées » pour la restaurer.' }))) return;
    await act(() => deleteTasks(ids).then(data.reload), ids.length > 1 ? `${ids.length} tâches supprimées` : 'Tâche supprimée');
    setSel((s) => s.filter((x) => !ids.includes(x)));
  };
  const restore = (ids: string[]) => act(() => restoreTasks(ids).then(data.reload), ids.length > 1 ? `${ids.length} tâches restaurées` : 'Tâche restaurée').then(() => setSel([]));
  const cyclePriority = (t: Task) => act(() => setTaskPriority([t.id], ((t.priority ?? 0) + 1) % 3).then(data.reload), `${t.family_name} : ${PRIORITY_LABEL[((t.priority ?? 0) + 1) % 3]}`);
  const PriorityButton = ({ t }: { t: Task }) => (
    <button title="Urgence : cliquer pour changer (Normale → Prioritaire → Urgent)" onClick={(e) => { e.stopPropagation(); cyclePriority(t); }}
      className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium transition', t.priority === 2 ? 'bg-red-500/15 text-red-300 ring-1 ring-red-500/30' : t.priority === 1 ? 'bg-amber-500/12 text-amber-300 ring-1 ring-amber-500/25' : 'text-mist-500 hover:text-mist-200')}>
      <Flag className="size-3" />{t.priority ? PRIORITY_LABEL[t.priority] : ''}
    </button>
  );
  const exportCsv = () => act(() => saveFile(`postproduction-${todayIso()}.csv`, toCsv(['Commande', 'Séance', 'Famille', 'Création', 'Iris', 'Participants', 'Références', 'Produits', 'Instructions', 'Statut', 'Notes'],
    tasks.map((t) => [t.order_number, t.session_name, t.family_name, taskLabel(t), t.iris_count ?? '', t.participant_names ?? '', t.refs.map((r) => r.reference).join(' '), t.items.map((i) => `${i.product_name} ${i.variant_name ?? ''} x${i.qty}`).join(' ; '), t.instructions ?? '', TASK_STATUS[t.status], t.notes ?? ''])), [{ name: 'CSV', extensions: ['csv'] }]), 'Export CSV enregistré');
  const exportAwaiting = () => act(async () => {
    const rows = await awaitingValidationRows(sessionId);
    if (!rows.length) throw new Error('Aucun client en attente de validation.');
    const ok = await saveFile(`a-relancer-validation-${todayIso()}.csv`, toCsv(AWAITING_CSV_HEADERS, rows.map((r) => awaitingCsvRow(r, (d) => (d ? fmtDate(d) : ''), eur))), [{ name: 'CSV', extensions: ['csv'] }]);
    return ok ? rows.length : 0;
  }, (n) => (n ? `${n} client(s) à relancer exporté(s)` : 'Export annulé'));
  const pdf = () => act(async () => saveFile(`fiche-production-${todayIso()}.pdf`, await productionPdf({ sessionId, taskIds: sel.length ? sel : tasks.map((t) => t.id) }, sel.length ? `${sel.length} création(s)` : 'Toutes les créations'), PDF_FILTER), 'Fiche de production enregistrée');
  const groups = (() => {
    const key = (t: Task) => (group === 'session' ? t.session_name : group === 'family' ? t.family_name : group === 'style' ? taskLabel(t) || '—' : TASK_STATUS[t.status]);
    const m = new Map<string, Task[]>();
    tasks.forEach((t) => m.set(key(t), [...(m.get(key(t)) ?? []), t]));
    return [...m.entries()];
  })();

  const StatusSelect = ({ t }: { t: Task }) => (
    <Select className="h-8 w-[178px] text-[12px]" value={t.status} onClick={(e) => e.stopPropagation()} onChange={(e) => change([t.id], e.target.value as TaskStatus)}>
      {flowFor(t.hasPrint).map((s) => <option key={s} value={s}>{TASK_STATUS[s]}</option>)}
    </Select>
  );
  const TaskCard = ({ t }: { t: Task }) => (
    <div draggable={view === 'kanban'} onDragStart={(e) => { e.dataTransfer.setData('text/plain', t.id); e.dataTransfer.effectAllowed = 'move'; setDrag(t.id); }} onDragEnd={() => { setDrag(null); setOver(null); setOverCard(null); }}
      onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest('button, select, input, a')) nav(`/commandes/${t.order_id}`); }} title="Double-clic : ouvrir la commande"
      onDragOver={view === 'kanban' ? (e) => { e.preventDefault(); if (overCard !== t.id) setOverCard(t.id); } : undefined}
      onDrop={view === 'kanban' ? (e) => { e.preventDefault(); e.stopPropagation(); const id = drag ?? e.dataTransfer.getData('text/plain'); if (id) reorder(id, t.id, t.status); setDrag(null); setOver(null); setOverCard(null); } : undefined}
      className={cx('rounded-xl border border-l-4 bg-ink-850 p-3 transition', view === 'kanban' && 'cursor-grab active:cursor-grabbing', drag === t.id && 'opacity-40', overCard === t.id && drag && drag !== t.id && 'shadow-[0_-3px_0_0] shadow-gold-400',
        sel.includes(t.id) ? 'border-gold-500/60' : 'border-ink-700 hover:border-ink-500', t.priority === 2 ? '!border-l-red-500/80' : t.priority === 1 ? '!border-l-amber-400/80' : '')}>
      <div className="flex gap-3">
        <button onClick={() => setSel((s) => (s.includes(t.id) ? s.filter((x) => x !== t.id) : [...s, t.id]))} className="mt-0.5 text-mist-400">{sel.includes(t.id) ? <CheckSquare className="size-4 text-gold-400" /> : <Square className="size-4" />}</button>
        {t.example_thumb ? <img src={t.example_thumb} className="size-14 shrink-0 rounded-lg object-cover" alt="" /> : t.kind === 'composition' && <div className="flex size-14 shrink-0 items-center justify-center rounded-lg bg-ink-800"><ImageOff className="size-4 text-mist-400/50" /></div>}
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{t.family_name} <span className="font-normal text-mist-400">· {t.order_number}</span></div>
          <div className="text-[13px] text-gold-300">{t.kind === 'manuel' ? <span className="inline-flex items-center gap-1.5"><Badge tone="violet">Manuelle</Badge>{t.title}</span> : t.kind === 'composition' ? `${t.style_name} · ${t.iris_count} iris${t.orientation ? ` · ${ORIENTATION_LABEL[t.orientation].toLowerCase()}` : ''}` : `${t.item_product} ${t.item_variant ?? ''} × ${t.item_qty}${taskPhotos(t) ? ` — ${taskPhotos(t)}` : ''}`}</div>
          {t.participant_names && <div className="text-[12px] text-mist-300">{t.participant_names}</div>}
          {t.refs.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{t.refs.map((r) => <Badge key={r.reference} className="font-mono">{r.reference}</Badge>)}</div>}
          {t.items.length > 0 && <div className="mt-1 text-[12px] text-mist-400">{t.items.map((i) => `${i.product_name}${i.variant_name ? ' ' + i.variant_name : ''} ×${i.qty}`).join(' · ')}</div>}
          {t.instructions && <div className="mt-1 text-[12px] text-mist-300 italic">« {t.instructions} »</div>}
          {t.notes && <div className="mt-1 rounded bg-ink-800 px-2 py-1 text-[12px] text-amber-200/90">{t.notes}</div>}
          {t.internal_notes && <div className="mt-1.5 line-clamp-3 whitespace-pre-line text-[12px] text-amber-200/90" title="Note interne de la commande">📝 {t.internal_notes}</div>}
          <div className="mt-2 flex flex-wrap items-center gap-2"><PriorityButton t={t} />{view === 'kanban' && <button title="Mettre en haut de la colonne" className="text-mist-500 hover:text-gold-300" onClick={() => { const first = tasks.find((x) => x.status === t.status); if (first && first.id !== t.id) reorder(t.id, first.id, t.status); }}><ArrowUpToLine className="size-3.5" /></button>}{view !== 'kanban' && <StatusSelect t={t} />}<button className="text-[12px] text-mist-400 hover:text-mist-100" onClick={() => setNoteTask(t)}>Note</button>
            {showDeleted ? <button className="flex items-center gap-1 text-[12px] text-gold-300 hover:text-gold-200" onClick={() => restore([t.id])}><RotateCcw className="size-3" />Restaurer</button>
              : <button title="Supprimer la tâche" className="text-mist-500 hover:text-red-300" onClick={() => removeTasks([t.id])}><Trash2 className="size-3.5" /></button>}{t.desired_delivery && <span className="text-[11.5px] text-mist-400">Livraison {fmtDate(t.desired_delivery)}</span>}</div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented value={view} onChange={setView} options={[{ id: 'tableau', label: 'Tableau' }, { id: 'kanban', label: 'Kanban' }, { id: 'groupes', label: 'Regroupé' }]} />
        {view === 'groupes' && <Select className="w-44" value={group} onChange={(e) => setGroup(e.target.value as Group)}><option value="session">Par séance</option><option value="family">Par famille</option><option value="style">Par montage</option><option value="status">Par statut</option></Select>}
        <SearchInput value={q} onChange={setQ} className="w-60" placeholder="Famille, référence, style…" />
        <Select className="w-48" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Tous statuts</option><option value="open">Non livrés</option>{Object.entries(TASK_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}<option value="deleted">Tâches supprimées</option></Select>
        <Select className="w-48" value={sortMode} onChange={(e) => setSortMode(e.target.value as TaskSort)} title="Ordre de traitement">{(Object.keys(TASK_SORT_LABEL) as TaskSort[]).map((k) => <option key={k} value={k}>Tri : {TASK_SORT_LABEL[k]}</option>)}</Select>
        <div className="flex-1" />
        {sel.length > 0 && (showDeleted
          ? <Button variant="ghost" icon={<RotateCcw className="size-4" />} onClick={() => restore(sel)}>Restaurer ({sel.length})</Button>
          : <Button variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => removeTasks(sel)}>Supprimer ({sel.length})</Button>)}
        {sel.length > 0 && <Select className="w-44" value="" onChange={(e) => e.target.value && act(() => setTaskPriority(sel, Number(e.target.value)).then(data.reload))}><option value="">Urgence…</option>{PRIORITY_LABEL.map((l, i) => <option key={l} value={i}>{l}</option>)}</Select>}
        {sel.length > 0 && <Select className="w-56" value="" onChange={(e) => e.target.value && change(sel, e.target.value as TaskStatus).then(() => setSel([]))}><option value="">{sel.length} sélection(s) → statut…</option>{Object.entries(TASK_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}
        {(() => { const n = new Set((data.data ?? []).filter((t) => t.status === 'attente_validation' && !t.deleted_at).map((t) => t.order_id)).size; return (
          <Button variant="ghost" icon={<PhoneCall className="size-4" />} disabled={!n} onClick={() => setAwaitOpen(true)}
            title="Clients en attente de validation (BAT / montage envoyé) avec toutes leurs coordonnées, pour les relancer par e-mail, SMS ou téléphone">À relancer{n ? ` (${n})` : ''}</Button>); })()}
        <DeliveriesButton />
        <Button variant="ghost" icon={<Plus className="size-4" />} onClick={() => setNewOpen(true)} title="Ajouter une tâche à la main sur une commande (refaire un montage, retoucher une photo…)">Nouvelle tâche</Button>
        <Button variant="ghost" icon={<Download className="size-4" />} onClick={exportCsv}>CSV</Button>
        <Button variant="ghost" icon={<Truck className="size-4" />} onClick={() => setRecOpen(true)} title="Articles à recevoir / reçus, classés par client, avec une case à cocher par article : vous choisissez les étapes prises en compte">Liste de réception</Button>
        <Button icon={<FileDown className="size-4" />} onClick={pdf}>Fiche de production</Button>
      </div>
      {!tasks.length && <Card><Empty icon={<Wand2 className="size-5" />} title={showDeleted ? 'Aucune tâche supprimée' : 'Rien à produire'} text={showDeleted ? 'Les tâches supprimées du suivi apparaissent ici et peuvent être restaurées.' : 'Les tâches apparaissent à la validation des commandes.'} /></Card>}
      {tasks.length > 0 && view === 'tableau' && (
        <Card>
          <DataTable<Task> rows={tasks} rowKey={(t) => t.id} dense columns={[
            { key: 'u', header: 'Urgence', sort: (t) => -(t.priority ?? 0), cell: (t) => <PriorityButton t={t} /> },
            { key: 'img', header: '', cell: (t) => (t.example_thumb ? <img src={t.example_thumb} className="size-10 rounded-md object-cover" alt="" /> : null) },
            { key: 'f', header: 'Famille', sort: (t) => t.family_name, cell: (t) => <div><div className="font-medium">{t.family_name}</div><div className="text-[11.5px] text-mist-400">{t.order_number}{!sessionId && ` · ${t.session_name}`}</div></div> },
            { key: 'c', header: 'Création', sort: (t) => t.style_name ?? '', cell: (t) => (t.kind === 'manuel' ? `✎ ${t.title ?? ''}` : t.kind === 'composition' ? `${t.style_name} · ${t.iris_count} iris${t.orientation ? ` · ${ORIENTATION_LABEL[t.orientation].toLowerCase()}` : ''}` : `${t.item_product} ${t.item_variant ?? ''} ×${t.item_qty}${taskPhotos(t) ? ` — ${taskPhotos(t)}` : ''}`) },
            { key: 'p', header: 'Participants / réf.', cell: (t) => <div className="max-w-[240px] text-[12.5px]"><div className="truncate">{t.participant_names}</div><div className="truncate font-mono text-mist-400">{t.refs.map((r) => r.reference).join(' ')}</div></div> },
            { key: 'i', header: 'Produits', cell: (t) => <div className="max-w-[260px] truncate text-[12.5px] text-mist-300">{t.items.map((i) => `${i.product_name} ${i.variant_name ?? ''} ×${i.qty}`).join(' · ')}</div> },
            { key: 's', header: 'Statut', sort: (t) => t.status, cell: (t) => <StatusSelect t={t} /> },
            { key: 'n', header: '', cell: (t) => <div className="flex items-center gap-3"><button className="text-[12px] text-mist-400 hover:text-mist-100" onClick={() => setNoteTask(t)}>{t.notes ? 'Note ✎' : 'Note'}</button>
              {showDeleted ? <button className="text-[12px] text-gold-300 hover:text-gold-200" onClick={() => restore([t.id])}>Restaurer</button>
                : <button title="Supprimer la tâche" className="text-mist-500 hover:text-red-300" onClick={() => removeTasks([t.id])}><Trash2 className="size-3.5" /></button>}</div> },
          ]} />
        </Card>
      )}
      {tasks.length > 0 && view === 'kanban' && (
        <div className="flex gap-3 overflow-x-auto pb-4">
          {(Object.keys(TASK_STATUS) as TaskStatus[]).map((s) => (
            <div key={s} onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== s) setOver(s); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}
              onDrop={(e) => { e.preventDefault(); const id = drag ?? e.dataTransfer.getData('text/plain'); if (id) reorder(id, null, s); setDrag(null); setOver(null); setOverCard(null); }}
              className={cx('min-h-[200px] w-[290px] shrink-0 rounded-2xl bg-ink-900 p-2.5 transition', over === s && drag && 'bg-ink-800 ring-2 ring-gold-500/60')}>
              <div className="mb-2 flex items-center justify-between px-1"><TaskBadge s={s} /><span className="text-[12px] text-mist-400">{tasks.filter((t) => t.status === s).length}</span></div>
              <div className="space-y-2">{tasks.filter((t) => t.status === s).map((t) => <Fragment key={t.id}>{TaskCard({ t })}</Fragment>)}</div>
            </div>
          ))}
        </div>
      )}
      {tasks.length > 0 && view === 'groupes' && (
        <div className="space-y-6">{groups.map(([k, ts]) => (
          <div key={k}><div className="mb-2 flex items-center gap-2 text-[14px] font-semibold">{k}<span className="text-[12px] font-normal text-mist-400">{ts.length}</span></div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(420px,1fr))] gap-2">{ts.map((t) => <Fragment key={t.id}>{TaskCard({ t })}</Fragment>)}</div></div>
        ))}</div>
      )}
      {newOpen && <NewTaskDialog sessionId={sessionId} defaultStatus={status && status !== 'open' && status !== 'deleted' ? status as TaskStatus : 'a_realiser'} onClose={() => setNewOpen(false)} onSaved={() => { setNewOpen(false); data.reload(); }} />}
      {recOpen && <ReceptionDialog all={(data.data ?? []).filter((t) => !t.deleted_at)} selected={tasks.filter((t) => sel.includes(t.id))} onClose={() => setRecOpen(false)} />}
      {awaitOpen && <AwaitingDialog sessionId={sessionId} onClose={() => setAwaitOpen(false)} onCsv={exportAwaiting} />}
      <NoteDialog task={noteTask} onClose={() => setNoteTask(null)} onSave={(n, title) => act(async () => { if (title != null && title.trim() && title.trim() !== noteTask!.title) await renameTask(noteTask!.id, title); await setTaskNotes(noteTask!.id, n); await data.reload(); }).then(() => setNoteTask(null))} />
    </>
  );
}

function NoteDialog({ task, onClose, onSave }: { task: Task | null; onClose: () => void; onSave: (n: string, title?: string) => void }) {
  const [n, setN] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  return (
    <Modal open={!!task} onClose={() => { setN(null); setTitle(null); onClose(); }} title={`${task?.kind === 'manuel' ? 'Tâche' : 'Note interne'} — ${task?.family_name ?? ''}`} size="sm" footer={<><Button variant="ghost" onClick={() => { setN(null); setTitle(null); onClose(); }}>Annuler</Button><Button variant="gold" onClick={() => { onSave(n ?? task?.notes ?? '', title ?? undefined); setN(null); setTitle(null); }}>Enregistrer</Button></>}>
      {task?.kind === 'manuel' && <Field label="À faire" className="mb-3"><Input key={`t${task.id}`} defaultValue={task.title ?? ''} onChange={(e) => setTitle(e.target.value)} /></Field>}
      <Textarea key={task?.id} autoFocus rows={5} defaultValue={task?.notes ?? ''} onChange={(e) => setN(e.target.value)} />
    </Modal>
  );
}

/* ------------------------------------------------------------------ prints & supplier orders */
function PrintsView({ sessionId }: { sessionId?: string }) {
  const lines = useAsync(() => listPrintLines(sessionId), [sessionId]);
  const orders = useAsync(() => listSupplierOrders(sessionId), [sessionId]);
  const suppliers = useAsync(() => listSuppliers(), []);
  const [sel, setSel] = useState<string[]>([]);
  const [supplierFor, setSupplierFor] = useState<Record<string, string>>({});
  const [editOrder, setEditOrder] = useState<SupplierOrder | null>(null);
  if (!lines.data || !orders.data) return <Loading />;
  const todo = lines.data.filter((l) => !l.supplier_order_id);
  const bySupplier = new Map<string, PrintLine[]>();
  todo.forEach((l) => bySupplier.set(l.supplier_id || '', [...(bySupplier.get(l.supplier_id || '') ?? []), l]));
  const reload = () => { lines.reload(); orders.reload(); setSel([]); };
  const create = (key: string, ls: PrintLine[]) => {
    const chosen = ls.filter((l) => sel.includes(l.order_item_id));
    const use = chosen.length ? chosen : ls;
    const sup = supplierFor[key] || key;
    return act(() => createSupplierOrder(sup, use, sessionId ?? (new Set(use.map((l) => l.session_id)).size === 1 ? use[0].session_id : null)).then(reload), 'Commande fournisseur préparée');
  };
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Impressions à commander" subtitle="Regroupées par fournisseur préféré de chaque variante (paramétrable dans Fournisseurs). Aucune commande n’est passée automatiquement." />
        {!todo.length && <Empty icon={<Truck className="size-5" />} title="Aucune impression en attente" />}
        {[...bySupplier.entries()].map(([key, ls]) => (
          <div key={key} className="border-t border-ink-700/70 px-5 py-4">
            <div className="mb-2 flex items-center gap-3">
              <div className="font-semibold">{ls[0].supplier_name}</div>
              <Badge>{ls.reduce((s, l) => s + l.qty, 0)} tirage(s)</Badge>
              <span className="text-[12.5px] text-mist-400">Coût estimé {eur(ls.reduce((s, l) => s + (l.unit_cost ?? 0) * l.qty, 0))}</span>
              <div className="flex-1" />
              <Select className="h-8 w-48 text-[12px]" value={supplierFor[key] ?? key} onChange={(e) => setSupplierFor({ ...supplierFor, [key]: e.target.value })}>
                <option value="">Choisir le fournisseur…</option>{suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
              <Button size="sm" variant="gold" icon={<PackagePlus className="size-3.5" />} disabled={!(supplierFor[key] || key)} onClick={() => create(key, ls)}>Préparer la commande {ls.some((l) => sel.includes(l.order_item_id)) ? '(sélection)' : ''}</Button>
            </div>
            <table className="w-full text-[13px]"><tbody>
              {ls.map((l) => (
                <tr key={l.order_item_id} className="border-t border-ink-700/40">
                  <td className="w-8 py-1.5"><button onClick={() => setSel((s) => (s.includes(l.order_item_id) ? s.filter((x) => x !== l.order_item_id) : [...s, l.order_item_id]))}>{sel.includes(l.order_item_id) ? <CheckSquare className="size-4 text-gold-400" /> : <Square className="size-4 text-mist-400" />}</button></td>
                  <td className="py-1.5">{l.product_name} <span className="text-mist-400">{l.variant_name}</span></td><td className="text-center tabular">× {l.qty}</td>
                  <td>{l.family_name} <span className="text-mist-400">· {l.order_number}</span></td><td className="text-mist-300">{l.style_name}</td>
                  <td className="text-right text-mist-400 tabular">{l.unit_cost != null ? eur(l.unit_cost * l.qty) : 'coût inconnu'}</td>
                </tr>
              ))}
            </tbody></table>
          </div>
        ))}
      </Card>
      <Card>
        <CardHeader title="Commandes fournisseurs" />
        <DataTable<SupplierOrder> rows={orders.data} rowKey={(o) => o.id} onRowClick={setEditOrder} empty={<div className="px-5 py-6 text-[13px] text-mist-400">Aucune commande fournisseur.</div>} columns={[
          { key: 'd', header: 'Créée le', cell: (o) => fmtDate(o.created_at) },
          { key: 's', header: 'Fournisseur', cell: (o) => <span className="font-medium">{o.supplier_name}</span> },
          { key: 'r', header: 'N° fournisseur', cell: (o) => <span className="font-mono text-[12.5px]">{o.reference ?? '—'}</span> },
          { key: 'l', header: 'Lignes', align: 'right', cell: (o) => o.lines },
          { key: 'st', header: 'Statut', cell: (o) => <SupplierOrderBadge s={o.status} /> },
          { key: 'e', header: 'Coût estimé', align: 'right', cell: (o) => eur(o.estimated_cost_cents) },
          { key: 'a', header: 'Coût réel', align: 'right', cell: (o) => (o.actual_cost_cents != null ? eur(o.actual_cost_cents + o.shipping_cents) : '—') },
          { key: 'dt', header: 'Commandée / reçue', cell: (o) => <span className="text-[12.5px] text-mist-400">{fmtDate(o.ordered_at)} / {fmtDate(o.received_at)}</span> },
        ]} />
      </Card>
      {editOrder && <SupplierOrderDialog order={editOrder} onClose={() => setEditOrder(null)} onSaved={() => { setEditOrder(null); reload(); }} />}
    </div>
  );
}

function SupplierOrderDialog({ order, onClose, onSaved }: { order: SupplierOrder; onClose: () => void; onSaved: () => void }) {
  const [o, setO] = useState(order);
  const lines = useAsync(() => supplierOrderLines(order.id), [order.id]);
  const exportFile = (kind: 'csv' | 'pdf') => act(async () => {
    const ls = lines.data ?? [];
    if (kind === 'csv') return saveFile(`commande-${slug(o.supplier_name)}-${todayIso()}.csv`, toCsv(['Produit', 'Format', 'Quantité', 'Famille', 'Commande', 'Création'], ls.map((l) => [l.product_name, l.variant_name ?? '', l.qty, l.family_name, l.order_number, l.style_name ?? ''])), [{ name: 'CSV', extensions: ['csv'] }]);
    return saveFile(`commande-${slug(o.supplier_name)}-${todayIso()}.pdf`, supplierOrderPdf(await brand(), o.supplier_name, o.reference, ls.map((l) => ({ product: l.product_name, variant: l.variant_name, qty: l.qty, family: l.family_name, order: l.order_number, style: l.style_name }))), PDF_FILTER);
  }, 'Récapitulatif enregistré');
  return (
    <Modal open onClose={onClose} size="lg" title={`Commande ${o.supplier_name}`} subtitle="Le statut met à jour les tâches de postproduction liées."
      footer={<><Button variant="ghost" icon={<Download className="size-4" />} onClick={() => exportFile('csv')}>CSV</Button><Button variant="ghost" icon={<FileDown className="size-4" />} onClick={() => exportFile('pdf')}>PDF</Button><div className="flex-1" /><Button variant="ghost" onClick={onClose}>Fermer</Button>
        <Button variant="gold" onClick={() => act(() => updateSupplierOrder(o.id, { status: o.status, reference: o.reference, actual_cost_cents: o.actual_cost_cents, shipping_cents: o.shipping_cents, ordered_at: o.ordered_at, received_at: o.received_at, notes: o.notes }), 'Commande fournisseur mise à jour').then(onSaved)}>Enregistrer</Button></>}>
      <div className="grid grid-cols-3 gap-4">
        <Field label="Statut"><Select value={o.status} onChange={(e) => { const s = e.target.value as SupplierOrder['status']; setO({ ...o, status: s, ordered_at: s === 'commandee' && !o.ordered_at ? todayIso() : o.ordered_at, received_at: s === 'recue' && !o.received_at ? todayIso() : o.received_at }); }}>{Object.entries(SUPPLIER_ORDER_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="N° de commande fournisseur"><Input value={o.reference ?? ''} onChange={(e) => setO({ ...o, reference: e.target.value })} /></Field>
        <Field label="Coût estimé"><div className="flex h-9.5 items-center tabular text-mist-300">{eur(o.estimated_cost_cents)}</div></Field>
        <Field label="Date de commande"><Input type="date" value={o.ordered_at ?? ''} onChange={(e) => setO({ ...o, ordered_at: e.target.value || null })} /></Field>
        <Field label="Date de réception"><Input type="date" value={o.received_at ?? ''} onChange={(e) => setO({ ...o, received_at: e.target.value || null })} /></Field>
        <div />
        <Field label="Coût réel payé (TTC, hors port)"><MoneyInput value={o.actual_cost_cents} onChange={(v) => setO({ ...o, actual_cost_cents: v })} /></Field>
        <Field label="Frais de livraison"><MoneyInput value={o.shipping_cents} onChange={(v) => setO({ ...o, shipping_cents: v ?? 0 })} /></Field>
        <Field label="Notes" className="col-span-3"><Textarea rows={2} value={o.notes ?? ''} onChange={(e) => setO({ ...o, notes: e.target.value })} /></Field>
      </div>
      <div className="mt-4 max-h-60 overflow-auto rounded-xl border border-ink-700 text-[13px]">
        {lines.data?.map((l) => <div key={l.id} className="flex justify-between border-b border-ink-700/50 px-3 py-2 last:border-0"><span>{l.product_name} {l.variant_name} × {l.qty}</span><span className="text-mist-400">{l.family_name} · {l.order_number}</span></div>)}
      </div>
    </Modal>
  );
}

/** Clients awaiting validation (BAT / montage sent): contact details, waiting time, last reminder, actions. */
function AwaitingDialog({ sessionId, onClose, onCsv }: { sessionId?: string; onClose: () => void; onCsv: () => void }) {
  const nav = useNavigate();
  const data = useAsync(async () => {
    const [rows, last] = await Promise.all([awaitingValidationRows(sessionId), lastValidationReminders()]);
    return rows.map((r) => ({ ...r, last: last.get(r.order_id) ?? null }));
  }, [sessionId]);
  const rows = data.data ?? [];
  const flags = useFamilyFlags(data.data ? rows.map((r) => r.family_id) : undefined);
  const copy = (txt: string, what: string) => act(() => navigator.clipboard.writeText(txt), `${what} copié`);
  const note = (id: string, via: ValidationVia) => act(() => noteValidationReminder(id, via).then(data.reload), `Relance par ${VIA_LABEL[via]} notée`);
  const mail = (id: string) => act(() => sendValidationReminder(id).then(data.reload), 'E-mail de relance préparé');
  const tone = (d: number | null) => (d == null ? 'text-mist-400' : d > 14 ? 'text-red-300' : d > 7 ? 'text-amber-300' : 'text-mist-300');
  return (
    <Modal open onClose={onClose} size="xl" title={`À relancer — en attente de validation (${rows.length})`}
      subtitle="Clients à qui un BAT / montage a été envoyé et qui n’ont pas encore validé. Les plus anciens en premier."
      footer={<><Button variant="ghost" icon={<Download className="size-4" />} onClick={onCsv} disabled={!rows.length}>Exporter en CSV</Button><div className="flex-1" /><Button onClick={onClose}>Fermer</Button></>}>
      {data.loading && !data.data ? <Loading /> : !rows.length ? <Empty icon={<PhoneCall className="size-5" />} title="Personne à relancer" text="Aucune création n’est en attente de validation client." /> : (
        <div className="space-y-2">{rows.map((r) => (
          <div key={r.order_id} className="rounded-xl border border-ink-700 bg-ink-900 p-3">
            <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
              <div className="min-w-[220px] flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">{[r.first, r.family].filter(Boolean).join(' ')}<FamilyFlags flag={flags.data?.get(r.family_id)} compact /></div>
                <div className="text-[12px] text-mist-400">{r.session}{r.session_date ? ` · ${fmtDate(r.session_date)}` : ''}{r.appt_date ? ` · RDV ${fmtDate(r.appt_date)}${r.appt_time ? ` ${r.appt_time}` : ''}` : ''} · {r.order_number}</div>
                <div className="mt-1 text-[12.5px] text-mist-300">{r.tasks}</div>
                {r.family_notes && <div className="mt-1 text-[12px] italic text-mist-400">{r.family_notes}</div>}
              </div>
              <div className="w-[230px] space-y-1 text-[12.5px]">
                {r.phone ? <div className="flex items-center gap-2"><Phone className="size-3.5 text-mist-400" /><span className="font-mono">{r.phone}</span><button title="Copier le téléphone" className="text-mist-500 hover:text-mist-100" onClick={() => copy(r.phone!, 'Téléphone')}><Copy className="size-3.5" /></button></div> : <div className="text-mist-500">Pas de téléphone</div>}
                {r.email ? <div className="flex items-center gap-2"><Mail className="size-3.5 text-mist-400" /><span className="truncate">{r.email}</span><button title="Copier l’e-mail" className="text-mist-500 hover:text-mist-100" onClick={() => copy(r.email!, 'E-mail')}><Copy className="size-3.5" /></button></div> : <div className="text-mist-500">Pas d’e-mail</div>}
              </div>
              <div className="w-[190px] text-[12.5px]">
                <div className={cx('font-medium', tone(r.waiting_days))}>{r.waiting_days != null ? `${r.waiting_days} jour(s) d’attente` : '—'}</div>
                <div className="text-mist-400">{r.bat_sent ? `BAT envoyé le ${fmtDate(r.bat_sent)}` : `Depuis le ${fmtDate(r.since)}`}</div>
                <div className="text-mist-400">{r.last ? `Relancé le ${fmtDate(r.last.date)} (${VIA_LABEL[r.last.via]})` : 'Jamais relancé'}</div>
                {r.total_cents - r.paid > 0 && <div className="text-mist-400">Reste à payer : {eur(r.total_cents - r.paid)}</div>}
              </div>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-ink-700 pt-2">
              <Button variant="ghost" icon={<Mail className="size-4" />} disabled={!r.email} onClick={() => mail(r.order_id)}>E-mail de relance</Button>
              <Button variant="ghost" icon={<Phone className="size-4" />} onClick={() => note(r.order_id, 'tel')}>Appel fait</Button>
              <Button variant="ghost" icon={<MessageSquare className="size-4" />} onClick={() => note(r.order_id, 'sms')}>SMS envoyé</Button>
              <div className="flex-1" />
              <Button variant="ghost" icon={<ExternalLink className="size-4" />} onClick={() => { onClose(); nav(`/commandes/${r.order_id}`); }}>Ouvrir la commande</Button>
            </div>
          </div>
        ))}</div>
      )}
    </Modal>
  );
}

const REC_KEY = 'reception_statuses';
const REC_DEFAULT: TaskStatus[] = ['commande_fournisseur', 'recu'];
/** Liste de réception : choix des étapes prises en compte (mémorisé), ou seulement les tâches cochées. */
function ReceptionDialog({ all, selected, onClose }: { all: Task[]; selected: Task[]; onClose: () => void }) {
  const [steps, setSteps] = useState<TaskStatus[]>(() => { try { const v = JSON.parse(localStorage.getItem(REC_KEY) ?? 'null'); return Array.isArray(v) && v.length ? v : REC_DEFAULT; } catch { return REC_DEFAULT; } });
  const [onlySel, setOnlySel] = useState(selected.length > 0);
  const physical = (t: Task) => t.hasPrint || (t.kind === 'item' && t.item_category === 'option');
  const count = (k: TaskStatus) => new Set(all.filter((t) => t.status === k && physical(t)).map((t) => t.order_id)).size;
  const toggle = (k: TaskStatus) => setSteps((s) => (s.includes(k) ? s.filter((x) => x !== k) : FULL_FLOW.filter((x) => x === k || s.includes(x))));
  const go = () => act(async () => {
    try { localStorage.setItem(REC_KEY, JSON.stringify(steps)); } catch { /* préférence non mémorisée */ }
    const src = onlySel ? selected : all.filter((t) => steps.includes(t.status));
    const g = await receptionList(src);
    if (!g.length) throw new Error('Aucun tirage ni article pour ces étapes.');
    const sub = onlySel ? `${selected.length} création(s) sélectionnée(s)` : steps.map((k) => TASK_STATUS[k]).join(' + ');
    const ok = await saveFile(`reception-${todayIso()}.pdf`, receptionPdf(await brand(), `${sub} · ${fmtDate(todayIso())}`, g), PDF_FILTER);
    if (ok) onClose();
    return ok;
  }, 'Liste de réception enregistrée');
  return (
    <Modal open onClose={onClose} size="sm" title="Liste de réception" subtitle="Tirages et articles classés par client, avec leurs coordonnées. Choisissez les étapes prises en compte."
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="gold" icon={<FileDown className="size-4" />} disabled={!onlySel && !steps.length} onClick={go}>Créer le PDF</Button></>}>
      <div className="space-y-3">
        {selected.length > 0 && <Segmented value={onlySel ? 'sel' : 'steps'} onChange={(v) => setOnlySel(v === 'sel')} options={[{ id: 'steps', label: 'Par étapes' }, { id: 'sel', label: `Tâches cochées (${selected.length})` }]} />}
        {!onlySel && <div className="divide-y divide-ink-700/60 rounded-lg border border-ink-700">
          {FULL_FLOW.map((k) => { const n = count(k); return (
            <button key={k} type="button" onClick={() => toggle(k)} className={cx('flex w-full items-center gap-3 px-3 py-2 text-left text-[13px] hover:bg-ink-800', !n && 'text-mist-500')}>
              {steps.includes(k) ? <CheckSquare className="size-4 text-gold-400" /> : <Square className="size-4 text-mist-400" />}
              <span className="flex-1">{TASK_STATUS[k]}</span><span className="text-[12px] text-mist-400 tabular">{n ? `${n} commande${n > 1 ? 's' : ''}` : '—'}</span>
            </button>); })}
        </div>}
        {!onlySel && <button type="button" className="text-[12px] text-mist-400 hover:text-gold-300" onClick={() => setSteps(REC_DEFAULT)}>Revenir à « Commandé fournisseur + Reçu »</button>}
      </div>
    </Modal>
  );
}

/** Nouvelle tâche à la main sur une commande validée (refaire un montage, retoucher…) : elle suit le kanban comme les autres. */
function NewTaskDialog({ sessionId, defaultStatus, onClose, onSaved }: { sessionId?: string; defaultStatus: TaskStatus; onClose: () => void; onSaved: () => void }) {
  const orders = useAsync(() => ordersForTask(sessionId), [sessionId]);
  const [q, setQ] = useState('');
  const [f, setF] = useState({ orderId: '', title: '', status: defaultStatus, priority: 0, notes: '' });
  const list = (orders.data ?? []).filter((o) => !q.trim() || `${o.family} ${o.first ?? ''} ${o.number} ${o.session}`.toLowerCase().includes(q.trim().toLowerCase()));
  const save = () => act(() => createManualTask(f).then(onSaved), 'Tâche ajoutée');
  return (
    <Modal open onClose={onClose} title="Nouvelle tâche" subtitle="Ajoutée à la commande choisie, elle suit le kanban comme les autres (glisser, urgence, note)."
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="gold" disabled={!f.orderId || !f.title.trim()} onClick={save}>Ajouter</Button></>}>
      <div className="space-y-4">
        <Field label="Commande"><SearchInput value={q} onChange={setQ} placeholder="Client, n° de commande, séance…" /></Field>
        <div className="max-h-48 overflow-y-auto rounded-lg border border-ink-700">
          {!orders.data ? <Loading /> : !list.length ? <div className="px-3 py-3 text-[12.5px] text-mist-400">Aucune commande validée.</div> : list.slice(0, 60).map((o) => (
            <button key={o.id} type="button" onClick={() => setF({ ...f, orderId: o.id })} className={cx('flex w-full items-center gap-3 px-3 py-2 text-left text-[13px] hover:bg-ink-800', f.orderId === o.id && 'bg-gold-500/15 font-medium text-gold-200')}>
              <span className="flex-1 truncate">{[o.first, o.family].filter(Boolean).join(' ')}</span><span className="text-[12px] text-mist-400">{o.session}</span><span className="font-mono text-[12px] text-mist-400">{o.number}</span>
            </button>))}
        </div>
        <Field label="À faire"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Refaire le montage Galaxie, retoucher la photo 015…" onKeyDown={(e) => { if (e.key === 'Enter' && f.orderId && f.title.trim()) save(); }} /></Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Étape"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as TaskStatus })}>{FULL_FLOW.map((k) => <option key={k} value={k}>{TASK_STATUS[k]}</option>)}</Select></Field>
          <Field label="Urgence"><Select value={f.priority} onChange={(e) => setF({ ...f, priority: Number(e.target.value) })}>{PRIORITY_LABEL.map((l, i) => <option key={l} value={i}>{l}</option>)}</Select></Field>
        </div>
        <Field label="Note (facultatif)"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}
