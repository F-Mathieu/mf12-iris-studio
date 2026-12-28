/**
 * Programme de fidélité : paliers Bronze / Argent / Or selon le score (dépensé × nombre de séances, depuis le début ;
 * un mariage compte pour une séance). Chaque palier donne :
 *  - une remise proposée sur les commandes (l'utilisatrice valide ; jamais cumulée avec un code promo : la meilleure) ;
 *  - des fichiers HD offerts par commande ;
 *  - un produit offert au passage du palier (tirage 20×20 / 30×30 / 40×40), à remettre ;
 *  - Argent et Or : priorité de réservation (7 jours avant les autres).
 * Passage de palier : message dans l'app, tâche « Fidélité », note dans l'historique.
 * Au lancement : les clients déjà classés forment une liste à valider (cadeau offert ou non).
 */
import { batch, getSetting, insertStmt, nowIso, one, sel, setSetting, uid } from './base';
import { todayIso } from '../lib/ids';

export type TierKey = 'bronze' | 'argent' | 'or';
export interface Tier { key: TierKey; name: string; color: string; min: number; discount_bp: number; hd_files: number; gift: string; priority: boolean }
export interface LoyaltySettings { enabled: boolean; tiers: Tier[]; priority_days: number }

export const LOYALTY_DEFAULT: LoyaltySettings = {
  enabled: true, priority_days: 7,
  tiers: [
    { key: 'bronze', name: 'Bronze', color: '#c47f45', min: 500, discount_bp: 500, hd_files: 0, gift: 'Tirage 20×20 offert', priority: false },
    { key: 'argent', name: 'Argent', color: '#aeb6c2', min: 1500, discount_bp: 1000, hd_files: 1, gift: 'Tirage 30×30 offert', priority: true },
    { key: 'or', name: 'Or', color: '#e5b54a', min: 3000, discount_bp: 1500, hd_files: 2, gift: 'Tirage 40×40 offert', priority: true },
  ],
};

export async function loyaltySettings(): Promise<LoyaltySettings> {
  const raw = await getSetting('loyalty');
  if (!raw) return structuredClone(LOYALTY_DEFAULT);
  try {
    const s = JSON.parse(raw) as Partial<LoyaltySettings>;
    const tiers = LOYALTY_DEFAULT.tiers.map((d) => ({ ...d, ...(s.tiers?.find((t) => t.key === d.key) ?? {}) }));
    return { ...LOYALTY_DEFAULT, ...s, tiers };
  } catch { return structuredClone(LOYALTY_DEFAULT); }
}
export async function saveLoyaltySettings(s: LoyaltySettings) {
  const t = s.tiers;
  if (t.some((x) => !x.name.trim())) throw new Error('Donnez un nom à chaque palier.');
  if (!(t[0].min > 0 && t[0].min < t[1].min && t[1].min < t[2].min)) throw new Error('Les seuils doivent augmenter : Bronze < Argent < Or.');
  if (t.some((x) => x.discount_bp < 0 || x.discount_bp > 5000)) throw new Error('Remise entre 0 et 50 %.');
  if (t.some((x) => x.hd_files < 0 || x.hd_files > 20)) throw new Error('Nombre de fichiers HD invalide.');
  await setSetting('loyalty', JSON.stringify({ ...s, priority_days: Math.max(0, Math.round(s.priority_days)) }));
}

/** Highest tier reached by a score (null below Bronze). */
export const tierOf = (score: number, tiers: Tier[]): Tier | null => [...tiers].reverse().find((t) => score >= t.min) ?? null;
const rankOf = (k: TierKey | null) => (k ? ['bronze', 'argent', 'or'].indexOf(k) : -1);

export interface Loyalty {
  enabled: boolean; score: number; sessions: number; tier: Tier | null; next: Tier | null; toNext: number;
  /** gifts of reached tiers not given yet */
  gifts: { tier: Tier; state: GiftState; reached_at: string }[];
}
export type GiftState = 'a_valider' | 'a_offrir' | 'offert' | 'ignore' | 'saute';
interface TierRow { family_id: string; tier: TierKey; reached_at: string; gift_state: GiftState; gift_at: string | null; gift_order_id: string | null }

