/**
 * Bons cadeaux : numérotation continue par an (BC2026-0001), encaissés à la vente (recette du livre à la date de vente),
 * puis utilisés comme règlement d'une commande (paiement lié au bon : hors livre des recettes, déjà encaissé).
 * Solde = valeur − règlements liés (jamais stocké). Annulation possible seulement d'un bon non utilisé (remboursement = recette négative).
 */
import { auditStmt, batch, getSettings, insertStmt, nowIso, one, sel, uid, updateStmt } from './base';
import { PAYMENT_METHODS, type PaymentMethod } from './orders';

export const GIFT_KIND = { montant: 'Montant', prestation: 'Prestation' } as const;
export type GiftKind = keyof typeof GIFT_KIND;
export type GiftStatus = 'valide' | 'partiel' | 'utilise' | 'expire' | 'annule';
export const GIFT_STATUS: Record<GiftStatus, string> = { valide: 'Valide', partiel: 'Entamé', utilise: 'Utilisé', expire: 'Expiré', annule: 'Annulé' };
/** Visual of the card (PDF). */
/** layout 'noir' = fond noir, cadre et titres dorés (modèle iris) ; textes vides = valeurs par défaut. */
export type GiftLayout = 'classique' | 'noir';
export const GIFT_LAYOUTS: Record<GiftLayout, string> = { classique: 'Classique (clair)', noir: 'Noir & or' };
export interface GiftDesign { theme?: string | null; mediaId?: string | null; universeId?: string | null; showValue?: boolean;
  layout?: GiftLayout | null; overline?: string | null; title?: string | null; script?: string | null; badge?: string | null;
  /** photo in its frame: size in % (50–200, 100 = fills the frame), offset in % (−100…100) */ photoSize?: number | null; photoX?: number | null; photoY?: number | null;
  /** quarter turns of the photo, clockwise: 0, 90, 180, 270 */ photoRotate?: number | null }
/** « Offert » : bon offert par la photographe, sans paiement ni recette. */
/** Photo of one card (photo + framing), when several cards are created with different photos. */
export type GiftPhoto = Pick<GiftDesign, 'mediaId' | 'photoSize' | 'photoX' | 'photoY' | 'photoRotate'>;
export const GIFT_OFFERED = 'offert' as const;
export type GiftMethod = PaymentMethod | typeof GIFT_OFFERED;
export const giftMethodLabel = (m: string) => (m === GIFT_OFFERED ? 'Offert' : PAYMENT_METHODS[m as PaymentMethod] ?? m);

export interface GiftCard {
  id: string; number: string; kind: GiftKind; amount_cents: number; price_cents: number; label: string | null;
  buyer_family_id: string | null; buyer_name: string | null; buyer_email: string | null; buyer_phone: string | null;
  beneficiary: string | null; message: string | null; sold_at: string; method: GiftMethod; expires_at: string | null;
  cancelled_at: string | null; refund_cents: number; design: string | null; notes: string | null; created_at: string;
  used_cents: number; balance_cents: number; status: GiftStatus; uses: number;
}

const year = (d: string) => d.slice(0, 4);
export const giftStatus = (c: { cancelled_at: string | null; expires_at: string | null; amount_cents: number; used_cents: number }, today: string): GiftStatus =>
  c.cancelled_at ? 'annule' : c.used_cents >= c.amount_cents ? 'utilise' : c.expires_at && c.expires_at < today ? 'expire' : c.used_cents > 0 ? 'partiel' : 'valide';
export const parseDesign = (s: string | null | undefined): GiftDesign => { try { return s ? JSON.parse(s) : {}; } catch { return {}; } };
/** Expiry date: sale date + n months (n = setting `gift_card_months`, 12 by default; 0 = no expiry). */
export function defaultExpiry(soldAt: string, months: number): string | null {
  if (!months) return null;
  const [y, m, d] = soldAt.slice(0, 10).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + months, d));
  if (t.getUTCDate() !== d) t.setUTCDate(0); // 31 → last day of the month
  return t.toISOString().slice(0, 10);
}

