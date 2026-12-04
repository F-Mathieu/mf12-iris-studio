import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, EyeOff, Link2, RefreshCw, Smartphone, UserPlus, X } from 'lucide-react';
import { Badge, Button, Empty, Loading, Modal, Segmented, Select, Toggle, useAsync, cx } from './ui';
import { familyRegistrations, linkFamily, linkRegistration, listPhoneEvents, native, phoneCounts, phoneSettings, registerFromEvent, rejectSuggestion,
  savePhoneSettings, setIgnored, syncNow, unlinkRegistration, upcomingSessions, type CalStatus, type PhoneEventRow, type SyncResult } from '../services/phoneCalendar';
import { searchFamilies } from '../services/families';
import { addDays } from '../lib/compta';
import { fmtDate } from '../lib/format';
import { todayIso } from '../lib/ids';
import { act } from '../lib/act';

const STATUS_TEXT: Record<CalStatus, string> = {
  full: 'Accès autorisé', notDetermined: 'Accès pas encore demandé', denied: 'Accès refusé — Réglages Système → Confidentialité et sécurité → Calendriers → activer MF12 Studio',
  restricted: 'Accès bloqué par le Mac', writeOnly: 'Accès en écriture seulement — choisissez « Accès complet » dans Réglages Système → Calendriers', unsupported: 'Disponible dans l’app Mac seulement', unknown: 'État inconnu',
};
export const syncText = (r: SyncResult) => `${r.added} nouveau(x), ${r.updated} modifié(s), ${r.removed} supprimé(s)${r.linked ? `, ${r.linked} relié(s) à un client` : ''}${r.moved ? `, ${r.moved} RDV déplacé(s)` : ''}`;

/** Automatic sync: at start, then every 15 min while the app is open (mounted once in the layout). */
export function PhoneAutoSync() {
  useEffect(() => {
    const run = () => { syncNow().catch(() => undefined); };
    const t0 = setTimeout(run, 4000);
    const t = setInterval(run, 15 * 60 * 1000);
    const onFocus = () => run();
    window.addEventListener('focus', onFocus);
    return () => { clearTimeout(t0); clearInterval(t); window.removeEventListener('focus', onFocus); };
  }, []);
  return null;
}

/** Access, calendars to read, automatic sync (Settings + first use). */
export function PhoneSetup({ onChanged }: { onChanged?: () => void }) {
  const st = useAsync(() => native.status(), []);
  const cfg = useAsync(() => phoneSettings(), []);
  const cals = useAsync(async () => (st.data === 'full' ? native.calendars() : []), [st.data]);
  if (!st.data || !cfg.data) return <Loading />;
  const s = cfg.data;
  const save = (p: Parameters<typeof savePhoneSettings>[0], msg?: string) => act(() => savePhoneSettings(p), msg ?? 'Réglage enregistré').then(() => { cfg.reload(); onChanged?.(); });
  const ask = () => act(async () => { const ok = await native.request(); st.reload(); if (!ok) throw new Error('Accès refusé. Autorisez MF12 Studio dans Réglages Système → Confidentialité et sécurité → Calendriers.'); }, 'Accès au Calendrier autorisé');
  const sync = () => act(async () => { const r = await syncNow(true); cfg.reload(); onChanged?.(); return r; }, (r) => (r ? `Synchronisé : ${syncText(r)}` : 'Rien à synchroniser'));
  const toggleCal = (id: string) => save({ calendars: s.calendars.includes(id) ? s.calendars.filter((c) => c !== id) : [...s.calendars, id] });
  const bySource = new Map<string, NonNullable<typeof cals.data>>();
  for (const c of cals.data ?? []) bySource.set(c.source, [...(bySource.get(c.source) ?? []), c]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Badge tone={st.data === 'full' ? 'green' : st.data === 'denied' || st.data === 'writeOnly' ? 'red' : 'amber'}>{STATUS_TEXT[st.data]}</Badge>
        {st.data !== 'full' && st.data !== 'unsupported' && <Button size="sm" variant="gold" onClick={ask}>Autoriser l’accès au Calendrier</Button>}
        {st.data === 'full' && <Toggle checked={s.enabled} onChange={(b) => save({ enabled: b }, b ? 'Synchronisation automatique activée' : 'Synchronisation automatique désactivée')} label="Synchroniser automatiquement (ouverture de l’app, puis toutes les 15 min)" />}
      </div>
      {st.data === 'full' && (
        <>
          <div>
            <div className="mb-1.5 text-[12.5px] text-mist-400">Calendriers à lire {s.calendars.length ? `(${s.calendars.length})` : '(aucun coché = tous)'} — cochez seulement ceux de vos rendez-vous pro.</div>
            <div className="grid grid-cols-3 gap-x-6 gap-y-1">{[...bySource.entries()].map(([src, list]) => (
              <div key={src} className="space-y-1"><div className="text-[11.5px] font-semibold uppercase tracking-wider text-mist-500">{src || 'Sur ce Mac'}</div>
                {list.map((c) => <label key={c.id} className="flex cursor-pointer items-center gap-2 text-[13px]"><input type="checkbox" className="accent-[#b89b68]" checked={s.calendars.includes(c.id)} onChange={() => toggleCal(c.id)} />{c.title}</label>)}</div>
            ))}</div>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[12.5px] text-mist-400">
            <Button size="sm" variant="subtle" icon={<RefreshCw className="size-3.5" />} onClick={sync}>Synchroniser maintenant</Button>
            <span>Période lue : {s.pastDays} jours passés → {s.futureDays} jours à venir</span>
            <span>{s.lastSync ? `Dernière synchro : ${fmtDate(s.lastSync)} ${s.lastSync.slice(11, 16)}` : 'Jamais synchronisé'}</span>
            {s.lastError && <span className="text-red-300">{s.lastError}</span>}
          </div>
        </>
      )}
    </div>
  );
}

