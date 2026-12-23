/**
 * Modèles d'e-mails : tous les textes envoyés depuis l'app, au même endroit (Paramètres → Modèles d'e-mails),
 * avec un aperçu rempli pour un vrai client. Chaque modèle est un réglage (settings[key]) ; vide = texte d'origine.
 * Variables entre accolades : {bonjour}, {client}… (remplacées à l'envoi par chaque fonction d'e-mail).
 */
import { getSettings, one, setSetting } from './base';
import { DEFAULT_INVOICE_MAIL, DEFAULT_NOSHOW_MAIL, DEFAULT_OFFERS_MAIL, DEFAULT_QUOTE_MAIL, DEFAULT_RECAP_MAIL, signatureOf } from '../lib/invoiceMail';
import { DEFAULT_BAT_FOLLOWUP, DEFAULT_DELIVERY_IRIS_MAIL, DEFAULT_DELIVERY_MAIL, DEFAULT_PAYMENT_FOLLOWUP, DEFAULT_QUOTE_FOLLOWUP, DEFAULT_REMINDER_MAIL, DEFAULT_REMINDER_SMS, DEFAULT_REVIEW_MAIL, fillMail } from '../lib/followUpMail';
import { DEFAULT_WEDDING_INFO_MAIL, DEFAULT_WEDDING_QUOTE_MAIL } from '../lib/weddingTexts';
import { eur } from '../lib/money';
import { fmtDate } from '../lib/format';
import { todayIso } from '../lib/ids';
import { addDays } from '../lib/compta';

/* ---------- textes d'origine des e-mails qui étaient écrits dans le code */
export const DEFAULT_LOYALTY_CARD_MAIL = `{bonjour}

Merci pour votre fidélité ! Vous avez désormais le statut {palier} ✨
Vous trouverez ci-joint votre carte de fidélité avec vos avantages.

À très bientôt,
{signature}`;
export const DEFAULT_PRIORITY_MAIL = `{bonjour}

Grâce à votre statut fidélité {palier}, vous êtes prévenu(e) en avant-première : les réservations pour « {seance} » ({date}) vous sont ouvertes dès maintenant, {jours} jours avant tout le monde.

Répondez simplement à ce message pour réserver votre créneau.

À très vite,
{signature}`;
export const DEFAULT_CLIENT_CODE_MAIL = `{bonjour}

Pour vous remercier de votre fidélité, voici un code de réduction de {remise} valable sur votre prochaine séance :

{code}

Il est valable jusqu’au {validite}.

Au plaisir de vous retrouver très bientôt !
{signature}`;
export const DEFAULT_GIFT_CARD_MAIL = `{bonjour}

Merci pour votre achat ! Vous trouverez ci-joint le bon cadeau n° {numero}{beneficiaire}, prêt à être imprimé ou transféré.
Il est valable jusqu’au {validite}.

Belle journée,
{signature}`;

export const DEFAULT_GIFT_OFFERED_MAIL = `{bonjour}

J’ai le plaisir de vous offrir ce bon cadeau{beneficiaire} ! Vous le trouverez ci-joint (n° {numero}).
Il est valable jusqu’au {validite}.

Au plaisir de vous retrouver,
{signature}`;

export const DEFAULT_BALANCE_MAIL = `{bonjour}

J’espère que vous allez bien !
{etat}
Il reste {montant} à régler sur votre commande {numero} ({seance}).
{rib}
Vous pouvez aussi régler lors de notre prochain rendez-vous, comme vous préférez. N’hésitez pas à me dire si vous avez la moindre question.

Belle journée,
{signature}`;

export interface MailTemplate {
  key: string; label: string; group: string; where: string; subject: string; def: string; vars: string[];
  /** SMS (no subject, short) */ sms?: boolean;
  /** can be replaced per universe (Catalogue → univers) */ universe?: boolean;
}

