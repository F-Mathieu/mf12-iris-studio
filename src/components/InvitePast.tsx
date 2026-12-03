import { useState } from 'react';
import { Copy, Download, Mail, MessageSquare, Phone, UserPlus } from 'lucide-react';
import { Badge, Button, Empty, Field, Loading, Modal, Select, Toggle, useAsync, cx } from './ui';
import { FamilyFlags, useFamilyFlags } from './FamilyFlags';
import { emailInvitation, INVITE_CSV_HEADERS, INVITE_VIA, noteInvitation, pastClients, type InviteFilter, type InviteVia, type PastClient } from '../services/invitations';
import { addRegistration } from '../services/registrations';
import { listUniverses } from '../services/universes';
import { listTags } from '../services/flags';
import { one } from '../services/base';
import { toCsv } from '../lib/csv';
import { saveFile } from '../lib/files';
import { eur } from '../lib/money';
import { fmtDate, slug } from '../lib/format';
import { act } from '../lib/act';

/** « Inviter d'anciens clients » button + dialog (target = this session). */
export function InvitePastButton({ sessionId, sessionName, onAdded }: { sessionId: string; sessionName: string; onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" icon={<UserPlus className="size-4" />} onClick={() => setOpen(true)} title="Clients des séances passées, pas encore inscrits à celle-ci">Inviter d’anciens clients</Button>
      {open && <InvitePastDialog sessionId={sessionId} sessionName={sessionName} onClose={() => setOpen(false)} onAdded={onAdded} />}
    </>
  );
}

