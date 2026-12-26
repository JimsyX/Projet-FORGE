/**
 * Les touches à l'écran (B4) : celles que Boreal sait montrer, et celles qu'un jeu reçoit.
 *
 * En clair : beaucoup de jeux ne connaissent que le clavier. Sur un téléphone, la boîte dessine alors quelques
 * touches par-dessus le jeu (voir box/pad.ts), et lui dit « cette touche est appuyée » comme le ferait un clavier.
 */

/** Une touche, telle que le navigateur la décrit à un jeu, et ce qu'on écrit dessus. */
export interface Key {
  key: string;
  code: string;
  keyCode: number;
  label: string;
}

const key = (name: string, code: string, keyCode: number, label: string): Key => ({ key: name, code, keyCode, label });

const NAMED: Record<string, Key> = {
  Space: key(' ', 'Space', 32, 'Espace'),
  Enter: key('Enter', 'Enter', 13, 'Entrée'),
  Shift: key('Shift', 'ShiftLeft', 16, 'Maj'),
  Control: key('Control', 'ControlLeft', 17, 'Ctrl'),
  Escape: key('Escape', 'Escape', 27, 'Échap'),
  Tab: key('Tab', 'Tab', 9, 'Tab'),
};

/** Les touches que l'on peut ajouter à côté des directions, dans l'ordre où on les propose. */
export const KEY_NAMES: readonly string[] = [...Object.keys(NAMED), ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'];

/** `name` : un des {@link KEY_NAMES}. */
export function keyNamed(name: string): Key | undefined {
  if (Object.hasOwn(NAMED, name)) return NAMED[name];
  if (/^[A-Z]$/.test(name)) return key(name.toLowerCase(), `Key${name}`, name.charCodeAt(0), name);
  return /^\d$/.test(name) ? key(name, `Digit${name}`, name.charCodeAt(0), name) : undefined;
}

/** Les touches des directions : haut, gauche, bas, droite. */
export type Move = 'arrows' | 'zqsd' | 'wasd';
type Four = readonly [up: Key, left: Key, down: Key, right: Key];
export const MOVES: Record<Move, Four> = {
  arrows: [key('ArrowUp', 'ArrowUp', 38, 'Haut'), key('ArrowLeft', 'ArrowLeft', 37, 'Gauche'), key('ArrowDown', 'ArrowDown', 40, 'Bas'), key('ArrowRight', 'ArrowRight', 39, 'Droite')],
  // Un jeu lit la lettre (« z »), ou la place de la touche (« KeyW », la même sur tous les claviers) : il reçoit les deux.
  zqsd: [key('z', 'KeyW', 90, 'Z'), key('q', 'KeyA', 81, 'Q'), key('s', 'KeyS', 83, 'S'), key('d', 'KeyD', 68, 'D')],
  wasd: [key('w', 'KeyW', 87, 'W'), key('a', 'KeyA', 65, 'A'), key('s', 'KeyS', 83, 'S'), key('d', 'KeyD', 68, 'D')],
};

/** Les touches choisies pour un jeu. */
export interface PadKeys {
  /** La croix des directions ; `null` : ce jeu s'en passe. */
  move: Move | null;
  /** Les autres ({@link KEY_NAMES}). La première est la plus près du pouce. */
  buttons: string[];
}

/** Au-delà, elles cacheraient le jeu. */
export const MAX_BUTTONS = 10;

/** Ce que l'application demande à la boîte de montrer. */
export interface Pad {
  keys: PadKeys;
  shown: boolean;
  /** Cachées, elles laissent une languette au bord du jeu, pour les faire venir. */
  tab: boolean;
  /** Ce que l'appareil cache sur les bords (la caméra, une barre), en pixels : haut, droite, bas, gauche. */
  edges: readonly [top: number, right: number, bottom: number, left: number];
}

/** Ce que le joueur demande, depuis le jeu : montrer ou cacher les touches, ou en choisir d'autres. */
export type PadWish = 'toggle' | 'choose';
