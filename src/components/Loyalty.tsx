import { Gift, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Button, cx, useAsync } from './ui';
import { LOYALTY_HD_REASON, LOYALTY_REASON, loyaltyOf, setGiftState, type Loyalty, type Tier } from '../services/loyalty';
import type { Cart } from '../services/orders';
import type { ManualDiscount } from '../lib/pricing';
import { eur } from '../lib/money';
import { act } from '../lib/act';

/** « ✨ Fidélité Argent » (badge seulement, visible aussi en mode présentation). */
export function TierBadge({ tier, className }: { tier: Tier | null | undefined; className?: string }) {
  if (!tier) return null;
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold', className)}
      style={{ color: tier.color, background: `${tier.color}22`, boxShadow: `inset 0 0 0 1px ${tier.color}55` }}>
      <Sparkles className="size-3" />Fidélité {tier.name}
    </span>
  );
}

export const useLoyalty = (familyId: string | null | undefined, refresh?: unknown) => useAsync(() => (familyId ? loyaltyOf(familyId) : Promise.resolve(null)), [familyId, refresh]);

/** Value of a manual discount on a base (for « la meilleure des deux »). */
const valueOf = (m: ManualDiscount, base: number) => m.amount_cents ?? Math.round((base * (m.pct_bp ?? 0)) / 10000);
const isLoyalty = (m: ManualDiscount) => m.reason === LOYALTY_REASON;

/**
 * Adds a discount, applying the rule « fidélité ou code promo : jamais les deux, la plus avantageuse ».
 * Returns the new manual list.
 */
export function addWithLoyaltyRule(manual: ManualDiscount[], m: ManualDiscount, base: number): ManualDiscount[] {
  const loyaltyNew = isLoyalty(m), codeNew = !!m.promoCodeId;
  const rival = manual.find((x) => (loyaltyNew ? !!x.promoCodeId : codeNew && isLoyalty(x)));
  if (!rival) return [...manual, m];
  if (valueOf(m, base) > valueOf(rival, base)) {
    toast.info(`${loyaltyNew ? 'La remise fidélité' : 'Ce code'} est plus avantageux : il remplace « ${rival.label} » (pas de cumul).`);
    return [...manual.filter((x) => x !== rival), m];
  }
  toast.info(`« ${rival.label} » est plus avantageux : ${loyaltyNew ? 'la remise fidélité' : 'le code'} n’est pas ajouté (pas de cumul).`);
  return manual;
}

/** Bandeau dans la commande (admin) : remise proposée, fichiers HD offerts, cadeau du palier à remettre. */
export function LoyaltyBanner({ l, cart, subtotal, onChange, onGift }: { l: Loyalty; cart: Cart; subtotal: number; onChange: (manual: ManualDiscount[]) => void; onGift: () => void }) {
  const t = l.tier;
  if (!t) return null;
  const hasDiscount = cart.manual.some(isLoyalty);
  const hasHd = cart.manual.some((m) => m.reason === LOYALTY_HD_REASON);
  // HD files offered = the cheapest HD files of the cart
  const hdUnits = cart.items.filter((i) => i.category === 'numerique').flatMap((i) => Array.from({ length: Math.max(1, i.qty ?? 1) }, () => i.unitPriceCents)).sort((a, b) => a - b);
  const hdN = Math.min(t.hd_files, hdUnits.length), hdValue = hdUnits.slice(0, hdN).reduce((s, x) => s + x, 0);
  const applyDiscount = () => onChange(addWithLoyaltyRule(cart.manual, { label: `Fidélité ${t.name} (−${t.discount_bp / 100} %)`, pct_bp: t.discount_bp, reason: LOYALTY_REASON }, subtotal));
  const applyHd = () => onChange([...cart.manual, { label: `Fidélité ${t.name} : ${hdN} fichier${hdN > 1 ? 's' : ''} HD offert${hdN > 1 ? 's' : ''}`, amount_cents: hdValue, reason: LOYALTY_HD_REASON }]);
  return (
    <div className="mt-3 rounded-xl border p-3 text-[12.5px]" style={{ borderColor: `${t.color}55`, background: `${t.color}10` }}>
      <div className="mb-2 flex items-center justify-between">
        <TierBadge tier={t} />
        {l.next && <span className="text-[11.5px] text-mist-400">encore {l.toNext.toLocaleString('fr-FR')} pts → {l.next.name}</span>}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {t.discount_bp > 0 && (hasDiscount
          ? <span className="text-emerald-300">Remise fidélité appliquée</span>
          : <Button size="sm" variant="subtle" onClick={applyDiscount}>Appliquer −{t.discount_bp / 100} %</Button>)}
        {t.hd_files > 0 && (hasHd
          ? <span className="text-emerald-300">Fichiers HD offerts</span>
          : hdN > 0 ? <Button size="sm" variant="subtle" onClick={applyHd}>Offrir {hdN} fichier{hdN > 1 ? 's' : ''} HD ({eur(hdValue)})</Button>
            : <span className="text-mist-400">{t.hd_files} fichier{t.hd_files > 1 ? 's' : ''} HD offert{t.hd_files > 1 ? 's' : ''} : ajoutez-les au panier</span>)}
      </div>
      {l.gifts.map((gift) => (
        <div key={gift.tier.key} className="mt-2 flex items-center justify-between gap-2 border-t border-ink-700/60 pt-2">
          <span className="flex items-center gap-1.5 text-gold-200"><Gift className="size-3.5 shrink-0" />Cadeau {gift.tier.name}{gift.state === 'a_valider' ? ' (à valider)' : ''} : {gift.tier.gift.replace(/ offert$/i, '')}</span>
          <Button size="sm" variant="ghost" disabled={!cart.orderId} title={cart.orderId ? '' : 'Enregistrez d’abord la commande'}
            onClick={() => act(() => setGiftState(cart.familyId, gift.tier.key, 'offert', cart.orderId), 'Cadeau noté comme remis').then(onGift)}>Remis</Button>
        </div>
      ))}
    </div>
  );
}
