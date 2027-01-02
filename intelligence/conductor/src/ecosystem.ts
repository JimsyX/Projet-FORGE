import { plain } from './phrase.ts';

/** Une application ou un jeu de Prisme, tel que décrit dans PRISME_ECOSYSTEM.md. */
export interface Member {
  name: string;
  role: string;
  state: string;
  entries: string[];
  /** Les autres façons de le nommer, déjà simplifiées. */
  names: string[];
}

/** Lit la carte de l'écosystème. Une fiche incomplète est une erreur : mieux vaut le voir à la construction. */
export function readEcosystem(markdown: string): Member[] {
  return markdown
    .split(/^## /m)
    .slice(1)
    .map((part) => {
      const name = part.slice(0, part.indexOf('\n')).trim();
      const line = (word: string): string => {
        const found = new RegExp(`^- \\*\\*${word}\\*\\* : (.+)$`, 'm').exec(part)?.[1];
        if (!found) throw new Error(`PRISME_ECOSYSTEM.md : « ${word} » manque pour ${name}`);
        return found.trim();
      };
      return {
        name,
        role: line('Rôle'),
        state: line('État'),
        entries: [...line('Entrées').matchAll(/`([^`]+)`/g)].map((m) => m[1]!),
        names: [name, ...line('Aussi appelé').split(',')].map((n) => plain(n).trim()),
      };
    });
}

/** L'élément de Prisme que nomme un petit texte entier (« hope », « ouvre ma ludothèque »), sinon aucun. */
export function findMember(text: string, members: readonly Member[]): Member | undefined {
  const said = plain(text).trim().replace(/[.!?…]+$/, '').replace(/^(?:ouvre|ouvrir|lance|lancer|montre|montrer|va sur|parle-moi de|c'est quoi|qu'est-ce que)\s+/, '').replace(/^(?:l'|(?:mon|ma|mes|le|la|les)\s+)/, '').trim();
  return members.find((m) => m.names.includes(said));
}

const LOOK = /^(?:peux-tu\s+)?(?:me\s+)?(?:(?:re)?cherche[rz]?|(?:re)?trouve[rz]?|ou (?:est|sont|se trouve(?:nt)?)|dans quels? fichiers? (?:est|sont|se trouve(?:nt)?|y a-t-il))(?![a-z])\s*/;
const WHERE = /\s*(?:dans|sur) (?:(?:tous |tout )?(?:mes projets|mon projet|mon jeu|mon site|le code|mon code|les fichiers|forge|prisme|l'ecosysteme|tout))$/;

/** Les mots à chercher (« cherche couleur dans mes projets »), ou `null` si ce n'est pas une recherche dans les fichiers. */
export function searchWords(text: string): string | null {
  const raw = text.normalize('NFC').trim().replace(/\s*[.!?…]+$/, '');
  const said = plain(raw);
  if (raw.length > 120 || raw.includes('\n')) return null;
  const start = LOOK.exec(said);
  if (!start) return null;
  const end = WHERE.exec(said);
  // « trouve une idée », « où est la gare » : sans « dans mes projets », seul « cherche » suffit.
  if (!end && !/^(?:peux-tu\s+)?(?:re)?cherche/.test(said)) return null;
  const words = raw.slice(start[0].length, end?.index ?? raw.length).replace(/^(?:l['’]|(?:le mot|les mots|la|le|les|un|une|des)\s+)/i, '').replace(/["«»]/g, '').trim();
  return words.length >= 2 ? words : null;
}
