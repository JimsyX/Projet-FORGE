/**
 * Les manettes (14n-3), lues par la page (Gamepad API) : la même chose dans Forge, dans Boreal et dans
 * l'application Android d'un jeu. Rien ne tourne tant qu'aucune manette n'est branchée.
 *
 * Ce fichier ne connaît ni l'écran de jeu ni ses règles : il dit seulement ce que la manette demande.
 * `controls.ts` en fait des gestes de jeu.
 */
import { padDirection } from './play.ts';

/** Les boutons dont le lecteur se sert, à leur place sur une manette « standard » (W3C). */
export const PAD_BUTTONS = { a: 0, b: 1, x: 2, start: 9 } as const;
export type PadButton = keyof typeof PAD_BUTTONS;
const PAD_BUTTON_NAMES = Object.keys(PAD_BUTTONS) as PadButton[];
const TRIGGERS = { far: 6, near: 7 } as const;
const CROSS = { up: 12, down: 13, left: 14, right: 15 } as const;

/** Sous cette part de sa course, un stick est au repos (un stick usé ne revient jamais tout à fait au milieu). */
export const STICK_DEAD_ZONE = 0.3;

/** Ce qu'on lit d'une manette (une partie de `Gamepad`). */
export interface PadLike {
  readonly id: string;
  readonly index: number;
  readonly connected: boolean;
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
}

/** Ce que les manettes demandent à cet instant. */
export interface PadInput {
  /** La croix ou le stick gauche : huit directions, comme le clavier (`dy` = 1 : vers le haut). */
  dx: number;
  dy: number;
  /** La vue : le stick droit, de -1 à 1 (`lookY` = 1 : vers le haut). */
  lookX: number;
  lookY: number;
  /** Les gâchettes : 1 pour s'approcher, -1 pour s'éloigner. */
  zoom: number;
  pressed: ReadonlySet<PadButton>;
}

export const PAD_AT_REST: PadInput = { dx: 0, dy: 0, lookX: 0, lookY: 0, zoom: 0, pressed: new Set() };

/** La manette ne demande rien. */
export const padAtRest = (p: PadInput) => !p.dx && !p.dy && !p.lookX && !p.lookY && !p.zoom && p.pressed.size === 0;

const axis = (pad: PadLike, i: number) => {
  const v = pad.axes[i];
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0;
};
const down = (pad: PadLike, i: number) => {
  const b = pad.buttons[i];
  return !!b && (b.pressed || b.value > 0.5);
};
/** Un stick en douceur : 0 dans sa zone de repos, puis jusqu'à 1 au bout de sa course. */
const smooth = (x: number, y: number): [number, number] => {
  const far = Math.hypot(x, y);
  if (far < STICK_DEAD_ZONE) return [0, 0];
  const force = Math.min(1, (far - STICK_DEAD_ZONE) / (1 - STICK_DEAD_ZONE));
  return [(x / far) * force, (y / far) * force];
};

/** Ce que demandent ces manettes. À plusieurs, n'importe laquelle joue (un seul joueur). */
export function readPads(pads: Iterable<PadLike | null>): PadInput {
  let { dx, dy, lookX, lookY, zoom } = PAD_AT_REST;
  const pressed = new Set<PadButton>();
  for (const pad of pads) {
    if (!pad?.connected) continue;
    if (!dx && !dy) {
      // La croix passe avant le stick : on la presse, le stick peut traîner.
      const cx = Number(down(pad, CROSS.right)) - Number(down(pad, CROSS.left));
      const cy = Number(down(pad, CROSS.up)) - Number(down(pad, CROSS.down));
      ({ dx, dy } = cx || cy ? { dx: cx, dy: cy } : padDirection(axis(pad, 0), axis(pad, 1), 1));
    }
    if (!lookX && !lookY) {
      const [x, y] = smooth(axis(pad, 2), axis(pad, 3));
      // « + 0 » : jamais de zéro négatif.
      lookX = x + 0;
      lookY = -y + 0;
    }
    if (!zoom) zoom = Number(down(pad, TRIGGERS.near)) - Number(down(pad, TRIGGERS.far));
    for (const name of PAD_BUTTON_NAMES) if (down(pad, PAD_BUTTONS[name])) pressed.add(name);
  }
  return { dx, dy, lookX, lookY, zoom, pressed };
}