/** Score of every family (same as Compta → Classement clients, since the beginning). */
async function scores(familyId?: string) {
  const { clientRanking } = await import('./clientRanking');
  const r = await clientRanking();
  return familyId ? r.filter((x) => x.family_id === familyId) : r;
}

export async function loyaltyOf(familyId: string): Promise<Loyalty> {
  const s = await loyaltySettings();
  const [r] = await scores(familyId);
  const score = r?.score ?? 0;
  const tier = tierOf(score, s.tiers);
  const next = s.tiers[rankOf(tier?.key ?? null) + 1] ?? null;
  const rows = await sel<TierRow>("SELECT * FROM loyalty_tiers WHERE family_id=? AND gift_state IN ('a_valider','a_offrir') ORDER BY reached_at, CASE tier WHEN 'bronze' THEN 0 WHEN 'argent' THEN 1 ELSE 2 END", [familyId]);
  return {
    enabled: s.enabled, score, sessions: r?.sessions ?? 0, tier: s.enabled ? tier : null, next: s.enabled ? next : null, toNext: next ? next.min - score : 0,
    gifts: s.enabled ? rows.map((x) => ({ tier: s.tiers.find((t) => t.key === x.tier)!, state: x.gift_state, reached_at: x.reached_at })) : [],
  };
}

let listener: ((m: string) => void) | null = null;
/** The app shows « Julie passe Argent ✨ ». */
export const onLoyaltyUp = (f: ((m: string) => void) | null) => { listener = f; };

/**
 * After a validated order or a gift card bought: records the tiers newly reached. Only the highest new tier gets the
 * gift (the ones jumped over are « sautés »). Creates the « Fidélité » task and the history note. Never throws.
 */
export async function checkLoyalty(familyId: string | null | undefined, today = todayIso()): Promise<TierKey | null> {
  if (!familyId) return null;
  try {
    const s = await loyaltySettings();
    if (!s.enabled || !(await getSetting('loyalty_init'))) return null;
    const [r] = await scores(familyId);
    const tier = tierOf(r?.score ?? 0, s.tiers);
    if (!tier) return null;
    const have = await sel<{ tier: TierKey }>('SELECT tier FROM loyalty_tiers WHERE family_id=?', [familyId]);
    const best = Math.max(-1, ...have.map((h) => rankOf(h.tier)));
    if (rankOf(tier.key) <= best) return null;
    const f = await one<{ name: string; first: string | null }>('SELECT name, contact_first_name first FROM families WHERE id=?', [familyId]);
    const client = [f?.first, f?.name].filter(Boolean).join(' ');
    const now = nowIso();
    const stmts = s.tiers.filter((t) => rankOf(t.key) > best && rankOf(t.key) <= rankOf(tier.key)).map((t) => insertStmt('loyalty_tiers', {
      family_id: familyId, tier: t.key, reached_at: now, gift_state: t.key === tier.key ? 'a_offrir' : 'saute', gift_at: null, gift_order_id: null }));
    const perks = perksText(tier, s);
    const label = (await one('SELECT 1 x FROM todo_labels WHERE id=?', ['tl_fidelite'])) ? 'tl_fidelite' : null;
    stmts.push(
      insertStmt('todos', { id: uid(), title: `${client} passe ${tier.name} ✨ — à offrir : ${tier.gift.replace(/ offert$/i, '')}`, notes: `Avantages ${tier.name} : ${perks}.`,
        due_date: today, priority: 2, label_id: label, family_id: familyId, repeat: null, prev_id: null, steps: null, order_id: null, wedding_id: null, session_id: null,
        done_at: null, created_at: now, updated_at: now }),
      insertStmt('client_events', { id: uid(), family_id: familyId, kind: 'autre', title: `Passage au palier ${tier.name} ✨`, detail: `Score ${r!.score.toLocaleString('fr-FR')} · ${perks}`, at: now, auto: 1, created_at: now }),
    );
    await batch(stmts);
    listener?.(`${f?.first || f?.name || 'Le client'} passe ${tier.name} ✨`);
    return tier.key;
  } catch (e) {
    console.error('loyalty', e);
    return null;
  }
}

