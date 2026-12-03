import { useMemo, useState } from 'react';
import { Lock, Users } from 'lucide-react';
import { Button, ErrorBox, Loading, Modal, SearchInput, useAsync, cx } from '../components/ui';
import { ApptBadge, OrderBadge } from '../components/badges';
import { PinDialog } from '../components/PinDialog';
import { listRegistrations, type RegistrationRow } from '../services/registrations';
import { Configurator } from '../components/Configurator';
import { Lightbox, type LightItem } from '../components/Lightbox';
import { useApp } from '../store';
import { getSession } from '../services/sessions';
import { listExamples, listStyles } from '../services/catalog';
import { act } from '../lib/act';
import { getUniverse } from '../services/universes';
import { getFamily } from '../services/families';
import { ThemeBorder, ThemeParticles, themeClass, themeGreeting } from './themes';

/**
 * Client presentation mode. Only this component tree is mounted while active:
 * no admin route, no cost/margin/supplier, no other family is reachable.
 */
export default function ClientApp() {
  const { client, settings, updateClient, exitClient, leaveClientTo } = useApp();
  const [pinFor, setPinFor] = useState<'exit' | 'switch' | null>(null);
  const [switchOpen, setSwitchOpen] = useState(false);
  const pin = settings.client_pin || '1212';
  const s = useAsync(() => getSession(client!.sessionId), [client?.sessionId]);
  const theme = useAsync(async () => { const id = (s.data as { universe_id?: string | null } | null)?.universe_id; return id ? (await getUniverse(id))?.present_theme ?? null : null; }, [s.data]);
  const fam = useAsync(async () => (client?.familyId ? (await getFamily(client.familyId))?.family.name ?? null : null), [client?.familyId]);
  if (!client) return null;
  const t = theme.data ?? null;
  const greeting = themeGreeting(t);
  return (
    <div className={cx('relative flex h-full flex-col bg-ink-950', themeClass(t))}>
      <ThemeParticles theme={t} />
      <header className="drag-region flex h-16 shrink-0 items-center justify-between border-b border-ink-800 pr-6 pl-24">
        <div className="flex items-baseline gap-4">
          <span className="font-display text-[28px] font-semibold text-gold-400">{settings.business_name || 'MF/1.2'}</span>
          <span className="text-[11px] tracking-[0.3em] text-mist-400">STUDIO</span>
          {s.data && <span className="ml-4 text-[13px] text-mist-300">{s.data.name}</span>}
        </div>
        {greeting && <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 font-display text-[26px] font-semibold text-gold-300 italic">✦ {greeting}{fam.data ? `, famille ${fam.data}` : ''} ✦</div>}
        <div className="no-drag flex items-center gap-1">
          <button className="flex items-center gap-2 rounded-lg px-3 py-2 text-[12.5px] text-mist-400 hover:bg-ink-800 hover:text-mist-100" onClick={() => setPinFor('switch')}><Users className="size-4" />Changer de client</button>
          <button className="flex items-center gap-2 rounded-lg px-3 py-2 text-[12.5px] text-mist-400 hover:bg-ink-800 hover:text-mist-100" onClick={() => setPinFor('exit')}><Lock className="size-4" />Quitter la présentation</button>
        </div>
      </header>
      <ThemeBorder theme={t} />
      <div className="min-h-0 flex-1 p-6">
        {s.error ? <ErrorBox error={s.error} /> : !s.data ? <Loading /> : client.familyId ? (
          <Configurator key={`${client.familyId}-${client.orderId ?? 'new'}`} mode="client" sessionId={client.sessionId} familyId={client.familyId} registrationId={client.registrationId ?? null} orderId={client.orderId}
            onSaved={(r) => act(() => (r.status === 'validee' ? leaveClientTo(`/commandes/${r.id}`) : updateClient({ orderId: r.id })))} />
        ) : <FamilyPicker sessionId={client.sessionId} universeId={(s.data as { universe_id?: string | null }).universe_id ?? null}
          onPick={(r) => act(() => updateClient({ registrationId: r.id, familyId: r.family_id, orderId: r.order_status && r.order_status !== 'annulee' ? r.order_id : null }))} />}
      </div>
      <PinDialog open={!!pinFor} onClose={() => setPinFor(null)}
        subtitle={pinFor === 'switch' ? 'Réservé au photographe — liste des familles' : 'Réservé au photographe'}
        onCode={async (c) => {
          if (pinFor === 'exit') return exitClient(c);
          if (c !== pin) return false;
          setSwitchOpen(true); return true;
        }} />
      {switchOpen && <SwitchFamilyDialog sessionId={client.sessionId} currentId={client.registrationId ?? null} onClose={() => setSwitchOpen(false)}
        onPick={(r) => act(async () => {
          await updateClient({ registrationId: r?.id ?? null, familyId: r?.family_id ?? null, orderId: r && r.order_status && r.order_status !== 'annulee' ? r.order_id : null });
          setSwitchOpen(false);
        })} />}
    </div>
  );
}

/** No family chosen yet: the session's families as big cards (and the montages of the universe, if it has any). */
function FamilyPicker({ sessionId, universeId, onPick }: { sessionId: string; universeId: string | null; onPick: (r: RegistrationRow) => void }) {
  const regs = useAsync(() => listRegistrations(sessionId), [sessionId]);
  const hasStyles = useAsync(async () => (await listStyles(false, universeId)).some((x) => x.active), [universeId]);
  const [q, setQ] = useState('');
  const [showcase, setShowcase] = useState(false);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (regs.data ?? []).filter((r) => r.appt_status !== 'annule' && (!t || `${r.family_name} ${r.contact_first_name ?? ''} ${r.participant_names ?? ''}`.toLowerCase().includes(t)));
  }, [regs.data, q]);
  if (showcase) return <Showcase universeId={universeId} onBack={() => setShowcase(false)} />;
  if (!regs.data) return <Loading />;
  return (
    <div className="h-full overflow-y-auto">
      <h1 className="mb-2 text-center font-display text-[52px] font-semibold">Bienvenue</h1>
      <p className="mb-6 text-center text-[15px] text-mist-300">Touchez votre nom pour découvrir votre sélection.</p>
      <div className="mx-auto mb-6 flex max-w-[640px] gap-2">
        <SearchInput value={q} onChange={setQ} className="flex-1" placeholder="Rechercher un nom…" />
        {hasStyles.data && <Button variant="ghost" onClick={() => setShowcase(true)}>Voir nos créations</Button>}
      </div>
      <div className="mx-auto grid max-w-[1400px] grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4 pb-10">
        {rows.map((r) => (
          <button key={r.id} onClick={() => onPick(r)} className="group rounded-3xl border border-ink-700 bg-ink-850/90 p-6 text-left transition hover:-translate-y-0.5 hover:border-gold-500/60">
            <div className="flex items-start justify-between gap-2">
              <div className="font-display text-[32px] leading-tight font-semibold group-hover:text-gold-300">{r.family_name}</div>
              {r.appt_time && <span className="mt-2 shrink-0 text-[13px] text-mist-400 tabular">{r.appt_time}</span>}
            </div>
            <div className="mt-1 min-h-[20px] text-[14px] text-mist-300">{r.participant_names || (r.contact_first_name ?? '')}</div>
            {r.order_status === 'brouillon' && <div className="mt-3 text-[12.5px] text-gold-300">Sélection en cours</div>}
            {r.order_status === 'validee' && <div className="mt-3 text-[12.5px] text-emerald-300">Commande validée</div>}
          </button>
        ))}
        {!rows.length && <div className="col-span-full py-12 text-center text-[14px] text-mist-400">{regs.data.length ? 'Aucun nom ne correspond.' : 'Aucune famille inscrite à cette séance.'}</div>}
      </div>
    </div>
  );
}

