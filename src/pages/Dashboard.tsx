import { useState } from 'react';
import { irisSource } from '../services/backup';
import { nextDeclaration } from '../services/compta';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Camera } from 'lucide-react';
import { Button, Card, CardHeader, Empty, Input, Loading, PageHeader, Segmented, Select, Stat, useAsync } from '../components/ui';
import { BarList, Columns } from '../components/charts';
import { SessionBadge } from '../components/badges';
import { dashboard } from '../services/finance';
import { listSessions } from '../services/sessions';
import { eur } from '../lib/money';
import { fmtDate } from '../lib/format';
import { todayIso } from '../lib/ids';
import { cashForecast, reminders, weekAhead, type AgendaItem, type Reminder } from '../services/agenda';
import { yearSummary } from '../services/compta';
import { PERIODS, periodRange, type Period } from '../lib/periods';
import { dismissFollowUp, followUps, sendFollowUp, type FollowUp } from '../services/followups';
import { act } from '../lib/act';
import { CheckCircle2, Clock, Mail, X } from 'lucide-react';
import { ACTION_KIND_LABEL, requiredActions, showAllActions, snoozeAction, type RequiredAction } from '../services/actions';
import { Badge } from '../components/ui';
import { cx } from '../components/ui';

export default function Dashboard() {
  const nav = useNavigate();
  const [period, setPeriodState] = useState<Period>('annee');
  const [f, setF] = useState({ ...periodRange('annee'), sessionId: '' });
  const setPeriod = (p: Period) => { setPeriodState(p); if (p !== 'perso') setF((x) => ({ ...x, ...periodRange(p) })); };
  const q = (extra: Record<string, string>) => { const u = new URLSearchParams({ ...(f.from ? { from: f.from } : {}), ...(f.to ? { to: f.to } : {}), ...extra }); return u.toString(); };
  const sessions = useAsync(() => listSessions({ includeArchived: true }), []);
  const iris = useAsync(() => irisSource(), []);
  const decl = useAsync(() => nextDeclaration(todayIso()), []);
  const rem = useAsync(() => reminders(), []);
  const fu = useAsync(() => followUps(), []);
  const acts = useAsync(() => requiredActions(), []);
  const week = useAsync(() => weekAhead(), []);
  const money = useAsync(async () => ({ year: await yearSummary(new Date().getFullYear()), cash: await cashForecast() }), []);
  const { data } = useAsync(() => dashboard(f), [f.from, f.to, f.sessionId]);
  const upcoming = (sessions.data ?? []).filter((s) => s.status === 'preparation' || s.status === 'active').slice(0, 5);
  return (
    <>
      <PageHeader title="Tableau de bord" subtitle={new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        actions={<>
          <Select className="w-56" value={f.sessionId} onChange={(e) => setF({ ...f, sessionId: e.target.value })}><option value="">Toutes les séances</option>{sessions.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
          <Segmented value={period} onChange={setPeriod} options={PERIODS} />
          {period === 'perso' && <>
            <Input type="date" className="w-40" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} title="Du" />
            <Input type="date" className="w-40" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} title="Au" />
          </>}
        </>} />
      {!data ? <Loading /> : !sessions.data?.length ? (
        <Card><Empty icon={<Camera className="size-5" />} title="Bienvenue dans MF/1.2 Studio" text={iris.data ? 'Vos données de MF12 Iris Studio ont été trouvées sur ce Mac : importez-en une copie pour retrouver séances, clients, catalogue et tarifs (Iris Studio reste intacte).' : 'Commencez par compléter votre catalogue et vos tarifs, puis créez votre première séance.'} action={<div className="flex gap-2">{iris.data && <Button variant="gold" onClick={() => nav('/parametres')}>Importer les données d’Iris Studio</Button>}<Button onClick={() => nav('/catalogue')}>Catalogue</Button><Button onClick={() => nav('/tarifs')}>Tarifs</Button><Button variant="gold" onClick={() => nav('/seances')}>Créer une séance</Button></div>} /></Card>
      ) : (
        <div className="space-y-5">
          {decl.data?.configured && decl.data.ready && (
            <Card className="flex items-center justify-between gap-4 border-gold-500/40 px-5 py-3 text-[13.5px]">
              <span>Déclaration URSSAF du <b>{fmtDate(decl.data.start)}</b> au <b>{fmtDate(decl.data.end)}</b> à faire avant le <b className="text-gold-300">{fmtDate(decl.data.due)}</b>.</span>
              <Button size="sm" variant="gold" onClick={() => nav('/compta')}>Préparer la déclaration</Button>
            </Card>
          )}
          {acts.data && <ActionsCard data={acts.data} onOpen={(l) => nav(l)} reload={acts.reload} />}
          {week.data && <WeekCard data={week.data} onOpen={(l) => nav(l)} onAgenda={() => nav('/agenda')} />}
          {money.data && <MoneyCard data={money.data} onCompta={() => nav('/compta')} onOrders={() => nav('/commandes')} />}
          {!!fu.data?.length && <FollowUpsCard list={fu.data} onOpen={(l) => nav(l)} reload={fu.reload} />}
          {!!rem.data?.filter((r) => r.group !== 'devis').length && <RemindersCard list={rem.data.filter((r) => r.group !== 'devis')} onOpen={(l) => nav(l)} onAgenda={() => nav('/agenda')} />}
          <div className="grid grid-cols-4 gap-4">
            <Stat label="Ventes validées" value={eur(data.sales)} accent sub={`${data.orders} commande(s) · panier moyen ${eur(data.avgBasket)}`} onClick={() => nav(`/commandes?${q({ status: 'validee' })}`)} />
            <Stat label="Encaissé" value={eur(data.collected)} sub={`Reste à encaisser ${eur(data.balance)}`} onClick={() => nav('/compta?tab=recettes')} />
            <Stat onClick={() => nav('/rentabilite')} label="Marge commerciale" value={eur(data.margin)} sub={data.sales > 0 && data.margin === data.sales ? '⚠ Coûts fournisseurs non renseignés' : `Résultat estimé ${eur(data.result)}`} />
            <Stat onClick={() => nav('/clients')} label="Familles" value={data.families} sub={`${data.present} reçue(s) · ${data.sessions} séance(s)`} />
          </div>
          <div className="grid grid-cols-4 gap-4">
            <Stat label="Produits vendus" value={data.itemsSold} onClick={() => nav(`/commandes?${q({ status: 'validee' })}`)} />
            <Stat label="Remises accordées" value={eur(data.discounts)} onClick={() => nav(`/commandes?${q({ status: 'validee' })}`)} />
            <Stat label="À produire" value={data.toProduce} sub="tâches non livrées" onClick={() => nav('/postproduction?status=open')} />
            <Stat label="Livrées" value={data.delivered} onClick={() => nav('/postproduction?status=livre')} />
          </div>
          <div className="grid grid-cols-3 gap-5">
            <Card className="col-span-2"><CardHeader title="Ventes par mois" /><div className="px-5 py-5"><Columns data={data.monthly.map((m) => ({ label: m.month.slice(5) + '/' + m.month.slice(2, 4), value: m.sales }))} /></div></Card>
            <Card><CardHeader title="Prochaines séances" actions={<Button size="sm" variant="ghost" onClick={() => nav('/seances')}>Toutes<ArrowRight className="size-3.5" /></Button>} />
              <div className="divide-y divide-ink-700/50">{upcoming.map((s) => (
                <button key={s.id} onClick={() => nav(`/seances/${s.id}`)} className="flex w-full items-center justify-between px-5 py-3 text-left hover:bg-ink-800"><div><div className="font-medium">{s.name}</div><div className="text-[12px] text-mist-400">{fmtDate(s.date)} · {s.registrations} inscrit(s)</div></div><SessionBadge s={s.status} /></button>
              ))}{!upcoming.length && <div className="px-5 py-6 text-[13px] text-mist-400">Aucune séance à venir.</div>}</div>
            </Card>
          </div>
          <div className="grid grid-cols-2 gap-5">
            <Card><CardHeader title="Répartition des montages" /><div className="px-5 py-4"><BarList data={data.styles.map((s) => ({ label: s.label, value: s.n }))} /></div></Card>
            <Card><CardHeader title="Répartition des supports" /><div className="px-5 py-4"><BarList data={data.supports.map((s) => ({ label: s.label, value: s.n, sub: eur(s.amount) }))} /></div></Card>
          </div>
        </div>
      )}
    </>
  );
}

