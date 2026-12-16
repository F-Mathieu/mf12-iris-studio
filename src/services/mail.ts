/**
 * E-mails prepared in the Mac's Mail app (recipient, subject, text, attachments): the user only clicks Send.
 * Nothing is sent automatically. Browser preview: files are downloaded and a mailto link is opened.
 */
import { isTauri } from '../lib/db';
import { getSetting } from './base';
import { universeText } from './universes';
import { clientBrochurePdf, invoicePdfOf, orderRecapPdf, sessionBrochurePdf } from './documents';
import { invoiceMailBody, invoiceMailSubject, mailtoUrl, noshowMailBody, noshowMailSubject, offersMailBody, offersMailSubject, quoteMailBody, quoteMailSubject, recapMailBody, recapMailSubject, signatureOf } from '../lib/invoiceMail';
import { saveFile } from '../lib/files';
import { slug } from '../lib/format';
import { clientName, sellerInfo, type InvoiceData, type InvoiceRow } from './invoices';
import { logEmail, type MailLog } from './history';
import { textFor } from './mailTemplates';

export interface MailFile { name: string; bytes: Uint8Array }
export type MailResult = 'mail' | 'fallback';

/** Opens a new message in Mail with the attachments ('fallback': default mail app via mailto, attach the files by hand). */
export async function composeMail(m: { to: string; subject: string; body: string; files: MailFile[]; log?: MailLog }): Promise<MailResult> {
  // client addressed with « tu » (fiche client): subject and text in the « tu » form
  if (m.log && (await (await import('./families')).tutoieOf(m.log))) {
    const { toTu } = await import('../lib/tutoiement');
    m = { ...m, subject: toTu(m.subject), body: toTu(m.body) };
  }
  const mailto = mailtoUrl(m.to, m.subject, m.body);
  let how: MailResult = 'fallback';
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core');
    how = await invoke<MailResult>('compose_mail', { to: m.to, subject: m.subject, body: m.body, files: m.files.map((f) => ({ name: f.name, bytes: Array.from(f.bytes) })), mailto });
  } else {
    for (const f of m.files) await saveFile(f.name, f.bytes);
    window.location.href = mailto;
  }
  // historique client (fiche client → Historique)
  await logEmail(m.to, m.subject, m.files.map((f) => f.name), m.log);
  return how;
}

export async function emailInvoice(row: InvoiceRow, opts: { to?: string | null; firstName?: string | null; fileName: string }): Promise<MailResult> {
  const data: InvoiceData = JSON.parse(row.data);
  const to = (opts.to ?? data.client.email ?? '').trim();
  return composeMail({ to, subject: invoiceMailSubject(data), body: invoiceMailBody(data, opts.firstName, await textFor('invoice_mail_body', (await getSetting('invoice_mail_body')) ?? '', { orderId: row.order_id })), files: [{ name: opts.fileName, bytes: invoicePdfOf(row) }], log: { orderId: row.order_id } });
}

/** Same, from the invoice register: uses the order's current e-mail and contact first name when available. */
export async function emailInvoiceRow(row: InvoiceRow & { client?: string }) {
  const { getOrderDetail } = await import('./orders');
  const o = row.order_id ? (await getOrderDetail(row.order_id))?.order : null;
  const name = o?.family_name ?? row.client ?? '';
  return emailInvoice(row, { to: o?.family_email, firstName: o?.contact_first_name, fileName: `${row.kind}-${row.number}${name ? '-' + slug(name) : ''}.pdf` });
}

/** Recap of the selection (« Votre sélection ») + the session brochure, in one e-mail. */
export async function emailOrderRecap(orderId: string): Promise<MailResult> {
  const { getOrderDetail } = await import('./orders');
  const d = await getOrderDetail(orderId);
  if (!d) throw new Error('Commande introuvable');
  const o = d.order;
  const client = clientName(o.contact_first_name, o.family_name);
  const regId = o.registration_id;
  const [recap, brochure, seller, tpl] = await Promise.all([orderRecapPdf(orderId), regId ? clientBrochurePdf(regId).then((b) => b.pdf) : sessionBrochurePdf(o.session_id, client), sellerInfo(), universeText(o.session_id, 'recap_mail_body')]);
  return composeMail({
    to: (o.family_email ?? '').trim(),
    subject: recapMailSubject(o.session_name),
    body: recapMailBody({ firstName: o.contact_first_name, client, number: o.number, session: o.session_name, total: o.total_cents, signature: signatureOf(seller) }, tpl),
    files: [
      { name: `selection-${o.number}-${slug(o.family_name)}.pdf`, bytes: recap },
      { name: `brochure-${slug(o.session_name)}.pdf`, bytes: brochure },
    ],
    log: { orderId },
  });
}

