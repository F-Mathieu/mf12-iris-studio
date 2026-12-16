/**
 * Vouvoiement → tutoiement of the client texts (e-mails, SMS, devis): « vous / votre / vos » and the verbs that go with them.
 * Rule-based (the app's own texts are covered by tests); a template can also be written by hand in its « tu » version.
 */

/** feminine nouns after « votre » (→ « ta »); the others, and every word starting with a vowel, take « ton » */
const FEM = new Set(('commande séance venue sélection fidélité carte confirmation validation confiance disposition prochaine famille photo création ' +
  'facture réservation date visite demande réponse formule prestation galerie boule impression livraison part place journée soirée fille maman mère ' +
  'sœur soeur grand-mère tante cliente participation présence décision signature remise réduction carte-cadeau première dernière nouvelle petite belle ' +
  'collection fusion composition commande-cadeau inscription question attente échéance facturation relation sortie séance-photo valeur').split(/\s+/));

/** verbs in the « vous » form → « tu » form (present, future, imperfect, irregulars) */
const IRREG: Record<string, string> = {
  avez: 'as', êtes: 'es', allez: 'vas', pouvez: 'peux', voulez: 'veux', faites: 'fais', dites: 'dis', venez: 'viens', prenez: 'prends', devez: 'dois',
  savez: 'sais', voyez: 'vois', recevez: 'reçois', tenez: 'tiens', mettez: 'mets', lisez: 'lis', écrivez: 'écris', choisissez: 'choisis', finissez: 'finis',
  répondez: 'réponds', attendez: 'attends', entendez: 'entends', rendez: 'rends', vendez: 'vends', descendez: 'descends', perdez: 'perds', sortez: 'sors',
  partez: 'pars', dormez: 'dors', servez: 'sers', connaissez: 'connais', paraissez: 'parais', souvenez: 'souviens', revenez: 'reviens', devenez: 'deviens',
  obtenez: 'obtiens', conviennent: 'conviennent', préférez: 'préfères', espérez: 'espères', réglez: 'règles', complétez: 'complètes', achetez: 'achètes',
  appelez: 'appelles', jetez: 'jettes', répétez: 'répètes', célébrez: 'célèbres', protégez: 'protèges', considérez: 'considères', récupérez: 'récupères',
};
/** imperatives without « vous » (N’hésitez pas, Dites-moi…) */
const IMPER: Record<string, string> = {
  hésitez: 'hésite', dites: 'dis', répondez: 'réponds', pensez: 'pense', notez: 'note', contactez: 'contacte', oubliez: 'oublie', veillez: 'veille',
  sachez: 'sache', soyez: 'sois', ayez: 'aie', venez: 'viens', prenez: 'prends', faites: 'fais', choisissez: 'choisis', regardez: 'regarde', envoyez: 'envoie',
  retournez: 'retourne', signez: 'signe', confirmez: 'confirme', indiquez: 'indique', réservez: 'réserve', profitez: 'profite', gardez: 'garde',
  enregistrez: 'enregistre', téléchargez: 'télécharge', imprimez: 'imprime', laissez: 'laisse', appelez: 'appelle', écrivez: 'écris', attendez: 'attends',
};
const PREP = new Set(['vers', 'avec', 'pour', 'chez', 'à', 'de', 'sans', 'envers', 'par', 'entre', 'après', 'avant', 'sur', 'sous', 'contre', 'que']);
const SUBJ_BEFORE = new Set(['je', 'j’', "j'", 'nous', 'il', 'elle', 'on', 'ils', 'elles', 'cela', 'ça', 'qui', 'tout', 'ce', 'me', 'ne', 'n’', "n'"]);

const cap = (w: string, like: string) => (like[0] === like[0].toUpperCase() && like[0] !== like[0].toLowerCase() ? w[0].toUpperCase() + w.slice(1) : w);
const vowel = (w: string) => /^[aeiouyàâäéèêëîïôöùûüœh]/i.test(w);

/** « vous » verb form → « tu » form, or null if the word is not a verb in the « vous » form */
function conj(v: string): string | null {
  const l = v.toLowerCase();
  if (IRREG[l]) return IRREG[l];
  if (/rez$/.test(l)) return l.slice(0, -2) + 'as'; // futur : trouverez → trouveras
  if (/iez$/.test(l)) return l.slice(0, -3) + 'ais'; // imparfait / conditionnel : étiez → étais, pourriez → pourrais
  if (/ez$/.test(l)) return l.slice(0, -2) + 'es'; // présent 1er groupe : souhaitez → souhaites
  return null;
}
const isInfinitive = (w: string) => /(er|ir|re|oir)$/i.test(w);

