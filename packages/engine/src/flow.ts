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
 *
 * 14n-2 : une partie se garde ({@link RunProgress}) et se reprend : le niveau atteint, ceux qui sont
 * ouverts, et les compteurs qu'on avait en y entrant. Les niveaux y sont désignés par leur numéro et les
 * compteurs par leur nom : une nouvelle version du jeu, avec un niveau de plus ou rangé autrement, reprend
 * donc la partie au bon endroit.
 */
import type { Game, GameScene } from './game.ts';
import { cleanName, hasPlay, PLAY_LIMITS, type PlaySetup, type PlayState } from './play.ts';
import type { GameRecord, RecordEntry } from './record.ts';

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

/** Une partie gardée (14n-2) : de quoi la reprendre à l'entrée du niveau atteint. */
export interface RunProgress {
  /** Le niveau où continuer. */
  level: string;
  /** Les niveaux ouverts, avec les compteurs qui continuent, à leur valeur d'entrée. */
  open: { id: string; counters: Record<string, number> }[];
  /** Le jeu a été fini. */
  done?: true;
}

/** Au plus tant de niveaux dans une partie gardée (bien plus qu'un jeu n'en a). */
const MAX_KEPT_LEVELS = 64;
const isLevelId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 40;
const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Relit une partie gardée : une copie propre, ou `null` si elle est abîmée. */
export function checkProgress(value: unknown): RunProgress | null {
  if (!isPlain(value)) return null;
  const { level, open, done } = value;
  if (!isLevelId(level) || !Array.isArray(open) || open.length > MAX_KEPT_LEVELS) return null;
  const kept: RunProgress['open'] = [];
  for (const o of open as unknown[]) {
    if (!isPlain(o) || !isLevelId(o.id) || !isPlain(o.counters)) return null;
    const counters = Object.entries(o.counters);
    if (counters.length > MAX_CARRY || !counters.every(([name, v]) => cleanName(name, PLAY_LIMITS.maxCounterNameChars) && Number.isInteger(v) && Math.abs(v as number) <= PLAY_LIMITS.maxCount)) return null;
    kept.push({ id: o.id, counters: Object.fromEntries(counters) as Record<string, number> });
  }
  return { level, open: kept, ...(done === true ? { done } : {}) };
}

/** Le record est celui du jeu entier (sinon, celui d'un niveau, rangé sous son numéro). */
export const WHOLE_GAME = '*';

/** Une partie d'un jeu, niveau après niveau. */
export class GameRun {
  readonly #levels: readonly GameScene[];
  readonly #flow: GameFlow;
  readonly #record: GameRecord | undefined;
  readonly #first: number;
  #index: number;
  #open = new Set<number>();
  /** Les compteurs qui continuent, à l'entrée de chaque niveau déjà ouvert. */
  #entry = new Map<number, ReadonlyMap<string, number>>();
  /** On a changé de niveau depuis le début : il y a quelque chose à garder. */
  #moved = false;