export async function listGiftCards(today = nowIso().slice(0, 10)): Promise<GiftCard[]> {
  const rows = await sel<Omit<GiftCard, 'balance_cents' | 'status'>>(
    `SELECT g.*, COALESCE((SELECT sum(p.amount_cents) FROM payments p WHERE p.gift_card_id=g.id),0) used_cents,
       (SELECT count(*) FROM payments p WHERE p.gift_card_id=g.id) uses
     FROM gift_cards g ORDER BY g.sold_at DESC, g.number DESC`);
  return rows.map((r) => ({ ...r, balance_cents: r.cancelled_at ? 0 : Math.max(0, r.amount_cents - r.used_cents), status: giftStatus(r, today) }));
}
export const getGiftCard = async (id: string, today?: string) => (await listGiftCards(today)).find((g) => g.id === id) ?? null;
/** By number: « BC2026-0003 », « bc2026-3 » or « 2026-3 ». */
export async function findGiftCard(input: string, today?: string): Promise<GiftCard | null> {
  const m = input.trim().toUpperCase().replace(/\s+/g, '').match(/^(?:BC)?(\d{4})-?0*(\d+)$/);
  if (!m) return null;
  return (await listGiftCards(today)).find((g) => g.number === `BC${m[1]}-${m[2].padStart(4, '0')}`) ?? null;
}
/** Uses of a card (orders paid with it). */
export const giftCardUses = (id: string) => sel<{ id: string; order_id: string; order_number: string; family: string; paid_at: string; amount_cents: number }>(
  `SELECT p.id, p.order_id, o.number order_number, f.name family, p.paid_at, p.amount_cents FROM payments p JOIN orders o ON o.id=p.order_id JOIN families f ON f.id=o.family_id
   WHERE p.gift_card_id=? ORDER BY p.paid_at`, [id]);

async function nextNumber(soldAt: string, offset = 0) {
  const prefix = `BC${year(soldAt)}-`;
  const last = await one<{ n: string }>("SELECT number n FROM gift_cards WHERE number LIKE ? ORDER BY number DESC LIMIT 1", [`${prefix}%`]);
  return `${prefix}${String((last ? Number(last.n.slice(prefix.length)) : 0) + 1 + offset).padStart(4, '0')}`;
}

export interface GiftInput {
  id?: string; kind: GiftKind; amount_cents: number; price_cents?: number | null; label?: string | null;
  buyer_family_id?: string | null; buyer_name?: string | null; buyer_email?: string | null; buyer_phone?: string | null;
  beneficiary?: string | null; message?: string | null; sold_at: string; method: GiftMethod; expires_at?: string | null;
  design?: GiftDesign | null; notes?: string | null;
}
const clean = (s: string | null | undefined) => s?.trim() || null;
/** Form values of an existing card. */
export const giftInputOf = (g: GiftCard): GiftInput => ({ id: g.id, kind: g.kind, amount_cents: g.amount_cents, price_cents: g.price_cents, label: g.label, buyer_family_id: g.buyer_family_id,
  buyer_name: g.buyer_name, buyer_email: g.buyer_email, buyer_phone: g.buyer_phone, beneficiary: g.beneficiary, message: g.message, sold_at: g.sold_at, method: g.method,
  expires_at: g.expires_at, design: parseDesign(g.design), notes: g.notes });

/** Form values for a copy of a card (new number, dated today ; same value, texts, design and validity). */
export const giftDuplicateOf = (g: GiftCard, today = nowIso().slice(0, 10)): GiftInput => {
  const { id: _id, ...rest } = giftInputOf(g);
  return { ...rest, sold_at: today, expires_at: g.expires_at && g.expires_at >= today ? g.expires_at : null };
};

/** Sells a card (new) or edits it. The amounts, date and method of sale are locked once the card has been used.
 *  New card: `count` identical cards are created with consecutive numbers (one sale / gift each), `photos[i]` giving card i its own photo;
 *  returns the first id. */