export const VAR_HELP: Record<string, string> = {
  bonjour: '« Bonjour Julie, » (ou « Bonjour, »)', prenom: 'prénom du contact', client: 'prénom + nom', seance: 'nom de la séance', numero: 'n° de commande / facture / bon',
  montant: 'montant', date: 'date', heure: 'heure', lieu: 'lieu (« à … »)', validite: 'date de validité', reglement: 'état du règlement', signature: 'votre signature',
  lien: 'lien de téléchargement', expiration: 'date de fin du lien', liste: 'liste des créations / BAT', rib: 'phrase RIB / IBAN', devis: 'n° du devis', lien_avis: 'lien d’avis Google',
  ancienne_seance: 'dernière séance du client', maries: 'prénoms des mariés', total: 'total du devis', acompte: 'acompte', brochure: 'phrase sur la brochure jointe',
  palier: 'palier de fidélité', jours: 'jours d’avance', code: 'code de réduction', remise: 'valeur de la remise', beneficiaire: '« pour … » (bénéficiaire)', etat: 'phrase selon la postproduction (ex. créations reçues)',
};

const SEANCE = 'Séances & commandes', RELANCES = 'Relances & avis', RDV = 'Rendez-vous', LIVR = 'BAT & livraison', MARIAGE = 'Mariages', FID = 'Fidélité & cadeaux';
export const MAIL_TEMPLATES: MailTemplate[] = [
  { key: 'offers_mail_body', label: 'Offres de la séance (brochure)', group: SEANCE, where: 'Séance → Inscrits → e-mail des offres', subject: 'Vos créations iris – {seance} – MF/1.2', def: DEFAULT_OFFERS_MAIL, vars: ['bonjour', 'prenom', 'client', 'seance', 'signature'], universe: true },
  { key: 'recap_mail_body', label: 'Récap de la sélection + brochure', group: SEANCE, where: 'Commande → Envoyer le récap', subject: 'Votre sélection – {seance} – MF/1.2', def: DEFAULT_RECAP_MAIL, vars: ['bonjour', 'prenom', 'client', 'numero', 'seance', 'montant', 'signature'], universe: true },
  { key: 'quote_mail_body', label: 'Envoi du devis', group: SEANCE, where: 'Commande → Devis → e-mail', subject: 'Devis – {seance} – MF/1.2', def: DEFAULT_QUOTE_MAIL, vars: ['bonjour', 'prenom', 'client', 'numero', 'seance', 'montant', 'validite', 'signature'] },
  { key: 'invoice_mail_body', label: 'Envoi de la facture', group: SEANCE, where: 'Commande → Facture → e-mail', subject: 'Facture – {seance} – MF/1.2', def: DEFAULT_INVOICE_MAIL, vars: ['bonjour', 'prenom', 'client', 'numero', 'date', 'seance', 'montant', 'reglement', 'signature'] },
  { key: 'invite_mail', label: 'Invitation des anciens clients', group: SEANCE, where: 'Séance → Inscrits → Inviter d’anciens clients', subject: '{seance} – MF/1.2', def: '', vars: ['bonjour', 'prenom', 'client', 'seance', 'date', 'lieu', 'ancienne_seance', 'signature'] },
  { key: 'quote_followup_mail', label: 'Relance d’un devis', group: RELANCES, where: 'Tableau de bord → Relances', subject: 'Votre devis {numero} — {seance}', def: DEFAULT_QUOTE_FOLLOWUP, vars: ['bonjour', 'client', 'seance', 'numero', 'montant', 'date', 'validite', 'signature'] },
  { key: 'balance_mail', label: 'Relance du solde à régler', group: RELANCES, where: 'Commandes → Relancer par e-mail', subject: 'Votre commande {numero} — {seance}', def: DEFAULT_BALANCE_MAIL, vars: ['bonjour', 'client', 'seance', 'numero', 'montant', 'etat', 'rib', 'signature'] },
  { key: 'payment_followup_mail', label: 'Rappel d’échéance', group: RELANCES, where: 'Tableau de bord → Relances', subject: 'Rappel d’échéance — {seance}', def: DEFAULT_PAYMENT_FOLLOWUP, vars: ['bonjour', 'client', 'seance', 'numero', 'montant', 'date', 'signature'] },
  { key: 'review_mail', label: 'Demande d’avis', group: RELANCES, where: 'Tableau de bord → Relances', subject: 'Votre avis compte — {seance}', def: DEFAULT_REVIEW_MAIL, vars: ['bonjour', 'client', 'seance', 'numero', 'lien_avis', 'signature'] },
  { key: 'bat_followup_mail', label: 'Relance « en attente de validation »', group: RELANCES, where: 'Postproduction → À relancer', subject: 'Validation de vos visuels — {seance}', def: DEFAULT_BAT_FOLLOWUP, vars: ['bonjour', 'client', 'seance', 'numero', 'date', 'liste', 'signature'] },
  { key: 'noshow_mail_body', label: 'Client absent au rendez-vous', group: RDV, where: 'Séance → Inscrits → absent', subject: 'Votre rendez-vous – {seance}', def: DEFAULT_NOSHOW_MAIL, vars: ['bonjour', 'prenom', 'client', 'seance', 'date', 'heure', 'signature'] },
  { key: 'appt_reminder_mail', label: 'Rappel de rendez-vous (e-mail)', group: RDV, where: 'Agenda → Rappels de demain', subject: 'Rappel : votre séance {seance} – MF/1.2', def: DEFAULT_REMINDER_MAIL, vars: ['bonjour', 'prenom', 'client', 'seance', 'date', 'heure', 'lieu', 'signature'] },
  { key: 'appt_reminder_sms', label: 'Rappel de rendez-vous (SMS)', group: RDV, where: 'Agenda → Rappels de demain (copié pour Messages)', subject: '', def: DEFAULT_REMINDER_SMS, vars: ['prenom', 'client', 'seance', 'date', 'heure', 'lieu'], sms: true },
  { key: 'proof_mail', label: 'Envoi d’un BAT', group: LIVR, where: 'Commande → BAT → envoyer', subject: 'BAT à valider — commande {numero} — {seance}', def: '', vars: ['bonjour', 'client', 'numero', 'seance', 'liste', 'rib', 'signature'] },
  { key: 'proof_quote_mail', label: 'Devis + BAT + RIB', group: LIVR, where: 'Commande → « Devis + BAT + RIB »', subject: 'Devis {devis} et BAT à valider — commande {numero}', def: '', vars: ['bonjour', 'client', 'numero', 'devis', 'seance', 'liste', 'rib', 'signature'] },
  { key: 'delivery_mail', label: 'Lien de téléchargement des photos', group: LIVR, where: 'Commande → Livraison / Postproduction → Livraisons', subject: 'Vos photos — {seance}', def: DEFAULT_DELIVERY_MAIL, vars: ['bonjour', 'client', 'seance', 'numero', 'lien', 'expiration', 'signature'] },
  { key: 'delivery_iris_mail', label: 'Fichiers HD Iris (lien de téléchargement)', group: LIVR, where: 'Commande d’une séance Iris → Livraison des fichiers → Envoyer au client', subject: 'Vos créations Iris en haute définition', def: DEFAULT_DELIVERY_IRIS_MAIL, vars: ['bonjour', 'client', 'seance', 'numero', 'lien', 'expiration', 'signature'] },
  { key: 'wedding_quote_mail', label: 'Mariage : devis + contrat', group: MARIAGE, where: 'Mariage → Envoyer devis + contrat + CGV', subject: 'Devis et contrat — mariage {maries}', def: DEFAULT_WEDDING_QUOTE_MAIL, vars: ['bonjour', 'maries', 'date', 'total', 'acompte', 'brochure', 'signature'] },
  { key: 'wedding_info_mail', label: 'Mariage : fiche de renseignements', group: MARIAGE, where: 'Mariage → Envoyer la fiche', subject: 'Fiche de renseignements — mariage {maries}', def: DEFAULT_WEDDING_INFO_MAIL, vars: ['bonjour', 'signature'] },
  { key: 'loyalty_card_mail', label: 'Carte de fidélité', group: FID, where: 'Fidélité / fiche client → Envoyer la carte', subject: 'Votre carte de fidélité {palier}', def: DEFAULT_LOYALTY_CARD_MAIL, vars: ['bonjour', 'prenom', 'client', 'palier', 'signature'] },
  { key: 'priority_mail', label: 'Réservation en priorité', group: FID, where: 'Fidélité → Réservation en priorité', subject: 'En avant-première : {seance}', def: DEFAULT_PRIORITY_MAIL, vars: ['bonjour', 'prenom', 'client', 'palier', 'seance', 'date', 'jours', 'signature'] },
  { key: 'client_code_mail', label: 'Code de réduction offert', group: FID, where: 'Compta → Classement clients → Offrir un code', subject: 'Un petit cadeau pour vous', def: DEFAULT_CLIENT_CODE_MAIL, vars: ['bonjour', 'prenom', 'client', 'code', 'remise', 'validite', 'signature'] },
  { key: 'gift_offered_mail', label: 'Bon cadeau offert', group: FID, where: 'Bons cadeaux → e-mail (bon offert)', subject: 'Un bon cadeau pour vous', def: DEFAULT_GIFT_OFFERED_MAIL, vars: ['bonjour', 'prenom', 'numero', 'beneficiaire', 'validite', 'signature'] },
  { key: 'gift_card_mail', label: 'Bon cadeau (à l’acheteur)', group: FID, where: 'Bons cadeaux → e-mail', subject: 'Votre bon cadeau {numero}', def: DEFAULT_GIFT_CARD_MAIL, vars: ['bonjour', 'prenom', 'numero', 'beneficiaire', 'validite', 'signature'] },
];

