import { auditStmt, batch, insertStmt, nowIso, sel, uid, updateStmt } from './base';
import { parseSlots, photosText } from '../lib/photos';
import { variantCosts } from './suppliers';
import type { Stmt } from '../lib/db/types';

export type TaskStatus = 'a_realiser' | 'en_cours' | 'montage_termine' | 'attente_validation' | 'fichier_pret' | 'impression_a_commander' | 'commande_fournisseur' | 'recu' | 'livre';
export const TASK_STATUS: Record<TaskStatus, string> = {
  a_realiser: 'À réaliser', en_cours: 'En cours', montage_termine: 'Montage terminé', attente_validation: 'En attente validation client', fichier_pret: 'Fichier numérique prêt',
  impression_a_commander: 'Impression à commander', commande_fournisseur: 'Commandé fournisseur', recu: 'Reçu', livre: 'Livré',
};
export const DIGITAL_FLOW: TaskStatus[] = ['a_realiser', 'en_cours', 'montage_termine', 'attente_validation', 'fichier_pret', 'livre'];
export const FULL_FLOW: TaskStatus[] = Object.keys(TASK_STATUS) as TaskStatus[];
export const flowFor = (hasPrint: boolean) => (hasPrint ? FULL_FLOW : DIGITAL_FLOW);

export interface TaskItem { id: string; product_name: string; variant_name: string | null; category: string; qty: number; variant_id: string | null; supplier_name?: string }
export interface Task {
  id: string; kind: 'composition' | 'item' | 'manuel'; title?: string | null; status: TaskStatus; notes: string | null; updated_at: string; priority: number; rank: number | null; deleted_at: string | null;
  order_id: string; order_number: string; internal_notes: string | null; session_id: string; session_name: string; family_id: string; family_name: string; desired_delivery: string | null;
  composition_id: string | null; style_id: string | null; style_name: string | null; iris_count: number | null; participant_ids: string | null; participant_names: string | null; instructions: string | null; orientation: import('../lib/formatsGuide').Orientation | null;
  order_item_id: string | null; item_product: string | null; item_variant: string | null; item_qty: number | null; item_category: string | null; item_photos: string | null; item_ppu: number | null; item_slots: string | null; item_orientation: string | null;
  example_thumb: string | null;
  /** thumbnail of the reference image chosen for the montage (else null) */ ref_thumb?: string | null; is_reference?: boolean;
  items: TaskItem[]; refs: { participant: string; reference: string; file_path: string | null }[]; hasPrint: boolean;
}

