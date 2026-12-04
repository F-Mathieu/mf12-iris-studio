import { useState } from 'react';
import { Gift, Ticket } from 'lucide-react';
import { Button, Field, Input, Modal, useAsync } from './ui';
import { availableRewards, checkCode, valueLabel, type CodeCheck } from '../services/promoCodes';
import type { ManualDiscount } from '../lib/pricing';
import type { Cart } from '../services/orders';
import { fmtDate } from '../lib/format';

/** Enter a promo / referral code (or pick an available sponsor reward) and add it to the cart as a discount. */
export function PromoCodeDialog({ cart, subtotal, onClose, onAdd }: { cart: Cart; subtotal: number; onClose: () => void; onAdd: (m: ManualDiscount) => void }) {
  const [code, setCode] = useState('');
  const [res, setRes] = useState<CodeCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const rewards = useAsync(() => availableRewards(cart.familyId), [cart.familyId]);
  const ctx = { familyId: cart.familyId, orderId: cart.orderId, sessionId: cart.sessionId, subtotalCents: subtotal, manual: cart.manual };
  const check = async (c = code) => { if (!c.trim()) return; setBusy(true); try { setRes(await checkCode(c, ctx)); } finally { setBusy(false); } };
  const useReward = async (c: string) => { setCode(c); const r = await checkCode(c, ctx); if (r.ok) onAdd(r.discount); else setRes(r); };
  return (
    <Modal open onClose={onClose} size="sm" title="Code promo ou parrainage" subtitle="Code promo, code de parrainage d’un ami ou récompense de parrain."
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button>
        {res?.ok ? <Button variant="gold" onClick={() => onAdd(res.discount)}>Appliquer</Button>
          : <Button variant="gold" loading={busy} disabled={!code.trim()} onClick={() => check()}>Vérifier</Button>}</>}>
      {!!rewards.data?.length && (
        <div className="mb-4 rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-3">
          <div className="mb-2 flex items-center gap-2 text-[13px] font-medium text-emerald-300"><Gift className="size-4" />Récompense de parrainage disponible</div>
          <div className="flex flex-wrap gap-2">{rewards.data.map((r) => (
            <Button key={r.id} size="sm" variant="subtle" onClick={() => useReward(r.code)}>{r.code} · − {valueLabel(r)}{r.ends_at ? ` (jusqu’au ${fmtDate(r.ends_at)})` : ''}</Button>
          ))}</div>
        </div>
      )}
      <Field label="Code"><Input autoFocus value={code} placeholder="NOEL26, LEA42…" className="font-mono uppercase tracking-wider"
        onChange={(e) => { setCode(e.target.value); setRes(null); }} onKeyDown={(e) => e.key === 'Enter' && (res?.ok ? onAdd(res.discount) : check())} /></Field>
      {res && (res.ok
        ? <div className="mt-3 flex items-start gap-2 rounded-lg bg-emerald-500/10 px-3 py-2 text-[13px] text-emerald-300"><Ticket className="mt-0.5 size-4 shrink-0" /><div><div className="font-medium">{res.discount.label}</div><div className="text-emerald-300/80">{res.text}</div></div></div>
        : <div className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-[13px] text-red-300">{res.error}</div>)}
    </Modal>
  );
}