/** Converts a text written with « vous » into the « tu » form. */
export function toTu(text: string): string {
  if (!text) return text;
  // « rendez-vous » is a noun: kept aside
  let s = text.replace(/\b(R|r)endez-vous\b/g, (_m, R: string) => `${R}DVZ\u0001`);
  // fixed phrases first
  const fixed: [RegExp, string][] = [
    [/\bVeuillez trouver\b/g, 'Tu trouveras'], [/\bveuillez trouver\b/g, 'tu trouveras'],
    [/\bS’il vous plaît\b/g, 'S’il te plaît'], [/\bs’il vous plaît\b/g, 's’il te plaît'], [/\bs'il vous plaît\b/g, "s'il te plaît"],
    [/\bvous étiez venus\b/gi, (m: string) => cap('tu étais venu(e)', m)] as unknown as [RegExp, string],
    [/\bvous n’êtes pas venus\b/gi, (m: string) => cap('tu n’es pas venu(e)', m)] as unknown as [RegExp, string],
    [/\bvous êtes heureux\b/gi, (m: string) => cap('tu es heureux(se)', m)] as unknown as [RegExp, string],
  ];
  for (const [re, by] of fixed) s = s.replace(re, by as never);
  // inversions : « Avez-vous », « êtes-vous », « Qu’avez-vous »
  s = s.replace(/([A-Za-zÀ-ÿœ]+)-vous\b/g, (_m, v: string) => { const c = conj(v); return c ? `${cap(c, v)}-tu` : `${v}-toi`; });
  // votre / vos
  s = s.replace(/\b(V|v)otre(\s+)([A-Za-zÀ-ÿœ’'-]+)/g, (_m, V: string, sp: string, w: string) => {
    const det = !vowel(w) && FEM.has(w.toLowerCase()) ? 'ta' : 'ton';
    return `${V === 'V' ? det[0].toUpperCase() + det.slice(1) : det}${sp}${w}`;
  });
  s = s.replace(/\b(V|v)os\b/g, (_m, V: string) => (V === 'V' ? 'Tes' : 'tes'));
  s = s.replace(/\b(V|v)ôtre\b/g, (_m, V: string) => (V === 'V' ? 'Tien' : 'tien'));
  // vous + word
  s = s.replace(/(\S*)(\s+|^)(V|v)ous(\s+)([A-Za-zÀ-ÿœ’'-]+)/g, (_m, before: string, sp1: string, V: string, sp2: string, next: string) => {
    const prev = before.toLowerCase().replace(/[.,;:!?«»"(]/g, '');
    const up = V === 'V';
    const nl = next.toLowerCase();
    const subjectBefore = SUBJ_BEFORE.has(prev) || /[’']$/.test(before) && /^(j|n|qu|l)[’']$/i.test(before.slice(-2).padStart(2, ' ').trim() || before);
    // object pronoun: « je vous envoie », « pour vous remercier », « que tout vous convient »
    if (subjectBefore || (PREP.has(prev) && (isInfinitive(next) || /^(en|y|le|la|les)$/i.test(next))) || !conj(next) && !/^(ne|n’|n'|en|y|le|la|les|me|m’|m'|aussi|tous|toutes|même|deux|trois|seul|seule)$/i.test(next)) {
      if (PREP.has(prev) && !isInfinitive(next) && !/^(en|y|le|la|les)$/i.test(next)) return `${before}${sp1}${up ? 'Toi' : 'toi'}${sp2}${next}`;
      return vowel(next) && !/^(y|h)/i.test(nl) ? `${before}${sp1}${up ? 'T’' : 't’'}${next}` : `${before}${sp1}${up ? 'Te' : 'te'}${sp2}${next}`;
    }
    // subject: « vous trouverez », « si vous souhaitez »
    const c = conj(next);
    if (c) return `${before}${sp1}${up ? 'Tu' : 'tu'}${sp2}${cap(c, next)}`;
    // « vous ne pouvez », « vous en avez », « vous le trouverez »: subject followed by a clitic — the verb is converted below
    return `${before}${sp1}${up ? 'Tu' : 'tu'}${sp2}${next}`;
  });
  // the verb after « tu ne / tu en / tu le / tu me … »
  s = s.replace(/\b(T|t)u((?:\s+(?:ne|n’|n'|en|y|le|la|les|me|m’|m'))+\s*)([A-Za-zÀ-ÿœ]+)/g, (m, T: string, mid: string, v: string) => { const c = conj(v); return c ? `${T}u${mid}${cap(c, v)}` : m; });
  // « vous » left alone (end of sentence, before punctuation): « vers vous. », « pour vous ! »
  s = s.replace(/\b(V|v)ous\b/g, (_m, V: string) => (V === 'V' ? 'Toi' : 'toi'));
  // imperatives without « vous »
  s = s.replace(/\b([A-Za-zÀ-ÿœ]+(?:ez|tes))\b/g, (m, w: string) => { const t = IMPER[w.toLowerCase()]; return t ? cap(t, w) : m; });
  // te + vowel → t’
  s = s.replace(/\b(T|t)e\s+([aeiouyàâéèêîôûœh][A-Za-zÀ-ÿœ]*)/g, (m, T: string, w: string) => (/^h[aeiouy]/i.test(w) && !/^h(ab|eur|ist|om|on|uit|um)/i.test(w) ? m : `${T}’${w}`));
  return s.replace(/(R|r)DVZ\u0001/g, (_m, R: string) => `${R}endez-vous`);
}