export async function listTasks(f: { sessionId?: string; status?: string; deleted?: boolean } = {}): Promise<Task[]> {
  const w = ["o.status='validee'", f.deleted ? 't.deleted_at IS NOT NULL' : 't.deleted_at IS NULL'], p: string[] = [];
  if (f.sessionId) { w.push('o.session_id=?'); p.push(f.sessionId); }
  if (f.status) { w.push('t.status=?'); p.push(f.status); }
  const tasks = await sel<Task>(
    `SELECT t.*, o.number order_number, o.internal_notes, o.session_id, s.name session_name, o.family_id, fa.name family_name, o.desired_delivery,
       c.style_id, c.style_name, c.iris_count, c.participant_ids, c.participant_names, c.instructions, c.orientation,
       i.product_name item_product, i.variant_name item_variant, i.qty item_qty, i.category item_category, i.photos item_photos, i.orientation item_orientation,
       (SELECT photos_per_unit FROM products pr WHERE pr.id=i.product_id) item_ppu, (SELECT photo_slots FROM products pr WHERE pr.id=i.product_id) item_slots, NULL example_thumb,
       (SELECT m.thumb FROM media m WHERE m.id=c.ref_media_id) ref_thumb
     FROM production_tasks t JOIN orders o ON o.id=t.order_id JOIN sessions s ON s.id=o.session_id JOIN families fa ON fa.id=o.family_id
     LEFT JOIN order_compositions c ON c.id=t.composition_id LEFT JOIN order_items i ON i.id=t.order_item_id
     WHERE ${w.join(' AND ')} ORDER BY s.date DESC, fa.name COLLATE NOCASE, o.number`, p);
  if (!tasks.length) return tasks;
  const orderIds = [...new Set(tasks.map((t) => t.order_id))];
  const ph = orderIds.map(() => '?').join(',');
  const [items, refs] = await Promise.all([
    sel<TaskItem & { composition_id: string | null }>(`SELECT id, composition_id, product_name, variant_name, category, qty, variant_id FROM order_items WHERE order_id IN (${ph}) ORDER BY sort`, orderIds),
    sel<{ participant_id: string; first_name: string; reference: string; file_path: string | null; family_id: string }>(
      `SELECT fr.participant_id, p.first_name, fr.reference, fr.file_path, p.family_id FROM file_references fr JOIN participants p ON p.id=fr.participant_id
       WHERE p.family_id IN (SELECT family_id FROM orders WHERE id IN (${ph})) ORDER BY fr.reference`, orderIds),
  ]);
  // Example image of the style, preferring one made for the same number of iris (computed here: portable across SQLite versions).
  const styleIds = [...new Set(tasks.map((t) => t.style_id).filter((x): x is string => !!x))];
  const examples = styleIds.length
    ? await sel<{ style_id: string; iris_count: number | null; thumb: string }>(
      `SELECT e.style_id, e.iris_count, m.thumb FROM composition_examples e JOIN media m ON m.id=e.media_id WHERE e.style_id IN (${styleIds.map(() => '?').join(',')}) ORDER BY e.sort`, styleIds)
    : [];
  for (const t of tasks) {
    const ex = examples.filter((e) => e.style_id === t.style_id);
    // the reference image chosen with the client wins over the style's example
    t.example_thumb = t.ref_thumb ?? (ex.find((e) => e.iris_count === t.iris_count) ?? ex[0])?.thumb ?? null;
    t.is_reference = !!t.ref_thumb;
    t.items = t.composition_id ? items.filter((i) => i.composition_id === t.composition_id) : [];
    const pids: string[] = t.participant_ids ? JSON.parse(t.participant_ids) : [];
    t.refs = refs.filter((r) => pids.includes(r.participant_id)).map((r) => ({ participant: r.first_name, reference: r.reference, file_path: r.file_path }));
    t.hasPrint = t.kind === 'manuel' ? true : t.kind === 'item' ? t.item_category === 'impression' : t.items.some((i) => i.category === 'impression');
  }
  return tasks;
}

export async function setTaskStatus(ids: string[], status: TaskStatus) {
  const now = nowIso();
  await batch(ids.flatMap((id) => [updateStmt('production_tasks', id, { status, updated_at: now }), auditStmt('task', id, 'status', { status })]));
}
/* ---------- order of treatment */
export const PRIORITY_LABEL = ['Normale', 'Prioritaire', 'Urgent'] as const;
export type TaskSort = 'manuel' | 'urgence' | 'livraison';
export const TASK_SORT_LABEL: Record<TaskSort, string> = { manuel: 'Mon ordre', urgence: 'Urgence', livraison: 'Date de livraison' };
const nullsLast = (a: string | number | null | undefined, b: string | number | null | undefined) => (a == null ? (b == null ? 0 : 1) : b == null ? -1 : a < b ? -1 : a > b ? 1 : 0);
/** Stable sort: « Mon ordre » = rang choisi puis urgence ; « Urgence » = urgent d’abord puis livraison la plus proche ; « Livraison » = date souhaitée. */
export function sortTasks<T extends Pick<Task, 'priority' | 'rank' | 'desired_delivery'>>(tasks: T[], mode: TaskSort): T[] {
  const cmp = (a: T, b: T) => {
    const prio = (b.priority ?? 0) - (a.priority ?? 0), rank = nullsLast(a.rank, b.rank), due = nullsLast(a.desired_delivery, b.desired_delivery);
    if (mode === 'manuel') return rank || prio || due;
    if (mode === 'urgence') return prio || due || rank;
    return due || prio || rank;
  };
  return tasks.map((t, i) => [t, i] as const).sort(([a, i], [b, j]) => cmp(a, b) || i - j).map(([t]) => t);
}
export const setTaskPriority = (ids: string[], priority: number) => batch(ids.map((id) => updateStmt('production_tasks', id, { priority: Math.max(0, Math.min(2, priority)) })));
/** Saves the order of treatment: the given tasks get ranks 1..n in this order. */
export const setTaskOrder = (ids: string[]) => batch(ids.map((id, i) => updateStmt('production_tasks', id, { rank: i + 1 })));