export async function saveGiftCard(g: GiftInput, count = 1, photos?: GiftPhoto[] | null): Promise<string> {
  if (!g.id && (!Number.isInteger(count) || count < 1 || count > 50)) throw new Error('Nombre de bons invalide (1 à 50).');
  if (!Number.isInteger(g.amount_cents) || g.amount_cents <= 0) throw new Error('Valeur du bon invalide.');
  const offered = g.method === GIFT_OFFERED;
  const price = offered ? 0 : g.price_cents ?? g.amount_cents;
  if (!Number.isInteger(price) || price < 0) throw new Error('Prix de vente invalide.');
  if (g.kind === 'prestation' && !clean(g.label)) throw new Error('Décrivez la prestation offerte.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(g.sold_at)) throw new Error('Date de vente invalide.');
  if (g.expires_at && g.expires_at < g.sold_at) throw new Error('La date de validité précède la date de vente.');
  if (!offered && !(g.method in PAYMENT_METHODS)) throw new Error('Moyen de paiement invalide.');
  const now = nowIso();
  const row = { kind: g.kind, amount_cents: g.amount_cents, price_cents: price, label: clean(g.label), buyer_family_id: g.buyer_family_id || null,
    buyer_name: clean(g.buyer_name), buyer_email: clean(g.buyer_email), buyer_phone: clean(g.buyer_phone), beneficiary: clean(g.beneficiary), message: clean(g.message),
    sold_at: g.sold_at, method: g.method, expires_at: g.expires_at || null, design: g.design ? JSON.stringify(g.design) : null, notes: clean(g.notes), updated_at: now };
  if (g.design?.universeId) await rememberUniverseDesign(g.design);
  if (!g.id) {
    const ids = Array.from({ length: count }, () => uid());
    const stmts = [];
    for (const [i, id] of ids.entries())
      stmts.push(insertStmt('gift_cards', { id, number: await nextNumber(g.sold_at, i), ...row, design: photos?.[i] ? JSON.stringify({ ...g.design, ...photos[i] }) : row.design, created_at: now }), auditStmt('gift_card', id, offered ? 'offert' : 'vente', { amount: g.amount_cents, price }));
    await batch(stmts);
    await (await import('./loyalty')).checkLoyalty(row.buyer_family_id);
    return ids[0];
  }
  const cur = await getGiftCard(g.id);
  if (!cur) throw new Error('Bon cadeau introuvable');
  if (cur.cancelled_at) throw new Error('Ce bon est annulé.');
  if (cur.uses && (cur.amount_cents !== row.amount_cents || cur.price_cents !== price || cur.sold_at !== row.sold_at || cur.method !== row.method))
    throw new Error('Ce bon a déjà été utilisé : sa valeur, son prix et sa vente ne peuvent plus changer.');
  if (year(cur.sold_at) !== year(row.sold_at)) throw new Error('Changer l’année de vente changerait le numéro du bon.');
  if (row.amount_cents < cur.used_cents) throw new Error('La valeur ne peut pas être inférieure au montant déjà utilisé.');
  await batch([updateStmt('gift_cards', g.id, row), auditStmt('gift_card', g.id, 'modification', { before: cur })]);
  return g.id;
}

/** Design of the gift cards per universe (layout, texts, theme) — the photo stays chosen per card. */
type UniverseDesign = Pick<GiftDesign, 'layout' | 'overline' | 'title' | 'script' | 'badge' | 'theme' | 'showValue'>;
async function universeDesigns(): Promise<Record<string, UniverseDesign>> {
  try { return JSON.parse((await getSettings()).gift_universe_designs || '{}'); } catch { return {}; }
}
async function rememberUniverseDesign(d: GiftDesign) {
  const all = await universeDesigns();
  all[d.universeId!] = { layout: d.layout ?? 'classique', overline: d.overline ?? null, title: d.title ?? null, script: d.script ?? null, badge: d.badge ?? null, theme: d.theme ?? null, showValue: d.showValue };
  const { setSetting } = await import('./base');
  await setSetting('gift_universe_designs', JSON.stringify(all));
}
/** Design last used for this universe (applied when the universe is chosen on a new card). */
export const universeDesign = async (universeId: string): Promise<UniverseDesign | null> => (await universeDesigns())[universeId] ?? null;

/** Cancels an unused card; refund = negative receipt on the cancellation date. */
export async function cancelGiftCard(id: string, refund: boolean, date = nowIso().slice(0, 10)) {
  const cur = await getGiftCard(id);
  if (!cur) throw new Error('Bon cadeau introuvable');
  if (cur.cancelled_at) throw new Error('Ce bon est déjà annulé.');
  if (cur.uses) throw new Error('Ce bon a déjà été utilisé : supprimez d’abord les règlements faits avec lui.');
  await batch([updateStmt('gift_cards', id, { cancelled_at: date, refund_cents: refund ? cur.price_cents : 0, updated_at: nowIso() }), auditStmt('gift_card', id, 'annulation', { refund })]);
}

/** Pays (part of) an order with a card: checks validity, balance and the order's balance. */
export async function payWithGiftCard(orderId: string, cardId: string, amount: number, paidAt: string) {
  const g = await getGiftCard(cardId, paidAt);
  if (!g) throw new Error('Bon cadeau introuvable');
  if (g.status === 'annule') throw new Error(`Le bon ${g.number} est annulé.`);
  if (g.status === 'expire') throw new Error(`Le bon ${g.number} a expiré le ${g.expires_at!.split('-').reverse().join('/')} (prolongez sa validité si vous l’acceptez quand même).`);
  if (!(amount > 0) || amount > g.balance_cents) throw new Error(`Montant supérieur au solde du bon (${(g.balance_cents / 100).toFixed(2).replace('.', ',')} €).`);
  const { addPayment } = await import('./orders');
  await addPayment(orderId, { amount_cents: amount, method: 'autre', paid_at: paidAt, note: `Bon cadeau ${g.number}`, gift_card_id: g.id });
}

/** Receipts of the book: card sales (and refunds, negative). */
export async function giftReceipts(from: string, to: string) {
  const rows = await sel<{ id: string; number: string; price_cents: number; method: PaymentMethod; sold_at: string; cancelled_at: string | null; refund_cents: number; buyer_name: string | null; family: string | null; first: string | null }>(
    `SELECT g.*, f.name family, f.contact_first_name first FROM gift_cards g LEFT JOIN families f ON f.id=g.buyer_family_id
     WHERE (g.sold_at BETWEEN ? AND ?) OR (g.refund_cents > 0 AND g.cancelled_at BETWEEN ? AND ?)`, [from, to, from, to]);
  const out: { id: string; date: string; amount_cents: number; method: string; number: string; client: string; refund: boolean }[] = [];
  for (const r of rows) {
    const client = r.buyer_name ?? [r.first, r.family].filter(Boolean).join(' ');
    if (r.sold_at >= from && r.sold_at <= to && r.price_cents > 0) out.push({ id: r.id, date: r.sold_at, amount_cents: r.price_cents, method: PAYMENT_METHODS[r.method] ?? r.method, number: r.number, client, refund: false });
    if (r.refund_cents > 0 && r.cancelled_at && r.cancelled_at >= from && r.cancelled_at <= to) out.push({ id: `${r.id}-r`, date: r.cancelled_at, amount_cents: -r.refund_cents, method: PAYMENT_METHODS[r.method] ?? r.method, number: r.number, client, refund: true });
  }
  return out;
}

export async function giftMonths() {
  const v = (await getSettings()).gift_card_months;
  return v != null && v !== '' && Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 12;
}

type GiftFields = Pick<GiftCard, 'number' | 'kind' | 'amount_cents' | 'label' | 'beneficiary' | 'buyer_name' | 'buyer_family_id' | 'message' | 'expires_at'> & { design: GiftDesign };
async function renderGift(g: GiftFields): Promise<Uint8Array> {
  const [{ brand }, { giftCardPdf }, { cropForPdf }] = await Promise.all([import('./documents'), import('../lib/giftCard'), import('../lib/images')]);
  const d = g.design;
  const media = d.mediaId ? await one<{ full: string }>('SELECT full FROM media WHERE id=?', [d.mediaId]) : null;
  const uTheme = d.universeId ? (await one<{ present_theme: string | null }>('SELECT present_theme FROM universes WHERE id=?', [d.universeId]))?.present_theme : null;
  const fam = g.buyer_family_id ? await one<{ name: string; contact_first_name: string | null }>('SELECT name, contact_first_name FROM families WHERE id=?', [g.buyer_family_id]) : null;
  const from = clean(g.buyer_name) ?? (fam ? [fam.contact_first_name, fam.name].filter(Boolean).join(' ') : null);
  const size = Math.max(50, Math.min(200, d.photoSize ?? 100));
  // 100–200 %: the photo fills its frame (zoom + framing); below 100 %: the whole photo, never cropped, smaller and movable
  const frame = { zoom: size / 100, x: (d.photoX ?? 0) / 100, y: (d.photoY ?? 0) / 100, rotate: d.photoRotate ?? 0 };
  const whole = size < 100 ? { scale: size / 100 / 0.95, x: frame.x, y: frame.y } : null;
  const uName = d.universeId ? (await one<{ name: string }>('SELECT name FROM universes WHERE id=?', [d.universeId]))?.name ?? null : null;
  if (d.layout === 'noir') {
    const { giftCardNoirPdf } = await import('../lib/giftCardNoir');
    const { refreshDocTheme } = await import('./docTheme');
    await refreshDocTheme().catch(() => undefined);
    return giftCardNoirPdf({ brand: await brand(), number: g.number, kind: g.kind, amount_cents: g.amount_cents, label: g.label, beneficiary: clean(g.beneficiary),
      message: clean(g.message), expires_at: g.expires_at, photo: media ? await cropForPdf(media.full, whole ? 0 : 104 / 136, 1800, 0.86, whole ? { rotate: frame.rotate } : frame) : null, photoWhole: whole, universe: uName,
      overline: clean(d.overline), title: clean(d.title), script: clean(d.script), badge: clean(d.badge), showValue: d.showValue });
  }
  return giftCardPdf({ brand: await brand(), number: g.number, kind: g.kind, amount_cents: g.amount_cents, label: g.label, beneficiary: clean(g.beneficiary), from,
    message: clean(g.message), expires_at: g.expires_at, photo: media ? await cropForPdf(media.full, whole ? 0 : 92 / 148, 1400, 0.84, whole ? { rotate: frame.rotate } : frame) : null, photoWhole: whole, theme: d.theme || uTheme || null, showValue: d.showValue,
    conditions: (await getSettings()).gift_card_conditions?.trim() || null });
}

/** PDF visual of a card (photo of the design, theme colour). */
export async function giftCardPdfOf(id: string): Promise<{ pdf: Uint8Array; name: string }> {
  const g = await getGiftCard(id);
  if (!g) throw new Error('Bon cadeau introuvable');
  const { slug } = await import('../lib/format');
  return { pdf: await renderGift({ ...g, design: parseDesign(g.design) }), name: `bon-cadeau-${g.number}${g.beneficiary ? `-${slug(g.beneficiary)}` : ''}.pdf` };
}
/** Preview while filling the form (number of the card, or « BC2026-…» for a new one). */
export const giftCardPreview = (g: GiftInput, number?: string) => renderGift({ number: number ?? `BC${year(g.sold_at)}-····`, kind: g.kind, amount_cents: g.amount_cents || 0,
  label: clean(g.label), beneficiary: g.beneficiary ?? null, buyer_name: g.buyer_name ?? null, buyer_family_id: g.buyer_family_id ?? null, message: g.message ?? null, expires_at: g.expires_at ?? null, design: g.design ?? {} });

/** E-mail to the buyer with the card attached. */
export async function emailGiftCard(id: string) {
  const g = await getGiftCard(id);
  if (!g) throw new Error('Bon cadeau introuvable');
  const [{ composeMail }, { sellerInfo }, { signatureOf }, { pdf, name }] = await Promise.all([import('./mail'), import('./invoices'), import('../lib/invoiceMail'), giftCardPdfOf(id)]);
  const fam = g.buyer_family_id ? await one<{ email: string | null; contact_first_name: string | null }>('SELECT email, contact_first_name FROM families WHERE id=?', [g.buyer_family_id]) : null;
  const first = fam?.contact_first_name ?? g.buyer_name?.split(' ')[0] ?? null;
  const seller = await sellerInfo();
  const { renderTemplate } = await import('./mailTemplates');
  const offered = g.method === GIFT_OFFERED;
  const body = await renderTemplate(offered ? 'gift_offered_mail' : 'gift_card_mail', { bonjour: first ? `Bonjour ${first},` : 'Bonjour,', prenom: first ?? '', numero: g.number,
    beneficiaire: g.beneficiary ? ` pour ${g.beneficiary}` : '', validite: g.expires_at ? g.expires_at.split('-').reverse().join('/') : '', signature: signatureOf(seller) }, { familyId: g.buyer_family_id });
  return composeMail({ to: (g.buyer_email ?? fam?.email ?? '').trim(), subject: offered ? 'Un bon cadeau pour vous' : `Votre bon cadeau ${g.number}`, body, files: [{ name, bytes: pdf }], log: { familyId: g.buyer_family_id } });
}
