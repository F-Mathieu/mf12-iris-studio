/**
 * Invoices (factures) and credit notes (avoirs) — French rules for a micro-entrepreneur en franchise de TVA:
 * - unique, chronological, continuous numbering per year (F2026-0001…, AV2026-0001…), never reused;
 * - an issued invoice is immutable: its full content is frozen in `data` (JSON) and reprinted identically;
 * - a validated order that is corrected, cancelled or deleted gets a credit note cancelling its invoice;
 *   the next print then issues a new invoice.
 */
import { photosText } from '../lib/photos';
import { refreshDocTheme } from './docTheme';
import { isRichEmpty } from '../lib/richText';
import { batch, getSetting, getSettings, insertStmt, nowIso, one, sel, uid } from './base';
import { getOrderDetail, hasAlternatives, paymentLabel, pricingContext, totalIfChosen } from './orders';
import { hasPlan, discountLabel, instalmentStatus, schedule } from '../lib/pricing';
import { ORIENTATION_LABEL } from '../lib/formatsGuide';
import type { Stmt } from '../lib/db/types';
import type { CompositionSketch } from '../lib/pdfSketch';

export interface Seller {
  tradeName: string; legalName: string; status: string; address: string; siret: string; registration: string;
  ape?: string; email?: string; phone?: string; website?: string; mediator?: string; iban?: string; terms?: string;
}
export interface InvoiceLine { label: string; detail?: string; qty: number; unit: number; total: number; /** detail = texte mis en forme (lib/richText) : titre en gras + description. */ rich?: boolean;
  /** index of the creation (cart.compositions / sketches) the line belongs to: the devis draws its layout sketch beside these lines */ group?: number;
  /** devis : variante proposée, hors total ; altTotal = total de la commande si elle est retenue */ alternative?: boolean; altTotal?: number }
export interface InvoiceData {
  kind: 'facture' | 'avoir' | 'devis'; number: string; date: string; saleDate: string;
  /** Devis only: end of validity, extra conditions. */
  validUntil?: string; quoteTerms?: string | null;
  /** Devis (mariage) : remarques libres saisies sur le devis, sauts de ligne conservés. */
  remarks?: string | null;
  /** Devis: layout of each creation (numbered iris + names). */
  sketches?: CompositionSketch[];
  /** devis: client addressed with « tu » (fiche client) */ tu?: boolean;
  seller: Seller; client: { name: string; phone?: string | null; email?: string | null; address?: string | null };
  order: { number: string; session: string };
  /** Devis : délai de livraison imprimé en bas du cadre « Description » (Paramètres). */
  deliveryNote?: string | null;
  /** Moyens de paiement acceptés (Paramètres → Facturation). */
  paymentInfo?: string | null;
  lines: InvoiceLine[]; discounts: { label: string; amount: number }[];
  subtotal: number; discount: number; total: number;
  paid: number; balance: number; payments: { date: string; method: string; amount: number }[];
  instalments?: { n: number; date: string; amount: number; paid: boolean }[];
  ref?: { number: string; date: string }; reason?: string | null;
}
export interface InvoiceRow { id: string; number: string; kind: 'facture' | 'avoir'; order_id: string | null; invoice_id: string | null; issued_at: string; total_cents: number; data: string; cancelled_by: string | null }

export const REQUIRED_SELLER: [keyof Seller, string][] = [['legalName', 'Nom et prénom (entrepreneur)'], ['address', 'Adresse professionnelle'], ['siret', 'SIRET']];

export async function sellerInfo(): Promise<Seller> {
  await refreshDocTheme();
  const s = await getSettings();
  return {
    tradeName: s.business_name || 'MF/1.2', legalName: s.legal_name || '', status: s.legal_status || 'EI', address: s.legal_address || '',
    siret: s.siret || '', registration: s.registration_mention || 'Dispensé d’immatriculation au RCS et au RM', ape: s.ape_code || undefined,
    email: s.contact_email || undefined, phone: s.contact_phone || undefined, website: s.website || undefined,
    mediator: s.mediator || undefined, iban: s.iban || undefined, terms: s.invoice_terms || undefined,
  };
}