/** Removes tasks from the follow-up (kept in base, not re-created when the order is corrected; can be restored). */
export const deleteTasks = (ids: string[]) => { const now = nowIso(); return batch(ids.flatMap((id) => [updateStmt('production_tasks', id, { deleted_at: now }), auditStmt('task', id, 'suppression', {})])); };
export const restoreTasks = (ids: string[]) => batch(ids.flatMap((id) => [updateStmt('production_tasks', id, { deleted_at: null }), auditStmt('task', id, 'restauration', {})]));

export const setTaskNotes = (id: string, notes: string) => batch([updateStmt('production_tasks', id, { notes, updated_at: nowIso() })]);

/* ---------- prints to order from suppliers */
export interface PrintLine {
  order_item_id: string; order_id: string; order_number: string; session_id: string; session_name: string; family_name: string;
  product_name: string; variant_name: string | null; variant_id: string | null; qty: number; style_name: string | null; composition_id: string | null;
  supplier_id: string; supplier_name: string; unit_cost: number | null; supplier_order_id: string | null; supplier_order_status: string | null;
}
export async function listPrintLines(sessionId?: string): Promise<PrintLine[]> {
  const rows = await sel<Omit<PrintLine, 'supplier_id' | 'supplier_name' | 'unit_cost'>>(
    `SELECT i.id order_item_id, o.id order_id, o.number order_number, o.session_id, s.name session_name, fa.name family_name,
       i.product_name, i.variant_name, i.variant_id, i.qty, c.style_name, i.composition_id,
       so.id supplier_order_id, so.status supplier_order_status, i.category
     FROM order_items i JOIN orders o ON o.id=i.order_id JOIN sessions s ON s.id=o.session_id JOIN families fa ON fa.id=o.family_id
     LEFT JOIN order_compositions c ON c.id=i.composition_id
     LEFT JOIN supplier_order_items soi ON soi.order_item_id=i.id LEFT JOIN supplier_orders so ON so.id=soi.supplier_order_id AND so.status<>'annulee'
     WHERE o.status='validee' AND i.category IN ('impression','option') ${sessionId ? 'AND o.session_id=?' : ''}
     ORDER BY s.date DESC, i.product_name, i.variant_name`, sessionId ? [sessionId] : []);
  const costs = await variantCosts();
  // Options (e.g. frames) are listed only when a supplier provides them.
  return rows.filter((r) => (r as { category?: string }).category === 'impression' || (r.variant_id && costs.has(r.variant_id))).map((r) => {
    const c = r.variant_id ? costs.get(r.variant_id) : undefined;
    return { ...r, supplier_id: c?.supplierId ?? '', supplier_name: c?.supplierName || 'Fournisseur non défini', unit_cost: c?.cost ?? null };
  });
}

export async function createSupplierOrder(supplierId: string, lines: PrintLine[], sessionId: string | null) {
  if (!supplierId) throw new Error('Choisissez un fournisseur.');
  if (!lines.length) throw new Error('Aucune ligne sélectionnée.');
  const id = uid(), now = nowIso();
  const est = lines.reduce((s, l) => s + (l.unit_cost ?? 0) * l.qty, 0);
  const stmts: Stmt[] = [insertStmt('supplier_orders', { id, supplier_id: supplierId, session_id: sessionId, status: 'brouillon', estimated_cost_cents: est, created_at: now })];
  for (const l of lines) stmts.push(insertStmt('supplier_order_items', { id: uid(), supplier_order_id: id, order_item_id: l.order_item_id, qty: l.qty, est_cost_cents: (l.unit_cost ?? 0) * l.qty }));
  stmts.push(auditStmt('supplier_order', id, 'create', { lines: lines.length, est }));
  await batch(stmts);
  return id;
}

export interface SupplierOrder { id: string; supplier_id: string; supplier_name: string; session_id: string | null; session_name: string | null; reference: string | null; status: 'brouillon' | 'commandee' | 'recue' | 'annulee'; estimated_cost_cents: number; actual_cost_cents: number | null; shipping_cents: number; ordered_at: string | null; received_at: string | null; notes: string | null; created_at: string; lines: number }
export const SUPPLIER_ORDER_STATUS = { brouillon: 'À commander', commandee: 'Commandée', recue: 'Reçue', annulee: 'Annulée' } as const;

