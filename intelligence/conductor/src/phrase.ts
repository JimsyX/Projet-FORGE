/** Une demande : telle qu'écrite, et simplifiée (sans accents ni majuscules) pour la comparer. Même longueur, lettre pour lettre. */
export interface Phrase {
  raw: string;
  plain: string;
}

const letter = (c: string) => {
  const base = c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return base.length === c.length ? base : c;
};
export const plain = (text: string): string => Array.from(text.normalize('NFC'), letter).join('').replace(/[’ʼ`]/g, "'").replace(/[\u00a0\u202f]/g, ' ');

const phrase = (raw: string): Phrase => {
  const clean = raw.normalize('NFC').trim().replace(/\s*[.!…]+$/, '');
  return { raw: clean, plain: plain(clean) };
};

/** Les verbes que l'IA reconnaît au début d'une étape. */
const VERB = "(?:cree|creer|fais|faire|fabrique|fabriquer|prepare|preparer|ouvre|ouvrir|affiche|afficher|montre|montrer|va|aller|joue|jouer|lance|lancer|essaie|essayer|teste|tester|renomme|renommer|appelle|appeler|modifie|modifier|publie|publier|supprime|supprimer|efface|effacer)";
const POLITE = /^(?:(?:bonjour|salut|allo|s'il te plait|stp|svp|d'accord|ok)\b[ ,]*)*(?:(?:est-ce que tu peux|peux-tu|pourrais-tu|tu peux|tu pourrais|je veux que tu|je veux|je voudrais|j'aimerais|aide-moi a)\s+)?(?:me\s+|m'(?=ouvr|affich))?/;
const START = new RegExp(`^${VERB}(?![a-z])`);
const NEXT = new RegExp(`(?:\\s*[,;.]\\s*|\\s+)(?:(?:et\\s+)?(?:puis|ensuite|apres)\\s+|et\\s+)(?:(?:me|le|la|les)\\s+|l')?(?=${VERB}(?![a-z]))`, 'g');

/**
 * Découpe une demande en étapes (« crée un jeu, puis joue »), ou `null` si ce n'en est pas une : une vraie
 * question, une histoire ou un long texte vont à la conversation. Dans le doute, on ne fait rien.
 */
export function phrases(text: string): Phrase[] | null {
  const whole = phrase(text);
  if (!whole.plain || whole.plain.length > 200 || whole.raw.includes('\n')) return null;
  const polite = POLITE.exec(whole.plain)?.[0].length ?? 0;
  const asks = /(?:peux-tu|pourrais-tu|tu peux|tu pourrais)/.test(whole.plain.slice(0, polite));
  if (/\?$/.test(whole.plain) && !asks) return null;
  const raw = whole.raw.slice(polite).replace(/\s*\?$/, '');
  const text_ = plain(raw);
  const out: Phrase[] = [];
  let from = 0;
  for (const m of text_.matchAll(NEXT)) {
    out.push(phrase(raw.slice(from, m.index)));
    from = m.index + m[0].length;
  }
  out.push(phrase(raw.slice(from)));
  return out.length <= 5 && out.every((p) => START.test(p.plain)) ? out : null;
}

/** Ce qui suit une des formes données (« renomme », « renommer »), ou `null`. */
export function after(p: Phrase, verbs: readonly string[]): Phrase | null {
  const m = new RegExp(`^(?:${verbs.join('|')})(?![a-z])[\\s-]*`).exec(p.plain);
  return m ? phrase(p.raw.slice(m[0].length)) : null;
}