const year = () => new Date().getFullYear();
async function nextNumber(kind: 'facture' | 'avoir'): Promise<string> {
  const prefix = `${kind === 'facture' ? 'F' : 'AV'}${year()}-`;
  const r = await one<{ n: number }>('SELECT COALESCE(max(CAST(substr(number, ?) AS INTEGER)), 0) + 1 n FROM invoices WHERE number LIKE ?', [prefix.length + 1, `${prefix}%`]);
  // Invoices already issued outside the software this year: numbering continues after them.
  const external = kind === 'facture' ? Number(await getSetting(`invoice_external_last_${year()}`)) || 0 : 0;
  return `${prefix}${String(Math.max(r?.n ?? 1, external + 1)).padStart(4, '0')}`;
}

export const invoicesOfOrder = (orderId: string) => sel<InvoiceRow>('SELECT * FROM invoices WHERE order_id=? ORDER BY issued_at', [orderId]);
export const activeInvoice = (orderId: string) =>
  one<InvoiceRow>("SELECT * FROM invoices WHERE order_id=? AND kind='facture' AND cancelled_by IS NULL ORDER BY issued_at DESC LIMIT 1", [orderId]);
export const listInvoices = () =>
  sel<InvoiceRow & { client: string }>("SELECT i.*, json_extract(i.data, '$.client.name') client FROM invoices i ORDER BY i.issued_at DESC, i.number DESC");

/** Wedding quotes: « Termes et conditions » per service (Paramètres, modifiable ; {entreprise} = nom commercial). */
const weddingTerms = (what: string, media: string) => [
  `Autorisation de diffusion par {entreprise} dans un cadre promotionnel et valorisant ${what} du mariage.`,
  `Après livraison, aucune modification ${media} sans accord de {entreprise}.`,
  'Acompte de 30 % à la commande, 70 % restant le jour de la prestation.',
].join('\n');
export const DEFAULT_WEDDING_QUOTE_TERMS = {
  photo: weddingTerms('des photos', 'des photos'),
  video: weddingTerms('du teaser', 'des vidéos'),
  photo_video: weddingTerms('des photos et du teaser', 'des photos et des vidéos'),
} as const;
/** Settings key of the wedding quote terms (vidéo keeps the first key, already saved). */
export const WEDDING_TERMS_KEY = { photo: 'wedding_quote_terms_photo', video: 'wedding_quote_terms', photo_video: 'wedding_quote_terms_photo_video' } as const;
export const DEFAULT_PAYMENT_INFO = 'Paiement par virement, chèque ou espèces.';

/** Full name "Prénom Nom". */
export const clientName = (first: string | null | undefined, last: string) => [first?.trim(), last.trim()].filter(Boolean).join(' ');

/** Builds the frozen content of an invoice from the current order. */
export async function buildInvoiceData(orderId: string, number: string): Promise<InvoiceData> {
  const d = await getOrderDetail(orderId);
  if (!d) throw new Error('Commande introuvable');
  const { order: o, cart, payments, discounts } = d;
  const lines: InvoiceLine[] = [];
  // « variantes » (devis) : shown with their price, not counted; the order total if one is kept is given for comparison
  const promos = hasAlternatives(cart) ? (await pricingContext(cart.sessionId)).promotions : [];
  const alt = (key: string, on: boolean | undefined) => (on ? { alternative: true, altTotal: totalIfChosen(cart, key, promos) } : {});
  const parentAlt = (i: { parentKey?: string | null }) => !!i.parentKey && !!cart.items.find((p) => p.key === i.parentKey)?.alternative;
  for (const [gi, c] of cart.compositions.entries()) {
    const extra = [c.participantNames, c.orientation ? `disposition ${ORIENTATION_LABEL[c.orientation].toLowerCase()}` : '', c.instructions ? `souhaits : ${c.instructions}` : ''].filter(Boolean).join(' — ');
    lines.push({ label: `Création ${c.styleName} — ${c.irisCount} iris`, detail: extra || undefined, qty: 1, unit: c.feeCents, total: c.feeCents, group: gi, ...alt(c.key, c.alternative) });
    for (const i of cart.items.filter((x) => x.compositionKey === c.key))
      lines.push({ label: `${i.productName}${i.variantName ? ' — ' + i.variantName : ''}`, detail: `pour la création ${c.styleName}`, qty: i.qty, unit: i.unitPriceCents, total: i.qty * i.unitPriceCents, group: gi,
        ...(c.alternative || parentAlt(i) ? { alternative: true } : alt(i.key, i.alternative)) });
  }
  for (const i of cart.items.filter((x) => !x.compositionKey)) {
    const rich = !isRichEmpty(i.description);
    lines.push({ label: `${i.productName}${i.variantName ? ' — ' + i.variantName : ''}`, detail: rich ? i.description! : photosText(i) || undefined, ...(rich && { rich: true }), qty: i.qty, unit: i.unitPriceCents, total: i.qty * i.unitPriceCents,
      ...(parentAlt(i) ? { alternative: true } : alt(i.key, i.alternative)) });
  }
  const today = nowIso().slice(0, 10);
  return {
    kind: 'facture', number, date: today, saleDate: (o.validated_at ?? o.created_at).slice(0, 10),
    seller: await sellerInfo(), client: { name: clientName(o.contact_first_name, o.family_name), phone: o.family_phone, email: o.family_email, address: o.family_address || null },
    paymentInfo: (await getSetting('payment_info')) ?? DEFAULT_PAYMENT_INFO,
    order: { number: o.number, session: o.session_name },
    lines, discounts: discounts.map((x) => ({ label: x.kind === 'auto' ? x.label : discountLabel({ label: x.label }), amount: x.amount_cents })),
    subtotal: o.subtotal_cents, discount: o.discount_cents, total: o.total_cents,
    paid: o.paid_cents, balance: o.total_cents - o.paid_cents,
    payments: payments.map((p) => ({ date: p.paid_at, method: p.gift_card_id ? `Bon cadeau${p.note?.startsWith('Bon cadeau ') ? p.note.slice(10) : ''}` : paymentLabel(p), amount: p.amount_cents })),
    instalments: hasPlan(cart.paymentPlan)
      ? instalmentStatus(schedule(o.total_cents, cart.paymentPlan), o.paid_cents, today).map((x) => ({ n: x.n, date: x.date, amount: x.amount_cents, paid: x.state === 'paye' }))
      : undefined,
  };
}