export const listSupplierOrders = (sessionId?: string) =>
  sel<SupplierOrder>(`SELECT so.*, su.name supplier_name, s.name session_name, (SELECT count(*) FROM supplier_order_items x WHERE x.supplier_order_id=so.id) lines
    FROM supplier_orders so JOIN suppliers su ON su.id=so.supplier_id LEFT JOIN sessions s ON s.id=so.session_id
    ${sessionId ? 'WHERE so.session_id=?' : ''} ORDER BY so.created_at DESC`, sessionId ? [sessionId] : []);

export const supplierOrderLines = (id: string) =>
  sel<{ id: string; qty: number; est_cost_cents: number; product_name: string; variant_name: string | null; family_name: string; order_number: string; style_name: string | null }>(
    `SELECT soi.id, soi.qty, soi.est_cost_cents, i.product_name, i.variant_name, fa.name family_name, o.number order_number, c.style_name
     FROM supplier_order_items soi JOIN order_items i ON i.id=soi.order_item_id JOIN orders o ON o.id=i.order_id JOIN families fa ON fa.id=o.family_id
     LEFT JOIN order_compositions c ON c.id=i.composition_id WHERE soi.supplier_order_id=? ORDER BY i.product_name, i.variant_name`, [id]);

/** Updates a supplier order and propagates the status to linked production tasks. */
export async function updateSupplierOrder(id: string, d: Partial<Pick<SupplierOrder, 'status' | 'reference' | 'actual_cost_cents' | 'shipping_cents' | 'ordered_at' | 'received_at' | 'notes'>>) {
  const stmts: Stmt[] = [updateStmt('supplier_orders', id, d), auditStmt('supplier_order', id, 'update', d)];
  const taskStatus = d.status === 'commandee' ? 'commande_fournisseur' : d.status === 'recue' ? 'recu' : null;
  if (taskStatus) {
    const sub = `SELECT i.composition_id FROM supplier_order_items soi JOIN order_items i ON i.id=soi.order_item_id WHERE soi.supplier_order_id=?`;
    const subItem = `SELECT soi.order_item_id FROM supplier_order_items soi WHERE soi.supplier_order_id=?`;
    stmts.push({ sql: `UPDATE production_tasks SET status=?, updated_at=? WHERE status<>'livre' AND (composition_id IN (${sub}) OR order_item_id IN (${subItem}))`, params: [taskStatus, nowIso(), id, id] });
  }
  await batch(stmts);
}

/** « photos 002, 015 · 3 à choisir » for an item task (production sheet, board). */
export const taskPhotos = (t: Pick<Task, 'item_qty' | 'item_photos' | 'item_ppu' | 'item_orientation'> & { item_slots?: string | null }) =>
  photosText({ qty: t.item_qty ?? 0, photosPerUnit: t.item_ppu, photoSlots: parseSlots(t.item_slots), photos: t.item_photos ? JSON.parse(t.item_photos) : null, printOrientation: t.item_orientation });

/**
 * Families to remind: one row per order with tasks « en attente validation client » (BAT / montage sent),
 * with every contact detail stored in the app — for an e-mail, SMS or phone reminder.
 */
