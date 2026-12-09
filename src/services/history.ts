/**
 * Historique client : une seule chronologie par famille. Les e-mails préparés dans Mail sont notés automatiquement
 * (table client_events) ; appels, SMS, rendez-vous et notes se saisissent à la main ; le reste est lu dans les
 * données existantes (séances, commandes, paiements, factures, BAT, relances, tâches, mariages, bons cadeaux, agenda).
 */
import { insertStmt, batch, nowIso, one, run, sel, uid, updateStmt } from './base';
import { eur } from '../lib/money';

export type ClientEventKind = 'email' | 'appel' | 'sms' | 'rdv' | 'note' | 'autre';
export const CLIENT_EVENT_KIND: Record<ClientEventKind, string> = { email: 'E-mail', appel: 'Appel', sms: 'SMS', rdv: 'Rendez-vous', note: 'Note', autre: 'Autre' };

export interface ClientEvent {
  id: string; family_id: string; kind: ClientEventKind; title: string; detail: string | null; at: string;
  order_id: string | null; wedding_id: string | null; session_id: string | null; auto: number; created_at: string;
}
export interface ClientEventInput { kind: ClientEventKind; title: string; detail?: string | null; at?: string | null; order_id?: string | null; wedding_id?: string | null; session_id?: string | null }

export async function saveClientEvent(familyId: string, e: ClientEventInput, id?: string): Promise<string> {
  const title = e.title.trim();
  if (!title) throw new Error('Indiquez un titre.');
  const row = { kind: e.kind, title, detail: e.detail?.trim() || null, at: e.at || nowIso(), order_id: e.order_id ?? null, wedding_id: e.wedding_id ?? null, session_id: e.session_id ?? null };
  if (id) { await batch([updateStmt('client_events', id, row)]); return id; }
  const nid = uid();
  await batch([insertStmt('client_events', { id: nid, family_id: familyId, ...row, auto: 0, created_at: nowIso() })]);
  return nid;
}
export const deleteClientEvent = (id: string) => run('DELETE FROM client_events WHERE id=?', [id]);

export interface MailLog { familyId?: string | null; orderId?: string | null; weddingId?: string | null; sessionId?: string | null }

/**
 * Notes an e-mail prepared in Mail on the client's history. The family is the one given, else found from the order /
 * wedding, else every family with that e-mail address. Never throws (the e-mail is already open in Mail).
 */
export async function logEmail(to: string, subject: string, files: string[], log: MailLog = {}) {
  try {
    let fams: string[] = [];
    if (log.familyId) fams = [log.familyId];
    else if (log.orderId) fams = (await sel<{ id: string }>('SELECT family_id id FROM orders WHERE id=?', [log.orderId])).map((r) => r.id);
    else if (log.weddingId) fams = (await sel<{ id: string }>('SELECT o.family_id id FROM weddings w JOIN orders o ON o.id=w.order_id WHERE w.id=?', [log.weddingId])).map((r) => r.id);
    const addr = to.trim().toLowerCase();
    if (!fams.length && addr) fams = (await sel<{ id: string }>('SELECT id FROM families WHERE lower(trim(email))=?', [addr])).map((r) => r.id);
    if (!fams.length) return;
    const detail = [addr && `À ${addr}`, files.length ? `Pièces jointes : ${files.join(', ')}` : ''].filter(Boolean).join(' · ') || null;
    const at = nowIso();
    await batch(fams.map((f) => insertStmt('client_events', {
      id: uid(), family_id: f, kind: 'email', title: subject || '(sans objet)', detail, at,
      order_id: log.orderId ?? null, wedding_id: log.weddingId ?? null, session_id: log.sessionId ?? null, auto: 1, created_at: at,
    })));
  } catch (e) {
    console.error('logEmail', e);
  }
}

export type HistoryKind = 'email' | 'appel' | 'sms' | 'rdv' | 'note' | 'autre' | 'seance' | 'commande' | 'paiement' | 'facture' | 'tache' | 'mariage' | 'bon' | 'relance';
export const HISTORY_KIND: Record<HistoryKind, string> = {
  email: 'E-mail', appel: 'Appel', sms: 'SMS', rdv: 'Rendez-vous', note: 'Note', autre: 'Autre', seance: 'Séance', commande: 'Commande',
  paiement: 'Paiement', facture: 'Facture', tache: 'Tâche', mariage: 'Mariage', bon: 'Bon cadeau', relance: 'Relance',
};
export interface HistoryItem {
  key: string; at: string; kind: HistoryKind; title: string; detail?: string | null; link?: string | null;
  /** id of a client_events row (editable / deletable) */
  eventId?: string; event?: ClientEvent;
}

