import { useEffect, useMemo, useRef, useState } from 'react';
import { Mail, MessageSquare, RotateCcw, Save } from 'lucide-react';
import { Badge, Button, Card, Loading, PageHeader, Segmented, Textarea, cx, useAsync, useConfirm, useDebounced } from '../components/ui';
import { FamilyPick } from '../components/TodoList';
import { VAR_HELP, fillTemplate, mailTemplates, previewVars, saveMailTemplate, saveTuText, tuText } from '../services/mailTemplates';
import { toTu } from '../lib/tutoiement';
import { one } from '../services/base';
import { act } from '../lib/act';

/** Paramètres → Modèles d'e-mails : tous les textes au même endroit, aperçu pour un vrai client. */
export default function MailTemplates() {
  const list = useAsync(() => mailTemplates(), []);
  const confirm = useConfirm();
  const [key, setKey] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [fam, setFam] = useState<{ id: string | null; name: string }>({ id: null, name: '' });
  const ref = useRef<HTMLTextAreaElement>(null);
  // default client for the preview: the one with the latest order
  useEffect(() => { void one<{ id: string; name: string }>('SELECT f.id, f.name FROM orders o JOIN families f ON f.id=o.family_id ORDER BY o.created_at DESC LIMIT 1').then((f) => f && setFam({ id: f.id, name: f.name })); }, []);
  const [form, setForm] = useState<'vous' | 'tu'>('vous');
  const t = list.data?.find((x) => x.key === (key ?? list.data?.[0]?.key));
  const tu = useAsync(async () => (t ? tuText(t.key) : null), [t?.key, list.data]);
  const base = form === 'tu' ? tu.data?.text ?? '' : t?.text ?? '';
  useEffect(() => { if (t) setText(base); }, [t?.key, list.data, form, tu.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const vars = useAsync(() => previewVars(fam.id), [fam.id]);
  const dText = useDebounced(text, 150);
  // « tu »: the values (RIB sentence…) are converted too, as when the e-mail is composed
  const preview = useMemo(() => (vars.data ? (form === 'tu' ? toTu(fillTemplate(dText, vars.data)) : fillTemplate(dText, vars.data)) : ''), [dText, vars.data, form]);
  const subject = useMemo(() => (t && vars.data ? (form === 'tu' ? toTu(fillTemplate(t.subject, vars.data)) : fillTemplate(t.subject, vars.data)) : ''), [t, vars.data, form]);
  if (!list.data || !t) return <Loading />;
  const dirty = text !== base;
  const autoTu = toTu(t.text);
  const groups = [...new Set(list.data.map((x) => x.group))];
  const pick = async (k: string) => {
    if (dirty && !(await confirm({ title: 'Modifications non enregistrées', text: 'Quitter ce modèle sans enregistrer ?', confirm: 'Quitter' }))) return;
    setKey(k);
  };
  const pickForm = async (f: 'vous' | 'tu') => {
    if (dirty && !(await confirm({ title: 'Modifications non enregistrées', text: 'Changer de version sans enregistrer ?', confirm: 'Changer' }))) return;
    setForm(f);
  };
  const insert = (v: string) => {
    const el = ref.current; const tag = `{${v}}`;
    if (!el) { setText(text + tag); return; }
    const a = el.selectionStart, b = el.selectionEnd;
    setText(text.slice(0, a) + tag + text.slice(b));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + tag.length, a + tag.length); });
  };
  const unknown = [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((v) => !t.vars.includes(v));
  return (
    <>
      <PageHeader title="Modèles d’e-mails" subtitle="Tous les textes envoyés depuis l’app. Les e-mails s’ouvrent dans Mail : vous relisez et cliquez sur Envoyer." />
      <div className="flex gap-5">
        <nav className="w-72 shrink-0 space-y-4">
          {groups.map((g) => (
            <div key={g}>
              <div className="mb-1 px-2 text-[11px] font-semibold tracking-wider text-mist-400 uppercase">{g}</div>
              {list.data!.filter((x) => x.group === g).map((x) => (
                <button key={x.key} onClick={() => pick(x.key)}
                  className={cx('flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px]', x.key === t.key ? 'bg-ink-800 text-gold-200' : 'text-mist-200 hover:bg-ink-850')}>
                  {x.sms ? <MessageSquare className="size-3.5 shrink-0 text-mist-400" /> : <Mail className="size-3.5 shrink-0 text-mist-400" />}
                  <span className="min-w-0 flex-1 truncate">{x.label}</span>
                  {x.custom && <span className="size-1.5 rounded-full bg-gold-400" title="Texte personnalisé" />}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="min-w-0 flex-1 space-y-4">
          <Card className="p-5">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-[16px] font-semibold">{t.label} {form === 'tu' ? (tu.data?.custom ? <Badge tone="gold">« tu » écrit à la main</Badge> : <Badge>« tu » automatique</Badge>) : t.custom ? <Badge tone="gold">personnalisé</Badge> : <Badge>texte d’origine</Badge>}</div>
                <div className="text-[12.5px] text-mist-400">Utilisé : {t.where}{t.universe ? ' · peut être remplacé par univers (Catalogue → univers)' : ''}</div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Segmented value={form} onChange={(f) => pickForm(f as 'vous' | 'tu')} options={[{ id: 'vous', label: 'Vous' }, { id: 'tu', label: 'Tu' }]} />
                {form === 'vous' ? (
                  <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} disabled={text.trim() === t.def.trim()}
                    onClick={async () => (await confirm({ title: 'Revenir au texte d’origine ?', text: 'Votre texte personnalisé sera remplacé.', confirm: 'Revenir' })) && setText(t.def)}>Texte d’origine</Button>
                ) : (
                  <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} disabled={text.trim() === autoTu.trim()} title="Version « tu » calculée à partir du texte « vous »"
                    onClick={() => setText(autoTu)}>Version automatique</Button>
                )}
                <Button size="sm" variant="gold" icon={<Save className="size-3.5" />} disabled={!dirty}
                  onClick={() => act(() => (form === 'tu' ? saveTuText(t.key, text) : saveMailTemplate(t.key, text)), form === 'tu' ? 'Version « tu » enregistrée' : 'Modèle enregistré').then(() => { list.reload(); tu.reload(); })}>Enregistrer</Button>
              </div>
            </div>
            {form === 'tu' && <div className="mb-2 rounded-lg bg-ink-850 px-3 py-2 text-[12px] text-mist-300">Version envoyée aux clients au tutoiement (fiche client → Tutoiement). Par défaut, elle est calculée automatiquement à partir du texte « vous » : relisez-la et corrigez-la si besoin.</div>}
            <div className="mb-2 flex flex-wrap gap-1.5">
              {t.vars.map((v) => (
                <button key={v} onClick={() => insert(v)} title={VAR_HELP[v]} className="rounded-md border border-ink-700 bg-ink-850 px-1.5 py-0.5 font-mono text-[11.5px] text-gold-200 hover:border-gold-400">{`{${v}}`}</button>
              ))}
              <span className="self-center text-[11.5px] text-mist-500">cliquez pour insérer</span>
            </div>
            <Textarea ref={ref} rows={t.sms ? 5 : 14} value={text} onChange={(e) => setText(e.target.value)} className="font-mono text-[12.5px]" />
            {!!unknown.length && <div className="mt-2 text-[12px] text-amber-300">Variable inconnue pour ce modèle : {[...new Set(unknown)].map((u) => `{${u}}`).join(', ')} (elle restera telle quelle).</div>}
            {t.sms && <div className="mt-1 text-[11.5px] text-mist-400">{preview.length} caractères{preview.length > 160 ? ` (${Math.ceil(preview.length / 153)} SMS)` : ''}</div>}
          </Card>
          <Card className="p-5">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
              <div className="text-[13px] font-semibold">Aperçu</div>
              <div className="flex w-80 justify-end"><FamilyPick value={fam.id} name={fam.name} onChange={(id, name) => setFam({ id, name: name ?? '' })} onTyped={(name) => setFam({ id: null, name })} /></div>
            </div>
            <div className="rounded-xl bg-white p-5 text-[13.5px] leading-relaxed text-neutral-800">
              {!t.sms && <div className="mb-3 border-b border-neutral-200 pb-2 text-[12.5px] text-neutral-500"><b className="text-neutral-700">Objet :</b> {subject}</div>}
              <div className="whitespace-pre-line">{preview}</div>
            </div>
            <div className="mt-2 text-[11.5px] text-mist-400">Aperçu avec la dernière commande du client choisi. Les lignes dont la variable est vide (ex. pas de lien d’avis) sont retirées à l’envoi.</div>
          </Card>
        </div>
      </div>
    </>
  );
}
