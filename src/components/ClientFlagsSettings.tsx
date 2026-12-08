/** Paramètres → Clients : libellés (nom + couleur), seuils et couleurs « absent sans prévenir », période, couleurs des statuts, e-mail d’absence. */
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Flag, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Badge, Button, Card, CardHeader, Field, IconButton, Input, Select, Tabs, Textarea, useAsync, useConfirm, type Tone } from './ui';
import { AT, OT, PT, SOT, ST, TT } from './badges';
import { uid } from '../lib/ids';
import { APPT_STATUS, type ApptStatus } from '../services/registrations';
import { STATUS_DEFAULT_LABELS, deleteTag, listTags, loadFlagSettings, saveFlagSettings, saveTag } from '../services/flags';
import { getSetting, setSetting } from '../services/base';
import { TAG_COLORS, TONE_HEX, levelLabel, sortLevels, type CustomAppt, type FlagSettings, type StatusGroup, type StatusOverride } from '../lib/flags';
import { DEFAULT_NOSHOW_MAIL, NOSHOW_PLACEHOLDERS } from '../lib/invoiceMail';
import { act } from '../lib/act';

export function ColorInput({ value, onChange, title }: { value: string; onChange: (c: string) => void; title?: string }) {
  return <input type="color" title={title ?? 'Couleur'} value={value} onChange={(e) => onChange(e.target.value)}
    className="size-8 shrink-0 cursor-pointer rounded-lg border border-ink-600 bg-ink-800 p-0.5" />;
}