/** Quote (devis) PDF, to be returned signed. */
export async function emailQuote(row: { number: string; data: string; order_id?: string | null }, opts: { to?: string | null; firstName?: string | null; familyName: string }): Promise<MailResult> {
  const { invoicePdf } = await import('../lib/pdf');
  const data: InvoiceData = JSON.parse(row.data);
  return composeMail({
    to: (opts.to ?? data.client.email ?? '').trim(), subject: quoteMailSubject(data.order.session),
    body: quoteMailBody(data, opts.firstName, await textFor('quote_mail_body', (await getSetting('quote_mail_body')) ?? '', { orderId: row.order_id })),
    files: [{ name: `devis-${row.number}-${slug(opts.familyName)}.pdf`, bytes: invoicePdf(data) }],
    log: { orderId: row.order_id ?? null },
  });
}

/** Same, from the quote register: current e-mail and first name of the order's family. */
export async function emailQuoteRow(row: { number: string; data: string; order_id: string | null; client?: string }) {
  const { getOrderDetail } = await import('./orders');
  const o = row.order_id ? (await getOrderDetail(row.order_id))?.order : null;
  return emailQuote(row, { to: o?.family_email, firstName: o?.contact_first_name, familyName: o?.family_name ?? row.client ?? '' });
}

/** The session brochure (all offers), prepared for one family, so they can choose and come back for a quote. */
export async function emailSessionOffers(r: { sessionId: string; sessionName: string; familyName: string; firstName?: string | null; email?: string | null; registrationId?: string | null; familyId?: string | null }): Promise<MailResult> {
  const client = clientName(r.firstName, r.familyName);
  // with the registration: personalised brochure (the client's photos, when imported)
  const [brochure, seller, tpl] = await Promise.all([r.registrationId ? clientBrochurePdf(r.registrationId).then((b) => b.pdf) : sessionBrochurePdf(r.sessionId, client), sellerInfo(), universeText(r.sessionId, 'offers_mail_body')]);
  return composeMail({
    to: (r.email ?? '').trim(), subject: offersMailSubject(r.sessionName),
    body: offersMailBody({ firstName: r.firstName, client, session: r.sessionName, signature: signatureOf(seller) }, tpl),
    files: [{ name: `offres-${slug(r.sessionName)}-${slug(r.familyName)}.pdf`, bytes: brochure }],
    log: { familyId: r.familyId ?? null, sessionId: r.sessionId },
  });
}

/** « Absent sans prévenir » e-mail for one registration (no attachment); the sending date is noted on the registration. */
export async function emailNoShow(regId: string): Promise<MailResult> {
  const { one, run, nowIso } = await import('./base');
  const { fmtDate } = await import('../lib/format');
  const r = await one<{ session: string; date: string | null; time: string | null; name: string; first: string | null; email: string | null; fid: string }>(
    `SELECT f.id fid, s.name session, COALESCE(r.appt_date, s.date) date, r.appt_time time, f.name, f.contact_first_name first, f.email
     FROM session_registrations r JOIN sessions s ON s.id=r.session_id JOIN families f ON f.id=r.family_id WHERE r.id=?`, [regId]);
  if (!r) throw new Error('Inscription introuvable');
  const [seller, tpl] = await Promise.all([sellerInfo(), getSetting('noshow_mail_body')]);
  const res = await composeMail({
    to: (r.email ?? '').trim(), subject: noshowMailSubject(r.session),
    body: noshowMailBody({ firstName: r.first, client: clientName(r.first, r.name), session: r.session, date: r.date ? fmtDate(r.date) : '', time: r.time, signature: signatureOf(seller) }, tpl),
    files: [],
    log: { familyId: r.fid },
  });
  await run('UPDATE session_registrations SET noshow_mail_at=? WHERE id=?', [nowIso().slice(0, 10), regId]);
  return res;
}
