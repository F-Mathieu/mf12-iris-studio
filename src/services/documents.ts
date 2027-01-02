/** Gathers data for PDF documents (client documents only read sale prices). */
import { refreshDocTheme } from './docTheme';
import { taskPhotos } from './production';
import { photosText } from '../lib/photos';
import { getSettings, one, run, sel, setSetting } from './base';
import { slug } from '../lib/format';
import type { SessionPhoto } from './photos';
import { universeText } from './universes';
import { getOrderDetail, PAYMENT_METHODS, PAYMENT_STATUS, ORDER_STATUS } from './orders';
import { listStyles, listProducts, listVariants, singleVisualStyleIds } from './catalog';
import { getPriceItems, listPromotions } from './pricing';
import { listTasks, TASK_STATUS } from './production';
import { hasPlan, findPrice, instalmentStatus, paymentStatus, schedule } from '../lib/pricing';
import { todayIso } from '../lib/ids';
import { ORIENTATION_LABEL } from '../lib/formatsGuide';
import { clientName, issueInvoice, type InvoiceRow } from './invoices';
import { invoicePdf } from '../lib/pdf';
import { brochurePdf, defaultBrochureNotes, type BrochureData } from '../lib/brochure';
import { cropForPdf } from '../lib/images';
import { compositionSketches } from './sketches';
import { parsePrintFrame } from './onelab';
import { catalogPdf, clientRecapPdf, productionSheetPdf, type Brand, type CatalogData } from '../lib/pdf';

export async function brand(): Promise<Brand> {
  await refreshDocTheme();
  const s = await getSettings();
  return { name: s.business_name || 'MF/1.2', tagline: s.tagline || 'Iris Studio', contact: s.contact_name, email: s.contact_email, phone: s.contact_phone, website: s.website, address: s.address, siret: s.siret || undefined };
}

export async function orderRecapPdf(orderId: string) {
  const d = await getOrderDetail(orderId);
  if (!d) throw new Error('Commande introuvable');
  const { order: o, cart, payments, discounts } = d;
  const covers = await sel<{ style_id: string; thumb: string }>('SELECT e.style_id, m.thumb FROM composition_examples e JOIN media m ON m.id=e.media_id ORDER BY e.sort');
  const imageOf = async (styleId: string | null) => { const t = covers.find((x) => x.style_id === styleId)?.thumb; return t ? cropForPdf(t, 1, 480) : null; };
  const refs = await sel<{ id: string; thumb: string }>(`SELECT id, thumb FROM media WHERE id IN (${cart.compositions.map(() => '?').join(',') || "''"})`, cart.compositions.map((c) => c.refMediaId ?? ''));
  const images = await Promise.all(cart.compositions.map((c) => { const r = refs.find((x) => x.id === c.refMediaId)?.thumb; return r ? cropForPdf(r, 1, 480) : imageOf(c.styleId); }));
  return clientRecapPdf({
    draft: o.status === 'brouillon',
    sketches: compositionSketches(cart, await singleVisualStyleIds()),
    brand: await brand(), number: o.number, date: o.validated_at ?? o.created_at, status: ORDER_STATUS[o.status], session: o.session_name,
    family: clientName(o.contact_first_name, o.family_name), contact: [o.family_phone, o.family_email].filter(Boolean).join(' · '),
    compositions: cart.compositions.map((c, n) => ({ style: c.alternative ? `${c.styleName} (variante, non comprise dans le total)` : c.styleName, iris: c.irisCount, participants: c.participantNames, fee: c.feeCents, image: images[n],
      orientation: c.orientation ? ORIENTATION_LABEL[c.orientation].toLowerCase() : null, instructions: c.instructions || null,
      items: cart.items.filter((i) => i.compositionKey === c.key).map((i) => ({ name: `${i.productName}${i.variantName ? ' — ' + i.variantName : ''}${i.alternative && !c.alternative ? ' (variante, non comprise)' : ''}`, qty: i.qty, unit: i.unitPriceCents })) })),
    looseItems: cart.items.filter((i) => !i.compositionKey).map((i) => ({ name: `${i.productName}${i.variantName ? ' — ' + i.variantName : ''}${photosText(i) ? ` (${photosText(i)})` : ''}${i.alternative ? ' (variante, non comprise)' : ''}`, qty: i.qty, unit: i.unitPriceCents })),
    subtotal: o.subtotal_cents, discounts: discounts.map((x) => ({ label: x.label, amount: x.amount_cents })), total: o.total_cents, paid: o.paid_cents,
    paymentStatus: PAYMENT_STATUS[paymentStatus(o.total_cents, o.paid_cents)], payments: payments.map((p) => ({ date: p.paid_at, method: PAYMENT_METHODS[p.method], amount: p.amount_cents })),
    dueDate: o.payment_due_date, notes: o.notes,
    instalments: hasPlan(cart.paymentPlan)
      ? instalmentStatus(schedule(o.total_cents, cart.paymentPlan), o.paid_cents, todayIso()).map((x) => ({ n: x.n, date: x.date, amount: x.amount_cents, paid: x.state === 'paye' }))
      : undefined,
  });
}