/** Montages of the session's universe (shown on request from the families page). */
function Showcase({ universeId, onBack }: { universeId: string | null; onBack: () => void }) {
  const data = useAsync(async () => ({ styles: (await listStyles(false, universeId)).filter((s) => s.active), examples: await listExamples() }), [universeId]);
  const [light, setLight] = useState<{ items: LightItem[]; i: number } | null>(null);
  if (!data.data) return <Loading />;
  return (
    <div className="h-full overflow-y-auto">
      <div className="mb-2"><Button variant="ghost" onClick={onBack}>← Liste des clients</Button></div>
      <h1 className="mb-8 text-center font-display text-[56px] font-semibold">Nos créations</h1>
      <div className="mx-auto grid max-w-[1500px] grid-cols-[repeat(auto-fill,minmax(340px,1fr))] gap-6 pb-10">
        {data.data.styles.map((s) => {
          const ex = data.data!.examples.filter((e) => e.style_id === s.id);
          const items = ex.map((e) => ({ mediaId: e.media_id, thumb: e.thumb, caption: `${s.name}${e.iris_count ? ` — ${e.iris_count} iris` : ''}` }));
          return (
            <button key={s.id} disabled={!ex.length} onClick={() => setLight({ items, i: 0 })} className="group overflow-hidden rounded-3xl border border-ink-700 bg-ink-850 text-left">
              <div className="aspect-square overflow-hidden bg-ink-800">{ex[0] && <img src={ex[0].thumb} alt="" className="size-full object-cover transition duration-700 group-hover:scale-105" />}</div>
              <div className="p-6"><div className="font-display text-[34px] font-semibold">{s.name}</div><div className="mt-1 text-[14px] text-mist-400">{s.description}</div></div>
            </button>
          );
        })}
      </div>
      <p className="pb-6 text-center text-[13px] text-mist-400">Exemples de réalisations — chaque création est réalisée à partir de vos propres iris.</p>
      <Lightbox items={light?.items ?? []} index={light?.i ?? null} onClose={() => setLight(null)} />
    </div>
  );
}

