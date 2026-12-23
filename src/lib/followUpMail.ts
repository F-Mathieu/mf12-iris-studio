/** Relances et demande d'avis : textes par défaut (modifiables dans Paramètres → Relances & avis). */

export const FOLLOWUP_VARS = '{bonjour} {client} {seance} {numero} {montant} {date} {validite} {lien_avis} {signature}';

export const DEFAULT_QUOTE_FOLLOWUP = `{bonjour}

Je me permets de revenir vers vous au sujet du devis {numero} ({montant}) envoyé le {date} pour « {seance} ».

Avez-vous eu le temps d’y réfléchir ? Je reste à votre disposition pour en parler ou l’adapter à vos envies. Il est valable jusqu’au {validite}.

{signature}`;

export const DEFAULT_PAYMENT_FOLLOWUP = `{bonjour}

Petit rappel amical : l’échéance de {montant} prévue le {date} pour « {seance} » (commande {numero}) n’apparaît pas encore comme réglée.

Si le règlement a déjà été effectué, merci de ne pas tenir compte de ce message. N’hésitez pas à me contacter pour toute question.

{signature}`;

export const DEFAULT_REVIEW_MAIL = `{bonjour}

J’espère que vous êtes heureux de vos images de « {seance} » ! Votre avis m’est précieux pour progresser. Si vous avez deux minutes, vous pouvez simplement répondre à ce message :

1. Sur 5, êtes-vous satisfait(e) de l’ensemble de la prestation ?
2. Qu’avez-vous le plus apprécié ?
3. Que pourrais-je améliorer ?

Et si vous le souhaitez, un avis sur Google m’aiderait beaucoup à me faire connaître :
{lien_avis}

Merci encore pour votre confiance,

{signature}`;

export const DEFAULT_BAT_FOLLOWUP = `{bonjour}

Je reviens vers vous au sujet de votre commande {numero} (« {seance} ») : je vous ai envoyé le {date} les visuels à valider ({liste}).

Dès que vous me donnez votre accord (ou vos éventuelles modifications), je lance la finalisation et l’impression.

Belle journée,
{signature}`;

/** Replaces {variables}; removes the review-link line when no link is configured. */
export function fillMail(template: string, vars: Record<string, string>): string {
  return template
    .split('\n').filter((l) => !(l.includes('{lien_avis}') && !vars.lien_avis)).join('\n')
    .replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m))
    .replace(/\n{3,}/g, '\n\n').trim();
}

/** Rappel de rendez-vous (la veille) : e-mail et SMS. Variables : {bonjour} {prenom} {client} {seance} {date} {heure} {lieu} {signature}. */
export const REMINDER_VARS = '{bonjour} {prenom} {client} {seance} {date} {heure} {lieu} {signature}';
export const DEFAULT_REMINDER_MAIL = `{bonjour}

Petit rappel : je vous attends {date} à {heure} pour votre séance « {seance} »{lieu}.

En cas d’empêchement, merci de me prévenir dès que possible : cela permet de proposer le créneau à une autre famille.

À très vite,
{signature}`;
export const DEFAULT_REMINDER_SMS = `Bonjour {prenom}, petit rappel : séance « {seance} » {date} à {heure}{lieu}. En cas d’empêchement, merci de me prévenir. À très vite ! MF/1.2`;

/** Envoi / renvoi du lien de téléchargement. Variables : {bonjour} {client} {seance} {numero} {lien} {expiration} {signature} (ligne {expiration} retirée si la durée n’est pas saisie). */
export const DELIVERY_VARS = '{bonjour} {client} {seance} {numero} {lien} {expiration} {signature}';
/** Livraison des fichiers HD d’une séance de l’univers Iris (texte de l’utilisateur). */
export const DEFAULT_DELIVERY_IRIS_MAIL = `{bonjour}

Comme convenu, voici le lien pour télécharger vos créations Iris en haute définition, sans filigrane :

{lien}

Je vous remercie encore pour votre confiance.

Si vous souhaitez découvrir mes autres prestations ou suivre mon actualité, vous pouvez me retrouver sur Facebook et Instagram (MF/1.2), ainsi que sur mon site internet : https://mf1-2.fr

Si vous avez apprécié votre séance, n’hésitez pas à partager votre expérience en laissant un avis sur Google. Cela me fait toujours plaisir et contribue à faire connaître mon travail. 😊

⭐ https://g.page/r/CTnLU0faNma0EAE/review

Je vous souhaite de très belles fêtes de fin d’année ! 😊

Mathieu
MF/1.2 – Photographe & Vidéaste
06 25 22 20 43`;

export const DEFAULT_DELIVERY_MAIL = `{bonjour}

Vos photos de la séance « {seance} » (commande {numero}) sont prêtes ! Vous pouvez les télécharger ici :
{lien}

Le lien est valable jusqu’au {expiration} : pensez à enregistrer vos fichiers d’ici là (et à en garder une copie).

Belle journée,
{signature}`;