/** Defaults that live in services (they import the DB layer): loaded lazily. */
async function lateDefaults() {
  const [{ DEFAULT_PROOF_MAIL, DEFAULT_PROOF_QUOTE_MAIL }, { DEFAULT_INVITE_MAIL }] = await Promise.all([import('./proofs'), import('./invitations')]);
  return { proof_mail: DEFAULT_PROOF_MAIL, proof_quote_mail: DEFAULT_PROOF_QUOTE_MAIL, invite_mail: DEFAULT_INVITE_MAIL } as Record<string, string>;
}
export async function mailTemplates(): Promise<(MailTemplate & { text: string; custom: boolean })[]> {
  const [s, late] = await Promise.all([getSettings(), lateDefaults()]);
  return MAIL_TEMPLATES.map((t) => { const def = t.def || late[t.key] || ''; const cur = s[t.key]?.trim() ? s[t.key] : ''; return { ...t, def, text: cur || def, custom: !!cur && cur.trim() !== def.trim() }; });
}
/** Saves a template; the original text (or empty) = back to the default. */
export async function saveMailTemplate(key: string, text: string) {
  const t = MAIL_TEMPLATES.find((x) => x.key === key);
  if (!t) throw new Error('Modèle inconnu');
  const def = t.def || (await lateDefaults())[key] || '';
  await setSetting(key, text.trim() === def.trim() ? '' : text);
}
/**
 * Template text for a client: when they are addressed with « tu » and a « tu » version of the template was written
 * (Paramètres → Modèles d’e-mails → Tu), that version; else the usual text (converted to « tu » when the e-mail is composed).
 */
