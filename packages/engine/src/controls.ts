/**
 * Les commandes communes à tous les types de jeu (14n-3) : la manette, et le clavier dans les panneaux.
 *
 * La même manette sert partout, et chaque jeu en prend ce dont il se sert :
 * - croix ou stick gauche : le héros, ou la vue si le jeu n'en a pas ;
 * - A : l'action ; dans une visite, « Suivant » ;
 * - si l'on touche des objets, un viseur : le stick droit le déplace, X touche (A aussi, sans action) ;
 * - sinon, le stick droit tourne la vue ; les gâchettes approchent et éloignent ;
 * - Start : la pause ; et dans un panneau : la direction choisit, A valide, B ferme.
 *
 * Au clavier : Échap ou P mettent en pause ; dans un panneau, les flèches choisissent et Échap ferme.
 */
import type { NdcPoint } from './editor.ts';
import { MenuSteps, padAtRest, watchGamepads, type PadButton, type PadInput } from './gamepad.ts';
import { ACTION_KEYS, DIRECTION_KEYS } from './play.ts';
import type { PlayOverlay } from './play-ui.ts';
import { END_KEYS_WAIT_MS, openPanel, panelBack, panelChoices } from './screen-kit.ts';

/** Vitesse de la vue au bout de la course du stick, en pixels d'un glissement par seconde. */
const LOOK_PIXELS_PER_SECOND = 240;
/** Les gâchettes : la distance est divisée (ou multipliée) par environ 3 en une seconde. */
const ZOOM_PER_SECOND = 1.1;
/** Le viseur traverse la hauteur de l'image en un peu plus d'une seconde. */
const AIM_PER_SECOND = 1.6;
const AIM_EDGE = 0.94;
/** Une image en retard ne fait pas sauter la vue. */
const MAX_FRAME_S = 0.1;

/** Pourquoi le jeu s'est mis en pause. `page` : elle est passée derrière ; `gamepad` : la manette n'est plus là. */
export type PauseReason = 'asked' | 'page' | 'gamepad';

export interface ControlsTarget {
  /** L'écran de jeu, ou `null` : une visite, ou une partie pas encore commencée. */
  overlay(): PlayOverlay | null;
  button(): void;
  tap(at: NdcPoint): void;
  /** Tourne la vue, comme un glissement en pixels. */
  orbit(dx: number, dy: number): void;
  zoom(factor: number): void;
  /** Dans une visite : le niveau suivant, s'il est ouvert. */
  next(): void;
  pause(why: PauseReason): void;
  /** Un appui sur la manette vaut un geste : le son peut commencer. */
  gesture(): void;
  /** Une manette arrive (son nom), ou n'est plus là (`null`). */
  gamepad(name: string | null): void;
}

export interface Controls {
  /** La dernière commande vient d'une manette : c'est elle qu'on explique. */
  readonly withGamepad: boolean;
  detach(): void;
}

const typing = (t: HTMLElement | null) => !!t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

/** Choisit ce bouton, et le montre : un navigateur ne souligne pas un choix fait à la manette. */
function choose(el: HTMLElement) {
  el.focus();
  Object.assign(el.style, { outline: '3px solid #EFEDF6', outlineOffset: '2px' });
  el.addEventListener('focusout', () => Object.assign(el.style, { outline: '', outlineOffset: '' }), { once: true });
}

