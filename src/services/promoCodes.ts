/**
 * Codes promo et parrainage.
 * - Code promo : remise en % ou en €, conditions (dates, montant minimum, univers, nombre d’utilisations, une fois par famille).
 * - Parrainage : chaque famille peut avoir son code ; le filleul (nouveau client par défaut) a une remise ;
 *   à la validation de sa commande, le parrain reçoit une récompense = code à usage unique, réservé à sa famille.
 * Le code est une remise de la commande (order_discounts.promo_code_id) : il réduit le CA, ce n’est pas un règlement.
 */
import { auditStmt, batch, getSettings, insertStmt, nowIso, one, sel, setSetting, uid, updateStmt } from './base';
import type { Stmt } from '../lib/db/types';
import type { ManualDiscount } from '../lib/pricing';
import type { Cart } from './orders';
import { eur, bpToPct } from '../lib/money';
import { todayIso } from '../lib/ids';

export type PromoKind = 'promo' | 'parrainage' | 'recompense';
export const PROMO_KIND: Record<PromoKind, string> = { promo: 'Code promo', parrainage: 'Code de parrainage', recompense: 'Récompense parrain' };

export interface PromoCode {
  id: string; code: string; kind: PromoKind; label: string | null; pct_bp: number | null; amount_cents: number | null; min_cents: number;
  starts_at: string | null; ends_at: string | null; max_uses: number | null; once_per_family: number; universe_id: string | null;
  family_id: string | null; source_order_id: string | null; active: number; notes: string | null; created_at: string; updated_at: string;
}
export interface PromoRow extends PromoCode { uses: number; sales_cents: number; discount_cents: number; family: string | null; universe: string | null; source_family: string | null }
export type PromoInput = Pick<PromoCode, 'code' | 'label' | 'pct_bp' | 'amount_cents' | 'min_cents' | 'starts_at' | 'ends_at' | 'max_uses' | 'once_per_family' | 'universe_id' | 'notes'> & { active?: number };

/** Discount value: either a percentage (bp) or an amount (cents). */
export interface Value { pct_bp?: number | null; amount_cents?: number | null }
export interface ReferralSettings { enabled: boolean; friend: Value; reward: Value; rewardMonths: number; newClientsOnly: boolean }
export const REFERRAL_DEFAULT: ReferralSettings = { enabled: true, friend: { pct_bp: 1000 }, reward: { amount_cents: 1500 }, rewardMonths: 12, newClientsOnly: true };

export async function referralSettings(): Promise<ReferralSettings> {
  try { return { ...REFERRAL_DEFAULT, ...JSON.parse((await getSettings()).referral || '{}') }; } catch { return REFERRAL_DEFAULT; }
}
export const saveReferralSettings = (s: ReferralSettings) => setSetting('referral', JSON.stringify(s));

export const valueLabel = (v: Value) => (v.pct_bp ? `${bpToPct(v.pct_bp)} %` : eur(v.amount_cents ?? 0));
export const normCode = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9-]/g, '');

const USES = `(SELECT count(*) FROM order_discounts od JOIN orders o ON o.id=od.order_id WHERE od.promo_code_id=c.id AND o.status='validee')`;

export async function listPromoCodes(kind?: PromoKind): Promise<PromoRow[]> {
  return sel<PromoRow>(
    `SELECT c.*, ${USES} uses,
       (SELECT COALESCE(sum(o.total_cents),0) FROM orders o WHERE o.status='validee' AND EXISTS (SELECT 1 FROM order_discounts od WHERE od.order_id=o.id AND od.promo_code_id=c.id)) sales_cents,
       (SELECT COALESCE(sum(od.amount_cents),0) FROM order_discounts od JOIN orders o ON o.id=od.order_id WHERE od.promo_code_id=c.id AND o.status='validee') discount_cents,
       f.name family, u.name universe, (SELECT f2.name FROM orders o2 JOIN families f2 ON f2.id=o2.family_id WHERE o2.id=c.source_order_id) source_family
     FROM promo_codes c LEFT JOIN families f ON f.id=c.family_id LEFT JOIN universes u ON u.id=c.universe_id
     ${kind ? 'WHERE c.kind=?' : ''} ORDER BY c.active DESC, c.created_at DESC`, kind ? [kind] : []);
}
export const getPromoCode = (id: string) => one<PromoCode>('SELECT * FROM promo_codes WHERE id=?', [id]);
const byCode = (code: string) => one<PromoCode>('SELECT * FROM promo_codes WHERE code=? COLLATE NOCASE', [normCode(code)]);

