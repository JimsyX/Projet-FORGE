/**
 * Outils de lecture du français : minuscules, sans accents, singulier, petites fautes de frappe,
 * nombres écrits en lettres. Tout se passe sur l'appareil.
 */

/** La phrase la plus longue qu'on lit (caractères). */
export const MAX_PHRASE_CHARS = 300;

/** Minuscules, sans accents ; « 1,20 » devient « 1.20 », « × » devient « x » ; les élisions sont séparées. */
export function normalize(text: string): string {
  return text
    .slice(0, MAX_PHRASE_CHARS)
    .toLocaleLowerCase('fr')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/[×*]/g, ' x ')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/[’'`]/g, ' ')
    .replace(/[;:!?()«»"“”/\\]/g, ' , ')
    .replace(/,(?!\d)/g, ' , ')
    .replace(/(?<!\d)\.|\.(?!\d)/g, ' , ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Le singulier simple d'un mot déjà normalisé : « pieds » → « pied », « bureaux » → « bureau ». */
export function stem(word: string): string {
  if (word.length > 3 && /[sx]$/.test(word) && !/ss$/.test(word)) return word.slice(0, -1);
  return word;
}

/** Normalise puis met au singulier chaque mot d'une expression (« Tables basses » → « table basse »). */
export function stemPhrase(text: string): string {
  return normalize(text)
    .split(' ')
    .filter((w) => w && w !== ',')
    .map(stem)
    .join(' ');
}

/** Les mots d'une phrase normalisée (la virgule reste un mot : elle sépare les morceaux de phrase). */
export function words(norm: string): string[] {
  return norm.split(' ').filter(Boolean);
}

/** Distance entre deux mots (insertions, suppressions, remplacements, lettres inversées). */
export function distance(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 3) return 4;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  }
  return d[a.length]![b.length]!;
}

/** Un mot (au singulier) correspond-il à un mot du lexique, en tolérant une faute à partir de 5 lettres ? */
export function sameWord(word: string, lexicon: string): boolean {
  if (word === lexicon) return true;
  return word.length >= 5 && lexicon.length >= 5 && distance(word, lexicon) <= 1;
}

const NUMBER_WORDS: Record<string, number> = {
  un: 1,
  une: 1,
  deux: 2,
  trois: 3,
  quatre: 4,
  cinq: 5,
  six: 6,
  sept: 7,
  huit: 8,
  neuf: 9,
  dix: 10,
  onze: 11,
  douze: 12,
  quinze: 15,
  vingt: 20,
};

/** Un nombre écrit en chiffres ou en lettres (« 4 », « quatre », « 1.5 »), sinon `null`. */
export function readNumber(word: string | undefined): number | null {
  if (!word) return null;
  if (/^\d+(\.\d+)?$/.test(word)) return Number(word);
  return NUMBER_WORDS[word] ?? null;
}

/** Les petits mots qui ne disent rien de l'objet. */
export const STOP_WORDS = new Set([
  'un', 'une', 'des', 'le', 'la', 'les', 'l', 'de', 'du', 'd', 'en', 'a', 'au', 'aux', 'avec', 'sans', 'et', 'ou', 'pour', 'sur', 'dans', 'mon', 'ma', 'mes', 'ton', 'ta', 'tes', 'son', 'sa', 'ses', 'je', 'veux', 'voudrais', 'fais', 'fait', 'moi', 'cree', 'creer', 'dessine', 'construis', 'modele', 'objet', 'qui', 'que', 'est', 'tres', 'bien', 'joli', 'jolie', 'beau', 'belle', 'cm', 'm', 'mm', 'metre', 'centimetre', ',', 'x',
]);