export async function catalogData(sessionId: string): Promise<CatalogData> {
  const s = await one<{ name: string; price_list_id: string | null; conditions: string | null }>(
    `SELECT s.name, s.price_list_id, t.conditions FROM sessions s LEFT JOIN price_lists pl ON pl.id=s.price_list_id LEFT JOIN price_templates t ON t.id=pl.source_template_id WHERE s.id=?`, [sessionId]);
  if (!s) throw new Error('Séance introuvable');
  const rows = s.price_list_id ? await getPriceItems(s.price_list_id) : [];
  const promos = s.price_list_id ? (await listPromotions(s.price_list_id)).filter((p) => p.active && !JSON.parse(p.config || '{}').hide_in_brochure) : [];
  const styles = (await listStyles()).filter((x) => x.active);
  const images = await sel<{ style_id: string; full: string }>('SELECT e.style_id, m.full FROM composition_examples e JOIN media m ON m.id=e.media_id ORDER BY e.sort');
  const products = (await listProducts()).filter((p) => p.active);
  const variants = (await listVariants()).filter((v) => v.active);
  return {
    brand: await brand(), session: s.name, conditions: s.conditions,
    styles: styles.map((st) => ({
      name: st.name, description: st.description, minIris: st.min_iris, maxIris: st.max_iris,
      images: images.filter((i) => i.style_id === st.id).map((i) => i.full),
      prices: rows.filter((r) => r.kind === 'style' && r.ref_id === st.id && r.enabled).sort((a, b) => a.iris_count - b.iris_count)
        .map((r) => ({ label: r.iris_count ? `${r.iris_count} iris` : 'Création', price: r.price_cents })),
    })),
    products: products.map((p) => ({ category: p.category, name: p.name, description: p.description,
      variants: variants.filter((v) => v.product_id === p.id).map((v) => ({ name: v.name, price: findPrice(rows, 'variant', v.id) })).filter((v): v is { name: string; price: number } => v.price != null) })),
    promotions: promos.map((p) => ({ name: p.name, description: p.description })),
  };
}
/** Catalogue: illustrated brochure (default) or compact price grid. */
export const sessionCatalogPdf = async (sessionId: string, compact = false) => (compact ? catalogPdf(await catalogData(sessionId), true) : sessionBrochurePdf(sessionId));