export function ClientFlagsSettings() {
  const confirm = useConfirm();
  const ref = useRef<HTMLDivElement>(null);
  const [sp] = useSearchParams();
  const tags = useAsync(() => listTags(), []);
  const init = useAsync(async () => ({ s: await loadFlagSettings(), mail: await getSetting('noshow_mail_body') }), []);
  const [s, setS] = useState<FlagSettings | null>(null);
  const [mail, setMail] = useState<string | null>(null);
  const [newTag, setNewTag] = useState({ name: '', color: TAG_COLORS[0] });
  useEffect(() => { if (init.data && !s) { setS(init.data.s); setMail(init.data.mail); } }, [init.data, s]);
  const ready = !!s;
  useEffect(() => { if (ready && sp.get('tab') === 'clients') ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [sp, ready]);
  if (!s) return null;
  const dirty = JSON.stringify(s) !== JSON.stringify(init.data?.s) || (mail ?? '') !== (init.data?.mail ?? '');
  const save = () => act(async () => { await saveFlagSettings({ ...s, levels: sortLevels(s.levels) }); await setSetting('noshow_mail_body', mail ?? ''); await init.reload(); }, 'Réglages clients enregistrés').then(() => setS(null));
  const setLevel = (i: number, p: Partial<FlagSettings['levels'][number]>) => setS({ ...s, levels: s.levels.map((l, j) => (j === i ? { ...l, ...p } : l)) });
  return (
    <div ref={ref} className="col-span-2 scroll-mt-4">
      <Card>
        <CardHeader title="Clients — libellés et absences" subtitle="Les libellés et le drapeau « absent sans prévenir » apparaissent dans les inscrits, le planning, la fiche client et l’import CSV. Jamais en mode présentation."
          actions={dirty && <Button variant="gold" onClick={save}>Enregistrer</Button>} />
        <div className="grid grid-cols-2 gap-6 px-5 pb-5 text-[13px]">
          <div className="space-y-3">
            <div className="font-semibold">Mes libellés</div>
            {tags.data?.map((t) => (
              <div key={t.id} className="flex items-center gap-2">
                <ColorInput value={t.color} onChange={(c) => act(() => saveTag({ ...t, color: c })).then(tags.reload)} />
                <Input defaultValue={t.name} onBlur={(e) => e.target.value.trim() !== t.name && act(() => saveTag({ ...t, name: e.target.value }), 'Libellé renommé').then(tags.reload)} />
                <Badge color={t.color} className="shrink-0">{t.name}</Badge>
                <span className="w-16 shrink-0 text-right text-[11.5px] text-mist-400">{t.families} client(s)</span>
                <IconButton title="Supprimer ce libellé" onClick={async () => (await confirm({ title: `Supprimer le libellé « ${t.name} » ?`, text: t.families ? `Il sera retiré de ${t.families} client(s).` : undefined, danger: true, confirm: 'Supprimer' })) && act(() => deleteTag(t.id), 'Libellé supprimé').then(tags.reload)}><Trash2 className="size-4" /></IconButton>
              </div>
            ))}
            <div className="flex items-center gap-2">
              <ColorInput value={newTag.color} onChange={(c) => setNewTag({ ...newTag, color: c })} />
              <Input placeholder="Nouveau libellé (ex. Client fidèle, Retard fréquent…)" value={newTag.name} onChange={(e) => setNewTag({ ...newTag, name: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && newTag.name.trim() && act(() => saveTag(newTag), 'Libellé créé').then((id) => { if (id) { setNewTag({ name: '', color: TAG_COLORS[((tags.data?.length ?? 0) + 1) % TAG_COLORS.length] }); tags.reload(); } })} />
              <Button icon={<Plus className="size-4" />} disabled={!newTag.name.trim()} onClick={() => act(() => saveTag(newTag), 'Libellé créé').then((id) => { if (id) { setNewTag({ name: '', color: TAG_COLORS[((tags.data?.length ?? 0) + 1) % TAG_COLORS.length] }); tags.reload(); } })}>Créer</Button>
            </div>
            <div className="flex flex-wrap gap-1">{TAG_COLORS.map((c) => <button key={c} type="button" title="Couleur rapide" onClick={() => setNewTag({ ...newTag, color: c })} className="size-5 rounded-full ring-offset-2 ring-offset-ink-900 hover:ring-2 hover:ring-mist-400" style={{ background: c }} />)}</div>

          </div>

          <div className="space-y-3">
            <div className="font-semibold">Absent sans prévenir</div>
            <div className="text-[12px] text-mist-400">Compte les inscriptions au statut « Absent » (« Annulé » = a prévenu, non compté). Le niveau le plus haut atteint donne la couleur du drapeau.</div>
            {s.levels.map((l, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="text-mist-300">Dès</span>
                <Input type="number" min={1} className="w-16" value={l.min} onChange={(e) => setLevel(i, { min: Math.max(1, Math.round(Number(e.target.value) || 1)) })} />
                <span className="text-mist-300">absence(s)</span>
                <ColorInput value={l.color} onChange={(c) => setLevel(i, { color: c })} />
                <Input className="flex-1" placeholder="Texte (facultatif)" value={l.label ?? ''} onChange={(e) => setLevel(i, { label: e.target.value })} title="Texte du drapeau (facultatif)" />
                <Badge color={l.color} className="shrink-0"><Flag className="size-3" fill="currentColor" />{levelLabel(l, l.min)}</Badge>
                <IconButton title="Supprimer ce seuil" onClick={() => setS({ ...s, levels: s.levels.filter((_, j) => j !== i) })}><Trash2 className="size-4" /></IconButton>
              </div>
            ))}
            <Button size="sm" variant="subtle" icon={<Plus className="size-3.5" />} onClick={() => setS({ ...s, levels: [...s.levels, { min: (Math.max(0, ...s.levels.map((l) => l.min)) + 1), color: '#7f1d1d' }] })}>Ajouter un seuil</Button>
            <Field label="Absences prises en compte">
              <Select value={String(s.periodMonths)} onChange={(e) => setS({ ...s, periodMonths: Number(e.target.value) })}>
                <option value="0">Toujours</option>
                {[6, 12, 18, 24, 36, 60].map((m) => <option key={m} value={m}>Sur les {m < 12 ? `${m} derniers mois` : m % 12 ? `${m} derniers mois` : `${m / 12} dernière${m > 12 ? 's' : ''} année${m > 12 ? 's' : ''}`}</option>)}
              </Select>
            </Field>
            <Field label="E-mail « absent sans prévenir »" hint={`Bouton sur la ligne d’un inscrit au statut « Absent ». Objet : « Votre rendez-vous – séance – MF/1.2 ». Variables : ${NOSHOW_PLACEHOLDERS}`}>
              <Textarea rows={9} value={mail || DEFAULT_NOSHOW_MAIL} onChange={(e) => setMail(e.target.value)} />
            </Field>
          </div>
        </div>
      </Card>
      <Card className="mt-5">
        <CardHeader title="Statuts — noms et couleurs" subtitle="Renommez et recolorez les statuts partout dans l’application (listes, planning, fiches, PDF, CSV). Le fonctionnement ne change pas : seul l’affichage change."
          actions={dirty && <Button variant="gold" onClick={save}>Enregistrer</Button>} />
        <StatusEditor s={s} setS={setS} />
      </Card>
    </div>
  );
}

const GROUP_LABEL: Record<StatusGroup, string> = { appt: 'Rendez-vous', session: 'Séances', order: 'Commandes', payment: 'Paiements', task: 'Postproduction', supplier: 'Commandes fournisseur' };
const GROUP_TONES: Record<StatusGroup, Record<string, Tone>> = { appt: AT, session: ST, order: OT, payment: PT, task: TT, supplier: SOT };

function StatusEditor({ s, setS }: { s: FlagSettings; setS: (s: FlagSettings) => void }) {
  const [g, setG] = useState<StatusGroup>('appt');
  const ov = s.status[g] ?? {};
  const set = (k: string, p: StatusOverride | null) => {
    const cur = { ...ov };
    const next = p ? { ...cur[k], ...p } : {};
    if (!next.label?.trim()) delete next.label;
    if (!next.color) delete next.color;
    if (Object.keys(next).length) cur[k] = next; else delete cur[k];
    setS({ ...s, status: { ...s.status, [g]: cur } });
  };
  const setCustom = (i: number, p: Partial<CustomAppt>) => setS({ ...s, customAppt: s.customAppt.map((c, j) => (j === i ? { ...c, ...p } : c)) });
  return (
    <div className="px-5 pb-5 text-[13px]">
      <Tabs className="mb-4" value={g} onChange={setG} tabs={(Object.keys(GROUP_LABEL) as StatusGroup[]).map((id) => ({ id, label: GROUP_LABEL[id], count: Object.keys(s.status[id] ?? {}).length + (id === 'appt' ? s.customAppt.length : 0) || undefined }))} />
      <div className="grid grid-cols-2 gap-x-8 gap-y-2">
        {Object.keys(STATUS_DEFAULT_LABELS[g]).map((k) => {
          const color = ov[k]?.color ?? TONE_HEX[GROUP_TONES[g][k]] ?? '#cbd5e1';
          return (
            <div key={k} className="flex items-center gap-2">
              <ColorInput value={color} onChange={(c) => set(k, { color: c })} />
              <Input className="flex-1" value={ov[k]?.label ?? ''} placeholder={STATUS_DEFAULT_LABELS[g][k]} onChange={(e) => set(k, { label: e.target.value })} />
              <Badge color={ov[k]?.color} tone={GROUP_TONES[g][k]} className="shrink-0">{ov[k]?.label?.trim() || STATUS_DEFAULT_LABELS[g][k]}</Badge>
              <IconButton title="Nom et couleur d’origine" disabled={!ov[k]} onClick={() => set(k, null)}><RotateCcw className="size-3.5" /></IconButton>
            </div>
          );
        })}
      </div>
      {g === 'appt' && (
        <div className="mt-5 space-y-2">
          <div className="font-semibold">Mes statuts de rendez-vous</div>
          <div className="text-[12px] text-mist-400">Chaque statut ajouté « fonctionne comme » un statut existant : par ex. « Reporté » comme « Annulé » (pas compté comme absence), « En retard » comme « À venir ». S’il est supprimé, les inscriptions reprennent ce statut.</div>
          {s.customAppt.map((c, i) => (
            <div key={c.id} className="flex items-center gap-2">
              <ColorInput value={c.color} onChange={(x) => setCustom(i, { color: x })} />
              <Input className="w-56" value={c.name} placeholder="Nom du statut" onChange={(e) => setCustom(i, { name: e.target.value })} />
              <span className="text-mist-400">fonctionne comme</span>
              <Select className="w-44" value={c.base} onChange={(e) => setCustom(i, { base: e.target.value as ApptStatus })}>
                {(Object.keys(APPT_STATUS) as ApptStatus[]).map((k) => <option key={k} value={k}>{APPT_STATUS[k]}</option>)}</Select>
              <Badge color={c.color} className="shrink-0">{c.name || '…'}</Badge>
              <IconButton title="Supprimer ce statut" onClick={() => setS({ ...s, customAppt: s.customAppt.filter((_, j) => j !== i) })}><Trash2 className="size-4" /></IconButton>
            </div>
          ))}
          <Button size="sm" variant="subtle" icon={<Plus className="size-3.5" />} onClick={() => setS({ ...s, customAppt: [...s.customAppt, { id: uid(), name: '', color: TAG_COLORS[(s.customAppt.length + 5) % TAG_COLORS.length], base: 'a_venir' }] })}>Ajouter un statut</Button>
        </div>
      )}
    </div>
  );
}