/**
 * Returns the order's current invoice, issuing it (new number) if none is active.
 * Only validated orders can be invoiced; seller legal info must be filled in Settings.
 */
export async function issueInvoice(orderId: string): Promise<{ row: InvoiceRow; data: InvoiceData; created: boolean }> {
  const existing = await activeInvoice(orderId);
  if (existing) return { row: existing, data: JSON.parse(existing.data), created: false };
  const o = await one<{ status: string }>('SELECT status FROM orders WHERE id=?', [orderId]);
  if (o?.status !== 'validee') throw new Error('Seule une commande validée peut être facturée.');
  const seller = await sellerInfo();
  const missing = REQUIRED_SELLER.filter(([k]) => !String(seller[k] ?? '').trim()).map(([, l]) => l);
  if (missing.length) throw new Error(`Informations légales manquantes (Paramètres → Facturation) : ${missing.join(', ')}.`);
  const number = await nextNumber('facture');
  const data = await buildInvoiceData(orderId, number);
  const row: InvoiceRow = { id: uid(), number, kind: 'facture', order_id: orderId, invoice_id: null, issued_at: nowIso(), total_cents: data.total, data: JSON.stringify(data), cancelled_by: null };
  await batch([insertStmt('invoices', { ...row })]);
  return { row, data, created: true };
}

/** Statements issuing a credit note for the order's active invoice (none if not invoiced). */
export async function creditNoteStmts(orderId: string, reason: string): Promise<Stmt[]> {
  const inv = await activeInvoice(orderId);
  if (!inv) return [];
  const src: InvoiceData = JSON.parse(inv.data);
  const number = await nextNumber('avoir');
  const neg = (v: number) => -v;
  const data: InvoiceData = {
    ...src, kind: 'avoir', number, date: nowIso().slice(0, 10), seller: await sellerInfo(),
    lines: src.lines.map((l) => ({ ...l, unit: neg(l.unit), total: neg(l.total) })),
    discounts: src.discounts.map((x) => ({ ...x, amount: neg(x.amount) })),
    subtotal: neg(src.subtotal), discount: neg(src.discount), total: neg(src.total), paid: 0, balance: 0, payments: [], instalments: undefined,
    ref: { number: src.number, date: src.date }, reason,
  };
  const id = uid();
  return [
    insertStmt('invoices', { id, number, kind: 'avoir', order_id: orderId, invoice_id: inv.id, issued_at: nowIso(), total_cents: data.total, data: JSON.stringify(data), cancelled_by: null }),
    { sql: 'UPDATE invoices SET cancelled_by=? WHERE id=?', params: [id, inv.id] },
  ];
}