  /** `start` : commencer à ce niveau (la scène de départ du jeu sinon) ; ceux d'avant sont ouverts. */
  constructor(game: Pick<Game, 'scenes' | 'entry' | 'flow' | 'record'>, start: string = game.entry) {
    this.#levels = game.scenes;
    this.#flow = game.flow ?? DEFAULT_FLOW;
    this.#record = game.record;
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
    if (to !== this.#index) this.#moved = true;
    this.#index = to;
    return true;
  }

  /** Recommence le jeu : retour au départ, compteurs remis à zéro, niveaux refermés. */
  restart(): void {
    this.#index = this.#first;
    this.#entry = new Map();
    this.#open = new Set(Array.from({ length: this.#first + 1 }, (_, i) => i));
    this.#moved = false;
  }

  /**
   * La partie à garder en ce moment ; `null` s'il n'y a encore rien à reprendre (un seul niveau, ou le
   * premier pas encore passé). Sur l'écran de fin d'un niveau passé, c'est le suivant qu'on reprendra.
   */
  progress(result: LevelResult | null): RunProgress | null {
    const { next, over } = result?.ended ? this.outcome(result) : { next: null, over: false };
    if (!this.several || !(this.#moved || next || over)) return null;
    const open = this.#levels.flatMap((s, i) => (this.#open.has(i) || this.#entry.has(i) ? [{ id: s.id, counters: Object.fromEntries(this.#entry.get(i) ?? []) }] : []));
    return { level: next?.id ?? this.level.id, open, ...(over ? { done: true as const } : {}) };
  }

  /**
   * Reprend une partie gardée ; `false` s'il n'y a rien à y reprendre (rien ne change). Un niveau qui
   * n'existe plus dans cette version du jeu est oublié ; si c'était le niveau atteint, on reprend au plus
   * avancé de ceux qui restent.
   */
  resume(progress: RunProgress): boolean {
    if (!this.several) return false;
    const open = new Set(this.#open);
    const entry = new Map<number, ReadonlyMap<string, number>>();
    for (const { id, counters } of progress.open) {
      const i = this.#levels.findIndex((s) => s.id === id);
      if (i < 0) continue;
      open.add(i);
      entry.set(i, new Map(Object.entries(counters).filter(([name]) => this.#carries(name))));
    }
    const reached = this.#levels.findIndex((s) => s.id === progress.level);
    const index = reached >= 0 ? reached : Math.max(...open);
    // Au choix du joueur, tout est toujours ouvert : seuls comptent le niveau et ses compteurs.
    const opened = this.#flow.order !== 'free' && open.size > this.#first + 1;
    if (index === this.#first && !opened && !entry.get(index)?.size) return false;
    // Ceux d'avant sont ouverts, même s'ils ont été ajoutés ou déplacés depuis.
    for (let i = 0; i <= index; i++) open.add(i);
    this.#open = open;
    this.#entry = entry;
    this.#index = index;
    this.#moved = true;
    return true;
  }

  /**
   * Où se range le record de ce niveau (celui en cours sinon) : un seul pour le jeu si son compteur
   * continue d'un niveau à l'autre, un par niveau sinon ; `null` si rien n'y est compté.
   */
  recordPlace(id: string = this.level.id): { key: string; place?: string } | null {
    if (!this.#record) return null;
    if (!this.several || this.#carries(this.#record.counter)) return { key: WHOLE_GAME };
    const level = this.#levels.find((s) => s.id === id);
    return level && this.#counts(level, this.#record.counter) ? { key: level.id, place: level.name } : null;
  }

  /**
   * Ce que cette fin de partie vaut pour le record ; `null` si elle ne compte pas. Le plus grand compte
   * toujours, gagné ou perdu. Le plus petit, seulement si la partie est allée au bout : perdre vite, ou
   * s'arrêter au premier niveau, ne fait pas un record.
   */
  score(result: LevelResult): { key: string; entry: RecordEntry } | null {
    const record = this.#record;
    const where = this.recordPlace();
    const counter = record && result.counters.find((c) => c.name === record.counter);
    if (!record || !where || !counter || !result.ended) return null;
    if (record.best === 'low') {
      if (!result.ended.win && canEnd(this.level.play, true)) return null;
      if (this.several && where.key === WHOLE_GAME && !this.outcome(result).over) return null;
    }
    return { key: where.key, entry: { name: record.counter, goal: record.best, value: counter.value, ...(where.place ? { place: where.place } : {}) } };
  }

  /** Les compteurs qui continuent, à l'entrée du niveau en cours (pour les montrer avant de reprendre). */
  carried(): { name: string; value: number }[] {
    return (this.setup()?.counters ?? []).filter((c) => c.shown && this.#carries(c.name)).map((c) => ({ name: c.name, value: c.start }));
  }

  #counts(level: GameScene, counter: string): boolean {
    return hasPlay(level.play) && level.play.counters.some((c) => c.name === counter);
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