const GROUPS: Record<Reminder['group'], string> = { seance: 'Séances à préparer', tache: 'À faire', livraison: 'Livraisons', fiche: 'Fiches jour J', echeance: 'Échéances de paiement', devis: 'Devis expirés', bat: 'BAT en attente de validation', rappel: 'Rappels d’agenda' };

const SRC: Partial<Record<AgendaItem['source'], { label: string; dot: string }>> = {
  seance: { label: 'Séance', dot: 'bg-gold-400' }, rdv: { label: 'RDV vente', dot: 'bg-sky-400' }, mariage: { label: 'Mariage', dot: 'bg-rose-400' },
  livraison: { label: 'Livraison', dot: 'bg-amber-400' }, echeance: { label: 'Échéance', dot: 'bg-emerald-400' }, event: { label: 'Agenda', dot: 'bg-violet-400' },
};
const dayLabel = (d: string, i: number) => (i === 0 ? 'Aujourd’hui' : i === 1 ? 'Demain' : new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'short' }));

/** « Cette semaine » : today in full, then the next 6 days, and what the week brings (deliveries, money expected). */
function WeekCard({ data, onOpen, onAgenda }: { data: Awaited<ReturnType<typeof weekAhead>>; onOpen: (l: string) => void; onAgenda: () => void }) {
  const { days, totals } = data;
  const Item = ({ x }: { x: AgendaItem }) => (
    <button type="button" disabled={!x.link} onClick={() => x.link && onOpen(x.link)} className="flex w-full items-center gap-2.5 rounded px-1 py-1 text-left text-[13px] hover:bg-ink-800 disabled:hover:bg-transparent">
      <span className="w-11 shrink-0 text-mist-400 tabular">{x.time?.slice(0, 5) ?? ''}</span>
      <span className={cx('size-2 shrink-0 rounded-full', x.source === 'event' && x.kind === 'livraison' ? SRC.livraison!.dot : SRC[x.source]?.dot ?? 'bg-mist-400')} title={SRC[x.source]?.label} />
      <span className="min-w-0 flex-1 truncate">{x.title}{x.detail && <span className="text-mist-500"> · {x.detail}</span>}</span>
    </button>
  );
  return (
    <Card>
      <CardHeader title="Cette semaine" subtitle="Aujourd’hui et les 6 prochains jours : séances, rendez-vous de vente, mariages, livraisons, échéances."
        actions={<Button size="sm" variant="ghost" onClick={onAgenda}>Agenda<ArrowRight className="size-3.5" /></Button>} />
      <div className="grid grid-cols-[1fr_240px] gap-6 px-5 py-4">
        <div className="space-y-3">
          {days.map((d, i) => (i === 0 || d.items.length > 0) && (
            <div key={d.date} className={cx(i === 0 && 'rounded-xl border border-gold-500/30 bg-gold-500/[0.04] p-3')}>
              <div className={cx('mb-1 text-[11.5px] font-semibold tracking-wider uppercase', i === 0 ? 'text-gold-300' : 'text-mist-400')}>{dayLabel(d.date, i)}{d.items.length > 0 && <span className="ml-2 font-normal normal-case text-mist-500">{d.items.length}</span>}</div>
              {d.items.length ? d.items.map((x) => <Item key={x.key + d.date} x={x} />) : <div className="px-1 text-[13px] text-mist-400">Rien de prévu aujourd’hui.</div>}
            </div>
          ))}
          {days.slice(1).every((d) => !d.items.length) && <div className="px-1 text-[12.5px] text-mist-500">Rien de prévu les 6 prochains jours.</div>}
        </div>
        <div className="space-y-2.5">
          <div className="rounded-xl bg-ink-800/60 p-3"><div className="text-[11.5px] text-mist-400">Encaissements attendus</div><div className="text-[22px] font-semibold text-emerald-300 tabular">{eur(totals.expected_cents)}</div><div className="text-[11.5px] text-mist-500">{totals.instalments} échéance(s)</div></div>
          <div className="rounded-xl bg-ink-800/60 p-3"><div className="text-[11.5px] text-mist-400">À livrer</div><div className="text-[22px] font-semibold text-amber-300 tabular">{totals.deliveries}</div></div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl bg-ink-800/60 p-3"><div className="text-[11.5px] text-mist-400">RDV de vente</div><div className="text-[20px] font-semibold tabular">{totals.appointments}</div></div>
            <div className="rounded-xl bg-ink-800/60 p-3"><div className="text-[11.5px] text-mist-400">Séances / mariages</div><div className="text-[20px] font-semibold tabular">{totals.sessions}</div></div>
          </div>
        </div>
      </div>
    </Card>
  );
}