/** Creates / updates a promo code (kind « promo »). The code itself can no longer change once used. */
export async function savePromoCode(input: PromoInput, id?: string): Promise<string> {
  const code = normCode(input.code);
  if (code.length < 3) throw new Error('Le code doit comporter au moins 3 caractères (lettres, chiffres, tiret).');
  if (!!input.pct_bp === !!input.amount_cents) throw new Error('Indiquez une remise en % ou en €.');
  if (input.pct_bp != null && (input.pct_bp <= 0 || input.pct_bp > 10000)) throw new Error('Pourcentage invalide.');
  if (input.amount_cents != null && input.amount_cents <= 0) throw new Error('Montant invalide.');
  if (input.starts_at && input.ends_at && input.ends_at < input.starts_at) throw new Error('La date de fin est avant la date de début.');
  const other = await byCode(code);
  if (other && other.id !== id) throw new Error(`Le code ${code} existe déjà.`);
  const now = nowIso();
  const row = { code, label: input.label?.trim() || null, pct_bp: input.pct_bp || null, amount_cents: input.amount_cents || null, min_cents: input.min_cents || 0,
    starts_at: input.starts_at || null, ends_at: input.ends_at || null, max_uses: input.max_uses || null, once_per_family: input.once_per_family ? 1 : 0,
    universe_id: input.universe_id || null, notes: input.notes?.trim() || null, active: input.active ?? 1, updated_at: now };
  if (id) {
    const cur = await one<{ code: string; uses: number }>(`SELECT c.code, ${USES} uses FROM promo_codes c WHERE c.id=?`, [id]);
    if (!cur) throw new Error('Code introuvable');
    if (cur.uses && cur.code !== code) throw new Error('Ce code a déjà été utilisé : il ne peut plus être renommé (désactivez-le et créez-en un autre).');
    await batch([updateStmt('promo_codes', id, row), auditStmt('promo_code', id, 'update', row)]);
    return id;
  }
  const nid = uid();
  await batch([insertStmt('promo_codes', { id: nid, kind: 'promo', ...row, created_at: now }), auditStmt('promo_code', nid, 'create', row)]);
  return nid;
}
export const setPromoActive = (id: string, active: boolean) => batch([{ sql: 'UPDATE promo_codes SET active=?, updated_at=? WHERE id=?', params: [active ? 1 : 0, nowIso(), id] }, auditStmt('promo_code', id, active ? 'activate' : 'deactivate')]);
export async function deletePromoCode(id: string) {
  const u = await one<{ n: number }>('SELECT count(*) n FROM order_discounts WHERE promo_code_id=?', [id]);
  if (u?.n) throw new Error('Ce code figure sur une commande : désactivez-le plutôt que de le supprimer.');
  await batch([{ sql: 'DELETE FROM promo_codes WHERE id=?', params: [id] }, auditStmt('promo_code', id, 'delete')]);
}

const ALNUM = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rand = (n: number) => Array.from({ length: n }, () => ALNUM[Math.floor(Math.random() * ALNUM.length)]).join('');
async function freeCode(base: string): Promise<string> {
  for (let i = 0; i < 50; i++) { const c = `${base}${i < 3 ? String(10 + Math.floor(Math.random() * 90)) : rand(4)}`; if (!(await byCode(c))) return c; }
  throw new Error('Impossible de créer un code unique.');
}

/**
 * Code de réduction offert à un client (classement des clients) : réservé à cette famille, une seule utilisation,
 * proposé automatiquement sur ses prochaines commandes. Noté dans l'historique du client.
 */
export async function offerClientCode(familyId: string, v: Value, months: number, label = 'Cadeau fidélité', today = todayIso()): Promise<PromoCode> {
  if (!!v.pct_bp === !!v.amount_cents) throw new Error('Indiquez une remise en % ou en €.');
  if (v.pct_bp != null && (v.pct_bp <= 0 || v.pct_bp > 10000)) throw new Error('Pourcentage invalide.');
  if (v.amount_cents != null && v.amount_cents <= 0) throw new Error('Montant invalide.');
  const { defaultExpiry } = await import('./giftCards');
  const id = uid(), now = nowIso();
  const row = { id, code: await freeCode('FIDELE-'), kind: 'recompense', label: label.trim() || 'Cadeau fidélité', pct_bp: v.pct_bp || null, amount_cents: v.pct_bp ? null : v.amount_cents || null,
    min_cents: 0, ends_at: months > 0 ? defaultExpiry(today, months) : null, max_uses: 1, once_per_family: 1, family_id: familyId, source_order_id: null, active: 1, created_at: now, updated_at: now };
  await batch([insertStmt('promo_codes', row), auditStmt('promo_code', id, 'offer', { family: familyId }),
    insertStmt('client_events', { id: uid(), family_id: familyId, kind: 'autre', title: `Code offert : ${row.code} (− ${valueLabel(v)})`, detail: `${row.label}${row.ends_at ? ` · valable jusqu’au ${row.ends_at.split('-').reverse().join('/')}` : ''}`, at: now, auto: 1, created_at: now })]);
  return (await one<PromoCode>('SELECT * FROM promo_codes WHERE id=?', [id]))!;
}

