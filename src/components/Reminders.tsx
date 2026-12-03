import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BellRing, Copy, Download, ExternalLink, Mail, MessageSquare, Phone } from 'lucide-react';
import { Button, Empty, Field, Input, Loading, Modal, useAsync, cx } from './ui';
import { FamilyFlags, useFamilyFlags } from './FamilyFlags';
import { appointmentsOn, emailReminder, noteReminder, reminderTexts, REMINDER_VIA, whenLabel, type ApptRow, type ReminderVia } from '../services/reminders';
import { toCsv } from '../lib/csv';
import { saveFile } from '../lib/files';
import { fmtDate } from '../lib/format';
import { todayIso } from '../lib/ids';
import { act } from '../lib/act';

export const tomorrowIso = () => { const d = new Date(`${todayIso()}T12:00:00`); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); };

/** « Rappels » button: number of families expected tomorrow; opens the list. */
export function RemindersButton() {
  const [open, setOpen] = useState(false);
  const n = useAsync(() => appointmentsOn(tomorrowIso()), [open]);
  const todo = (n.data ?? []).filter((r) => !r.reminder_at).length;
  return (
    <>
      <Button variant="outline" icon={<BellRing className="size-4" />} onClick={() => setOpen(true)} title="Rendez-vous du lendemain : rappel par e-mail, SMS ou appel">
        Rappels de demain{n.data?.length ? ` (${todo ? `${todo} à faire` : 'faits'})` : ''}</Button>
      {open && <RemindersDialog onClose={() => setOpen(false)} />}
    </>
  );
}

export function RemindersDialog({ onClose, initialDate }: { onClose: () => void; initialDate?: string }) {
  const nav = useNavigate();
  const [date, setDate] = useState(initialDate ?? tomorrowIso());
  const data = useAsync(() => appointmentsOn(date), [date]);
  const rows = data.data ?? [];
  const flags = useFamilyFlags(data.data ? rows.map((r) => r.family_id) : undefined);
  const copy = (txt: string, what: string) => act(() => navigator.clipboard.writeText(txt), `${what} copié`);
  const note = (r: ApptRow, via: ReminderVia) => act(() => noteReminder(r.reg_id, via).then(data.reload), `Rappel par ${REMINDER_VIA[via]} noté`);
  const copySms = (r: ApptRow) => act(async () => { await navigator.clipboard.writeText((await reminderTexts(r)).sms); }, 'Texte du SMS copié — collez-le dans Messages');
  const mail = (r: ApptRow) => act(() => emailReminder(r).then(data.reload), 'E-mail de rappel préparé');
  const phones = rows.map((r) => r.phone).filter(Boolean) as string[];
  const csv = () => act(() => saveFile(`rappels-${date}.csv`, toCsv(['Heure', 'Famille', 'Prénom', 'Téléphone', 'E-mail', 'Séance', 'Lieu', 'Participants', 'Rappel'],
    rows.map((r) => [r.time ?? '', r.family, r.first ?? '', r.phone ?? '', r.email ?? '', r.session, r.location ?? '', r.participants ?? '', r.reminder_at ? `${fmtDate(r.reminder_at)} (${REMINDER_VIA[r.reminder_via ?? 'mail']})` : ''])), [{ name: 'CSV', extensions: ['csv'] }]), 'Liste enregistrée');
  return (
    <Modal open onClose={onClose} size="xl" title={`Rappels de rendez-vous — ${whenLabel(date)}`}
      subtitle="Familles attendues ce jour-là (rendez-vous ou séance), hors annulés et absents. Texte des rappels : Paramètres → Relances."
      footer={<><Button variant="ghost" icon={<Copy className="size-4" />} disabled={!phones.length} onClick={() => copy(phones.join(', '), `${phones.length} numéro(s)`)}>Copier tous les numéros</Button>
        <Button variant="ghost" icon={<Download className="size-4" />} disabled={!rows.length} onClick={csv}>CSV</Button><div className="flex-1" /><Button onClick={onClose}>Fermer</Button></>}>
      <div className="mb-4 flex items-end gap-3">
        <Field label="Jour des rendez-vous"><Input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></Field>
        <div className="pb-2 text-[12.5px] text-mist-400">{rows.length} famille(s) · {rows.filter((r) => r.reminder_at).length} rappel(s) fait(s)</div>
      </div>
      {data.loading && !data.data ? <Loading /> : !rows.length ? <Empty icon={<BellRing className="size-5" />} title="Aucun rendez-vous ce jour-là" text="Choisissez un autre jour." /> : (
        <div className="space-y-2">{rows.map((r) => (
          <div key={r.reg_id} className={cx('rounded-xl border bg-ink-900 p-3', r.reminder_at ? 'border-ink-700/60 opacity-80' : 'border-ink-700')}>
            <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
              <div className="w-16 pt-0.5 text-[15px] font-semibold tabular">{r.time ?? '—'}</div>
              <div className="min-w-[220px] flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">{[r.first, r.family].filter(Boolean).join(' ')}<FamilyFlags flag={flags.data?.get(r.family_id)} compact /></div>
                <div className="text-[12px] text-mist-400">{r.session}{r.location ? ` · ${r.location}` : ''}{r.participants ? ` · ${r.participants}` : ''}</div>
              </div>
              <div className="w-[230px] space-y-1 text-[12.5px]">
                {r.phone ? <div className="flex items-center gap-2"><Phone className="size-3.5 text-mist-400" /><span className="font-mono">{r.phone}</span><button title="Copier le téléphone" className="text-mist-500 hover:text-mist-100" onClick={() => copy(r.phone!, 'Téléphone')}><Copy className="size-3.5" /></button></div> : <div className="text-mist-500">Pas de téléphone</div>}
                {r.email ? <div className="flex items-center gap-2"><Mail className="size-3.5 text-mist-400" /><span className="truncate">{r.email}</span></div> : <div className="text-mist-500">Pas d’e-mail</div>}
              </div>
              <div className="w-[170px] text-[12.5px]">{r.reminder_at ? <span className="text-emerald-300">Rappel fait le {fmtDate(r.reminder_at)} ({REMINDER_VIA[r.reminder_via ?? 'mail']})</span> : <span className="text-amber-300">Rappel à faire</span>}</div>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-ink-700 pt-2">
              <Button size="sm" variant="ghost" icon={<Mail className="size-3.5" />} disabled={!r.email} onClick={() => mail(r)}>E-mail de rappel</Button>
              <Button size="sm" variant="ghost" icon={<Copy className="size-3.5" />} onClick={() => copySms(r)}>Copier le SMS</Button>
              <Button size="sm" variant="ghost" icon={<MessageSquare className="size-3.5" />} onClick={() => note(r, 'sms')}>SMS envoyé</Button>
              <Button size="sm" variant="ghost" icon={<Phone className="size-3.5" />} onClick={() => note(r, 'tel')}>Appel fait</Button>
              <div className="flex-1" />
              <Button size="sm" variant="ghost" icon={<ExternalLink className="size-3.5" />} onClick={() => { onClose(); nav(`/seances/${r.session_id}?tab=inscrits`); }}>Séance</Button>
            </div>
          </div>
        ))}</div>
      )}
    </Modal>
  );
}