/** Le temps avant qu'une direction gardée recommence à avancer dans un menu, puis entre deux pas. */
export const MENU_FIRST_MS = 400;
export const MENU_NEXT_MS = 150;

/**
 * Avance dans un menu avec une direction : un pas tout de suite, puis d'autres si on la garde. Un menu
 * qui s'ouvre attend d'abord le retour au repos : la direction qui menait le héros n'y compte pas.
 */
export class MenuSteps {
  #going = 0;
  #next = 0;
  #waiting = true;

  /** Un autre menu s'ouvre. */
  reset(): void {
    this.#waiting = true;
    this.#going = 0;
  }

  /** `1` : le choix suivant (bas ou droite) ; `-1` : le précédent ; `0` : rien. */
  step({ dx, dy }: Pick<PadInput, 'dx' | 'dy'>, nowMs: number): -1 | 0 | 1 {
    const want = -Math.sign(dy) || Math.sign(dx);
    if (want === 0) {
      this.#waiting = false;
      this.#going = 0;
      return 0;
    }
    if (this.#waiting) return 0;
    if (want !== this.#going) {
      this.#going = want;
      this.#next = nowMs + MENU_FIRST_MS;
      return want as -1 | 1;
    }
    if (nowMs < this.#next) return 0;
    this.#next = nowMs + MENU_NEXT_MS;
    return want as -1 | 1;
  }
}

export interface PadListener {
  /** À chaque image, tant qu'une manette est branchée. */
  input(pads: PadInput, nowMs: number): void;
  connected(name: string): void;
  /** Une manette n'est plus là (débranchée, ou sa pile est vide). */
  lost(): void;
}

/**
 * Suit les manettes de la page. Les navigateurs n'en montrent une qu'après un premier appui. Sans manette,
 * aucune image n'est demandée. Renvoie de quoi arrêter.
 */
export function watchGamepads(win: Pick<Window, 'navigator' | 'addEventListener' | 'removeEventListener' | 'requestAnimationFrame' | 'cancelAnimationFrame'>, on: PadListener): () => void {
  const list = (): PadLike[] => {
    try {
      return [...(win.navigator.getGamepads?.() ?? [])].filter((p) => p !== null && p.connected) as PadLike[];
    } catch {
      // Une page qui n'a pas le droit de les lire : on joue sans.
      return [];
    }
  };
  const known = new Set<number>();
  let frame: number | null = null;
  let stopped = false;
  const look = (now: number | null) => {
    const pads = list();
    for (const p of pads) {
      if (known.has(p.index)) continue;
      known.add(p.index);
      on.connected(p.id);
    }
    const gone = [...known].filter((i) => !pads.some((p) => p.index === i));
    for (const i of gone) known.delete(i);
    if (gone.length > 0) on.lost();
    if (now !== null && pads.length > 0) on.input(readPads(pads), now);
  };
  const tick = (now: number) => {
    frame = null;
    look(now);
    follow();
  };
  const follow = () => {
    if (frame === null && known.size > 0 && !stopped) frame = win.requestAnimationFrame(tick);
    // La dernière est partie : l'image déjà demandée ne lirait plus personne.
    else if (frame !== null && known.size === 0) {
      win.cancelAnimationFrame(frame);
      frame = null;
    }
  };
  const changed = () => {
    look(null);
    follow();
  };
  win.addEventListener('gamepadconnected', changed);
  win.addEventListener('gamepaddisconnected', changed);
  changed();
  return () => {
    stopped = true;
    if (frame !== null) win.cancelAnimationFrame(frame);
    win.removeEventListener('gamepadconnected', changed);
    win.removeEventListener('gamepaddisconnected', changed);
  };
}