/** Photographer-only list of the session's families (shown after the PIN). */
function SwitchFamilyDialog({ sessionId, currentId, onClose, onPick }: { sessionId: string; currentId: string | null; onClose: () => void; onPick: (r: RegistrationRow | null) => void }) {
  const regs = useAsync(() => listRegistrations(sessionId), [sessionId]);
  const [q, setQ] = useState('');
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (regs.data ?? []).filter((r) => r.appt_status !== 'annule' && (!t || `${r.family_name} ${r.contact_first_name ?? ''} ${r.participant_names ?? ''} ${r.external_ref ?? ''}`.toLowerCase().includes(t)));
  }, [regs.data, q]);
  return (
    <Modal open onClose={onClose} size="lg" title="Changer de client" subtitle="Choisissez la famille suivante. Sa sélection en cours est reprise automatiquement.">
      <div className="mb-3 flex gap-2">
        <SearchInput autoFocus value={q} onChange={setQ} className="flex-1" placeholder="Nom, prénom, référence…" />
        <Button variant="ghost" onClick={() => onPick(null)}>Liste des clients</Button>
      </div>
      {!regs.data ? <Loading /> : (
        <div className="max-h-[58vh] divide-y divide-ink-700/60 overflow-y-auto rounded-xl border border-ink-700">
          {rows.map((r) => (
            <button key={r.id} onClick={() => onPick(r)} className={cx('flex w-full items-center gap-4 px-4 py-3 text-left transition hover:bg-ink-750', r.id === currentId && 'bg-gold-500/10')}>
              <span className="w-12 text-[13px] text-mist-300 tabular">{r.appt_time ?? '—'}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium">{r.family_name}{r.id === currentId && <span className="ml-2 text-[12px] text-gold-300">(en cours)</span>}</span>
                <span className="block truncate text-[12px] text-mist-400">{r.participant_names || '—'}</span>
              </span>
              <ApptBadge s={r.appt_status} custom={r.appt_custom} />
              {r.order_status ? <OrderBadge s={r.order_status as 'validee'} /> : <span className="w-[70px]" />}
            </button>
          ))}
          {!rows.length && <div className="px-4 py-8 text-center text-[13px] text-mist-400">Aucune famille.</div>}
        </div>
      )}
    </Modal>
  );
}
