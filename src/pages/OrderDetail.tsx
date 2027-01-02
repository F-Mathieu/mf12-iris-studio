import { getMediaThumb } from '../services/catalog';
import { RichView } from '../components/RichEditor';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { TodoPanel } from '../components/TodoList';
import { toast } from 'sonner';
import { Ban, CalendarDays, Copy, CreditCard, Eye, EyeOff, FileDown, FileSignature, Gift, Mail, History, Pencil, Plus, Trash2 } from 'lucide-react';
import { Badge, Button, Card, CardHeader, ErrorBox, Field, IconButton, Input, Loading, Modal, MoneyInput, PageHeader, Textarea, Toggle, useAsync, useConfirm, cx } from '../components/ui';
import { OrderBadge, PayBadge } from '../components/badges';
import { OrderStepSelect } from '../components/OrderStepSelect';
import { confirmAndDeleteOrder } from '../components/deleteOrder';
import { defaultLinkDays, deliveryDraft, linkExpiry, sendDelivery } from '../services/deliveries';
import { addPayment, cancelOrder, deletePayment, markChequeCashed, setChequeCashOn, duplicateOrder, getOrderDetail, PAYMENT_METHODS, paymentLabel, setPaymentPlan, type PaymentMethod } from '../services/orders';
import { findGiftCard, GIFT_STATUS, payWithGiftCard } from '../services/giftCards';
import { invoicePdfOf, orderInvoicePdf, orderRecapPdf } from '../services/documents';
import { activeInvoice, invoicesOfOrder, type InvoiceRow } from '../services/invoices';
import { emailInvoice, emailOrderRecap } from '../services/mail';
import { QuoteDialog } from '../components/QuoteDialog';
import { OrderAttachments } from '../components/OrderAttachments';
import { OrderProofs } from '../components/OrderProofs';
import { PhotoPicker } from '../components/PhotoPicker';
import { lightroomList } from '../services/photos';
import { chosenPhotos } from '../lib/photos';
import { PhotoLineInfo } from '../components/Configurator';
import { setDelivery, setInternalNotes, setItemOrientation, setItemPhotos, setOrderSupplierCost } from '../services/orders';
import { addAttachment } from '../services/attachments';
import { pickFiles } from '../lib/files';
import { saveFile, PDF_FILTER } from '../lib/files';
import { eur, fmtRate, margin } from '../lib/money';
import { fmtDate, fmtDateTime, slug } from '../lib/format';
import { todayIso } from '../lib/ids';
import { hasPlan, instalmentStatus, schedule } from '../lib/pricing';
import { ORIENTATION_LABEL } from '../lib/formatsGuide';
import { act } from '../lib/act';
import { FamilyDetail } from './Clients';

const ACTIONS: Record<string, string> = { delete_order: 'Commande supprimée', save_draft: 'Brouillon enregistré', validate: 'Commande validée', correction: 'Correction', cancel: 'Annulation', payment_add: 'Règlement ajouté', payment_delete: 'Règlement supprimé', delete_draft: 'Brouillon supprimé', attachment_add: 'Pièce jointe ajoutée', attachment_delete: 'Pièce jointe supprimée',
  bat_ajout: 'BAT ajouté', bat_envoye: 'BAT envoyé', bat_valide: 'BAT validé', bat_corrections: 'BAT : corrections demandées', bat_reouvert: 'BAT rouvert', bat_supprime: 'BAT supprimé',
  relance_devis: 'Relance du devis', relance_paiement: 'Relance de paiement', relance_solde: 'Relance du solde (e-mail)', demande_avis: 'Demande d’avis', photos: 'Photos choisies', orientation: 'Orientation du tirage', delivery: 'Livraison' };