/** Ceilings of the year (on cash received, with the year-end projection from the schedules) and the money expected at 30 / 60 / 90 days. */
function MoneyCard({ data, onCompta, onOrders }: { data: { year: Awaited<ReturnType<typeof yearSummary>>; cash: Awaited<ReturnType<typeof cashForecast>> }; onCompta: () => void; onOrders: () => void }) {
  const { year: y, cash: c } = data;
  const projected = y.total_cents + c.until_eoy_cents;
  const gauge = (label: string, ceiling: number, note: string, major?: number) => {
    const pct = ceiling ? y.total_cents / ceiling : 0, ppct = ceiling ? projected / ceiling : 0;
    const tone = pct >= 1 ? 'bg-red-400' : pct >= 0.8 ? 'bg-amber-400' : 'bg-gold-400';
    return (
      <div>
        <div className="mb-1 flex items-baseline justify-between text-[13px]"><span>{label}</span><span className="tabular"><b>{eur(y.total_cents)}</b><span className="text-mist-400"> / {eur(ceiling)}</span></span></div>
        <div className="relative h-2.5 overflow-hidden rounded-full bg-ink-700">
          <div className="absolute inset-y-0 left-0 bg-mist-400/25" style={{ width: `${Math.min(100, ppct * 100)}%` }} title={`Projection fin d’année : ${eur(projected)}`} />
          <div className={cx('absolute inset-y-0 left-0', tone)} style={{ width: `${Math.min(100, pct * 100)}%` }} />
          {major && ceiling && <div className="absolute inset-y-0 w-px bg-red-300/70" style={{ left: `${Math.min(100, (major / ceiling) * 100)}%` }} title={`Seuil majoré ${eur(major)}`} />}
        </div>
        <div className={cx('mt-1 text-[11.5px]', pct >= 0.8 || ppct >= 1 ? 'text-amber-300' : 'text-mist-400')}>
          {Math.round(pct * 100)} % atteint · projection fin d’année {eur(projected)} ({Math.round(ppct * 100)} %){pct >= 1 ? ' — seuil dépassé' : ppct >= 1 ? ' — dépassement probable' : pct >= 0.8 ? ' — seuil proche' : ''} · {note}
        </div>
      </div>
    );
  };
  const tile = (label: string, v: number, tone = '', sub?: string, onClick?: () => void) => (
    <button type="button" disabled={!onClick} onClick={onClick} className="w-full rounded-xl bg-ink-800/60 p-3 text-left enabled:hover:bg-ink-750">
      <div className="text-[11.5px] text-mist-400">{label}</div><div className={cx('text-[20px] font-semibold tabular', tone)}>{eur(v)}</div>{sub && <div className="text-[11px] text-mist-500">{sub}</div>}
    </button>
  );
  return (
    <div className="grid grid-cols-2 gap-5">
      <Card>
        <CardHeader title={`Seuils ${y.year}`} subtitle="Sur l’encaissé ; partie claire = projection avec les échéances prévues d’ici le 31/12. Valeurs dans Paramètres."
          actions={<Button size="sm" variant="ghost" onClick={onCompta}>Compta<ArrowRight className="size-3.5" /></Button>} />
        <div className="space-y-4 px-5 py-4">
          {gauge('Franchise de TVA', y.vatCeiling, `seuil majoré ${eur(y.vatMajor)}`, y.vatMajor)}
          {gauge('Plafond micro-entreprise', y.microCeiling, 'prestations de services')}
        </div>
      </Card>
      <Card>
        <CardHeader title="Trésorerie à venir" subtitle="Échéances restant dues des commandes validées (acomptes, soldes, paiements en plusieurs fois) et chèques à encaisser à leur date." />
        <div className="grid grid-cols-2 gap-2.5 px-5 py-4">
          {tile('En retard', c.overdue_cents, c.overdue_cents ? 'text-red-300' : '')}
          {tile('Sous 30 jours', c.d30_cents, 'text-emerald-300')}
          {tile('De 31 à 60 jours', c.d60_cents)}
          {tile('De 61 à 90 jours', c.d90_cents)}
          <div className="col-span-2">{tile('Reste dû sans échéancier', c.no_plan_cents, c.no_plan_cents ? 'text-amber-300' : '', `${c.no_plan_orders} commande(s) validée(s) non soldée(s)`, c.no_plan_orders ? onOrders : undefined)}</div>
        </div>
      </Card>
    </div>
  );
}