/** Referral code of a family (created on demand). */
export async function referralCodeOf(familyId: string) { return one<PromoCode>("SELECT * FROM promo_codes WHERE kind='parrainage' AND family_id=?", [familyId]); }
export async function ensureReferralCode(familyId: string): Promise<PromoCode> {
  const cur = await referralCodeOf(familyId);
  if (cur) return cur;
  const f = await one<{ name: string; contact_first_name: string | null }>('SELECT name, contact_first_name FROM families WHERE id=?', [familyId]);
  if (!f) throw new Error('Famille introuvable');
  const base = normCode(f.contact_first_name || f.name).replace(/-/g, '').slice(0, 10) || 'PARRAIN';
  const id = uid(), now = nowIso();
  await batch([insertStmt('promo_codes', { id, code: await freeCode(base), kind: 'parrainage', family_id: familyId, min_cents: 0, once_per_family: 1, active: 1, created_at: now, updated_at: now }),
    auditStmt('promo_code', id, 'create', { kind: 'parrainage', familyId })]);
  return (await getPromoCode(id))!;
}

/** Label written on the order / invoice. */
export function codeLabel(c: Pick<PromoCode, 'kind' | 'code' | 'label'>, v: Value) {
  if (c.kind === 'parrainage') return `Parrainage — code ${c.code} (− ${valueLabel(v)})`;
  if (c.kind === 'recompense') return c.label ? `${c.label} — ${c.code}` : `Récompense parrainage — ${c.code}`;
  return `${c.label || 'Code promo'} — ${c.code}${v.pct_bp ? ` (− ${valueLabel(v)})` : ''}`;
}

export interface CodeContext { familyId: string; orderId: string | null; sessionId: string; subtotalCents: number; manual: ManualDiscount[]; today?: string }
export type CodeCheck = { ok: true; code: PromoCode; discount: ManualDiscount; value: Value; text: string } | { ok: false; error: string };

