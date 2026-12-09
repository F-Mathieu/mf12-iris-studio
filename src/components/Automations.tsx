import { useState } from 'react';
import { ArrowRight, Pencil, Plus, Trash2, Zap } from 'lucide-react';
import { Badge, Button, Field, IconButton, Input, Modal, Select, Toggle, useAsync, useConfirm } from './ui';
import { LabelSelect, PrioritySelect } from './TodoList';
import { AUTO_PLACEHOLDERS, AUTO_TRIGGERS, deleteAutomation, listAutomations, saveAutomation, setAutomationActive, type AutoTrigger, type Automation } from '../services/automations';
import { listTodoLabels, listTodoTemplates, offsetLabel } from '../services/todos';
import { act } from '../lib/act';

type Draft = Partial<Automation> & { name: string; trigger: AutoTrigger; action: 'task' | 'template' };
const refWord = (t: AutoTrigger) => (t === 'wedding_signed' ? 'jour J du mariage' : 'date de la séance');
const summary = (a: Automation) => {
  const when = a.ref === 'date' ? refWord(a.trigger) : 'jour de l’événement';
  return a.action === 'template'
    ? `Applique la liste « ${a.template_name ?? '?'} » (dates depuis le ${when})`
    : `Crée « ${a.task_title} » — ${a.offset_days ? `${offsetLabel(a.offset_days)} du ${when}` : `le ${when}`}`;
};

/** Enchaînements automatiques: event → tasks / ready-made list (in « À faire »; nothing is sent by itself). */
export function AutomationsDialog({ onClose }: { onClose: () => void }) {
  const list = useAsync(() => listAutomations(), []);
  const confirm = useConfirm();
  const [edit, setEdit] = useState<Draft | null>(null);
  if (edit) return <AutomationForm draft={edit} onBack={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); }} />;
  return (
    <Modal open onClose={onClose} size="xl" title="Enchaînements automatiques"
      subtitle="Quand un événement arrive, l’app ajoute les tâches dans « À faire » (rien ne part tout seul). Chaque enchaînement agit une seule fois par mariage, commande ou séance."
      footer={<><Button icon={<Plus className="size-4" />} onClick={() => setEdit({ name: '', trigger: 'wedding_signed', action: 'task', offset_days: 0, ref: 'event', priority: 0 })}>Nouvel enchaînement</Button><Button onClick={onClose}>Fermer</Button></>}>
      <div className="space-y-2">
        {(Object.keys(AUTO_TRIGGERS) as AutoTrigger[]).map((trig) => {
          const rows = (list.data ?? []).filter((a) => a.trigger === trig);
          if (!rows.length) return null;
          return (
            <div key={trig}>
              <div className="mt-2 mb-1 flex items-center gap-1.5 text-[11.5px] font-semibold tracking-wider text-mist-400 uppercase"><Zap className="size-3.5 text-gold-400" />{AUTO_TRIGGERS[trig]}</div>
              {rows.map((a) => (
                <div key={a.id} className="mb-1.5 flex items-center gap-3 rounded-lg border border-ink-700 px-3 py-2 text-[13px]">
                  <Toggle checked={!!a.active} onChange={(v) => act(() => setAutomationActive(a.id, v), v ? 'Enchaînement activé' : 'Enchaînement désactivé').then(list.reload)} />
                  <div className="min-w-0 flex-1">
                    <div className={a.active ? 'font-medium' : 'font-medium text-mist-500'}>{a.name}</div>
                    <div className="flex items-center gap-1.5 text-[12px] text-mist-400"><ArrowRight className="size-3" />{summary(a)}</div>
                  </div>
                  {!!a.runs && <Badge title="Nombre de fois où il a agi">{a.runs}×</Badge>}
                  <IconButton title="Modifier" onClick={() => setEdit(a)}><Pencil className="size-4" /></IconButton>
                  <IconButton title="Supprimer" onClick={async () => (await confirm({ title: `Supprimer « ${a.name} » ?`, text: 'Les tâches déjà créées sont gardées.', danger: true, confirm: 'Supprimer' })) && act(() => deleteAutomation(a.id), 'Enchaînement supprimé').then(list.reload)}><Trash2 className="size-4" /></IconButton>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </Modal>
  );
}

function AutomationForm({ draft, onBack, onSaved }: { draft: Draft; onBack: () => void; onSaved: () => void }) {
  const [a, setA] = useState<Draft>(draft);
  const labels = useAsync(() => listTodoLabels(), []);
  const tpls = useAsync(() => listTodoTemplates(), []);
  return (
    <Modal open onClose={onBack} size="lg" title={a.id ? 'Modifier l’enchaînement' : 'Nouvel enchaînement'}
      footer={<><Button variant="ghost" onClick={onBack}>Retour</Button><Button variant="gold" onClick={() => act(() => saveAutomation(a), 'Enchaînement enregistré').then((r) => { if (r !== undefined) onSaved(); })}>Enregistrer</Button></>}>
      <div className="space-y-4">
        <Field label="Nom"><Input autoFocus value={a.name} placeholder="ex. Mariage signé : mail de bienvenue" onChange={(e) => setA({ ...a, name: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Quand"><Select value={a.trigger} onChange={(e) => setA({ ...a, trigger: e.target.value as AutoTrigger })}>
            {(Object.keys(AUTO_TRIGGERS) as AutoTrigger[]).map((t) => <option key={t} value={t}>{AUTO_TRIGGERS[t]}</option>)}</Select></Field>
          <Field label="Alors"><Select value={a.action} onChange={(e) => setA({ ...a, action: e.target.value as Draft['action'] })}>
            <option value="task">Créer une tâche</option><option value="template">Appliquer une liste toute prête</option></Select></Field>
        </div>
        {a.action === 'template' ? (
          <Field label="Liste"><Select value={a.template_id ?? ''} onChange={(e) => setA({ ...a, template_id: e.target.value || null })}>
            <option value="">— Choisir —</option>{tpls.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
        ) : (
          <>
            <Field label="Tâche" hint={`Mots remplacés : ${AUTO_PLACEHOLDERS}.`}><Input value={a.task_title ?? ''} placeholder="ex. Envoyer le mail de bienvenue à {client}" onChange={(e) => setA({ ...a, task_title: e.target.value })} /></Field>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Échéance (jours)" hint={offsetLabel(a.offset_days ?? 0)}><Input type="number" value={a.offset_days ?? 0} onChange={(e) => setA({ ...a, offset_days: Math.round(Number(e.target.value) || 0) })} /></Field>
              <Field label="Libellé"><LabelSelect value={a.label_id ?? null} labels={labels.data ?? []} onChange={(v) => setA({ ...a, label_id: v })} /></Field>
              <Field label="Priorité"><PrioritySelect value={a.priority ?? 0} onChange={(v) => setA({ ...a, priority: v })} /></Field>
            </div>
          </>
        )}
        {(
          <Field label="Dates calculées depuis">
            <Select value={a.ref ?? 'event'} onChange={(e) => setA({ ...a, ref: e.target.value as Draft['ref'] })}>
              <option value="event">Le jour de l’événement (signature, validation, paiement…)</option>
              <option value="date">La {refWord(a.trigger)}</option>
            </Select>
          </Field>
        )}
      </div>
    </Modal>
  );
}