/** Data of the illustrated brochure: session sale prices, style examples (cover first), product photos, frame prices. */
export async function brochureData(sessionId: string, forName?: string | null): Promise<BrochureData> {
  const c = await catalogData(sessionId);
  const settings = await getSettings();
  const s = await one<{ price_list_id: string | null }>('SELECT price_list_id FROM sessions WHERE id=?', [sessionId]);
  const rows = s?.price_list_id ? await getPriceItems(s.price_list_id) : [];
  const styles = (await listStyles()).filter((x) => x.active);
  const ex = await sel<{ style_id: string; full: string; thumb: string }>('SELECT e.style_id, m.full, m.thumb FROM composition_examples e JOIN media m ON m.id=e.media_id ORDER BY e.sort');
  const products = (await listProducts()).filter((p) => p.active);
  const variants = (await listVariants()).filter((v) => v.active);
  const media = await sel<{ id: string; thumb: string; full: string }>('SELECT m.id, m.thumb, m.full FROM media m JOIN products p ON p.media_id=m.id');
  const frameCfg = parsePrintFrame(settings.print_frame);
  const frameProduct = frameCfg ? products.find((p) => p.id === frameCfg.frame) : undefined;
  /** Generic price, or the lowest price by number of iris. */
  const priceOf = (id: string) => {
    const g = findPrice(rows, 'variant', id);
    if (g != null) return { price: g, byIris: false };
    const ps = rows.filter((r) => r.kind === 'variant' && r.ref_id === id && r.enabled).map((r) => r.price_cents);
    return ps.length ? { price: Math.min(...ps), byIris: new Set(ps).size > 1 } : null;
  };
  // only the creations priced in this session (a Noël session without iris creations gets no iris montages, texts nor format guide)
  const priced = c.styles.map((st, i) => ({ st, id: styles[i]?.id })).filter((x) => x.st.prices.length);
  const mode: BrochureData['mode'] = priced.length ? 'iris' : 'photo';
  const universe = await one<{ name: string; present_theme: string | null; brochure_intro: string | null; cover: string | null }>(
    `SELECT u.name, u.present_theme, u.brochure_intro, m.full cover FROM sessions s JOIN universes u ON u.id=s.universe_id
     LEFT JOIN media m ON m.id=u.brochure_cover_media_id WHERE s.id=?`, [sessionId]);
  // the session's own cover photo comes first, then the universe's
  const sessionCover = (await one<{ full: string }>('SELECT m.full FROM sessions s JOIN media m ON m.id=s.brochure_cover_media_id WHERE s.id=?', [sessionId]))?.full ?? null;
  const chosenCover = sessionCover ?? universe?.cover ?? null;
  const ownNotes = (await one<{ brochure_notes: string | null }>('SELECT brochure_notes FROM sessions WHERE id=?', [sessionId]))?.brochure_notes;
  const styleOut = await Promise.all(priced.map(async ({ st, id }) => {
    const imgs = ex.filter((e) => e.style_id === id);
    return { ...st, hero: imgs[0] ? await cropForPdf(imgs[0].full, 1, 1100) : null, thumbs: await Promise.all(imgs.slice(1, 4).map((e) => cropForPdf(e.thumb, 1, 480))) };
  }));
  const coverSrc = ex.find((e) => priced.some((x) => x.id === e.style_id))?.full;
  const productOut = await Promise.all(products.filter((p) => p.id !== frameProduct?.id).map(async (p) => {
    const vs = variants.filter((v) => v.product_id === p.id).map((v) => {
      const pr = priceOf(v.id);
      if (!pr) return null;
      let framed: number | null | undefined;
      if (frameProduct && frameCfg!.prints.includes(p.id)) {
        const fv = variants.find((x) => x.product_id === frameProduct.id && x.name === v.name);
        const fp = fv ? findPrice(rows, 'variant', fv.id) : null;
        framed = fp != null ? pr.price + fp : null;
      }
      return { name: pr.byIris ? `${v.name} (dès, selon le nombre d’iris)` : v.name, price: pr.price, framed };
    }).filter((v): v is NonNullable<typeof v> => !!v);
    const m = media.find((x) => x.id === p.media_id);
    const styleName = p.style_id ? styles.find((st) => st.id === p.style_id)?.name : null;
    return { id: p.id, category: p.category, name: styleName && !p.name.includes(styleName) ? `${p.name} — ${styleName}` : p.name, description: p.description, image: m ? await cropForPdf(m.thumb, 1, 480) : null, variants: vs, full: vs.length ? m?.full ?? null : null };
  }));
  // without iris creations, the cover and the illustrations come from the products offered in this session
  const productCover = mode === 'photo' ? productOut.find((p) => p.full && p.category !== 'numerique')?.full ?? productOut.find((p) => p.full)?.full : null;
  return {
    brand: c.brand, session: c.session, date: todayIso(), forName: forName ?? null, conditions: c.conditions,
    // the general (iris) text is only a fallback for iris sessions
    intro: (mode === 'iris' ? await universeText(sessionId, 'brochure_intro') : universe?.brochure_intro?.trim()) || null,
    mode, universe: universe?.name ?? null, theme: universe?.present_theme ?? null,
    // the photo chosen for the universe wins; otherwise a creation example (iris) or a product photo
    cover: chosenCover ? await cropForPdf(chosenCover, 210 / 165, 1600) : mode === 'iris' ? (coverSrc ? await cropForPdf(coverSrc, 210 / 165, 1600) : null) : productCover ? await cropForPdf(productCover, 210 / 165, 1600) : null,
    notes: ownNotes?.trim() ? ownNotes.split('\n').map((l) => l.trim()).filter(Boolean) : null,
    styles: styleOut, products: productOut.map(({ full: _f, ...p }) => p), frameName: frameProduct?.name.replace(/^Cadre /, 'cadre ') ?? null, promotions: c.promotions,
  };
}
/** Default « Bon à savoir » points of a session (iris or photo session, packs or not), to prefill the editor. */
export async function sessionDefaultNotes(sessionId: string): Promise<string[]> {
  const c = await catalogData(sessionId);
  return defaultBrochureNotes(c.styles.some((s) => s.prices.length > 0), c.promotions.length > 0);
}
export const sessionBrochurePdf = async (sessionId: string, forName?: string | null) => brochurePdf(await brochureData(sessionId, forName));