/** Checks that a code can be used on this order and returns the discount to add. */
export async function checkCode(input: string, ctx: CodeContext): Promise<CodeCheck> {
  const today = ctx.today ?? todayIso();
  const c = await byCode(input);
  const no = (error: string): CodeCheck => ({ ok: false, error });
  if (!c) return no('Code inconnu.');
  if (!c.active) return no('Ce code n’est plus actif.');
  if (ctx.manual.some((m) => m.promoCodeId === c.id)) return no('Ce code est déjà appliqué.');
  if (c.starts_at && today < c.starts_at) return no(`Ce code n’est valable qu’à partir du ${c.starts_at.split('-').reverse().join('/')}.`);
  if (c.ends_at && today > c.ends_at) return no(`Ce code a expiré le ${c.ends_at.split('-').reverse().join('/')}.`);
  const other = ctx.orderId ?? '';
  const usedBy = async (where: string, params: (string | null)[]) => (await one<{ n: number }>(
    `SELECT count(*) n FROM order_discounts od JOIN orders o ON o.id=od.order_id WHERE o.status='validee' AND o.id<>? AND ${where}`, [other, ...params]))?.n ?? 0;
  let value: Value;
  if (c.kind === 'parrainage') {
    const rs = await referralSettings();
    if (!rs.enabled) return no('Le parrainage est désactivé (Codes promo → Parrainage).');
    if (c.family_id === ctx.familyId) return no('Une famille ne peut pas utiliser son propre code de parrainage.');
    if (ctx.manual.some((m) => m.label.startsWith('Parrainage'))) return no('Un code de parrainage est déjà appliqué.');
    const fam = await one<{ referred_by: string | null }>('SELECT referred_by FROM families WHERE id=?', [ctx.familyId]);
    if (fam?.referred_by && fam.referred_by !== c.family_id) return no('Cette famille a déjà été parrainée par une autre famille.');
    if (await usedBy("o.family_id=? AND od.promo_code_id IN (SELECT id FROM promo_codes WHERE kind='parrainage')", [ctx.familyId])) return no('Cette famille a déjà bénéficié d’un parrainage.');
    if (rs.newClientsOnly && (await one<{ n: number }>("SELECT count(*) n FROM orders WHERE family_id=? AND status='validee' AND id<>?", [ctx.familyId, other]))?.n)
      return no('Le parrainage est réservé aux nouveaux clients (cette famille a déjà commandé).');
    value = rs.friend;
  } else if (c.kind === 'recompense') {
    if (c.family_id !== ctx.familyId) {
      const f = await one<{ name: string }>('SELECT name FROM families WHERE id=?', [c.family_id]);
      return no(`Cette récompense est réservée à la famille ${f?.name ?? 'du parrain'}.`);
    }
    if (await usedBy('od.promo_code_id=?', [c.id])) return no('Cette récompense a déjà été utilisée.');
    value = { pct_bp: c.pct_bp, amount_cents: c.amount_cents };
  } else {
    if (c.min_cents && ctx.subtotalCents < c.min_cents) return no(`Ce code demande une commande d’au moins ${eur(c.min_cents)}.`);
    if (c.universe_id) {
      const s = await one<{ universe_id: string | null }>('SELECT universe_id FROM sessions WHERE id=?', [ctx.sessionId]);
      if (s?.universe_id !== c.universe_id) { const u = await one<{ name: string }>('SELECT name FROM universes WHERE id=?', [c.universe_id]); return no(`Ce code est réservé aux séances « ${u?.name ?? '?'} ».`); }
    }
    if (c.max_uses && (await usedBy('od.promo_code_id=?', [c.id])) >= c.max_uses) return no('Ce code a atteint son nombre maximum d’utilisations.');
    if (c.once_per_family && (await usedBy('od.promo_code_id=? AND o.family_id=?', [c.id, ctx.familyId]))) return no('Cette famille a déjà utilisé ce code.');
    value = { pct_bp: c.pct_bp, amount_cents: c.amount_cents };
  }
  const discount: ManualDiscount = { label: codeLabel(c, value), reason: PROMO_KIND[c.kind], promoCodeId: c.id, ...(value.pct_bp ? { pct_bp: value.pct_bp } : { amount_cents: value.amount_cents ?? 0 }) };
  const sponsor = c.kind === 'parrainage' ? (await one<{ name: string; contact_first_name: string | null }>('SELECT name, contact_first_name FROM families WHERE id=?', [c.family_id])) : null;
  return { ok: true, code: c, discount, value, text: `Remise de ${valueLabel(value)}${c.kind === 'promo' && c.min_cents ? ` (dès ${eur(c.min_cents)})` : ''}${sponsor ? ` · parrain : ${[sponsor.contact_first_name, sponsor.name].filter(Boolean).join(' ')}` : ''}` };
}

/** Unused, active, not expired rewards of a family (suggested on its orders). */
export async function availableRewards(familyId: string, today = todayIso()) {
  return sel<PromoCode>(`SELECT c.* FROM promo_codes c WHERE c.kind='recompense' AND c.family_id=? AND c.active=1 AND (c.ends_at IS NULL OR c.ends_at>=?) AND ${USES}=0 ORDER BY c.created_at`, [familyId, today]);
}

/**
 * At validation: every code is checked again (a reward may have been used meanwhile) ; a referral links the family to its sponsor
 * and creates the sponsor's reward (once per referred family).
 */
export async function validationStmts(cart: Cart & { orderId: string }, subtotalCents: number, today = todayIso()): Promise<Stmt[]> {
  const out: Stmt[] = [];
  for (const m of cart.manual.filter((x) => x.promoCodeId)) {
    const c = await getPromoCode(m.promoCodeId!);
    if (!c) continue;
    // a reward already created by this very order means it is a correction of a validated order: nothing new to do
    const chk = await checkCode(c.code, { familyId: cart.familyId, orderId: cart.orderId, sessionId: cart.sessionId, subtotalCents, manual: cart.manual.filter((x) => x !== m), today });
    if (!chk.ok) throw new Error(`Code ${c.code} : ${chk.error}`);
    if (c.kind !== 'parrainage' || !c.family_id) continue;
    out.push({ sql: 'UPDATE families SET referred_by=? WHERE id=? AND referred_by IS NULL', params: [c.family_id, cart.familyId] });
    const rs = await referralSettings();
    const exists = await one<{ n: number }>(`SELECT count(*) n FROM promo_codes r JOIN orders o ON o.id=r.source_order_id WHERE r.kind='recompense' AND r.family_id=? AND o.family_id=?`, [c.family_id, cart.familyId]);
    if (exists?.n || !(rs.reward.pct_bp || rs.reward.amount_cents)) continue;
    const { defaultExpiry } = await import('./giftCards');
    const id = uid(), now = nowIso();
    out.push(insertStmt('promo_codes', { id, code: await freeCode('MERCI-'), kind: 'recompense', pct_bp: rs.reward.pct_bp || null, amount_cents: rs.reward.pct_bp ? null : rs.reward.amount_cents || null,
      min_cents: 0, ends_at: defaultExpiry(today, rs.rewardMonths), max_uses: 1, once_per_family: 1, family_id: c.family_id, source_order_id: cart.orderId, active: 1, created_at: now, updated_at: now }),
    auditStmt('promo_code', id, 'reward', { sponsor: c.family_id, referred: cart.familyId, order: cart.orderId }));
  }
  return out;
}