function InvitePastDialog({ sessionId, sessionName, onClose, onAdded }: { sessionId: string; sessionName: string; onClose: () => void; onAdded: () => void }) {
  const meta = useAsync(async () => {
    const [unis, tags, s] = await Promise.all([listUniverses(), listTags(), one<{ universe_id: string | null }>('SELECT universe_id FROM sessions WHERE id=?', [sessionId])]);
    return { unis, tags, universeId: s?.universe_id ?? null };
  }, [sessionId]);
  const [f, setF] = useState<InviteFilter | null>(null);
  const flt: InviteFilter | null = f ?? (meta.data ? { universeId: meta.data.universeId, years: 3, tagIds: [], excludeAbsents: false, onlyBuyers: false } : null);
  const data = useAsync(async () => (flt ? pastClients(sessionId, flt) : null), [sessionId, JSON.stringify(flt)]);
  const rows = data.data ?? [];
  const flags = useFamilyFlags(data.data ? rows.map((r) => r.family_id) : undefined);
  const set = (p: Partial<InviteFilter>) => setF({ ...flt!, ...p });
  const copy = (txt: string, what: string) => act(() => navigator.clipboard.writeText(txt), `${what} copié(s)`);
  const note = (c: PastClient, via: InviteVia) => act(() => noteInvitation(c.family_id, sessionId, via).then(data.reload), `Invitation par ${INVITE_VIA[via]} notée`);
  const mail = (c: PastClient) => act(() => emailInvitation(c, sessionId).then(data.reload), 'E-mail d’invitation préparé');
  const add = (c: PastClient) => act(() => addRegistration(sessionId, { id: c.family_id }), `${c.family} ajouté(e) à la séance`).then(() => { data.reload(); onAdded(); });
  const emails = rows.map((r) => r.email?.trim()).filter(Boolean) as string[];
  const csv = () => act(() => saveFile(`anciens-clients-${slug(sessionName)}.csv`, toCsv(INVITE_CSV_HEADERS, rows.map((r) => [r.family, r.first ?? '', r.phone ?? '', r.email ?? '', r.last_session, r.last_date ? fmtDate(r.last_date) : '',
    r.sessions, r.orders, eur(r.spent_cents), r.absences, r.invited_at ? `${fmtDate(r.invited_at)} (${INVITE_VIA[r.invited_via ?? 'mail']})` : '', r.notes ?? ''])), [{ name: 'CSV', extensions: ['csv'] }]), 'Liste enregistrée');
  const toggleTag = (id: string) => set({ tagIds: flt!.tagIds?.includes(id) ? flt!.tagIds.filter((t) => t !== id) : [...(flt!.tagIds ?? []), id] });
  return (
    <Modal open onClose={onClose} size="xl" title={`Inviter d’anciens clients — ${sessionName}`}
      subtitle="Familles venues à des séances passées et pas encore inscrites à celle-ci. Texte de l’e-mail : Paramètres → Relances."
      footer={<><Button variant="ghost" icon={<Copy className="size-4" />} disabled={!emails.length} onClick={() => copy(emails.join(', '), `${emails.length} e-mail`)} title="À coller en Cci dans Mail pour un envoi groupé">Copier les e-mails (Cci)</Button>
        <Button variant="ghost" icon={<Download className="size-4" />} disabled={!rows.length} onClick={csv}>CSV</Button><div className="flex-1" /><Button onClick={onClose}>Fermer</Button></>}>
      {!flt || !meta.data ? <Loading /> : (
        <>
          <div className="mb-4 space-y-3 rounded-xl bg-ink-900 p-3">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Univers des séances passées"><Select className="w-52" value={flt.universeId ?? ''} onChange={(e) => set({ universeId: e.target.value || null })}><option value="">Tous les univers</option>{meta.data.unis.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>
              <Field label="Venus depuis"><Select className="w-40" value={flt.years ?? 0} onChange={(e) => set({ years: Number(e.target.value) })}>{[1, 2, 3, 5].map((y) => <option key={y} value={y}>{y} an{y > 1 ? 's' : ''}</option>)}<option value={0}>Toujours</option></Select></Field>
              <div className="pb-2"><Toggle checked={!!flt.onlyBuyers} onChange={(b) => set({ onlyBuyers: b })} label="Clients ayant commandé" /></div>
              <div className="pb-2"><Toggle checked={!!flt.excludeAbsents} onChange={(b) => set({ excludeAbsents: b })} label="Sans les absents sans prévenir" /></div>
            </div>
            {!!meta.data.tags.length && <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]"><span className="mr-1 text-mist-400">Libellés :</span>
              {meta.data.tags.map((t) => <button key={t.id} onClick={() => toggleTag(t.id)} className={cx('rounded-full', flt.tagIds?.includes(t.id) ? '' : 'opacity-45 hover:opacity-80')}><Badge color={t.color}>{t.name}</Badge></button>)}
              {!!flt.tagIds?.length && <button className="ml-1 text-gold-300" onClick={() => set({ tagIds: [] })}>Tous</button>}</div>}
          </div>
          <div className="mb-2 text-[12.5px] text-mist-400">{rows.length} famille(s) · {emails.length} e-mail(s) · {rows.filter((r) => r.invited_at).length} déjà invitée(s)</div>
          {data.loading && !data.data ? <Loading /> : !rows.length ? <Empty icon={<UserPlus className="size-5" />} title="Aucun ancien client" text="Élargissez les filtres (univers, période, libellés)." /> : (
            <div className="space-y-2">{rows.map((r) => (
              <div key={r.family_id} className="rounded-xl border border-ink-700 bg-ink-900 p-3">
                <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
                  <div className="min-w-[220px] flex-1">
                    <div className="flex flex-wrap items-center gap-2 font-medium">{[r.first, r.family].filter(Boolean).join(' ')}<FamilyFlags flag={flags.data?.get(r.family_id)} compact /></div>
                    <div className="text-[12px] text-mist-400">Dernière séance : {r.last_session}{r.last_date ? ` (${fmtDate(r.last_date)})` : ''} · {r.sessions} séance(s) · {r.orders ? `${r.orders} commande(s), ${eur(r.spent_cents)}` : 'aucune commande'}</div>
                  </div>
                  <div className="w-[230px] space-y-1 text-[12.5px]">
                    {r.phone ? <div className="flex items-center gap-2"><Phone className="size-3.5 text-mist-400" /><span className="font-mono">{r.phone}</span><button title="Copier le téléphone" className="text-mist-500 hover:text-mist-100" onClick={() => copy(r.phone!, 'Téléphone')}><Copy className="size-3.5" /></button></div> : <div className="text-mist-500">Pas de téléphone</div>}
                    {r.email ? <div className="flex items-center gap-2"><Mail className="size-3.5 text-mist-400" /><span className="truncate">{r.email}</span></div> : <div className="text-mist-500">Pas d’e-mail</div>}
                  </div>
                  <div className="w-[150px] text-[12.5px]">{r.invited_at ? <span className="text-emerald-300">Invité le {fmtDate(r.invited_at)} ({INVITE_VIA[r.invited_via ?? 'mail']})</span> : <span className="text-mist-400">Pas encore invité</span>}</div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-ink-700 pt-2">
                  <Button size="sm" variant="ghost" icon={<Mail className="size-3.5" />} disabled={!r.email} onClick={() => mail(r)}>E-mail d’invitation</Button>
                  <Button size="sm" variant="ghost" icon={<MessageSquare className="size-3.5" />} onClick={() => note(r, 'sms')}>SMS envoyé</Button>
                  <Button size="sm" variant="ghost" icon={<Phone className="size-3.5" />} onClick={() => note(r, 'tel')}>Appel fait</Button>
                  <div className="flex-1" />
                  <Button size="sm" variant="subtle" icon={<UserPlus className="size-3.5" />} onClick={() => add(r)}>Inscrire à la séance</Button>
                </div>
              </div>
            ))}</div>
          )}
        </>
      )}
    </Modal>
  );
}