const KIND_TONE: Record<RequiredAction['kind'], 'red' | 'amber' | 'blue' | 'violet' | 'neutral' | 'gold'> = { cheque: 'gold',
  urgent: 'red', sauvegarde: 'red', livraison: 'amber', lien: 'amber', brouillon: 'gold', fournisseur: 'blue', seance: 'violet',
};

/** « Actions requises » : what has been waiting too long for you (delays in Paramètres), most urgent first. */
function ActionsCard({ data, onOpen, reload }: { data: { list: RequiredAction[]; hidden: number }; onOpen: (link: string) => void; reload: () => void }) {
  const [all, setAll] = useState(false);
  const { list, hidden } = data;
  const late = list.filter((a) => a.late).length;
  const shown = all ? list : list.slice(0, 8);
  return (
    <Card className={cx(late > 0 && 'border-red-400/40')}>
      <CardHeader title={list.length ? `Actions requises — ${list.length}${late ? ` dont ${late} prioritaire(s)` : ''}` : 'Actions requises'}
        subtitle="Ce qui attend une action de votre part depuis trop longtemps. Délais réglables dans Paramètres → Tableau de bord."
        actions={hidden > 0 && <Button size="sm" variant="ghost" onClick={() => act(() => showAllActions().then(reload))}>{hidden} masquée(s) · Réafficher</Button>} />
      {!list.length ? (
        <div className="flex items-center gap-2 px-5 py-4 text-[13px] text-emerald-300"><CheckCircle2 className="size-4" />Rien en attente.</div>
      ) : (
        <div className="divide-y divide-ink-700/50">
          {shown.map((a) => (
            <div key={a.key} className="flex items-center gap-3 px-5 py-2.5 text-[13px]">
              <Badge tone={KIND_TONE[a.kind]} className="w-36 shrink-0 justify-center">{ACTION_KIND_LABEL[a.kind]}</Badge>
              <button type="button" disabled={!a.link} onClick={() => a.link && onOpen(a.link)} className="min-w-0 flex-1 text-left hover:text-gold-300 disabled:hover:text-inherit">
                <div className="truncate font-medium">{a.title}</div>
                {a.detail && <div className="truncate text-[11.5px] text-mist-400">{a.detail}</div>}
              </button>
              {a.days > 0 && <span className={cx('shrink-0 tabular text-[12px]', a.late ? 'text-red-300' : 'text-amber-300')}>depuis {a.days} j</span>}
              <button type="button" title="Reporter de 7 jours" className="flex shrink-0 items-center gap-1 text-[12px] text-mist-400 hover:text-mist-100" onClick={() => act(() => snoozeAction(a.key, 7).then(reload), 'Reporté de 7 jours')}><Clock className="size-3.5" />7 j</button>
              <button type="button" title="Ignorer cette action" className="shrink-0 text-mist-500 hover:text-mist-200" onClick={() => act(() => snoozeAction(a.key, null).then(reload), 'Action ignorée')}><X className="size-4" /></button>
            </div>
          ))}
          {list.length > 8 && <button type="button" className="w-full px-5 py-2 text-left text-[12.5px] text-gold-300 hover:text-gold-200" onClick={() => setAll(!all)}>{all ? 'Réduire' : `Tout voir (${list.length})`}</button>}
        </div>
      )}
    </Card>
  );
}

