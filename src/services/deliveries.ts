/**
 * Suivi des livraisons : commandes validées pas encore livrées (payées ou non) et liens de téléchargement envoyés
 * dont la validité (en jours, saisie par vous — WeTransfer, TransferNow, Pic-Time… ont chacun leur durée) arrive à échéance.
 * Renvoi du lien par e-mail (modèle : Paramètres → Relances), noté dans l'historique (audit_logs, action `renvoi_lien`).
 */
import { auditStmt, batch, getSettings, sel } from './base';
import { composeMail, type MailResult } from './mail';
import { clientName, sellerInfo } from './invoices';
import { DEFAULT_DELIVERY_MAIL, fillMail } from '../lib/followUpMail';
import { signatureOf } from '../lib/invoiceMail';
import { addDays } from '../lib/compta';
import { fmtDate } from '../lib/format';
import { todayIso } from '../lib/ids';

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 86400000);

export interface PendingDelivery {
  order_id: string; number: string; family_id: string; family: string; first: string | null; email: string | null; phone: string | null;
  session: string; validated_at: string; days: number; total_cents: number; paid_cents: number; paid: boolean; open_tasks: number; tasks: number;
}
export interface SentLink {
  order_id: string; number: string; family_id: string; family: string; first: string | null; email: string | null; phone: string | null; session: string;
  link: string; delivered_at: string; link_days: number | null; expires_at: string | null; days_left: number | null;
  state: 'expire' | 'bientot' | 'ok' | 'inconnu'; resent_at: string | null;
}

/** Default validity of a download link (setting `delivery_link_days`); null = not tracked. */
export async function defaultLinkDays(): Promise<number | null> {
  const n = Number((await getSettings()).delivery_link_days);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}
/** Days left before a link expires, warn threshold (setting `delivery_link_warn`, 3 days by default). */
export async function linkWarnDays(): Promise<number> {
  const v = (await getSettings()).delivery_link_warn;
  const n = Number(v);
  return v != null && v !== '' && Number.isFinite(n) && n >= 0 ? Math.round(n) : 3;
}

export const linkExpiry = (deliveredAt: string, days: number | null) => (days && days > 0 ? addDays(deliveredAt.slice(0, 10), days) : null);

export async function lastResends(): Promise<Map<string, string>> {
  const rows = await sel<{ entity_id: string; created_at: string }>("SELECT entity_id, created_at FROM audit_logs WHERE entity='order' AND action='renvoi_lien' ORDER BY created_at");
  return new Map(rows.map((r) => [r.entity_id, r.created_at.slice(0, 10)]));
}

const BASE = `o.id order_id, o.number, f.id family_id, f.name family, f.contact_first_name first, f.email, f.phone, s.name session`;
const notWedding = 'NOT EXISTS (SELECT 1 FROM weddings w WHERE w.order_id=o.id)';

/** Validated orders not delivered yet (oldest first). */
export async function pendingDeliveries(today = todayIso()): Promise<PendingDelivery[]> {
  const rows = await sel<Omit<PendingDelivery, 'days' | 'paid'>>(
    `SELECT ${BASE}, COALESCE(o.validated_at, o.created_at) validated_at, o.total_cents,
       COALESCE((SELECT sum(amount_cents) FROM payments p WHERE p.order_id=o.id),0) paid_cents,
       (SELECT count(*) FROM production_tasks t WHERE t.order_id=o.id AND t.deleted_at IS NULL AND t.status<>'livre') open_tasks,
       (SELECT count(*) FROM production_tasks t WHERE t.order_id=o.id AND t.deleted_at IS NULL) tasks
     FROM orders o JOIN families f ON f.id=o.family_id JOIN sessions s ON s.id=o.session_id
     WHERE o.status='validee' AND o.delivered_at IS NULL AND ${notWedding}
     ORDER BY COALESCE(o.validated_at, o.created_at)`);
  return rows.map((r) => ({ ...r, days: Math.max(0, daysBetween(r.validated_at, today)), paid: r.paid_cents >= r.total_cents }));
}

/** Links already sent: expired / expiring soon first. `all` = also the links whose validity is unknown or far away. */
export async function sentLinks(today = todayIso(), all = false): Promise<SentLink[]> {
  const [rows, warn, resends] = await Promise.all([
    sel<{ order_id: string; number: string; family_id: string; family: string; first: string | null; email: string | null; phone: string | null; session: string; link: string; delivered_at: string; link_days: number | null }>(
      `SELECT ${BASE}, o.delivery_link link, o.delivered_at, o.delivery_link_days link_days
       FROM orders o JOIN families f ON f.id=o.family_id JOIN sessions s ON s.id=o.session_id
       WHERE o.status='validee' AND o.delivered_at IS NOT NULL AND o.delivery_link IS NOT NULL AND ${notWedding}
       ORDER BY o.delivered_at DESC`),
    linkWarnDays(), lastResends(),
  ]);
  const out: SentLink[] = rows.map((r) => {
    const expires = linkExpiry(r.delivered_at, r.link_days);
    const left = expires ? daysBetween(today, expires) : null;
    const resent = resends.get(r.order_id) ?? null;
    const state: SentLink['state'] = left == null ? 'inconnu' : left < 0 ? 'expire' : left <= warn ? 'bientot' : 'ok';
    return { ...r, expires_at: expires, days_left: left, state, resent_at: resent };
  });
  const rank = { expire: 0, bientot: 1, ok: 2, inconnu: 3 };
  // an expired link stops showing 60 days after it expired (the client has had time to download)
  return out.filter((l) => all || (l.state === 'bientot' || (l.state === 'expire' && (l.days_left ?? 0) >= -60)))
    .sort((a, b) => rank[a.state] - rank[b.state] || (a.days_left ?? 9999) - (b.days_left ?? 9999));
}

/** Count shown on the button: validated not delivered + links expiring soon. */
export async function deliveryCounts(today = todayIso()) {
  const [p, l] = await Promise.all([pendingDeliveries(today), sentLinks(today)]);
  return { pending: p.length, expiring: l.filter((x) => x.state === 'bientot').length, expired: l.filter((x) => x.state === 'expire').length };
}

export const noteResend = (orderId: string, via: 'mail' | 'sms' | 'tel') => batch([auditStmt('order', orderId, 'renvoi_lien', { via })]);

/** Text of the e-mail with the link (first sending or new link after expiry). */
export async function deliveryMailText(l: Pick<SentLink, 'first' | 'family' | 'session' | 'number' | 'link' | 'delivered_at' | 'link_days'> & { order_id?: string }) {
  const [s, seller] = await Promise.all([getSettings(), sellerInfo()]);
  const exp = linkExpiry(l.delivered_at, l.link_days);
  const expTxt = exp ? fmtDate(exp, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const tpl = (await (await import('./mailTemplates')).textFor('delivery_mail', s.delivery_mail || DEFAULT_DELIVERY_MAIL, { orderId: l.order_id })).split('\n').filter((x) => !(x.includes('{expiration}') && !expTxt)).join('\n');
  return fillMail(tpl, { bonjour: l.first ? `Bonjour ${l.first},` : 'Bonjour,', client: clientName(l.first, l.family), seance: l.session, numero: l.number, lien: l.link, expiration: expTxt, signature: signatureOf(seller) });
}

export async function emailDeliveryLink(l: SentLink): Promise<MailResult> {
  const how = await composeMail({ to: (l.email ?? '').trim(), subject: `Vos photos — ${l.session}`, body: await deliveryMailText(l), files: [], log: { orderId: l.order_id } });
  await noteResend(l.order_id, 'mail');
  return how;
}
