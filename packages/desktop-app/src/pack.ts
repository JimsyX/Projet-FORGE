/**
 * Le paquet que relit le lecteur (`apps/player-desktop/src/pack.rs`, où sa forme est décrite) : des
 * morceaux, chacun avec une étiquette de quatre lettres et sa longueur.
 */
import { concat, DesktopAppError, u32, utf8 } from './bytes.ts';

/** Une image carrée : quatre octets par point (rouge, vert, bleu, opacité), de haut en bas. */
export interface Picture {
  side: number;
  rgba: Uint8Array;
}

/** Un jeu web (15-2) : son code vient d'ailleurs, il tourne dans un cadre fermé que la page ouvre. */
export interface WebGameParts {
  /** La page du cadre. */
  frame: Uint8Array;
  /** Le jeu, rangé dans un seul fichier (`@eco/web-app`, pack.ts). */
  files: Uint8Array;
  screen: 'landscape' | 'portrait' | 'any';
}

export interface PackParts {
  name: string;
  /** Le nom du dossier où l'ordinateur garde les données de l'application : 16 chiffres hexadécimaux. */
  id: string;
  /** La page web, entière : elle ne pourra rien demander d'autre. */
  page: Uint8Array;
  /** L'icône de la fenêtre sous Linux (sous Windows, c'est celle du fichier). */
  icon?: Picture | undefined;
  /** Avec un jeu web, la page demande encore deux fichiers au lecteur : ceux-ci. */
  web?: WebGameParts | undefined;
}

/** Le côté de l'icône que le lecteur attend. */
export const WINDOW_ICON = 64;
const VERSION = 1;
const SCREENS = { landscape: 'couche', portrait: 'debout', any: 'libre' } as const;

const part = (tag: string, value: Uint8Array) => concat(utf8(tag), u32(value.length), value);

export function writePack({ name, id, page, icon, web }: PackParts): Uint8Array {
  if (!/^[0-9a-f]{16}$/.test(id)) throw new DesktopAppError('Le nom du dossier de l’application n’est pas valable.');
  if (!name.trim() || page.length === 0) throw new DesktopAppError('Il manque le nom ou la page de l’application.');
  if (web && (!web.frame.length || !web.files.length)) throw new DesktopAppError('Il manque le jeu ou son cadre.');
  const image = icon?.side === WINDOW_ICON ? [part('ICON', icon.rgba)] : [];
  return concat(utf8('FORGEAPP'), u32(VERSION), part('NOM.', utf8(name)), part('NUME', utf8(id)), ...image, part('PAGE', page), ...(web ? [part('BOIT', web.frame), part('JEUW', web.files), part('ECRA', utf8(SCREENS[web.screen]))] : []));
}

/** Le paquet à la fin d'un programme (Linux) : un programme ne regarde pas ce qui le suit. */
export const appendPack = (program: Uint8Array, pack: Uint8Array) => concat(program, pack, u32(pack.length), utf8('FORGEFIN'));