/** « −10 % · 1 fichier HD offert · priorité de réservation » */
export function perksText(t: Tier, s: Pick<LoyaltySettings, 'priority_days'>) {
  return [t.discount_bp ? `−${t.discount_bp / 100} % sur les commandes` : '', t.hd_files ? `${t.hd_files} fichier${t.hd_files > 1 ? 's' : ''} HD offert${t.hd_files > 1 ? 's' : ''} par commande` : '',
    t.priority && s.priority_days ? `réservation en priorité (${s.priority_days} jours avant)` : ''].filter(Boolean).join(' · ');
}

/**
 * Launch of the programme (once): every client already ranked gets their current tier with the gift « à valider »
 * (the user decides who receives it); lower tiers are « sautés ».
 */
export async function initLoyalty() {
  if (await getSetting('loyalty_init')) return 0;
  const s = await loyaltySettings();
  const now = nowIso();
  const stmts = [];
  let n = 0;
  for (const r of await scores()) {
    const t = tierOf(r.score, s.tiers);
    if (!t) continue;
    n++;
    for (const x of s.tiers.filter((x) => rankOf(x.key) <= rankOf(t.key)))
      stmts.push(insertStmt('loyalty_tiers', { family_id: r.family_id, tier: x.key, reached_at: now, gift_state: x.key === t.key ? 'a_valider' : 'saute', gift_at: null, gift_order_id: null }));
  }
  stmts.push({ sql: "INSERT OR REPLACE INTO settings (key, value) VALUES ('loyalty_init', ?)", params: [now] });
  await batch(stmts);
  return n;
}

/** Gift given (optionally on an order), or not given (« ignore »). */
export async function setGiftState(familyId: string, tier: TierKey, state: 'offert' | 'ignore' | 'a_offrir', orderId?: string | null) {
  await batch([{ sql: 'UPDATE loyalty_tiers SET gift_state=?, gift_at=?, gift_order_id=? WHERE family_id=? AND tier=?',
    params: [state, state === 'offert' ? nowIso() : null, state === 'offert' ? orderId ?? null : null, familyId, tier] }]);
  if (state === 'offert') {
    const s = await loyaltySettings();
    const t = s.tiers.find((x) => x.key === tier)!;
    await batch([insertStmt('client_events', { id: uid(), family_id: familyId, kind: 'autre', title: `Cadeau fidélité remis : ${t.gift}`, detail: `Palier ${t.name}`, at: nowIso(), order_id: orderId ?? null, auto: 1, created_at: nowIso() })]);
  }
}

export interface LoyaltyMember { family_id: string; family: string; first: string | null; email: string | null; phone: string | null; score: number; sessions: number; tier: Tier; toNext: number; next: Tier | null; gift: GiftState | null; reached_at: string | null }

/** Clients by tier (Fidélité page), best first. */
export async function loyaltyMembers(): Promise<LoyaltyMember[]> {
  const s = await loyaltySettings();
  const rows = await sel<TierRow>('SELECT * FROM loyalty_tiers');
  const out: LoyaltyMember[] = [];
  for (const r of await scores()) {
    const t = tierOf(r.score, s.tiers);
    if (!t) continue;
    const next = s.tiers[rankOf(t.key) + 1] ?? null;
    const row = rows.find((x) => x.family_id === r.family_id && x.tier === t.key);
    out.push({ family_id: r.family_id, family: r.family, first: r.first, email: r.email, phone: r.phone, score: r.score, sessions: r.sessions, tier: t,
      next, toNext: next ? next.min - r.score : 0, gift: row?.gift_state ?? null, reached_at: row?.reached_at ?? null });
  }
  return out;
}

/** Clients to tell first about a new session (priority tiers), with their e-mail. */
export async function priorityClients() {
  return (await loyaltyMembers()).filter((m) => m.tier.priority);
}

