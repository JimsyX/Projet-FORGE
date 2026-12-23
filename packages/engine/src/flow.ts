/**
 * Le déroulement d'un jeu à plusieurs niveaux (14n-1) : ce qui ouvre le niveau suivant, et les
 * compteurs qui continuent d'un niveau à l'autre.
 *
 * En clair : tous les jeux n'avancent pas de la même façon. Dans une aventure, il faut gagner ; dans
 * une suite de mini-jeux ou une histoire, on continue quoi qu'il arrive ; dans une visite, on va où
 * l'on veut. C'est donc un **réglage du jeu** ({@link GameOrder}), pas une règle du moteur. Un niveau
 * peut aussi être une simple scène à regarder (une introduction, une salle) : il n'a pas de fin, donc
 * rien à gagner, et l'on peut toujours passer au suivant.
 *
 * Tout est calculé ici, sans écran ni moteur : le lecteur ({@link GameRun}) demande quel niveau vient,
 * avec quels compteurs, et s'occupe du reste.
 */
import type { Game, GameScene } from './game.ts';
import { cleanName, hasPlay, PLAY_LIMITS, type PlaySetup, type PlayState } from './play.ts';

/** Ce qui ouvre le niveau suivant. */
export type GameOrder = 'win' | 'chain' | 'free';

export const GAME_ORDERS: readonly { id: GameOrder; label: string; hint: string }[] = [
  { id: 'win', label: 'Gagner ouvre le suivant', hint: 'Aventure, plateforme, énigmes : si on perd, on recommence le niveau.' },
  { id: 'chain', label: 'À la suite, gagné ou perdu', hint: 'Mini-jeux, quiz, histoire : le jeu continue toujours.' },
  { id: 'free', label: 'Au choix du joueur', hint: 'Visite, exposition, entraînement : tout est ouvert dès le départ.' },
];

export interface GameFlow {
  order: GameOrder;
  /**
   * Les compteurs (par leur nom) qui continuent d'un niveau à l'autre : le score, les vies… Les
   * autres repartent à leur valeur de départ dans chaque niveau.
   */
  carry: string[];
}

export const DEFAULT_FLOW: GameFlow = { order: 'win', carry: [] };
/** Au plus tant de compteurs qui continuent (autant que dans un niveau). */
export const MAX_CARRY = PLAY_LIMITS.maxCounters;

export const isGameOrder = (v: unknown): v is GameOrder => GAME_ORDERS.some((o) => o.id === v);

/** Vérifie un déroulement (venu d'un fichier ou de l'éditeur) : une copie propre, ou `null` s'il est faux. */
export function checkFlow(value: unknown): GameFlow | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { order, carry, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0 || !isGameOrder(order) || !Array.isArray(carry) || carry.length > MAX_CARRY) return null;
  if (!carry.every((n) => cleanName(n, PLAY_LIMITS.maxCounterNameChars)) || new Set(carry).size !== carry.length) return null;
  return { order, carry: [...(carry as string[])] };
}

/** Les règles de ce niveau peuvent-elles le finir ? `win` : seulement une fin gagnée. */
export function canEnd(play: PlaySetup | undefined, win = false): boolean {
  return (play?.rules ?? []).some((r) => r.actions.some((a) => a.kind === 'end' && (a.win || !win)));
}

/** Ce qu'il faut savoir d'une partie pour en tirer la suite. */
export type LevelResult = Pick<PlayState, 'ended' | 'counters'>;

export interface LevelChoice {
  id: string;
  name: string;
  /** On peut y aller. */
  open: boolean;
  current: boolean;
}

export interface LevelOutcome {
  /** Le niveau suivant, s'il est ouvert maintenant. */
  next: { id: string; name: string } | null;
  /** C'était le dernier : le jeu est fini. */
  over: boolean;
}

/** Une partie d'un jeu, niveau après niveau. */
export class GameRun {
  readonly #levels: readonly GameScene[];
  readonly #flow: GameFlow;
  readonly #first: number;
  #index: number;
  #open = new Set<number>();
  /** Les compteurs qui continuent, à l'entrée de chaque niveau déjà ouvert. */
  #entry = new Map<number, ReadonlyMap<string, number>>();