export async function awaitingValidationRows(sessionId?: string | null, today = nowIso().slice(0, 10)) {
  const rows = await sel<{
    order_id: string; order_number: string; total_cents: number; paid: number; session: string; session_date: string | null;
    family_id: string; family: string; first: string | null; phone: string | null; email: string | null; family_notes: string | null;
    appt_date: string | null; appt_time: string | null; ext_ref: string | null; tasks: string; since: string | null; bat_sent: string | null; participants: string | null;
  }>(
    `SELECT o.id order_id, o.number order_number, o.total_cents, COALESCE((SELECT sum(amount_cents) FROM payments p WHERE p.order_id=o.id),0) paid,
       s.name session, s.date session_date, f.id family_id, f.name family, f.contact_first_name first, f.phone, f.email, f.notes family_notes,
       r.appt_date, r.appt_time, r.external_ref ext_ref,
       group_concat(COALESCE(c.style_name, i.product_name || COALESCE(' ' || i.variant_name, '')), ' ; ') tasks,
       min(substr(t.updated_at,1,10)) since,
       (SELECT max(substr(pr.sent_at,1,10)) FROM proofs pr WHERE pr.order_id=o.id AND pr.sent_at IS NOT NULL) bat_sent,
       (SELECT group_concat(first_name, ', ') FROM (SELECT first_name FROM participants pa WHERE pa.family_id=f.id ORDER BY sort)) participants
     FROM production_tasks t JOIN orders o ON o.id=t.order_id JOIN sessions s ON s.id=o.session_id JOIN families f ON f.id=o.family_id
     LEFT JOIN session_registrations r ON r.session_id=o.session_id AND r.family_id=o.family_id
     LEFT JOIN order_compositions c ON c.id=t.composition_id LEFT JOIN order_items i ON i.id=t.order_item_id
     WHERE t.status='attente_validation' AND t.deleted_at IS NULL AND o.status='validee' ${sessionId ? 'AND o.session_id=?' : ''}
     GROUP BY o.id ORDER BY COALESCE(bat_sent, since), f.name COLLATE NOCASE`, sessionId ? [sessionId] : []);
  const days = (d: string | null) => (d ? Math.max(0, Math.round((Date.parse(today) - Date.parse(d)) / 86400e3)) : null);
  return rows.map((r) => ({ ...r, waiting_days: days(r.bat_sent ?? r.since) }));
}
export const AWAITING_CSV_HEADERS = ['Famille', 'Prénom', 'Téléphone', 'E-mail', 'Séance', 'Date de séance', 'RDV', 'Réf. inscription', 'Participants', 'Commande', 'En attente de validation', 'BAT envoyé le', 'Jours d’attente', 'Montant commande', 'Reste à payer', 'Notes client'] as const;
export const awaitingCsvRow = (r: Awaited<ReturnType<typeof awaitingValidationRows>>[number], fmt: (iso: string | null) => string, eur: (c: number) => string) => [
  r.family, r.first ?? '', r.phone ?? '', r.email ?? '', r.session, fmt(r.session_date), [fmt(r.appt_date), r.appt_time ?? ''].filter(Boolean).join(' '), r.ext_ref ?? '', r.participants ?? '',
  r.order_number, r.tasks, fmt(r.bat_sent), r.waiting_days ?? '', eur(r.total_cents), eur(Math.max(0, r.total_cents - r.paid)), r.family_notes ?? '',
];

/* ---------- reception checklist (articles reçus du fournisseur, classés par client) */
export interface ReceptionLine { article: string; qty: number; detail: string }
export interface ReceptionGroup { family: string; orders: string; sessions: string; contact: string; lines: ReceptionLine[] }
export interface ReceptionContact { first: string | null; phone: string | null; email: string | null }
/** 06 26 03 36 11 (numéros français), sinon tel quel. */
export const fmtPhone = (p: string) => { const n = p.replace(/[\s.\-]/g, ''); const m = /^(?:\+33|0)([1-9]\d{8})$/.exec(n); return m ? `0${m[1]}`.replace(/(\d{2})(?=\d)/g, '$1 ') : p; };
/** Groups the physical articles (tirages, options) of the given tasks by client, for checking a supplier delivery. */
export function receptionGroups(tasks: Task[], contacts = new Map<string, ReceptionContact>()): ReceptionGroup[] {
  const m = new Map<string, { id: string; family: string; orders: Set<string>; sessions: Set<string>; lines: ReceptionLine[] }>();
  for (const t of tasks) {
    const g = m.get(t.family_id) ?? { id: t.family_id, family: t.family_name, orders: new Set<string>(), sessions: new Set<string>(), lines: [] };
    m.set(t.family_id, g);
    const name = (p: string | null, v: string | null) => [p, v].filter(Boolean).join(' ');
    if (t.kind === 'manuel') continue;
    if (t.kind === 'item') {
      if (t.item_category !== 'impression' && t.item_category !== 'option') continue;
      g.lines.push({ article: name(t.item_product, t.item_variant), qty: t.item_qty ?? 1, detail: [TASK_STATUS[t.status], taskPhotos(t), t.notes].filter(Boolean).join(' — ') });
    } else {
      const crea = [TASK_STATUS[t.status] && `${TASK_STATUS[t.status]} —`, t.style_name, t.iris_count ? `${t.iris_count} iris` : null, t.participant_names].filter(Boolean).join(' · ').replace('— ·', '—');
      for (const i of t.items) if (i.category === 'impression' || i.category === 'option') g.lines.push({ article: name(i.product_name, i.variant_name), qty: i.qty, detail: crea });
    }
    g.orders.add(t.order_number); g.sessions.add(t.session_name);
  }
  return [...m.values()].filter((g) => g.lines.length)
    .map((g) => { const c = contacts.get(g.id); return { family: g.family, orders: [...g.orders].join(', '), sessions: [...g.sessions].join(', '),
      contact: c ? [c.first, c.phone && fmtPhone(c.phone), c.email].filter(Boolean).join('   ·   ') : '', lines: g.lines }; })
    .sort((a, b) => a.family.localeCompare(b.family, 'fr', { sensitivity: 'base' }));
}