/* ---------- personalised brochure: the client's own photos (cover, « Vos photos » pages, products illustrated) */
/** productIds: products illustrated with the client's photos (null = digital files and paper prints); the others keep their own image. */
export interface ClientBrochureOpts { pages: 'all' | 'favorites' | 'none'; products: boolean; productIds?: string[] | null }
export const CLIENT_BROCHURE_DEFAULT: ClientBrochureOpts = { pages: 'favorites', products: true, productIds: null };
/** By default only the digital files and the paper prints show the client's photos. */
export const defaultPhotoProduct = (p: { category: string; name: string }) => p.category === 'numerique' || /tirage/i.test(p.name);
export const usesClientPhoto = (p: { id?: string; category: string; name: string }, o: ClientBrochureOpts) =>
  o.products && (o.productIds ? !!p.id && o.productIds.includes(p.id) : defaultPhotoProduct(p));
/** Products offered in the brochure of the registration's session (with a price), for the « illustrated with the client's photos » choice. */
export async function clientBrochureProducts(registrationId: string) {
  const r = await one<{ session_id: string }>('SELECT session_id FROM session_registrations WHERE id=?', [registrationId]);
  if (!r) return [];
  const s = await one<{ price_list_id: string | null }>('SELECT price_list_id FROM sessions WHERE id=?', [r.session_id]);
  const rows = s?.price_list_id ? await getPriceItems(s.price_list_id) : [];
  const frame = parsePrintFrame((await getSettings()).print_frame)?.frame;
  const variants = (await listVariants()).filter((v) => v.active && rows.some((x) => x.kind === 'variant' && x.ref_id === v.id && x.enabled));
  return (await listProducts()).filter((p) => p.active && p.id !== frame && variants.some((v) => v.product_id === p.id)).map((p) => ({ id: p.id, name: p.name, category: p.category }));
}
export async function clientBrochureOpts(): Promise<ClientBrochureOpts> {
  try { return { ...CLIENT_BROCHURE_DEFAULT, ...JSON.parse((await getSettings()).client_brochure || '{}') }; } catch { return { ...CLIENT_BROCHURE_DEFAULT }; }
}
export const saveClientBrochureOpts = (o: ClientBrochureOpts) => setSetting('client_brochure', JSON.stringify(o));
export const getBrochurePhoto = async (registrationId: string) => (await one<{ brochure_photo_id: string | null }>('SELECT brochure_photo_id FROM session_registrations WHERE id=?', [registrationId]))?.brochure_photo_id ?? null;
export const setBrochurePhoto = (registrationId: string, photoId: string | null) => run('UPDATE session_registrations SET brochure_photo_id=? WHERE id=?', [photoId, registrationId]);

type PhotoRow = { id: string; number: string; rating: number; width: number | null; height: number | null };
const byNumber = (a: PhotoRow, b: PhotoRow) => a.number.localeCompare(b.number, 'fr', { numeric: true });
/** Cover (chosen photo, else the best rated, else the first), photos of the « Vos photos » pages (favorites = rated ≥ 1, all if none rated),
 *  photos used to illustrate the products (favorites first). */