/** « À faire » : overdue first (amber), then what is coming soon. */
function RemindersCard({ list, onOpen, onAgenda }: { list: Reminder[]; onOpen: (link: string) => void; onAgenda: () => void }) {
  const late = list.filter((r) => r.late).length;
  return (
    <Card className={cx(late > 0 && 'border-amber-400/40')}>
      <CardHeader title={`À faire${late ? ` — ${late} en retard` : ''}`} subtitle="Vos tâches, livraisons, fiches du jour J, échéances de paiement, devis expirés, rappels de l’agenda."
        actions={<Button size="sm" variant="ghost" onClick={onAgenda}>Agenda<ArrowRight className="size-3.5" /></Button>} />
      <div className="grid grid-cols-2 gap-x-6 px-5 py-3">
        {(Object.keys(GROUPS) as Reminder['group'][]).filter((g) => list.some((r) => r.group === g)).map((g) => (
          <div key={g} className="py-2">
            <div className="mb-1 text-[11.5px] font-medium tracking-wider text-mist-400 uppercase">{GROUPS[g]}</div>
            {list.filter((r) => r.group === g).slice(0, 6).map((r) => (
              <button key={r.key} type="button" disabled={!r.link} onClick={() => r.link && onOpen(r.link)}
                className="flex w-full items-center gap-2 rounded px-1 py-1 text-left text-[13px] hover:bg-ink-800 disabled:cursor-default disabled:hover:bg-transparent">
                <span className={cx('w-20 shrink-0 tabular', r.late ? 'text-amber-300' : 'text-mist-400')}>{fmtDate(r.date)}</span>
                <span className="min-w-0 flex-1 truncate">{r.title}{r.detail && <span className="text-mist-500"> · {r.detail}</span>}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </Card>
  );
}

const FU_LABEL: Record<FollowUp['kind'], { title: string; button: string }> = {
  quote: { title: 'Devis sans réponse', button: 'Relancer' }, payment: { title: 'Échéances impayées', button: 'Relancer' }, review: { title: 'Demandes d’avis', button: 'Demander un avis' },
};

/** Follow-ups in one click: the e-mail is prepared in Mail (text in Paramètres → Relances & avis), noted in the history. */
function FollowUpsCard({ list, onOpen, reload }: { list: FollowUp[]; onOpen: (link: string) => void; reload: () => void }) {
  return (
    <Card>
      <CardHeader title="Relances & avis" subtitle="Un clic prépare l’e-mail dans Mail ; il est noté dans l’historique de la commande. ✕ = ne pas relancer." />
      <div className="grid grid-cols-3 gap-x-6 px-5 py-3">
        {(Object.keys(FU_LABEL) as FollowUp['kind'][]).filter((k) => list.some((f) => f.kind === k)).map((k) => (
          <div key={k} className="py-2">
            <div className="mb-1 text-[11.5px] font-medium tracking-wider text-mist-400 uppercase">{FU_LABEL[k].title}</div>
            {list.filter((f) => f.kind === k).slice(0, 8).map((f) => (
              <div key={f.kind + f.id} className="flex items-center gap-2 py-1 text-[13px]">
                <button type="button" onClick={() => onOpen(f.link)} className="min-w-0 flex-1 text-left hover:text-gold-300">
                  <div className="truncate">{f.title}</div>
                  <div className={cx('truncate text-[11.5px]', f.late ? 'text-amber-300' : 'text-mist-400')}>{f.detail}{f.last && ` · relancé le ${fmtDate(f.last)}`}</div>
                </button>
                <Button size="sm" variant="subtle" icon={<Mail className="size-3.5" />} onClick={() => act(() => sendFollowUp(f.kind, f.id).then((h) => { reload(); return h; }), (h) => (h === 'mail' ? 'E-mail prêt dans Mail' : 'Message ouvert dans votre messagerie'))}>{FU_LABEL[k].button}</Button>
                <button type="button" title={k === 'review' ? 'Ne pas demander d’avis' : 'Ne pas relancer (7 jours)'} className="text-mist-500 hover:text-mist-200" onClick={() => act(() => dismissFollowUp(f.kind, f.id).then(reload))}><X className="size-4" /></button>
              </div>
            ))}
          </div>
        ))}
      </div>
    </Card>
  );
}
