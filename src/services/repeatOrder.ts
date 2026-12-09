/**
 * « Même commande que l’an dernier » : for a client coming back, the last validated order of another session
 * (same universe first) rebuilt for the current session with the CURRENT grid prices. Lines not priced in the
 * current grid are left out and listed; photos are cleared (new session, new photos).
 */
import { one, sel } from './base';
import { loadCart, pricingContext, type Cart } from './orders';
import { findPrice } from '../lib/pricing';
import { uid } from '../lib/ids';

export interface RepeatCandidate { order_id: string; number: string; session_name: string; session_date: string | null; total_cents: number; same_universe: boolean }

export async function repeatCandidate(familyId: string, sessionId: string): Promise<RepeatCandidate | null> {
  const s = await one<{ universe_id: string | null }>('SELECT universe_id FROM sessions WHERE id=?', [sessionId]);
  const r = await one<Omit<RepeatCandidate, 'same_universe'> & { same_universe: number }>(
    `SELECT o.id order_id, o.number, s.name session_name, s.date session_date, o.total_cents,
       CASE WHEN ? IS NOT NULL AND s.universe_id=? THEN 1 ELSE 0 END same_universe
     FROM orders o JOIN sessions s ON s.id=o.session_id
     WHERE o.family_id=? AND o.status='validee' AND o.session_id<>?
       AND NOT EXISTS (SELECT 1 FROM weddings w WHERE w.order_id=o.id OR w.session_id=o.session_id)
       AND EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.variant_id IS NOT NULL)
     ORDER BY same_universe DESC, COALESCE(s.date, substr(o.validated_at,1,10)) DESC, o.validated_at DESC LIMIT 1`,
    [s?.universe_id ?? null, s?.universe_id ?? null, familyId, sessionId]);
  return r ? { ...r, same_universe: !!r.same_universe } : null;
}

/** Cart content (compositions + lines) of `orderId` priced with the grid of `cart.sessionId`, merged into `cart`. */
export async function repeatInto(cart: Cart, orderId: string): Promise<{ cart: Cart; dropped: string[] }> {
  const [src, ctx, { variantCosts }] = await Promise.all([loadCart(orderId, false), pricingContext(cart.sessionId), import('./suppliers')]);
  const costs = await variantCosts();
  const alive = new Set((await sel<{ id: string }>('SELECT id FROM participants WHERE family_id=?', [cart.familyId])).map((p) => p.id));
  const dropped: string[] = [];
  const cmap = new Map<string, string>();
  const compositions = src.compositions.flatMap((c) => {
    const fee = c.styleId ? findPrice(ctx.rows, 'style', c.styleId, c.irisCount) : null;
    if (fee == null) { dropped.push(`${c.styleName} · ${c.irisCount} iris`); return []; }
    const key = uid(); cmap.set(c.key, key);
    const ids = c.participantIds.filter((p) => alive.has(p));
    return [{ ...c, key, feeCents: fee, participantIds: ids, participantNames: ids.length === c.participantIds.length ? c.participantNames : '' }];
  });
  const imap = new Map<string, string>();
  const items: Cart['items'] = [];
  for (const i of src.items) {
    const name = [i.productName, i.variantName].filter(Boolean).join(' — ');
    if (i.compositionKey && !cmap.has(i.compositionKey)) { dropped.push(name); continue; }
    if (i.parentKey && !imap.has(i.parentKey)) { dropped.push(name); continue; }
    const iris = src.compositions.find((k) => k.key === i.compositionKey)?.irisCount ?? 0;
    const price = i.variantId ? findPrice(ctx.rows, 'variant', i.variantId, iris) : null;
    if (price == null) { dropped.push(name); continue; }
    const key = uid(); imap.set(i.key, key);
    items.push({ ...i, key, compositionKey: i.compositionKey ? cmap.get(i.compositionKey)! : null, parentKey: i.parentKey ? imap.get(i.parentKey)! : null,
      unitPriceCents: price, unitCostCents: costs.get(i.variantId!)?.cost ?? i.unitCostCents, photos: null, photoSessionId: null });
  }
  return { cart: { ...cart, compositions: [...cart.compositions, ...compositions], items: [...cart.items, ...items] }, dropped };
}