const ORDER_ACTIONS: Record<string, [HistoryKind, string]> = {
  relance_devis: ['relance', 'Relance du devis'], relance_paiement: ['relance', 'Rappel d’échéance'], demande_avis: ['relance', 'Demande d’avis'],
  relance_validation: ['relance', 'Relance de validation des visuels'], bat_envoye: ['email', 'BAT envoyé'], renvoi_lien: ['email', 'Lien des photos renvoyé'],
  delivery: ['commande', 'Photos livrées'], correction: ['commande', 'Commande corrigée'], cancel: ['commande', 'Commande annulée'],
};
const VIA: Record<string, string> = { mail: 'e-mail', tel: 'appel', sms: 'SMS' };
const parse = (s: string | null) => { try { return s ? JSON.parse(s) : {}; } catch { return {}; } };

/** Full history of a family, most recent first. */
export async function clientHistory(familyId: string): Promise<HistoryItem[]> {
  const out: HistoryItem[] = [];
  const push = (i: HistoryItem) => { if (i.at) out.push(i); };

  const events = await sel<ClientEvent>('SELECT * FROM client_events WHERE family_id=?', [familyId]);
  for (const e of events) push({ key: `ev${e.id}`, at: e.at, kind: e.kind, title: e.title, detail: e.detail, eventId: e.id, event: e,
    link: e.order_id ? `/commandes/${e.order_id}` : e.wedding_id ? `/mariages/${e.wedding_id}` : e.session_id ? `/seances/${e.session_id}` : null });
  const loggedMails = events.filter((e) => e.kind === 'email' && e.auto).map((e) => Date.parse(e.at));
  /** e-mails known from older data, hidden when the same e-mail was already logged (within 10 min) */
  const pushMail = (i: HistoryItem) => { const t = Date.parse(i.at); if (!loggedMails.some((m) => Math.abs(m - t) < 600_000)) push(i); };

  const regs = await sel<{ id: string; session_id: string; name: string; date: string | null; appt_date: string | null; appt_time: string | null; appt_status: string;
    quote_sent_at: string | null; quote_signed_at: string | null; noshow_mail_at: string | null; reminder_at: string | null; reminder_via: string | null; created_at: string }>(
    `SELECT r.id, r.session_id, s.name, s.date, r.appt_date, r.appt_time, r.appt_status, r.quote_sent_at, r.quote_signed_at, r.noshow_mail_at, r.reminder_at, r.reminder_via, r.created_at
     FROM session_registrations r JOIN sessions s ON s.id=r.session_id WHERE r.family_id=? AND r.session_id NOT IN (SELECT session_id FROM weddings)`, [familyId]);
  const APPT: Record<string, string> = { a_venir: 'à venir', present: 'présent', en_cours: 'en cours', termine: 'terminé', absent: 'absent', annule: 'annulé' };
  for (const r of regs) {
    const link = `/seances/${r.session_id}?tab=inscrits`;
    push({ key: `rg${r.id}`, at: r.created_at, kind: 'seance', title: `Inscription — ${r.name}`, link });
    const day = r.appt_date ?? r.date;
    if (day) push({ key: `ra${r.id}`, at: `${day}T${r.appt_time ?? '00:00'}`, kind: 'rdv', title: `Séance ${r.name}`, detail: [r.appt_time, APPT[r.appt_status] ?? r.appt_status].filter(Boolean).join(' · '), link });
    if (r.reminder_at) pushMail({ key: `rr${r.id}`, at: r.reminder_at, kind: r.reminder_via === 'sms' ? 'sms' : 'email', title: `Rappel du rendez-vous (${VIA[r.reminder_via ?? 'mail'] ?? r.reminder_via})`, link });
    if (r.noshow_mail_at) pushMail({ key: `rn${r.id}`, at: r.noshow_mail_at, kind: 'email', title: 'E-mail d’absence', link });
    if (r.quote_sent_at) pushMail({ key: `rq${r.id}`, at: r.quote_sent_at, kind: 'email', title: 'Devis envoyé', link });
    if (r.quote_signed_at) push({ key: `rs${r.id}`, at: r.quote_signed_at, kind: 'seance', title: 'Devis signé', link });
  }

  const orders = await sel<{ id: string; number: string; status: string; total_cents: number; created_at: string; validated_at: string | null; cancelled_at: string | null; delivered_at: string | null; session: string; internal_notes: string | null }>(
    `SELECT o.id, o.number, o.status, o.total_cents, o.created_at, o.validated_at, o.cancelled_at, o.delivered_at, s.name session, o.internal_notes
     FROM orders o JOIN sessions s ON s.id=o.session_id WHERE o.family_id=?`, [familyId]);
  for (const o of orders) {
    const link = `/commandes/${o.id}`;
    // « créée » hidden when validated right away (same visit)
    if (!o.validated_at || Date.parse(o.validated_at) - Date.parse(o.created_at) > 3_600_000) push({ key: `oc${o.id}`, at: o.created_at, kind: 'commande', title: `Commande ${o.number} créée`, detail: o.session, link });
    if (o.validated_at) push({ key: `ov${o.id}`, at: o.validated_at, kind: 'commande', title: `Commande ${o.number} validée — ${eur(o.total_cents)}`, detail: o.session, link });
    if (o.cancelled_at) push({ key: `ox${o.id}`, at: o.cancelled_at, kind: 'commande', title: `Commande ${o.number} annulée`, link });
    if (o.delivered_at) push({ key: `od${o.id}`, at: o.delivered_at, kind: 'commande', title: `Commande ${o.number} livrée`, link });
  }
  const ids = orders.map((o) => o.id);
  const num = new Map(orders.map((o) => [o.id, o.number]));
  if (ids.length) {
    const q = ids.map(() => '?').join(',');
    const pays = await sel<{ id: string; order_id: string; amount_cents: number; method: string; paid_at: string; note: string | null; gift_card_id: string | null }>(
      `SELECT id, order_id, amount_cents, method, paid_at, note, gift_card_id FROM payments WHERE order_id IN (${q})`, ids);
    const METHOD: Record<string, string> = { carte: 'carte', especes: 'espèces', cheque: 'chèque', virement: 'virement', autre: 'autre' };
    for (const p of pays) push({ key: `pa${p.id}`, at: p.paid_at, kind: 'paiement', title: `Paiement ${eur(p.amount_cents)} — ${p.gift_card_id ? 'bon cadeau' : METHOD[p.method] ?? p.method}`, detail: [num.get(p.order_id), p.note].filter(Boolean).join(' · '), link: `/commandes/${p.order_id}` });
    const invs = await sel<{ id: string; number: string; kind: string; order_id: string; issued_at: string; total_cents: number }>(
      `SELECT id, number, kind, order_id, issued_at, total_cents FROM invoices WHERE order_id IN (${q})`, ids);
    for (const i of invs) push({ key: `in${i.id}`, at: i.issued_at, kind: 'facture', title: `${i.kind === 'avoir' ? 'Avoir' : 'Facture'} ${i.number} — ${eur(i.total_cents)}`, link: `/commandes/${i.order_id}` });
    const proofs = await sel<{ id: string; order_id: string; label: string; version: number; sent_at: string | null; answered_at: string | null; status: string }>(
      `SELECT id, order_id, label, version, sent_at, answered_at, status FROM proofs WHERE order_id IN (${q})`, ids);
    for (const b of proofs) {
      if (b.sent_at) pushMail({ key: `bs${b.id}`, at: b.sent_at, kind: 'email', title: `BAT envoyé — ${b.label}${b.version > 1 ? ` (v${b.version})` : ''}`, link: `/commandes/${b.order_id}` });
      if (b.answered_at) push({ key: `bv${b.id}`, at: b.answered_at, kind: 'commande', title: `BAT ${b.status === 'valide' ? 'validé' : 'à corriger'} — ${b.label}`, link: `/commandes/${b.order_id}` });
    }
    const audits = await sel<{ id: string; entity_id: string; action: string; details: string | null; created_at: string }>(
      `SELECT id, entity_id, action, details, created_at FROM audit_logs WHERE entity='order' AND entity_id IN (${q}) AND action IN (${Object.keys(ORDER_ACTIONS).map(() => '?').join(',')})`,
      [...ids, ...Object.keys(ORDER_ACTIONS)]);
    for (const a of audits) {
      const d = parse(a.details);
      if (d.dismissed) continue;
      const [kind, title] = ORDER_ACTIONS[a.action];
      if (a.action === 'bat_envoye' && proofs.length) continue; // already listed from the BAT
      if (['delivery', 'cancel'].includes(a.action)) continue; // listed from the order dates
      const via = d.via ? ` (${VIA[d.via] ?? d.via})` : d.mail ? ' (e-mail)' : '';
      const item = { key: `au${a.id}`, at: a.created_at, kind: d.via === 'tel' ? 'appel' as const : d.via === 'sms' ? 'sms' as const : kind, title: `${title}${via}`, detail: num.get(a.entity_id), link: `/commandes/${a.entity_id}` };
      if (d.mail || d.via === 'mail') pushMail(item); else push(item);
    }
  }

  const weddings = await sel<{ id: string; partner1: string; partner2: string | null; date: string | null; status: string; created_at: string; signed_at: string | null;
    info_sent_at: string | null; info_received_at: string | null; teaser_delivered_at: string | null; final_delivered_at: string | null }>(
    `SELECT w.id, w.partner1, w.partner2, w.date, w.status, w.created_at, w.signed_at, w.info_sent_at, w.info_received_at, w.teaser_delivered_at, w.final_delivered_at
     FROM weddings w JOIN orders o ON o.id=w.order_id WHERE o.family_id=?`, [familyId]);
  for (const w of weddings) {
    const link = `/mariages/${w.id}`;
    const couple = [w.partner1, w.partner2].filter(Boolean).join(' & ');
    push({ key: `wc${w.id}`, at: w.created_at, kind: 'mariage', title: `Projet de mariage ${couple}`, detail: w.date ? `Jour J : ${w.date.split('-').reverse().join('/')}` : null, link });
    if (w.signed_at) push({ key: `ws${w.id}`, at: w.signed_at, kind: 'mariage', title: 'Contrat de mariage signé', link });
    if (w.info_sent_at) pushMail({ key: `wi${w.id}`, at: w.info_sent_at, kind: 'email', title: 'Fiche de renseignements envoyée', link });
    if (w.info_received_at) push({ key: `wr${w.id}`, at: w.info_received_at, kind: 'mariage', title: 'Fiche de renseignements reçue', link });
    if (w.date) push({ key: `wd${w.id}`, at: `${w.date}T00:00`, kind: 'rdv', title: `Mariage ${couple}`, link });
    if (w.teaser_delivered_at) push({ key: `wt${w.id}`, at: w.teaser_delivered_at, kind: 'mariage', title: 'Teaser livré', link });
    if (w.final_delivered_at) push({ key: `wf${w.id}`, at: w.final_delivered_at, kind: 'mariage', title: 'Galerie / film livrés', link });
  }

  const gifts = await sel<{ id: string; number: string; price_cents: number; sold_at: string; cancelled_at: string | null; beneficiary: string | null }>(
    'SELECT id, number, price_cents, sold_at, cancelled_at, beneficiary FROM gift_cards WHERE buyer_family_id=?', [familyId]);
  for (const g of gifts) {
    push({ key: `gc${g.id}`, at: g.sold_at, kind: 'bon', title: `Bon cadeau ${g.number} acheté — ${eur(g.price_cents)}`, detail: g.beneficiary ? `Pour ${g.beneficiary}` : null, link: '/bons-cadeaux' });
    if (g.cancelled_at) push({ key: `gx${g.id}`, at: g.cancelled_at, kind: 'bon', title: `Bon cadeau ${g.number} annulé`, link: '/bons-cadeaux' });
  }

  const cal = await sel<{ id: string; title: string; date: string; start_time: string | null; notes: string | null }>(
    'SELECT id, title, date, start_time, notes FROM calendar_events WHERE family_id=?', [familyId]);
  for (const c of cal) push({ key: `ca${c.id}`, at: `${c.date}T${c.start_time ?? '00:00'}`, kind: 'rdv', title: c.title, detail: c.notes, link: '/agenda' });
  const phone = await sel<{ id: string; title: string; date: string; time: string | null }>(
    'SELECT id, title, date, time FROM phone_events WHERE family_id=? AND ignored=0 AND removed_at IS NULL', [familyId]);
  for (const c of phone) push({ key: `ph${c.id}`, at: `${c.date}T${c.time ?? '00:00'}`, kind: 'rdv', title: c.title, detail: 'Calendrier iPhone', link: '/agenda' });

  const todos = await sel<{ id: string; title: string; created_at: string; done_at: string | null }>(
    `SELECT t.id, t.title, t.created_at, t.done_at FROM todos t WHERE t.family_id=?
       OR t.order_id IN (SELECT id FROM orders WHERE family_id=?)`, [familyId, familyId]);
  for (const t of todos) {
    push({ key: `tc${t.id}`, at: t.created_at, kind: 'tache', title: `Tâche : ${t.title}`, link: `/a-faire?t=${t.id}` });
    if (t.done_at) push({ key: `td${t.id}`, at: t.done_at, kind: 'tache', title: `Terminé : ${t.title}`, link: `/a-faire?t=${t.id}` });
  }

  return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.key.localeCompare(b.key)));
}

/** Number of hand-written + logged events (for tests / badges). */
export const countClientEvents = async (familyId: string) => (await one<{ n: number }>('SELECT count(*) n FROM client_events WHERE family_id=?', [familyId]))?.n ?? 0;