/** E-mail « réservation en priorité » for a session (prepared in Mail, one per client). */
export async function emailPriority(familyId: string, sessionId: string) {
  const [{ composeMail }, { sellerInfo }, { signatureOf }] = await Promise.all([import('./mail'), import('./invoices'), import('../lib/invoiceMail')]);
  const f = await one<{ name: string; first: string | null; email: string | null }>('SELECT name, contact_first_name first, email FROM families WHERE id=?', [familyId]);
  const ses = await one<{ name: string; date: string | null }>('SELECT name, date FROM sessions WHERE id=?', [sessionId]);
  if (!f || !ses) throw new Error('Client ou séance introuvable');
  const l = await loyaltyOf(familyId);
  const s = await loyaltySettings();
  const { renderTemplate } = await import('./mailTemplates');
  const body = await renderTemplate('priority_mail', { bonjour: f.first ? `Bonjour ${f.first},` : 'Bonjour,', prenom: f.first ?? '', client: [f.first, f.name].filter(Boolean).join(' '),
    palier: l.tier?.name ?? '', seance: ses.name, date: ses.date ? ses.date.split('-').reverse().join('/') : 'date à venir', jours: String(s.priority_days), signature: signatureOf(await sellerInfo()) }, { familyId });
  return composeMail({ to: (f.email ?? '').trim(), subject: `En avant-première : ${ses.name}`, body, files: [], log: { familyId, sessionId } });
}

/** Loyalty card PDF (tier, perks, points to the next tier). */
export async function loyaltyCardPdf(familyId: string): Promise<{ pdf: Uint8Array; name: string }> {
  const [{ brand }, { loyaltyCard }, { slug }] = await Promise.all([import('./documents'), import('../lib/loyaltyCard'), import('../lib/format')]);
  const s = await loyaltySettings();
  const l = await loyaltyOf(familyId);
  if (!l.tier) throw new Error('Ce client n’a pas encore de palier de fidélité.');
  const f = (await one<{ name: string; first: string | null }>('SELECT name, contact_first_name first FROM families WHERE id=?', [familyId]))!;
  const pdf = loyaltyCard({ brand: await brand(), client: [f.first, f.name].filter(Boolean).join(' '), tier: l.tier, perks: perksText(l.tier, s).split(' · '),
    next: l.next, toNext: l.toNext, score: l.score, tiers: s.tiers });
  return { pdf, name: `carte-fidelite-${slug(f.name)}.pdf` };
}

export async function emailLoyaltyCard(familyId: string) {
  const [{ composeMail }, { sellerInfo }, { signatureOf }] = await Promise.all([import('./mail'), import('./invoices'), import('../lib/invoiceMail')]);
  const f = (await one<{ name: string; first: string | null; email: string | null }>('SELECT name, contact_first_name first, email FROM families WHERE id=?', [familyId]))!;
  const l = await loyaltyOf(familyId);
  const { pdf, name } = await loyaltyCardPdf(familyId);
  const { renderTemplate } = await import('./mailTemplates');
  const body = await renderTemplate('loyalty_card_mail', { bonjour: f.first ? `Bonjour ${f.first},` : 'Bonjour,', prenom: f.first ?? '', client: [f.first, f.name].filter(Boolean).join(' '),
    palier: l.tier!.name, signature: signatureOf(await sellerInfo()) }, { familyId });
  return composeMail({ to: (f.email ?? '').trim(), subject: `Votre carte de fidélité ${l.tier!.name}`, body, files: [{ name, bytes: pdf }], log: { familyId } });
}

/** Marker of the loyalty discount in the cart (manual discount reason). */
export const LOYALTY_REASON = 'fidelite';
export const LOYALTY_HD_REASON = 'fidelite_hd';

/** Gifts still to give or to decide (Fidélité page). */
export const giftRows = () => sel<TierRow & { family: string; first: string | null }>(
  `SELECT t.*, f.name family, f.contact_first_name first FROM loyalty_tiers t JOIN families f ON f.id=t.family_id WHERE t.gift_state IN ('a_valider','a_offrir') ORDER BY t.reached_at, CASE t.tier WHEN 'bronze' THEN 0 WHEN 'argent' THEN 1 ELSE 2 END`);
