/** Paramètres → Clients : libellés (nom + couleur), seuils et couleurs « absent sans prévenir », période, couleurs des statuts, e-mail d’absence. */
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Flag, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Badge, Button, Card, CardHeader, Field, IconButton, Input, Select, Textarea, useAsync, useConfirm } from './ui';
import { APPT_STATUS, type ApptStatus } from '../services/registrations';
import { deleteTag, listTags, loadFlagSettings, saveFlagSettings, saveTag } from '../services/flags';
import { getSetting, setSetting } from '../services/base';
import { STATUS_DEFAULT_COLORS, TAG_COLORS, levelLabel, sortLevels, type FlagSettings } from '../lib/flags';
import { DEFAULT_NOSHOW_MAIL, NOSHOW_PLACEHOLDERS } from '../lib/invoiceMail';
import { act } from '../lib/act';

function ColorInput({ value, onChange, title }: { value: string; onChange: (c: string) => void; title?: string }) {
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
        <CardHeader title="Clients — libellés, absences et couleurs" subtitle="Les libellés et le drapeau « absent sans prévenir » apparaissent dans les inscrits, le planning, la fiche client et l’import CSV. Jamais en mode présentation."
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

            <div className="pt-3 font-semibold">Couleurs des statuts de rendez-vous</div>
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(APPT_STATUS) as ApptStatus[]).map((k) => (
                <div key={k} className="flex items-center gap-2">
                  <ColorInput value={s.statusColors[k] ?? STATUS_DEFAULT_COLORS[k]} onChange={(c) => setS({ ...s, statusColors: { ...s.statusColors, [k]: c } })} />
                  <Badge color={s.statusColors[k] ?? STATUS_DEFAULT_COLORS[k]}>{APPT_STATUS[k]}</Badge>
                  {s.statusColors[k] && <IconButton title="Couleur d’origine" onClick={() => { const { [k]: _x, ...rest } = s.statusColors; setS({ ...s, statusColors: rest }); }}><RotateCcw className="size-3.5" /></IconButton>}
                </div>
              ))}
            </div>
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
    </div>
  );
}