/** « iPhone » button of the Agenda: events to link to a client / a session. */
export function PhoneEventsButton({ onChanged }: { onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const c = useAsync(() => phoneCounts(), [open]);
  return (
    <>
      <Button variant="outline" icon={<Smartphone className="size-4" />} onClick={() => setOpen(true)} title="Rendez-vous lus dans le Calendrier de l’iPhone : relier à un client et à une séance">
        iPhone{c.data?.todo ? ` (${c.data.todo} à relier)` : ''}</Button>
      {open && <PhoneEventsDialog onClose={() => { setOpen(false); onChanged(); }} />}
    </>
  );
}

export function PhoneEventsDialog({ onClose }: { onClose: () => void }) {
  const today = todayIso();
  const [filter, setFilter] = useState<'todo' | 'all' | 'ignored'>('todo');
  const [setup, setSetup] = useState(false);
  const cfg = useAsync(() => Promise.all([phoneSettings(), native.status()]), [setup]);
  const list = useAsync(() => listPhoneEvents(addDays(today, -7), addDays(today, 180), { ignored: filter === 'ignored' }), [filter]);
  const rows = (list.data ?? []).filter((r) => filter === 'all' ? !r.ignored : filter === 'ignored' ? !!r.ignored : !r.ignored && !r.registration_id);
  const sync = () => act(async () => { const r = await syncNow(true); list.reload(); return r; }, (r) => (r ? `Synchronisé : ${syncText(r)}` : 'Activez d’abord l’accès'));
  const ready = cfg.data && cfg.data[1] === 'full' && cfg.data[0].enabled;
  return (
    <Modal open onClose={onClose} size="xl" title="Rendez-vous de l’iPhone"
      subtitle="Lus dans le Calendrier du Mac (synchronisé avec l’iPhone), en lecture seule. Reliez-les à une famille et à une séance : le RDV de l’inscription suit alors l’iPhone."
      footer={<><Button variant="ghost" icon={<Smartphone className="size-4" />} onClick={() => setSetup((x) => !x)}>{setup ? 'Masquer les réglages' : 'Réglages'}</Button>
        <Button variant="ghost" icon={<RefreshCw className="size-4" />} onClick={sync}>Synchroniser</Button><div className="flex-1" /><Button onClick={onClose}>Fermer</Button></>}>
      {(setup || (cfg.data && !ready)) && <div className="mb-4 rounded-xl border border-ink-700 bg-ink-900 p-4"><PhoneSetup onChanged={() => { cfg.reload(); list.reload(); }} /></div>}
      <div className="mb-3 flex items-center gap-3">
        <Segmented value={filter} onChange={setFilter} options={[{ id: 'todo', label: 'À relier' }, { id: 'all', label: 'Tous' }, { id: 'ignored', label: 'Ignorés' }]} />
        <span className="text-[12.5px] text-mist-400">{rows.length} rendez-vous (7 jours passés → 6 mois)</span>
      </div>
      {!list.data ? <Loading /> : !rows.length ? <Empty icon={<Smartphone className="size-5" />} title={filter === 'todo' ? 'Tout est relié' : 'Aucun rendez-vous'} text={filter === 'todo' ? 'Les rendez-vous reconnus (téléphone ou e-mail dans le titre / les notes, même jour qu’une inscription) se relient tout seuls.' : 'Synchronisez ou choisissez d’autres calendriers dans les réglages.'} />
        : <div className="space-y-2">{rows.map((r) => <PhoneRow key={r.id} r={r} today={today} onChanged={list.reload} />)}</div>}
    </Modal>
  );
}

function PhoneRow({ r, today, onChanged }: { r: PhoneEventRow; today: string; onChanged: () => void }) {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const found = useAsync(async () => (q.trim().length >= 2 ? searchFamilies(q, 8) : []), [q]);
  const regs = useAsync(async () => (r.family_id ? familyRegistrations(r.family_id) : []), [r.family_id]);
  const sessions = useAsync(async () => (r.family_id && !r.registration_id ? upcomingSessions(r.date) : []), [r.family_id, r.registration_id]);
  const done = (p: Promise<unknown>, msg: string) => act(() => p, msg).then(onChanged);
  return (
    <div className={cx('rounded-xl border bg-ink-900 p-3', r.registration_id ? 'border-ink-700/60' : 'border-ink-700', r.date < today && 'opacity-70')}>
      <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
        <div className="w-36 shrink-0"><div className="text-[13px] font-medium">{fmtDate(r.date, { weekday: 'short', day: 'numeric', month: 'short' })}</div>
          <div className="text-[12.5px] text-mist-400 tabular">{r.all_day ? 'Toute la journée' : `${r.time}${r.end_time ? `–${r.end_time}` : ''}`}</div></div>
        <div className="min-w-[220px] flex-1">
          <div className="font-medium">{r.title}</div>
          <div className="text-[12px] text-mist-400">{[r.calendar, r.location].filter(Boolean).join(' · ')}</div>
          {r.notes && <div className="mt-0.5 line-clamp-2 text-[12px] text-mist-500">{r.notes}</div>}
        </div>
        <div className="w-[330px] space-y-1.5 text-[12.5px]">
          {r.family_id ? (
            <div className="flex items-center gap-2"><Badge tone="green">{[r.first, r.family].filter(Boolean).join(' ')}</Badge>
              <button title="Délier la famille" className="text-mist-500 hover:text-red-300" onClick={() => done(linkFamily(r.id, null), 'Famille déliée')}><X className="size-3.5" /></button></div>
          ) : r.suggested_family_id ? (
            <div className="flex flex-wrap items-center gap-2"><span className="text-amber-300">Famille {r.suggested} ?</span>
              <Button size="sm" variant="subtle" icon={<Check className="size-3.5" />} onClick={() => done(linkFamily(r.id, r.suggested_family_id), `Relié à ${r.suggested}`)}>Oui</Button>
              <Button size="sm" variant="ghost" onClick={() => done(rejectSuggestion(r.id), 'Suggestion écartée')}>Non</Button></div>
          ) : (
            <div className="relative">
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Relier à une famille (nom, téléphone…)"
                className="w-full rounded-lg border border-ink-600 bg-ink-850 px-2.5 py-1.5 text-[12.5px] outline-none focus:border-gold-500/60" />
              {!!found.data?.length && <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-ink-600 bg-ink-850 shadow-xl">{found.data.map((f) => (
                <button key={f.id} className="block w-full px-2.5 py-1.5 text-left hover:bg-ink-700" onClick={() => { setQ(''); done(linkFamily(r.id, f.id), `Relié à ${f.name}`); }}>
                  {[f.contact_first_name, f.name].filter(Boolean).join(' ')}<span className="text-mist-500">{f.phone ? ` · ${f.phone}` : ''}</span></button>))}</div>}
            </div>
          )}
          {r.family_id && (r.registration_id ? (
            <div className="flex items-center gap-2"><Link2 className="size-3.5 text-emerald-300" /><button className="text-emerald-300 hover:underline" onClick={() => nav(`/seances/${r.session_id}?tab=inscrits`)}>{r.session}</button>
              <button title="Délier la séance" className="text-mist-500 hover:text-red-300" onClick={() => done(unlinkRegistration(r.id), 'Séance déliée')}><X className="size-3.5" /></button></div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {!!regs.data?.length && <Select className="h-8 w-44 text-[12.5px]" value="" onChange={(e) => e.target.value && done(linkRegistration(r.id, e.target.value), 'Relié à l’inscription (RDV mis à jour)')}>
                <option value="">Relier à une inscription…</option>{regs.data.map((g) => <option key={g.id} value={g.id}>{g.session}{g.date ? ` (${fmtDate(g.date)})` : ''}</option>)}</Select>}
              {!!sessions.data?.length && <Select className="h-8 w-44 text-[12.5px]" value="" onChange={(e) => e.target.value && done(registerFromEvent(r.id, e.target.value), 'Famille inscrite avec ce RDV')}>
                <option value="">Inscrire à une séance…</option>{sessions.data.filter((x) => !regs.data?.some((g) => g.session_id === x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}{x.date ? ` (${fmtDate(x.date)})` : ''}</option>)}</Select>}
            </div>
          ))}
        </div>
        <div className="flex items-start">
          {r.ignored ? <Button size="sm" variant="ghost" icon={<UserPlus className="size-3.5" />} onClick={() => done(setIgnored(r.id, false), 'Rendez-vous rétabli')}>Rétablir</Button>
            : <Button size="sm" variant="ghost" icon={<EyeOff className="size-3.5" />} title="Rendez-vous perso : ne plus le proposer ni l’afficher dans l’Agenda" onClick={() => done(setIgnored(r.id, true), 'Rendez-vous ignoré')}>Ignorer</Button>}
        </div>
      </div>
    </div>
  );
}