/** Branche la manette et le clavier des panneaux sur le jeu affiché dans `container`. */
export function attachControls(container: HTMLElement, target: ControlsTarget): Controls {
  const doc = container.ownerDocument;
  const win = doc.defaultView ?? window;
  const steps = new MenuSteps();
  let held: ReadonlySet<PadButton> = new Set();
  let withGamepad = false;
  let panel: HTMLElement | null = null;
  let last: number | null = null;
  const at: NdcPoint = { x: 0, y: 0 };

  const chosen = (choices: readonly HTMLElement[]) => choices.indexOf(doc.activeElement as HTMLElement);
  const move = (open: HTMLElement, step: number) => {
    const choices = panelChoices(open);
    if (choices.length === 0) return;
    const here = chosen(choices);
    // Rien de choisi encore : le premier.
    choose(choices[here < 0 ? 0 : (here + step + choices.length) % choices.length]!);
  };
  /** À la fin d'une partie, un appui de trop ne passe pas l'écran. */
  const tooSoon = () => {
    const ended = target.overlay()?.endedAt ?? null;
    return ended !== null && win.performance.now() - ended < END_KEYS_WAIT_MS;
  };

  /** La manette dans un panneau. */
  const inPanel = (open: HTMLElement, pads: PadInput, fresh: (b: PadButton) => boolean, now: number) => {
    const back = panelBack(open);
    if (open !== panel) {
      panel = open;
      steps.reset();
      // Le bouton proposé par le panneau se voit.
      const choices = panelChoices(open);
      const first = choices[Math.max(0, chosen(choices))];
      if (first) choose(first);
    }
    const step = steps.step(pads, now);
    if (step) move(open, step);
    if (back && (fresh('b') || fresh('start'))) return back.click();
    if (!fresh('a') && !fresh('start')) return;
    if (tooSoon()) return;
    const choices = panelChoices(open);
    const here = chosen(choices);
    if (here < 0) move(open, 0);
    else choices[here]!.click();
  };

  /** La manette dans le jeu. */
  const inGame = (pads: PadInput, fresh: (b: PadButton) => boolean, seconds: number) => {
    const overlay = target.overlay();
    if (fresh('start')) return target.pause('asked');
    const look = { x: 0, y: 0 };
    if (overlay?.hero) overlay.steer(pads.dx, pads.dy);
    else Object.assign(look, { x: pads.dx, y: pads.dy });
    if (overlay?.tap) {
      const shape = container.clientHeight / Math.max(1, container.clientWidth);
      const go = (from: number, by: number) => Math.max(-AIM_EDGE, Math.min(AIM_EDGE, from + by * AIM_PER_SECOND * seconds));
      at.x = go(at.x, pads.lookX * shape);
      at.y = go(at.y, pads.lookY);
      overlay.aim(at);
    } else if (pads.lookX || pads.lookY) Object.assign(look, { x: pads.lookX, y: pads.lookY });
    // La direction déplace la caméra : vers la droite, la scène tourne vers la gauche.
    if (look.x || look.y) target.orbit(-look.x * LOOK_PIXELS_PER_SECOND * seconds, look.y * LOOK_PIXELS_PER_SECOND * seconds);
    if (pads.zoom) target.zoom(Math.exp(-pads.zoom * ZOOM_PER_SECOND * seconds));
    if (!overlay) {
      if (fresh('a')) target.next();
      return;
    }
    if (fresh('a') && overlay.button) target.button();
    if (overlay.tap && (fresh('x') || (fresh('a') && !overlay.button))) target.tap({ ...at });
  };

  const unwatch = watchGamepads(win, {
    input(pads, now) {
      const seconds = last === null ? 0 : Math.min(MAX_FRAME_S, Math.max(0, (now - last) / 1000));
      last = now;
      const before = held;
      held = pads.pressed;
      const fresh = (b: PadButton) => pads.pressed.has(b) && !before.has(b);
      if (!padAtRest(pads)) withGamepad = true;
      if (!withGamepad) return;
      if (pads.pressed.size > before.size) target.gesture();
      const open = openPanel(container);
      if (open) {
        const overlay = target.overlay();
        overlay?.steer(0, 0);
        overlay?.aim(null);
        inPanel(open, pads, fresh, now);
        return;
      }
      panel = null;
      inGame(pads, fresh, seconds);
    },
    connected: (name) => target.gamepad(name),
    lost() {
      const playing = withGamepad;
      withGamepad = false;
      held = new Set();
      last = null;
      const overlay = target.overlay();
      overlay?.steer(0, 0);
      overlay?.aim(null);
      target.gamepad(null);
      // Le héros ne reste pas sans personne pour le mener.
      if (playing && overlay) target.pause('gamepad');
    },
  });

  /** La direction gardée depuis le jeu ne fait pas défiler les choix : seulement celle pressée ici. */
  let arrow: string | null = null;
  const keydown = (e: KeyboardEvent) => {
    const t = e.target instanceof win.HTMLElement ? e.target : null;
    if (typing(t) || e.ctrlKey || e.metaKey || e.altKey) return;
    // Une fenêtre de la page, ouverte par-dessus le jeu, garde ses touches.
    const dialog = t?.closest('[role="dialog"]');
    if (dialog && !container.contains(dialog)) return;
    const mine = () => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const pauseKey = e.key === 'Escape' || e.key === 'Pause' || e.key.toLowerCase() === 'p';
    const open = openPanel(container);
    if (!open) {
      if (!pauseKey) return;
      mine();
      withGamepad = false;
      if (!e.repeat) target.pause('asked');
      return;
    }
    if (pauseKey) {
      const back = panelBack(open);
      // La fin d'une partie ou l'ouverture attendent un choix : Échap reste à la page.
      if (!back) return;
      mine();
      if (!e.repeat) back.click();
      return;
    }
    const direction = DIRECTION_KEYS[e.code];
    if (direction) {
      if (!e.repeat) arrow = tooSoon() ? null : e.code;
      if (arrow !== e.code) return;
      mine();
      move(open, -direction[1] || direction[0]);
      return;
    }
    // Le jeu attend derrière : l'action n'y va pas. Sans bouton choisi, on montre le premier.
    if (ACTION_KEYS.includes(e.code) && chosen(panelChoices(open)) < 0) {
      mine();
      if (!e.repeat && !tooSoon()) move(open, 0);
    }
  };
  const keyup = (e: KeyboardEvent) => {
    if (e.code === arrow) arrow = null;
  };
  /** Un doigt ou la souris : le viseur de la manette s'efface. */
  const pointer = () => {
    withGamepad = false;
    target.overlay()?.aim(null);
  };
  win.addEventListener('keydown', keydown, { capture: true });
  win.addEventListener('keyup', keyup, { capture: true });
  container.addEventListener('pointerdown', pointer, { capture: true });

  return {
    get withGamepad() {
      return withGamepad;
    },
    detach() {
      unwatch();
      win.removeEventListener('keydown', keydown, { capture: true });
      win.removeEventListener('keyup', keyup, { capture: true });
      container.removeEventListener('pointerdown', pointer, { capture: true });
    },
  };
}