/** Order cancelled / deleted: its sponsor reward is withdrawn if not used yet. */
export const dropRewardStmts = (orderId: string): Stmt[] => [{
  sql: `UPDATE promo_codes SET active=0, notes=COALESCE(notes || ' · ', '') || 'Commande du filleul annulée', updated_at=?
        WHERE kind='recompense' AND source_order_id=? AND active=1 AND NOT EXISTS (SELECT 1 FROM order_discounts od JOIN orders o ON o.id=od.order_id WHERE od.promo_code_id=promo_codes.id AND o.status='validee')`,
  params: [nowIso(), orderId] }];

export interface FamilyReferral {
  code: PromoCode | null; sponsor: { id: string; name: string } | null;
  referred: { family_id: string; family: string; order_number: string | null; date: string | null }[];
  rewards: (PromoCode & { used: number; source_family: string | null })[];
}
/** Referral block of a client file: own code, sponsor, referred families, rewards. */
export async function familyReferral(familyId: string): Promise<FamilyReferral> {
  const [code, sponsor, referred, rewards] = await Promise.all([
    referralCodeOf(familyId),
    one<{ id: string; name: string }>('SELECT p.id, p.name FROM families f JOIN families p ON p.id=f.referred_by WHERE f.id=?', [familyId]),
    sel<{ family_id: string; family: string; order_number: string | null; date: string | null }>(
      `SELECT f.id family_id, f.name family,
         (SELECT o.number FROM orders o JOIN order_discounts od ON od.order_id=o.id JOIN promo_codes c ON c.id=od.promo_code_id WHERE o.family_id=f.id AND c.kind='parrainage' AND o.status='validee' ORDER BY o.validated_at LIMIT 1) order_number,
         (SELECT substr(o.validated_at,1,10) FROM orders o JOIN order_discounts od ON od.order_id=o.id JOIN promo_codes c ON c.id=od.promo_code_id WHERE o.family_id=f.id AND c.kind='parrainage' AND o.status='validee' ORDER BY o.validated_at LIMIT 1) date
       FROM families f WHERE f.referred_by=? ORDER BY f.name`, [familyId]),
    sel<PromoCode & { used: number; source_family: string | null }>(`SELECT c.*, ${USES} used, (SELECT f2.name FROM orders o2 JOIN families f2 ON f2.id=o2.family_id WHERE o2.id=c.source_order_id) source_family
       FROM promo_codes c WHERE c.kind='recompense' AND c.source_order_id IS NOT NULL AND c.family_id=? ORDER BY c.created_at DESC`, [familyId]),
  ]);
  return { code, sponsor, referred, rewards };
}

/** Sponsors overview (Parrainage tab). */
export async function sponsorsOverview() {
  return sel<{ family_id: string; family: string; first: string | null; email: string | null; code: string; code_id: string; active: number; referred: number; rewards: number; rewards_used: number }>(
    `SELECT f.id family_id, f.name family, f.contact_first_name first, f.email, c.code, c.id code_id, c.active,
       (SELECT count(*) FROM families x WHERE x.referred_by=f.id) referred,
       (SELECT count(*) FROM promo_codes r WHERE r.kind='recompense' AND r.source_order_id IS NOT NULL AND r.family_id=f.id) rewards,
       (SELECT count(*) FROM promo_codes r WHERE r.kind='recompense' AND r.source_order_id IS NOT NULL AND r.family_id=f.id AND EXISTS (SELECT 1 FROM order_discounts od JOIN orders o ON o.id=od.order_id WHERE od.promo_code_id=r.id AND o.status='validee')) rewards_used
     FROM promo_codes c JOIN families f ON f.id=c.family_id WHERE c.kind='parrainage' ORDER BY referred DESC, f.name`);
}
