import { ExternalLink } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Loading, Modal, useAsync } from './ui';
import { orderPreview, ORDER_STATUS, PAYMENT_METHODS } from '../services/orders';
import { eur } from '../lib/money';
import { fmtDate } from '../lib/format';

/** Fenêtre d’aperçu d’une commande (lecture seule), avec un bouton pour ouvrir la commande complète. */
export function OrderPreviewDialog({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const nav = useNavigate();
  const d = useAsync(() => orderPreview(orderId), [orderId]);
  const o = d.data?.order;
  const line = (i: { product_name: string; variant_name: string | null; qty: number; line_total_cents: number }, k: number) => (
    <div key={k} className="flex gap-3 py-1 text-[13px]"><span className="flex-1">{i.product_name}{i.variant_name ? ` · ${i.variant_name}` : ''} <span className="text-mist-400">× {i.qty}</span></span><span className="tabular-nums">{eur(i.line_total_cents)}</span></div>);
  return (
    <Modal open onClose={onClose} size="lg" title={o ? `Commande ${o.number}` : 'Commande'}
      subtitle={o ? `${[o.first, o.family_name].filter(Boolean).join(' ')} · ${o.session_name}${o.session_date ? ` · ${fmtDate(o.session_date)}` : ''}` : undefined}
      footer={<><Button variant="ghost" onClick={onClose}>Fermer</Button><Button variant="gold" icon={<ExternalLink className="size-4" />} onClick={() => { onClose(); nav(`/commandes/${orderId}`); }}>Ouvrir la commande</Button></>}>
      {d.data === undefined ? <Loading /> : !d.data || !o ? <div className="text-[13px] text-mist-400">Commande introuvable (supprimée ?).</div> : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-mist-300">
            <Badge tone={o.status === 'validee' ? 'green' : o.status === 'annulee' ? 'red' : 'neutral'}>{ORDER_STATUS[o.status]}</Badge>
            {o.invoice && <Badge tone="gold" className="font-mono">{o.invoice}</Badge>}
            <span>{o.validated_at ? `Validée le ${fmtDate(o.validated_at.slice(0, 10))}` : `Créée le ${fmtDate(o.created_at.slice(0, 10))}`}</span>
            {(o.email || o.phone) && <span className="text-mist-400">· {[o.phone, o.email].filter(Boolean).join(' · ')}</span>}
          </div>
          <div className="divide-y divide-ink-700 rounded-xl border border-ink-700 px-4">
            {d.data.comps.map((c) => (
              <div key={c.id} className="py-2.5">
                <div className="flex gap-3 text-[13.5px] font-medium"><span className="flex-1 text-gold-300">{c.style_name} · {c.iris_count} iris{c.participant_names ? <span className="font-normal text-mist-300"> — {c.participant_names}</span> : null}</span>{c.fee_cents > 0 && <span className="tabular-nums">{eur(c.fee_cents)}</span>}</div>
                {c.items.map(line)}
              </div>))}
            {d.data.items.length > 0 && <div className="py-2.5">{d.data.items.map(line)}</div>}
            {!d.data.comps.length && !d.data.items.length && <div className="py-3 text-[13px] text-mist-400">Aucune ligne.</div>}
          </div>
          <div className="ml-auto w-72 space-y-1 text-[13px]">
            <div className="flex justify-between"><span className="text-mist-400">Sous-total</span><span className="tabular-nums">{eur(o.subtotal_cents)}</span></div>
            {d.data.discounts.map((x, i) => <div key={i} className="flex justify-between"><span className="text-mist-400">{x.label}</span><span className="tabular-nums">− {eur(x.amount_cents)}</span></div>)}
            <div className="flex justify-between border-t border-ink-700 pt-1 text-[14px] font-semibold"><span>Total</span><span className="tabular-nums text-gold-300">{eur(o.total_cents)}</span></div>
          </div>
          <div>
            <div className="mb-1.5 text-[11px] font-semibold tracking-wider text-mist-400 uppercase">Règlements</div>
            {!d.data.payments.length ? <div className="text-[13px] text-mist-400">Aucun règlement.</div> : d.data.payments.map((p) => (
              <div key={p.id} className="flex gap-3 py-0.5 text-[13px]"><span className="w-24 text-mist-300">{fmtDate(p.paid_at.slice(0, 10))}</span><span className="flex-1">{PAYMENT_METHODS[p.method] ?? p.method}{p.cash_on ? (p.cashed_at ? ` · encaissé le ${fmtDate(p.cashed_at.slice(0, 10))}` : ` · à encaisser le ${fmtDate(p.cash_on)}`) : ''}{p.note ? <span className="text-mist-400"> — {p.note}</span> : null}</span><span className="tabular-nums">{eur(p.amount_cents)}</span></div>))}
            <div className="mt-1 flex justify-between border-t border-ink-700 pt-1 text-[13px]"><span className="text-mist-400">Reste à payer</span><span className={o.total_cents - d.data.paid_cents > 0 ? 'font-semibold text-amber-300' : 'text-emerald-300'}>{eur(Math.max(0, o.total_cents - d.data.paid_cents))}</span></div>
          </div>
        </div>)}
    </Modal>
  );
}