/** Liste de réception avec les coordonnées des clients (prénom, téléphone, e-mail) pour les prévenir. */
export async function receptionList(tasks: Task[]) {
  const ids = [...new Set(tasks.map((t) => t.family_id))];
  const rows = ids.length ? await sel<ReceptionContact & { id: string }>(`SELECT id, contact_first_name first, phone, email FROM families WHERE id IN (${ids.map(() => '?').join(',')})`, ids) : [];
  return receptionGroups(tasks, new Map(rows.map((r) => [r.id, r])));
}

/* ---------- étape de postproduction d’une commande entière (depuis Commandes) */
/** Étape la moins avancée des tâches de la commande (null si aucune tâche). */
export function orderStep(statuses: string | null | undefined): TaskStatus | null {
  const s = (statuses ?? '').split(',');
  return FULL_FLOW.find((k) => s.includes(k)) ?? null;
}
/** Passe toutes les tâches de la commande à cette étape. Les créations sans impression ne prennent pas les étapes
 *  propres aux tirages (impression à commander, commandé fournisseur, reçu) : elles restent où elles sont. */
export async function setOrderStep(orderId: string, status: TaskStatus) {
  const rows = await sel<{ id: string; print: number }>(
    `SELECT t.id, CASE WHEN t.kind='manuel' THEN 1 WHEN t.kind='item' THEN (SELECT i.category='impression' FROM order_items i WHERE i.id=t.order_item_id)
       ELSE EXISTS (SELECT 1 FROM order_items i WHERE i.composition_id=t.composition_id AND i.category='impression') END print
     FROM production_tasks t WHERE t.order_id=? AND t.deleted_at IS NULL`, [orderId]);
  const ids = rows.filter((r) => r.print || DIGITAL_FLOW.includes(status)).map((r) => r.id);
  if (!ids.length) throw new Error('Aucune tâche concernée par cette étape (commande sans tirage).');
  await setTaskStatus(ids, status);
  return ids.length;
}

/* ---------- tâche ajoutée à la main (refaire un montage, retoucher une photo…) */
/** Libellé court d’une tâche : création, article ou titre de la tâche manuelle. */
export const taskLabel = (t: Pick<Task, 'kind' | 'title' | 'style_name' | 'item_product'>) => (t.kind === 'manuel' ? t.title ?? 'Tâche' : t.kind === 'composition' ? t.style_name ?? '' : t.item_product ?? '');
/** Commandes validées proposées pour une tâche manuelle (les plus récentes d’abord). */
export const ordersForTask = (sessionId?: string) => sel<{ id: string; number: string; family: string; first: string | null; session: string }>(
  `SELECT o.id, o.number, f.name family, f.contact_first_name first, s.name session FROM orders o JOIN families f ON f.id=o.family_id JOIN sessions s ON s.id=o.session_id
   WHERE o.status='validee' ${sessionId ? 'AND o.session_id=?' : ''} ORDER BY COALESCE(o.validated_at, o.created_at) DESC`, sessionId ? [sessionId] : []);
export async function createManualTask(t: { orderId: string; title: string; status?: TaskStatus; priority?: number; notes?: string | null }) {
  const title = t.title.trim();
  if (!t.orderId) throw new Error('Choisissez la commande concernée.');
  if (!title) throw new Error('Indiquez ce qu’il faut faire.');
  const id = uid();
  await batch([insertStmt('production_tasks', { id, order_id: t.orderId, kind: 'manuel', title, status: t.status ?? 'a_realiser', priority: Math.max(0, Math.min(2, t.priority ?? 0)), notes: t.notes?.trim() || null, updated_at: nowIso() }),
    auditStmt('task', id, 'creation_manuelle', { orderId: t.orderId, title })]);
  return id;
}
export async function renameTask(id: string, title: string) {
  if (!title.trim()) throw new Error('Titre vide.');
  await batch([updateStmt('production_tasks', id, { title: title.trim(), updated_at: nowIso() })]);
}