  /** `start` : commencer à ce niveau (la scène de départ du jeu sinon) ; ceux d'avant sont ouverts. */
  constructor(game: Pick<Game, 'scenes' | 'entry' | 'flow'>, start: string = game.entry) {
    this.#levels = game.scenes;
    this.#flow = game.flow ?? DEFAULT_FLOW;
    this.#first = game.scenes.findIndex((s) => s.id === start);
    if (this.#first < 0) throw new Error(`scène inconnue : ${start}`);
    this.#index = this.#first;
    this.restart();
  }

  /** Le jeu a plusieurs niveaux. */
  get several(): boolean {
    return this.#levels.length > 1;
  }

  /** Le niveau en cours. */
  get level(): GameScene {
    return this.#levels[this.#index]!;
  }

  /** Sa place, à partir de 0. */
  get index(): number {
    return this.#index;
  }

  /** Les niveaux du jeu, dans l'ordre. */
  levels(): LevelChoice[] {
    return this.#levels.map((s, i) => ({ id: s.id, name: s.name, open: this.#isOpen(i), current: i === this.#index }));
  }

  /**
   * Les règles du niveau en cours, avec les compteurs qui continuent à leur valeur du moment
   * (`undefined` : une scène à visiter). « Rejouer » les remet donc comme à l'entrée du niveau.
   */
  setup(): PlaySetup | undefined {
    const { play } = this.level;
    if (!hasPlay(play)) return undefined;
    const kept = this.#entry.get(this.#index);
    if (!kept?.size) return play;
    return { ...play, counters: play.counters.map((c) => (this.#carries(c.name) && kept.has(c.name) ? { ...c, start: kept.get(c.name)! } : c)) };
  }

  /**
   * Ce qui s'ouvre avec ce résultat (`null` : pas de partie, la scène se visite). Le niveau suivant
   * est ouvert dès qu'il peut l'être, et le reste.
   */
  outcome(result: LevelResult | null): LevelOutcome {
    if (!this.several) return { next: null, over: false };
    const passed = this.#passed(result);
    const following = this.#levels[this.#index + 1];
    if (!following) return { next: null, over: passed };
    if (passed) this.#enter(this.#index + 1, result, true);
    return { next: this.#isOpen(this.#index + 1) ? { id: following.id, name: following.name } : null, over: false };
  }

  /** Passe au niveau suivant ; `false` s'il n'est pas ouvert (rien ne change). */
  next(result: LevelResult | null): boolean {
    const { next } = this.outcome(result);
    return next !== null && this.go(next.id, result);
  }

  /** Va à ce niveau, s'il est ouvert ; `false` sinon (rien ne change). */
  go(id: string, result: LevelResult | null): boolean {
    const to = this.#levels.findIndex((s) => s.id === id);
    if (to < 0 || !this.#isOpen(to)) return false;
    // Au choix du joueur, il n'y a pas d'ordre : les compteurs suivent, où qu'il aille.
    if (this.#flow.order === 'free' && to !== this.#index) this.#enter(to, result, false);
    this.#index = to;
    return true;
  }

  /** Recommence le jeu : retour au départ, compteurs remis à zéro, niveaux refermés. */
  restart(): void {
    this.#index = this.#first;
    this.#entry = new Map();
    this.#open = new Set(Array.from({ length: this.#first + 1 }, (_, i) => i));
  }

  #isOpen(i: number): boolean {
    return this.#flow.order === 'free' || this.#open.has(i);
  }

  #carries(name: string): boolean {
    return this.#flow.carry.includes(name);
  }

  /** Ce niveau est-il passé ? */
  #passed(result: LevelResult | null): boolean {
    if (this.#flow.order === 'free') return true;
    const mustWin = this.#flow.order === 'win';
    // Rien à gagner (une introduction, une salle à visiter) : on peut toujours continuer.
    if (!canEnd(this.level.play, mustWin)) return true;
    const ended = result?.ended;
    return !!ended && (ended.win || !mustWin);
  }

  /** Ouvre un niveau et retient avec quels compteurs on y entre. */
  #enter(to: number, result: LevelResult | null, open: boolean): void {
    const kept = new Map(this.#entry.get(this.#index) ?? []);
    const seen = new Set<string>();
    for (const c of result?.counters ?? []) {
      // Deux compteurs du même nom dans un niveau : le premier compte.
      if (!this.#carries(c.name) || seen.has(c.name)) continue;
      seen.add(c.name);
      kept.set(c.name, c.value);
    }
    this.#entry.set(to, kept);
    if (open) this.#open.add(to);
  }
}