export function pickClientPhotos<T extends PhotoRow>(photos: T[], coverId: string | null | undefined, opts: ClientBrochureOpts) {
  const sorted = [...photos].sort(byNumber);
  const best = [...sorted].sort((a, b) => b.rating - a.rating);
  const cover = sorted.find((p) => p.id === coverId) ?? best[0] ?? null;
  const fav = sorted.filter((p) => p.rating > 0);
  const pages = opts.pages === 'none' ? [] : opts.pages === 'favorites' && fav.length ? fav : sorted;
  const products = opts.products ? best.filter((p) => p.id !== cover?.id || best.length === 1) : [];
  return { cover, pages, products };
}

/** Brochure of the session prepared for one registration, with the client's photos when there are any (same as the session brochure otherwise). */
export async function clientBrochurePdf(registrationId: string, opts?: ClientBrochureOpts) {
  const r = await one<{ session_id: string; family_name: string; contact_first_name: string | null; brochure_photo_id: string | null }>(
    `SELECT r.session_id, f.name family_name, f.contact_first_name, r.brochure_photo_id FROM session_registrations r JOIN families f ON f.id=r.family_id WHERE r.id=?`, [registrationId]);
  if (!r) throw new Error('Inscription introuvable');
  const o = opts ?? (await clientBrochureOpts());
  const { photoUrl } = await import('./photos');
  const photos = await sel<SessionPhoto>('SELECT * FROM session_photos WHERE registration_id=?', [registrationId]);
  const pick = pickClientPhotos(photos, r.brochure_photo_id, o);
  const d = await brochureData(r.session_id, clientName(r.contact_first_name, r.family_name));
  const url = (p: SessionPhoto, thumb: boolean) => photoUrl(p, thumb).catch(() => null);
  if (pick.cover) { const u = await url(pick.cover, false); if (u) d.cover = await cropForPdf(u, 210 / 165, 1600); }
  d.photos = (await Promise.all(pick.pages.map(async (p) => {
    const u = await url(p, true);
    const ratio = p.width && p.height ? p.width / p.height : 1.5;
    return u ? { number: p.number, image: await cropForPdf(u, ratio, 480), ratio } : null;
  }))).filter((x): x is NonNullable<typeof x> => !!x);
  if (pick.products.length) {
    const imgs = (await Promise.all(pick.products.slice(0, 12).map(async (p) => { const u = await url(p, true); return u ? cropForPdf(u, 1, 480) : null; }))).filter((x): x is string => !!x);
    if (imgs.length) d.products.filter((p) => p.variants.length && usesClientPhoto(p, o)).forEach((p, i) => { p.image = imgs[i % imgs.length]; });
  }
  return { pdf: brochurePdf(d), name: `brochure-${slug(r.family_name)}.pdf`, photos: photos.length };
}

export async function productionPdf(f: { sessionId?: string; taskIds?: string[] }, title: string) {
  let tasks = await listTasks({ sessionId: f.sessionId });
  if (f.taskIds) tasks = tasks.filter((t) => f.taskIds!.includes(t.id));
  return productionSheetPdf({
    brand: await brand(), title,
    entries: tasks.map((t) => ({
      family: t.family_name, order: t.order_number, session: t.session_name, style: t.kind === 'manuel' ? `Tâche : ${t.title ?? ''}` : t.style_name ?? t.item_product ?? '', iris: t.iris_count ?? 0,
      orientation: t.orientation ? ORIENTATION_LABEL[t.orientation].toLowerCase() : null,
      participants: t.participant_names ?? '', refs: t.refs.map((r) => `${r.participant} : ${r.reference}`).join(', '), instructions: t.instructions ?? t.notes ?? '',
      products: t.kind === 'manuel' ? '' : t.kind === 'item' ? `${t.item_product} ${t.item_variant ?? ''} × ${t.item_qty}${taskPhotos(t) ? ` — ${taskPhotos(t)}` : ''}` : t.items.map((i) => `${i.product_name}${i.variant_name ? ' ' + i.variant_name : ''} × ${i.qty}`).join(' ; '),
      delivery: t.desired_delivery, status: TASK_STATUS[t.status], thumb: t.example_thumb,
    })),
  });
}

/** PDF of an issued invoice / credit note (always rendered from its frozen content). */
export const invoicePdfOf = (row: Pick<InvoiceRow, 'data'>) => invoicePdf(JSON.parse(row.data));
/** Issues (or reprints) the invoice of a validated order. */
export async function orderInvoicePdf(orderId: string) {
  const r = await issueInvoice(orderId);
  return { ...r, pdf: invoicePdf(r.data) };
}