export async function textFor(key: string, vous: string, ref: { familyId?: string | null; orderId?: string | null; weddingId?: string | null }): Promise<string> {
  const { tutoieOf } = await import('./families');
  if (!(await tutoieOf(ref))) return vous;
  return (await getSettings())[`${key}__tu`]?.trim() || vous;
}
/** « tu » version of a template: the one written by hand, else the automatic conversion. */
export async function tuText(key: string): Promise<{ text: string; custom: boolean }> {
  const s = await getSettings();
  if (s[`${key}__tu`]?.trim()) return { text: s[`${key}__tu`], custom: true };
  const { toTu } = await import('../lib/tutoiement');
  return { text: toTu(await templateText(key)), custom: false };
}
/** Saves the « tu » version of a template (empty, or identical to the automatic conversion = automatic). */
export async function saveTuText(key: string, text: string) {
  const { toTu } = await import('../lib/tutoiement');
  await setSetting(`${key}__tu`, !text.trim() || text.trim() === toTu(await templateText(key)).trim() ? '' : text);
}
/** Text to use when sending (setting, else default). */
export async function templateText(key: string): Promise<string> {
  const t = (await mailTemplates()).find((x) => x.key === key);
  return t?.text ?? '';
}

/** Values of every variable for a real client (latest order / session), for the preview. */
export async function previewVars(familyId: string | null): Promise<Record<string, string>> {
  const s = await getSettings();
  const seller = { legalName: s.legal_name, tradeName: s.trade_name || 'MF/1.2', phone: s.phone, website: s.website };
  const f = familyId ? await one<{ name: string; first: string | null }>('SELECT name, contact_first_name first FROM families WHERE id=?', [familyId]) : null;
  const o = familyId ? await one<{ id: string; number: string; total: number; session: string; date: string | null; location: string | null; time: string | null; paid: number }>(
    `SELECT o.id, o.number, o.total_cents total, s.name session, s.date, s.location, (SELECT r.appt_time FROM session_registrations r WHERE r.id=o.registration_id) time,
       COALESCE((SELECT sum(amount_cents) FROM payments p WHERE p.order_id=o.id),0) paid
     FROM orders o JOIN sessions s ON s.id=o.session_id WHERE o.family_id=? ORDER BY o.created_at DESC LIMIT 1`, [familyId]) : null;
  const items = o ? await one<{ l: string | null }>(
    "SELECT group_concat('• ' || product_name || COALESCE(' ' || variant_name, ''), char(10)) l FROM order_items WHERE order_id=?", [o.id]) : null;
  const first = f?.first?.trim() ?? 'Julie';
  const client = f ? [f.first, f.name].filter(Boolean).join(' ') : 'Julie Durand';
  const date = o?.date ? fmtDate(o.date) : fmtDate(addDays(todayIso(), 10));
  let palier = 'Argent';
  if (familyId) { try { palier = (await (await import('./loyalty')).loyaltyOf(familyId)).tier?.name ?? 'Argent'; } catch { /* preview only */ } }
  return {
    bonjour: `Bonjour ${first},`, prenom: first, client, seance: o?.session ?? 'Noël 2026', numero: o?.number ?? '2026-0042', montant: eur(o?.total ?? 18900),
    date, heure: o?.time ? o.time.replace(':', 'h') : '14h30', lieu: o?.location ? ` à ${o.location}` : ' au studio', validite: fmtDate(addDays(todayIso(), 30)),
    reglement: o && o.paid >= o.total ? 'Elle est intégralement réglée, merci !' : 'Reste à régler : ' + eur(Math.max(0, (o?.total ?? 18900) - (o?.paid ?? 0))) + '.',
    signature: signatureOf(seller), lien: 'https://transfernow.net/…', expiration: fmtDate(addDays(todayIso(), 30)),
    liste: items?.l || '• Fusion 4 iris\n• Acrylique 40 × 40 cm', rib: 'Vous trouverez également mon RIB en pièce jointe si vous souhaitez régler par virement.',
    devis: 'D2026-0012', lien_avis: s.google_review_link || 'https://g.page/r/…', ancienne_seance: o?.session ?? 'Noël 2025',
    maries: 'Léa & Hugo', total: eur(250000), acompte: eur(75000), brochure: 'Vous trouverez aussi ma brochure en pièce jointe.',
    etat: 'Bonne nouvelle : vos créations sont arrivées à l’atelier et n’attendent plus que vous !',
    palier, jours: '7', code: 'FIDELE-42', remise: '10 %', beneficiaire: ' pour Léa',
  };
}
export const fillPreview = (text: string, vars: Record<string, string>) => fillMail(text, vars);

/** Fills a template; the lines using a variable that is empty here (e.g. no validity date) are removed. */
export function fillTemplate(text: string, vars: Record<string, string>): string {
  const empty = Object.keys(vars).filter((k) => !vars[k]);
  return fillMail(text.split('\n').filter((l) => !empty.some((k) => l.includes(`{${k}}`) && k !== 'beneficiaire' && k !== 'lieu' && k !== 'heure')).join('\n'), vars);
}
/** Ready-to-send text of a template for these values. */
export const renderTemplate = async (key: string, vars: Record<string, string>, ref?: { familyId?: string | null; orderId?: string | null }) =>
  fillTemplate(ref ? await textFor(key, await templateText(key), ref) : await templateText(key), vars);