export default function OrderDetail() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const confirm = useConfirm();
  const d = useAsync(() => getOrderDetail(id), [id]);
  const inv = useAsync(() => invoicesOfOrder(id), [id]);
  const [payOpen, setPayOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [showInternal, setShowInternal] = useState(false);
  const [photoLine, setPhotoLine] = useState<string | null>(null);
  const [famOpen, setFamOpen] = useState(false);
  const [quoteOpen, setQuoteOpen] = useState(false); // cost / margin folded by default
  useEffect(() => setShowInternal(false), [id]); // folded again on every order
  if (d.error) return <ErrorBox error={d.error} />;
  if (!d.data) return <Loading />;
  const { order: o, cart, payments, discounts, history } = d.data;
  const balance = o.total_cents - o.paid_cents;
  const plan = hasPlan(cart.paymentPlan) ? instalmentStatus(schedule(o.total_cents, cart.paymentPlan), o.paid_cents, todayIso()) : null;
  const nextDue = plan?.find((x) => x.remaining_cents > 0) ?? null;
  const m = margin(o.total_cents, o.supplier_cost_cents ?? o.cost_estimate_cents);
  const pdf = () => act(async () => saveFile(`commande-${o.number}-${slug(o.family_name)}.pdf`, await orderRecapPdf(id), PDF_FILTER), 'Récapitulatif PDF enregistré');
  const invoice = async () => {
    const existing = await activeInvoice(id);
    if (!existing && !(await confirm({ title: 'Émettre la facture ?', text: 'Elle reçoit le prochain numéro de facture et son contenu est figé (obligation légale). Si la commande est corrigée ou annulée ensuite, un avoir est émis automatiquement.', confirm: 'Émettre la facture' }))) return;
    await act(async () => {
      const r = await orderInvoicePdf(id);
      await saveFile(`facture-${r.row.number}-${slug(o.family_name)}.pdf`, r.pdf, PDF_FILTER);
      inv.reload();
      return r;
    }, (r) => (r.created ? `Facture ${r.row.number} émise` : `Facture ${r.row.number} enregistrée (duplicata)`));
  };

  const sendMail = async (row?: InvoiceRow) => {
    if (!row) {
      const existing = await activeInvoice(id);
      if (!existing && !(await confirm({ title: 'Émettre la facture ?', text: 'Elle reçoit le prochain numéro de facture et son contenu est figé (obligation légale), puis un e-mail prêt à envoyer s’ouvre dans Mail.', confirm: 'Émettre et préparer l’e-mail' }))) return;
    }
    await act(async () => {
      const r = row ?? (await orderInvoicePdf(id)).row;
      inv.reload();
      const how = await emailInvoice(r, { to: o.family_email, firstName: o.contact_first_name, fileName: `${r.kind}-${r.number}-${slug(o.family_name)}.pdf` });
      return { how, number: r.number };
    }, (x) => x.how === 'mail'
      ? `E-mail prêt dans Mail (${x.number})${o.family_email ? '' : ' — aucune adresse e-mail pour ce client'}`
      : `PDF ${x.number} enregistré — joignez-le au message ouvert`);
  };

  const sendRecap = () => act(() => emailOrderRecap(id), (how) => (how === 'mail'
    ? `E-mail prêt dans Mail : sélection + brochure${o.family_email ? '' : ' — aucune adresse e-mail pour ce client'}`
    : 'PDF enregistrés (sélection + brochure) — joignez-les au message ouvert'));

  return (
    <>
      <PageHeader back={() => nav(-1)} title={<>Commande <span className="font-mono text-[28px]">{o.number}</span></>}
        subtitle={<div className="flex items-center gap-3"><OrderBadge s={o.status} />{o.status === 'validee' && <PayBadge total={o.total_cents} paid={o.paid_cents} />}{o.status === 'validee' && o.prod_statuses && <OrderStepSelect orderId={o.id} statuses={o.prod_statuses} onChanged={d.reload} className="h-7" />}<button type="button" title="Ouvrir la fiche client" className="underline decoration-mist-500/50 underline-offset-2 hover:text-gold-300" onClick={() => setFamOpen(true)}>{[o.contact_first_name, o.family_name].filter(Boolean).join(' ')}</button><span>{o.session_name} · {fmtDate(o.validated_at ?? o.created_at)}</span></div>}
        actions={<>
          {o.status === 'validee' && <Button icon={<Mail className="size-4" />} onClick={() => sendMail()}>Envoyer par e-mail</Button>}
          {o.status === 'brouillon' && <Button icon={<Mail className="size-4" />} onClick={sendRecap}>Envoyer le récap par e-mail</Button>}
          {o.status !== 'annulee' && <Button icon={<FileSignature className="size-4" />} onClick={() => setQuoteOpen(true)}>Devis</Button>}
          {o.status === 'validee' ? <Button variant="gold" icon={<FileDown className="size-4" />} onClick={invoice}>Facture PDF</Button> : <Button icon={<FileDown className="size-4" />} onClick={pdf}>Récapitulatif PDF</Button>}
          {o.status !== 'annulee' && <Button icon={<Pencil className="size-4" />} onClick={() => nav(`/vente/commande/${id}`)}>{o.status === 'validee' ? 'Corriger' : 'Reprendre'}</Button>}
          <Button icon={<Copy className="size-4" />} onClick={async () => { const nid = await act(() => duplicateOrder(id), 'Commande dupliquée en brouillon'); if (nid) nav(`/vente/commande/${nid}`); }}>Dupliquer</Button>
          <Button variant="danger" icon={<Trash2 className="size-4" />} onClick={async () => { if (await confirmAndDeleteOrder(confirm, { id, number: o.number, family_name: o.family_name, status: o.status })) nav('/commandes'); }}>{o.status === 'brouillon' ? 'Supprimer le brouillon' : 'Supprimer'}</Button>
          {o.status === 'validee' && <Button variant="danger" icon={<Ban className="size-4" />} onClick={async () => { const r = await confirm({ title: 'Annuler la commande ?', text: 'Elle restera dans l’historique avec le statut « Annulée ».', danger: true, confirm: 'Annuler la commande', input: { label: 'Motif', required: true } }); if (r) act(() => cancelOrder(id, r).then(() => { d.reload(); inv.reload(); }), 'Commande annulée'); }}>Annuler</Button>}
        </>} />
      <div className="grid grid-cols-[1fr_380px] gap-5">
        <div className="space-y-5">
          <Card>
            <CardHeader title="Contenu" subtitle="Prix figés à la validation." />
            <div className="divide-y divide-ink-700/60">
              {cart.compositions.map((c) => (
                <div key={c.key} className="px-5 py-3.5">
                  <div className="flex justify-between gap-3"><div className="flex items-center gap-2">{c.refMediaId && <RefThumb id={c.refMediaId} />}<span className="font-semibold">{c.styleName}</span> <span className="text-mist-400">· {c.irisCount} iris {c.participantNames && `· ${c.participantNames}`}</span>{c.alternative && <Badge tone="violet">Variante · non comptée</Badge>}</div><span className={c.alternative ? 'text-mist-400 tabular' : 'tabular'}>{c.alternative ? `(${eur(c.feeCents)})` : eur(c.feeCents)}</span></div>
                  {c.orientation && <div className="mt-1 text-[12.5px] text-mist-300">Disposition {ORIENTATION_LABEL[c.orientation].toLowerCase()}</div>}
                  {c.instructions && <div className="mt-1 text-[12.5px] text-mist-400 italic">« {c.instructions} »</div>}
                  {cart.items.filter((i) => i.compositionKey === c.key).map((i) => (
                    <div key={i.key} className="mt-1.5 flex justify-between pl-4 text-[13px] text-mist-200"><span>{i.productName}{i.variantName ? ` — ${i.variantName}` : ''} × {i.qty} <span className="text-mist-400">({eur(i.unitPriceCents)})</span>{i.alternative && <Badge tone="violet" className="ml-2">Variante</Badge>}</span><span className={i.alternative || c.alternative ? 'text-mist-400 tabular' : 'tabular'}>{eur(i.qty * i.unitPriceCents)}</span></div>
                  ))}
                </div>
              ))}
              {cart.items.filter((i) => !i.compositionKey).map((i) => (
                <div key={i.key} className="px-5 py-3 text-[13.5px]">
                  <div className="flex justify-between"><span>{i.productName}{i.variantName ? ` — ${i.variantName}` : ''} × {i.qty}{i.alternative && <Badge tone="violet" className="ml-2">Variante · non comptée</Badge>}</span><span className={i.alternative ? 'text-mist-400 tabular' : 'tabular'}>{i.alternative ? `(${eur(i.qty * i.unitPriceCents)})` : eur(i.qty * i.unitPriceCents)}</span></div>
                  {!!chosenPhotos(i.photos).length && <button type="button" className="mt-0.5 text-[11.5px] text-mist-400 hover:text-gold-300" title="Noms de fichiers à coller dans le filtre de Lightroom Classic (Nom de fichier → Contient)"
                    onClick={() => act(async () => navigator.clipboard.writeText(await lightroomList(o.family_id, i.photoSessionId ?? o.session_id, chosenPhotos(i.photos))), 'Liste copiée pour Lightroom')}>Copier pour Lightroom</button>}
                  {(i.photosPerUnit != null || i.category === 'impression') && <PhotoLineInfo i={i} onPhotos={o.status !== 'annulee' && i.photosPerUnit != null ? () => setPhotoLine(i.key) : undefined}
                    onOrientation={o.status !== 'annulee' ? (x) => act(() => setItemOrientation(i.key, x).then(d.reload)) : undefined} />}
                </div>
              ))}
            </div>
            <div className="space-y-1.5 border-t border-ink-700 px-5 py-4 text-[13.5px]">
              <div className="flex justify-between text-mist-300"><span>Sous-total</span><span className="tabular">{eur(o.subtotal_cents)}</span></div>
              {discounts.map((x) => <div key={x.id} className="flex justify-between text-emerald-300"><span>{x.label}{x.kind === 'manual' && <span className="text-mist-400"> — {x.reason}</span>}</span><span className="tabular">− {eur(x.amount_cents)}</span></div>)}
              <div className="flex justify-between pt-2 text-[20px] font-semibold"><span>Total</span><span className="text-gold-400 tabular">{eur(o.total_cents)}</span></div>
            </div>
          </Card>
          {o.notes && <Card className="px-5 py-4 text-[13.5px] text-mist-200">{/\*\*|==/.test(o.notes) ? <RichView value={o.notes} /> : o.notes}</Card>}
          {o.status === 'validee' && <OrderProofs orderId={id} unpaid={balance} onChange={d.reload} />}
          <OrderAttachments orderId={id} onChange={d.reload} />
          <DeliveryCard orderId={id} link={o.delivery_link} date={o.delivered_at} days={o.delivery_link_days} onSaved={d.reload} />
          <Card>
            <CardHeader title={<span className="flex items-center gap-2"><History className="size-4 text-mist-400" />Historique</span>} />
            <div className="divide-y divide-ink-700/50">
              {history.map((h) => {
                const det = h.details ? JSON.parse(h.details) : null;
                return (
                  <div key={h.id} className="flex gap-4 px-5 py-2.5 text-[13px]">
                    <span className="w-32 shrink-0 text-mist-400 tabular">{fmtDateTime(h.created_at)}</span>
                    <span className="font-medium">{ACTIONS[h.action] ?? h.action}</span>
                    <span className="truncate text-mist-400">{[det?.reason, det?.amount_cents ? `${eur(det.amount_cents)} · ${PAYMENT_METHODS[det.method as PaymentMethod] ?? ''}` : null, det?.total != null ? eur(det.total) : null, det?.total_after != null ? `nouveau total ${eur(det.total_after)}` : null].filter(Boolean).join(' — ')}</span>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
        <div className="space-y-5">
          <Card>
            <CardHeader title="Règlements" subtitle="Aucun encaissement n’est effectué par l’application." actions={o.status === 'validee' && balance > 0 && <Button size="sm" variant="gold" icon={<Plus className="size-3.5" />} onClick={() => setPayOpen(true)}>Règlement</Button>} />
            <div className="px-5 py-4">
              <div className="flex justify-between text-[13.5px]"><span className="text-mist-400">{payments.some((p) => p.cash_on && !p.cashed_at) ? 'Réglé' : 'Encaissé'}</span><span className="font-medium tabular">{eur(o.paid_cents)}</span></div>
              {(() => { const w = payments.filter((p) => p.cash_on && !p.cashed_at).reduce((t, p) => t + p.amount_cents, 0); return w > 0 && <div className="flex justify-between text-[12.5px] text-amber-300"><span>dont chèque(s) à encaisser</span><span className="tabular">{eur(w)}</span></div>; })()}
              <div className="mt-1 flex justify-between text-[15px]"><span className="text-mist-400">Solde restant</span><span className={balance > 0 ? 'font-semibold text-amber-300 tabular' : 'font-semibold text-emerald-300 tabular'}>{eur(balance)}</span></div>
              {o.status === 'validee' && balance > 0 && (
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <Button size="sm" variant="subtle" onClick={() => setPayOpen(true)} icon={<CreditCard className="size-3.5" />}>Payé / partiel</Button>
                  <Button size="sm" variant="ghost" onClick={() => setPlanOpen(true)}>À payer…</Button>
                </div>
              )}
              {plan && (
                <div className="mt-3 overflow-hidden rounded-lg border border-ink-700">
                  <div className="bg-ink-800 px-3 py-1.5 text-[12px] font-medium text-mist-300">Paiement en {plan.length} fois</div>
                  {plan.map((x) => (
                    <div key={x.n} className="flex items-center justify-between border-t border-ink-700/60 px-3 py-1.5 text-[12.5px]">
                      <span className="text-mist-300">{x.n}. {fmtDate(x.date)}</span>
                      <span className="flex items-center gap-2"><span className="tabular">{eur(x.amount_cents)}</span>
                        <Badge tone={x.state === 'paye' ? 'green' : x.state === 'retard' ? 'red' : 'neutral'}>{x.state === 'paye' ? 'Payée' : x.state === 'retard' ? (x.paid_cents ? `Reste ${eur(x.remaining_cents)}` : 'En retard') : x.paid_cents ? `Reste ${eur(x.remaining_cents)}` : 'À venir'}</Badge></span>
                    </div>
                  ))}
                </div>
              )}
              {(o.payment_due_date || o.payment_note) && <div className="mt-3 rounded-lg bg-ink-800 px-3 py-2 text-[12.5px] text-mist-300">{o.payment_due_date && <>Échéance prévue : {fmtDate(o.payment_due_date)}<br /></>}{o.payment_note}</div>}
            </div>
            <div className="divide-y divide-ink-700/50 border-t border-ink-700">
              {payments.map((p) => (
                <div key={p.id} className="px-5 py-2.5 text-[13px]">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="shrink-0 text-mist-400 tabular">{fmtDate(p.paid_at)}</span><Badge tone={p.gift_card_id ? 'gold' : undefined}>{paymentLabel(p)}</Badge>
                    <span className="min-w-0 flex-1 truncate text-mist-400">{p.gift_card_id ? p.note?.replace(/^Bon cadeau /, '') : p.note}</span><span className="shrink-0 whitespace-nowrap font-medium tabular">{eur(p.amount_cents)}</span>
                    <IconButton title="Supprimer ce règlement" onClick={async () => (await confirm({ title: 'Supprimer ce règlement ?', danger: true, confirm: 'Supprimer' })) && act(() => deletePayment(p.id).then(d.reload))}><Trash2 className="size-3.5" /></IconButton>
                  </div>
                  {p.cash_on && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {p.cashed_at
                        ? <Badge tone="green" title={`Encaissement prévu le ${fmtDate(p.cash_on)}`}>Encaissé le {fmtDate(p.cashed_at)}</Badge>
                        : <><Badge tone="amber">À encaisser le {fmtDate(p.cash_on)}</Badge>
                          <label title="Changer la date d’encaissement" className="relative flex size-7 cursor-pointer items-center justify-center rounded-md text-mist-400 hover:bg-ink-700 hover:text-mist-100"><CalendarDays className="size-3.5" />
                            <input type="date" className="absolute inset-0 cursor-pointer opacity-0" value={p.cash_on} onClick={(e) => { try { e.currentTarget.showPicker?.(); } catch { /* ignoré */ } }} onChange={(e) => e.target.value && act(() => setChequeCashOn(p.id, e.target.value).then(d.reload), 'Date d’encaissement modifiée')} /></label>
                          <div className="flex-1" />
                          <Button size="sm" variant="subtle" onClick={() => act(() => markChequeCashed(p.id).then(d.reload), 'Chèque marqué encaissé')}>Encaissé</Button></>}
                    </div>)}
                </div>
              ))}
            </div>
          </Card>
          {(inv.data?.length ?? 0) > 0 && (
            <Card>
              <CardHeader title="Factures & avoirs" subtitle="Contenu figé à l’émission ; un nouvel exemplaire est un duplicata identique." />
              <div className="divide-y divide-ink-700/50">
                {inv.data!.map((r) => (
                  <div key={r.id} className="flex items-center gap-3 px-5 py-2.5 text-[13px]">
                    <span className="font-mono">{r.number}</span>
                    <Badge tone={r.kind === 'avoir' ? 'amber' : r.cancelled_by ? 'neutral' : 'green'}>{r.kind === 'avoir' ? 'Avoir' : r.cancelled_by ? 'Annulée par avoir' : 'Facture'}</Badge>
                    <span className="flex-1 text-mist-400">{fmtDate(r.issued_at)}</span>
                    <span className="tabular">{eur(r.total_cents)}</span>
                    {!r.cancelled_by && <IconButton title="Envoyer par e-mail" onClick={() => sendMail(r)}><Mail className="size-4" /></IconButton>}
                    <IconButton title="Télécharger le PDF" onClick={() => act(() => saveFile(`${r.kind}-${r.number}.pdf`, invoicePdfOf(r), PDF_FILTER), 'PDF enregistré')}><FileDown className="size-4" /></IconButton>
                  </div>
                ))}
              </div>
            </Card>
          )}
          <InternalNotes orderId={id} notes={o.internal_notes} onSaved={d.reload} />
          <TodoPanel link={{ orderId: id }} />
          {/* Internal data (cost, margin): folded by default — this page is often open in front of clients. */}
          <Card>
            <button type="button" onClick={() => setShowInternal((x) => !x)} className="flex w-full items-center justify-between px-5 py-2.5 text-[12px] text-mist-500 hover:text-mist-300">
              <span>Infos internes</span>{showInternal ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
            </button>
            {showInternal && (
              <div className="space-y-1.5 border-t border-ink-700/70 px-5 py-4 text-[13px]">
                <div className="flex justify-between"><span className="text-mist-400">Coût fournisseurs estimé</span><span className={o.supplier_cost_cents != null ? 'text-mist-500 line-through tabular' : 'tabular'}>{eur(o.cost_estimate_cents)}</span></div>
                <SupplierCost orderId={id} o={o} onSaved={d.reload} />
                <div className="flex justify-between"><span className="text-mist-400">Marge commerciale {o.supplier_cost_cents != null ? 'réelle' : 'estimée'}</span><span className="tabular">{eur(m.margin_cents)}</span></div>
                <div className="flex justify-between"><span className="text-mist-400">Taux de marque</span><span className="tabular">{fmtRate(m.margin_rate)}</span></div>
              </div>
            )}
          </Card>
          <Card className="px-5 py-4 text-[13px]">
            <button type="button" title="Ouvrir la fiche client" className="font-medium hover:text-gold-300" onClick={() => setFamOpen(true)}>{[o.contact_first_name, o.family_name].filter(Boolean).join(' ')} →</button>
            <div className="mt-1 text-mist-400">{[o.contact_first_name, o.family_phone, o.family_email].filter(Boolean).join(' · ')}</div>
            {o.desired_delivery && <div className="mt-2 text-mist-300">Livraison souhaitée : {fmtDate(o.desired_delivery)}</div>}
          </Card>
        </div>
      </div>
      {famOpen && <FamilyDetail id={o.family_id} onClose={() => setFamOpen(false)} onChanged={d.reload} />}
      {photoLine && (() => {
        const line = cart.items.find((x) => x.key === photoLine);
        return line ? <PhotoPicker familyId={o.family_id} sessionId={o.session_id} line={line} onClose={() => setPhotoLine(null)}
          onSave={async (photos) => { if (await act(() => setItemPhotos(line.key, photos), 'Photos enregistrées') !== undefined) { setPhotoLine(null); d.reload(); } }} /> : null;
      })()}
      {quoteOpen && <QuoteDialog orderId={id} onClose={() => setQuoteOpen(false)} />}
      <PaymentDialog open={payOpen} balance={balance} suggested={nextDue?.remaining_cents} suggestedLabel={nextDue ? `Échéance n° ${nextDue.n} du ${fmtDate(nextDue.date)}` : undefined} onClose={() => setPayOpen(false)} onSave={async (p) => { if (await act(() => (p.giftCardId ? payWithGiftCard(id, p.giftCardId, p.amount_cents, p.paid_at) : addPayment(id, p)), p.giftCardId ? 'Règlement par bon cadeau enregistré' : 'Règlement enregistré') !== undefined) { setPayOpen(false); d.reload(); } }} />
      <PlanDialog open={planOpen} initial={{ due: o.payment_due_date, note: o.payment_note }} onClose={() => setPlanOpen(false)} onSave={async (due, note) => { await act(() => setPaymentPlan(id, due, note), 'Échéance enregistrée'); setPlanOpen(false); d.reload(); }} />
    </>
  );
}

function PaymentDialog({ open, balance, suggested, suggestedLabel, onClose, onSave }: { open: boolean; balance: number; suggested?: number; suggestedLabel?: string; onClose: () => void; onSave: (p: { amount_cents: number; method: PaymentMethod; paid_at: string; note: string | null; giftCardId?: string; cash_on?: string | null }) => void }) {
  const [amount, setAmount] = useState<number | null>(null);
  const [later, setLater] = useState(false);
  const [cashOn, setCashOn] = useState('');
  const [method, setMethod] = useState<PaymentMethod | 'bon'>('carte');
  const [date, setDate] = useState(todayIso());
  const [note, setNote] = useState('');
  const [code, setCode] = useState('');
  const card = useAsync(async () => (method === 'bon' && code.trim() ? findGiftCard(code, date) : null), [method, code, date]);
  const g = card.data;
  const gOk = !!g && (g.status === 'valide' || g.status === 'partiel');
  const a = amount ?? (method === 'bon' && gOk ? Math.min(balance, g!.balance_cents) : suggested ?? balance);
  const tooMuch = method === 'bon' && gOk && a > g!.balance_cents;
  return (
    <Modal open={open} onClose={onClose} title="Enregistrer un règlement" subtitle={`Solde restant : ${eur(balance)}${suggestedLabel ? ` · ${suggestedLabel}` : ''}`} size="sm"
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="gold" disabled={!(a > 0) || a > balance || (method === 'bon' && (!gOk || tooMuch)) || (method === 'cheque' && later && !cashOn)} onClick={() => onSave(method === 'bon' ? { amount_cents: a, method: 'autre', paid_at: date, note: null, giftCardId: g!.id } : { amount_cents: a, method, paid_at: date, note: note || null, cash_on: method === 'cheque' && later ? cashOn : null })}>{a === balance ? (method === 'cheque' && later ? 'Payé — chèque à encaisser' : 'Marquer comme payé') : 'Enregistrer le paiement partiel'}</Button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Montant reçu" hint={a < balance ? `Solde après règlement : ${eur(balance - a)}` : 'Règlement complet'}><MoneyInput autoFocus value={a} onChange={setAmount} /></Field>
        <Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <div className="col-span-2 flex flex-wrap gap-2">
          {(Object.keys(PAYMENT_METHODS) as PaymentMethod[]).map((k) => <Button key={k} size="sm" variant={method === k ? 'gold' : 'subtle'} onClick={() => { setMethod(k); setAmount(null); }}>{PAYMENT_METHODS[k]}</Button>)}
          <Button size="sm" variant={method === 'bon' ? 'gold' : 'subtle'} icon={<Gift className="size-3.5" />} onClick={() => { setMethod('bon'); setAmount(null); }}>Bon cadeau</Button>
        </div>
        {method === 'bon' ? (
          <div className="col-span-2 space-y-2">
            <Field label="N° du bon cadeau"><Input autoFocus value={code} onChange={(e) => { setCode(e.target.value); setAmount(null); }} placeholder="BC2026-0001" /></Field>
            {code.trim() && !card.loading && (!g ? <div className="text-[12.5px] text-red-300">Aucun bon avec ce numéro.</div>
              : <div className={cx('rounded-lg px-3 py-2 text-[12.5px]', gOk ? 'bg-emerald-500/10 text-emerald-200' : 'bg-red-500/10 text-red-200')}>
                  {g.number} · {g.kind === 'prestation' ? g.label : 'Montant'} · {GIFT_STATUS[g.status]} — solde {eur(g.balance_cents)}{g.expires_at ? ` · valable jusqu’au ${fmtDate(g.expires_at)}` : ''}{g.beneficiary ? ` · pour ${g.beneficiary}` : ''}
                  {tooMuch && <div>Le montant dépasse le solde du bon.</div>}</div>)}
            <div className="text-[11.5px] text-mist-400">Déjà encaissé à la vente du bon : ce règlement n’est pas une nouvelle recette.</div>
          </div>
        ) : <>{method === 'cheque' && (
          <div className="col-span-2 space-y-2 rounded-lg bg-ink-800 px-3 py-2.5">
            <Toggle checked={later} onChange={setLater} label="Chèque à encaisser plus tard" />
            {later && <Field label="À encaisser le" hint="La commande compte comme payée ; un rappel apparaît au tableau de bord ce jour-là."><Input type="date" value={cashOn} min={date} onChange={(e) => setCashOn(e.target.value)} /></Field>}
          </div>)}
          <Field label="Note (facultatif — ne saisissez jamais de numéro de carte)" className="col-span-2"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="N° de chèque, banque…" /></Field></>}
      </div>
    </Modal>
  );
}

function PlanDialog({ open, initial, onClose, onSave }: { open: boolean; initial: { due: string | null; note: string | null }; onClose: () => void; onSave: (due: string | null, note: string | null) => void }) {
  const [due, setDue] = useState(initial.due ?? '');
  const [note, setNote] = useState(initial.note ?? '');
  return (
    <Modal open={open} onClose={onClose} title="Règlement à venir" size="sm" footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button variant="gold" onClick={() => onSave(due || null, note || null)}>Enregistrer</Button></>}>
      <div className="space-y-4">
        <Field label="Date de règlement prévue"><Input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
        <Field label="Note"><Textarea value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

/** Delivery of the files (TransferNow, WeTransfer, Pic-Time…): link, date sent and how many days the link stays valid (expiry alert). */
function DeliveryCard({ orderId, link, date, days, onSaved }: { orderId: string; link: string | null; date: string | null; days: number | null; onSaved: () => void }) {
  const def = useAsync(() => defaultLinkDays(), []);
  const [l, setL] = useState(link ?? '');
  const [dt, setDt] = useState(date ?? '');
  const [sendOpen, setSendOpen] = useState(false);
  const [n, setN] = useState<string | null>(days != null ? String(days) : null);
  const nv = n ?? (link || !def.data ? (days != null ? String(days) : '') : String(def.data));
  const dirty = l !== (link ?? '') || dt !== (date ?? '') || nv !== (days != null ? String(days) : '');
  const exp = date ? linkExpiry(date, days) : null;
  const left = exp ? Math.round((Date.parse(exp) - Date.parse(todayIso())) / 86400000) : null;
  return (
    <Card>
      <CardHeader title="Livraison des fichiers" subtitle="Lien de téléchargement (TransferNow, WeTransfer, galerie Pic-Time…), date d’envoi et durée de validité du lien."
        actions={<div className="flex gap-2">{exp && left != null && (left < 0 ? <Badge tone="red">Lien expiré le {fmtDate(exp)}</Badge> : <Badge tone={left <= 3 ? 'amber' : 'neutral'}>Lien valable jusqu’au {fmtDate(exp)}</Badge>)}
          {date ? <Badge tone="green">Envoyé le {fmtDate(date)}</Badge> : <Badge tone="amber">À livrer</Badge>}</div>} />
      <div className="flex flex-wrap items-end gap-3 px-5 py-4">
        <Field label="Lien" className="min-w-64 flex-1"><Input value={l} placeholder="https://…" onChange={(e) => setL(e.target.value)} /></Field>
        <Field label="Envoyé le"><Input type="date" value={dt} onChange={(e) => setDt(e.target.value)} /></Field>
        {!dt && <Button variant="ghost" onClick={() => setDt(todayIso())}>Aujourd’hui</Button>}
        <Field label="Lien valable (jours)" hint="Vide = pas d’alerte"><Input type="number" min={0} className="w-28" value={nv} onChange={(e) => setN(e.target.value)} /></Field>
        {link && <Button variant="ghost" onClick={() => navigator.clipboard?.writeText(link).then(() => toast.success('Lien copié'))}>Copier le lien</Button>}
        <Button variant={dirty ? 'gold' : 'ghost'} disabled={!dirty} onClick={() => act(() => setDelivery(orderId, l, dt || null, nv ? Number(nv) : null).then(onSaved), 'Livraison enregistrée')}>Enregistrer</Button>
        <Button variant={dirty ? 'ghost' : 'gold'} icon={<Mail className="size-4" />} onClick={() => setSendOpen(true)}>Envoyer au client</Button>
      </div>
      {sendOpen && <SendDeliveryDialog orderId={orderId} initialLink={l} initialDays={nv ? Number(nv) : null} onClose={() => setSendOpen(false)} onSent={() => { setSendOpen(false); onSaved(); }} />}
    </Card>
  );
}

/** « Envoyer au client » : lien collé, e-mail prêt (modèle « Fichiers HD Iris » pour une séance Iris), modifiable avant l’envoi. */
function SendDeliveryDialog({ orderId, initialLink, initialDays, onClose, onSent }: { orderId: string; initialLink: string; initialDays: number | null; onClose: () => void; onSent: () => void }) {
  const [link, setLink] = useState(initialLink);
  const [days, setDays] = useState(initialDays != null ? String(initialDays) : '');
  const [edited, setEdited] = useState<{ subject?: string; body?: string }>({});
  const draft = useAsync(() => deliveryDraft(orderId, link || '{lien}', days ? Number(days) : null), [orderId, link, days]);
  const dr = draft.data;
  const subject = edited.subject ?? dr?.subject ?? '', body = edited.body ?? dr?.body ?? '';
  const send = () => act(async () => { await sendDelivery(orderId, { link, linkDays: days ? Number(days) : null, to: dr?.to ?? '', subject, body }); onSent(); }, 'E-mail préparé dans Mail');
  return (
    <Modal open onClose={onClose} size="lg" title={dr?.iris ? 'Envoyer les fichiers HD Iris' : 'Envoyer les fichiers au client'}
      subtitle={dr ? `À : ${dr.to || 'pas d’adresse e-mail sur la fiche client'}${dr.iris ? ' · modèle « Fichiers HD Iris »' : ''}` : undefined}
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button>{(edited.subject != null || edited.body != null) && <Button variant="ghost" onClick={() => setEdited({})}>Texte d’origine</Button>}<div className="flex-1" />
        <Button variant="gold" icon={<Mail className="size-4" />} disabled={!/^https?:\/\/\S+$/i.test(link.trim()) || !dr?.to} onClick={send}>Envoyer</Button></>}>
      <div className="space-y-4">
        <div className="flex items-end gap-3">
          <Field label="Lien de téléchargement du client" className="flex-1"><Input autoFocus value={link} placeholder="https://www.transfernow.net/dl/…" onChange={(e) => { const v = e.target.value; if (edited.body != null && link.trim()) setEdited({ ...edited, body: edited.body.split(link.trim()).join(v.trim()) }); setLink(v); }} /></Field>
          <Field label="Valable (jours)" hint="Vide = pas d’alerte"><Input type="number" min={0} className="w-28" value={days} onChange={(e) => setDays(e.target.value)} /></Field>
        </div>
        <Field label="Objet"><Input value={subject} onChange={(e) => setEdited({ ...edited, subject: e.target.value })} /></Field>
        <Field label="Message" hint="Le lien est inséré automatiquement. Modifiable ici pour ce client ; le modèle se change dans Paramètres → Modèles d’e-mails."><Textarea rows={16} value={body} onChange={(e) => setEdited({ ...edited, body: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

/** Private notes on the order / client, folded by default (the page is often open in front of the client). Never printed. */
function InternalNotes({ orderId, notes, onSaved }: { orderId: string; notes: string | null; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [txt, setTxt] = useState(notes ?? '');
  useEffect(() => setTxt(notes ?? ''), [notes]);
  return (
    <Card>
      <button type="button" onClick={() => setOpen((x) => !x)} className="flex w-full items-center justify-between px-5 py-2.5 text-[12px] text-mist-500 hover:text-mist-300">
        <span className="flex items-center gap-2">Notes internes{notes?.trim() && !open && <span className="size-1.5 rounded-full bg-gold-400" title="Une note est enregistrée" />}</span>
        {open ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
      </button>
      {open && (
        <div className="space-y-2 border-t border-ink-700/70 px-5 py-4">
          <Textarea rows={5} autoFocus value={txt} onChange={(e) => setTxt(e.target.value)} placeholder="Pour vous seulement : livrer les fichiers d’abord, pas d’urgence sur le délai, préfère être appelé le soir…" />
          <div className="flex items-center justify-between text-[11.5px] text-mist-500"><span>Jamais imprimées ni envoyées au client.</span>
            <Button size="sm" variant="gold" disabled={txt === (notes ?? '')} onClick={() => act(() => setInternalNotes(orderId, txt).then(onSaved), 'Note enregistrée')}>Enregistrer</Button></div>
        </div>
      )}
    </Card>
  );
}

/** Real supplier cost of the order, from the supplier invoice (attached to the order): replaces the estimate in margins and accounting. */
function SupplierCost({ orderId, o, onSaved }: { orderId: string; o: { supplier_cost_cents: number | null; supplier_cost_date: string | null; supplier_cost_note: string | null }; onSaved: () => void }) {
  const [edit, setEdit] = useState(false);
  const [cents, setCents] = useState<number | null>(o.supplier_cost_cents);
  const [date, setDate] = useState(o.supplier_cost_date ?? todayIso());
  const [note, setNote] = useState(o.supplier_cost_note ?? '');
  const attach = async () => {
    const files = await pickFiles([{ name: 'Facture', extensions: ['pdf', 'jpg', 'jpeg', 'png', 'heic'] }], true);
    if (!files.length) return;
    await act(async () => { for (const f of files) await addAttachment(orderId, { name: f.name, bytes: f.bytes, kind: 'facture_fournisseur' }); return files.length; }, (n) => `${n} facture(s) fournisseur jointe(s)`);
    onSaved();
  };
  if (!edit) return (
    <div className="rounded-lg bg-ink-800/60 px-3 py-2">
      <div className="flex items-center justify-between">
        <span className="text-mist-400">Coût fournisseur réel</span>
        {o.supplier_cost_cents != null ? <span className="font-medium text-emerald-300 tabular">{eur(o.supplier_cost_cents)}</span> : <span className="text-mist-500">non saisi</span>}
      </div>
      {o.supplier_cost_cents != null && <div className="text-[11.5px] text-mist-500">{[o.supplier_cost_note, o.supplier_cost_date && fmtDate(o.supplier_cost_date)].filter(Boolean).join(' · ')}</div>}
      <div className="mt-1.5 flex flex-wrap gap-3 text-[12px]">
        <button type="button" className="text-gold-300 hover:text-gold-200" onClick={() => setEdit(true)}>{o.supplier_cost_cents != null ? 'Modifier' : 'Saisir la facture fournisseur'}</button>
        <button type="button" className="text-gold-300 hover:text-gold-200" onClick={attach}>Joindre la facture</button>
      </div>
    </div>
  );
  return (
    <div className="space-y-2 rounded-lg bg-ink-800/60 p-3">
      <div className="text-[12px] text-mist-400">Montant total payé au fournisseur pour cette commande (port compris, TTC en franchise de TVA).</div>
      <MoneyInput value={cents} onChange={setCents} />
      <div className="grid grid-cols-2 gap-2">
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} title="Date de la facture" />
        <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Fournisseur (ex. Onelab)" />
      </div>
      <div className="flex justify-between">
        {o.supplier_cost_cents != null ? <Button size="sm" variant="ghost" onClick={() => act(() => setOrderSupplierCost(orderId, { cents: null }), 'Retour au coût estimé').then(() => { setEdit(false); onSaved(); })}>Revenir à l’estimation</Button> : <span />}
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => setEdit(false)}>Annuler</Button>
          <Button size="sm" variant="gold" disabled={cents == null} onClick={() => act(() => setOrderSupplierCost(orderId, { cents, date, note }), 'Coût fournisseur réel enregistré').then(() => { setEdit(false); onSaved(); })}>Enregistrer</Button>
        </div>
      </div>
    </div>
  );
}

/** Reference image chosen for the montage (thumbnail). */
function RefThumb({ id }: { id: string }) {
  const t = useAsync(() => getMediaThumb(id), [id]);
  return t.data ? <img src={t.data} alt="" title="Image de référence du montage" className="size-9 rounded-md object-cover ring-1 ring-gold-400/70" /> : null;
}
