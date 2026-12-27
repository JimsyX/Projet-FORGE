/**
 * Les règles d'un jeu (14i), vues de la page : des phrases « Quand … → … » choisies dans des listes.
 *
 * En clair : ce sont des **données**, jamais du code. Elles sont rangées avec la scène (fichier de
 * scène v2 et plus, jeu `.forgejeu` v3 et plus) et appliquées par le moteur (engine-scene : play), au pas fixe et en
 * nombres entiers. Ce fichier vérifie les règles comme le moteur le fera (le moteur revérifie tout
 * quand même), lit les touches du clavier et la croix à l'écran.
 */
import type { EditorObject } from './editor.ts';

/** Les objets visés par une règle. */
export type PlayTarget = { kind: 'object'; id: number } | { kind: 'group'; name: string } | { kind: 'hero' } | { kind: 'it' };

export type PlayCompare = 'atLeast' | 'equal' | 'atMost';

/** Quand une règle se déclenche. */
export type PlayWhen =
  | { kind: 'start' }
  | { kind: 'every'; ms: number }
  | { kind: 'after'; ms: number }
  | { kind: 'button' }
  | { kind: 'tap'; target: PlayTarget }
  | { kind: 'touch'; a: PlayTarget; b: PlayTarget }
  | { kind: 'counter'; counter: number; cmp: PlayCompare; value: number };

/** Une action d'une règle. */
export type PlayAction =
  | { kind: 'hide'; target: PlayTarget }
  | { kind: 'show'; target: PlayTarget }
  /** Vitesse en mm/s sur chaque axe (zéro : s'arrête). */
  | { kind: 'move'; target: PlayTarget; velocity: [number, number, number] }
  /** Degrés par seconde (zéro : s'arrête). */
  | { kind: 'spin'; target: PlayTarget; speed: number }
  | { kind: 'return'; target: PlayTarget }
  | { kind: 'color'; target: PlayTarget; color: string }
  | { kind: 'count'; counter: number; op: 'add' | 'set'; value: number }
  /** `ms` = 0 : le texte reste jusqu'au suivant. */
  | { kind: 'say'; text: string; ms: number }
  | { kind: 'end'; win: boolean; text: string }
  | { kind: 'restart' }
  /** Saute de cette hauteur, en mm (14j) : le héros s'il est posé, un objet mobile à tout moment. */
  | { kind: 'jump'; target: PlayTarget; height: number }
  /**
   * Joue un son du jeu (14j, la clé de son fichier) depuis ces objets (on l'entend du côté où ils
   * sont) ; sans `target`, il s'entend partout pareil.
   */
  | { kind: 'sound'; sound: string; target?: PlayTarget }
  /** Lance cette musique de fond en boucle (14j) ; sans `sound`, l'arrête. */
  | { kind: 'music'; sound?: string }
  /**
   * Va tout droit vers `goal`, ou s'en éloigne (14p), en mm/s, jusqu'à nouvel ordre. `goal` : le héros,
   * un objet ou « celui-ci », jamais un groupe. `range` : seulement à moins de cette distance (en mm) ;
   * absente : toujours. `turn` : il se tourne vers où il va.
   */
  | { kind: 'chase' | 'flee'; target: PlayTarget; goal: PlayTarget; speed: number; range?: number; turn?: boolean }
  /** Va de sa place de départ jusqu'à `by` plus loin (en mm), revient, et recommence (14p). */
  | { kind: 'patrol'; target: PlayTarget; by: [number, number, number]; speed: number; turn?: boolean };

export interface PlayRule {
  when: PlayWhen;
  actions: PlayAction[];
}

export interface PlayCounter {
  /** De 1 à 16, unique. */
  id: number;
  name: string;
  start: number;
  /** Affiché pendant la partie. */
  shown: boolean;
}

export interface PlayHero {
  object: number;
  /** En mm/s. */
  speed: number;
  /** Il se tourne vers où il va (14p) ; absent : il garde son angle. */
  turn?: boolean;
}

/** La physique d'un jeu (14j) : sans elle, rien ne tombe et les objets se traversent. */
export interface PlayPhysics {
  /** En mm/s² (9 810 sur Terre, 1 620 sur la Lune, 0 : on flotte). */
  gravity: number;
}

/** Tout ce qu'il faut pour jouer une scène. */
export interface PlaySetup {
  hero?: PlayHero;
  physics?: PlayPhysics;
  counters: PlayCounter[];
  rules: PlayRule[];
}

/** Un son à jouer (14j), venu du moteur. */
export interface PlaySoundCue {
  sound: string;
  /** D'où il vient, en mètres ; `null` : partout pareil. */
  at: [number, number, number] | null;
  /** Le pas de la partie où il a été joué. */
  step: number;
}

/** Ce que la page doit faire entendre maintenant (14j). */
export interface PlaySounds {
  /** La caméra : où elle est, puis vers où elle regarde (en mètres). */
  listener: [number, number, number, number, number, number];
  /** La musique de fond (sa clé), ou `null`. */
  music: string | null;
  sounds: PlaySoundCue[];
  /** Le pas actuel de la partie (un son trop en retard n'est plus joué). */
  step: number;
}

/** Les échantillons d'un son décodé par le moteur (entrelacés, de -1 à 1). */
export interface SoundSamples {
  sampleRate: number;
  channels: number;
  samples: Float32Array;
}

/** L'état d'une partie, à afficher. */
export interface PlayState {
  steps: number;
  counters: { id: number; name: string; value: number; shown: boolean }[];
  message: string | null;
  ended: { win: boolean; text: string } | null;
  /** Un pas a dû laisser des actions de côté (trop d'objets visés à la fois). */
  overloaded: boolean;
  hero: boolean;
  /** La physique est allumée (14j). */
  physics: boolean;
  /** Change quand ce qu'il faut afficher change. */
  revision: number;
  /** Empreinte de l'état de la partie : deux parties identiques ont la même. */
  fingerprint: string;
}

/** Les mêmes limites que le moteur (engine-scene : play::rules). */
export const PLAY_LIMITS = {
  maxRules: 200,
  maxActions: 8,
  maxCounters: 16,
  maxCounterNameChars: 30,
  maxGroupChars: 40,
  maxTextChars: 120,
  minTimerMs: 100,
  maxTimerMs: 3_600_000,
  minHeroSpeed: 100,
  maxHeroSpeed: 20_000,
  maxVelocity: 50_000,
  maxSpin: 3_600,
  maxCount: 1_000_000_000,
  maxGravity: 50_000,
  maxMobile: 300,
  minJumpMm: 10,
  maxJumpMm: 10_000,
  minPace: 100,
  maxPace: 20_000,
  minRangeMm: 100,
  maxRangeMm: 1_000_000,
  maxPathMm: 500_000,
  maxWalkers: 60,
} as const;

/** Les gravités proposées (mm/s²). */
export const GRAVITIES: readonly { id: 'earth' | 'moon' | 'none'; label: string; gravity: number }[] = [
  { id: 'earth', label: 'Terre', gravity: 9_810 },
  { id: 'moon', label: 'Lune', gravity: 1_620 },
  { id: 'none', label: 'Aucune (on flotte)', gravity: 0 },
];

/** Les codes d'erreur du moteur, en français (les mêmes phrases que engine-scene). */
export const PLAY_MESSAGES: Record<string, string> = {
  'too-many-rules': `Un jeu a au plus ${PLAY_LIMITS.maxRules} règles.`,
  'too-many-actions': `Une règle a au plus ${PLAY_LIMITS.maxActions} actions.`,
  'no-action': 'Cette règle ne fait rien : ajoutez-lui une action.',
  'too-many-counters': `Un jeu a au plus ${PLAY_LIMITS.maxCounters} compteurs.`,
  'invalid-counter': 'Un compteur doit avoir un numéro de 1 à 16, un nom (30 caractères au plus) et une valeur de départ entre moins et plus un milliard.',
  'duplicate-counter': 'Deux compteurs ont le même numéro.',
  'unknown-counter': 'Ce compteur n’existe pas.',
  'unknown-object': 'Cet objet n’est plus dans la scène.',
  'invalid-group': 'Le nom du groupe n’est pas valable.',
  'unknown-group': 'Aucun objet de la scène n’est dans ce groupe.',
  'invalid-hero': 'Le héros doit être un objet de la scène, avec une vitesse de 0,1 à 20 m/s.',
  'no-hero': 'Cette règle parle du héros, mais le jeu n’en a pas.',
  'it-outside-trigger': '« Celui-ci » ne se dit que dans une règle « quand … touche … » ou « quand on touche … ».',
  'invalid-timer': 'Une durée va de 0,1 seconde à une heure.',
  'invalid-velocity': 'Une vitesse va jusqu’à 50 m/s sur chaque axe.',
  'invalid-spin': 'Une rotation va jusqu’à 10 tours par seconde.',
  'invalid-value': 'Une valeur va de moins à plus un milliard.',
  'invalid-text': 'Un texte a au plus 120 caractères, sans retour à la ligne ni caractère de contrôle.',
  'invalid-gravity': 'La gravité va de 0 à 50 m/s².',
  'too-many-mobile': `Un jeu a au plus ${PLAY_LIMITS.maxMobile} objets mobiles.`,
  'invalid-jump': 'Un saut va de 1 cm à 10 m de haut.',
  'no-gravity': '« Sauter » demande la gravité : allume la physique du jeu, avec une gravité.',
  'invalid-sound': 'Le son choisi n’est pas valable.',
  'unknown-sound': 'Ce son n’est plus dans le jeu.',
  'invalid-pace': 'Une poursuite, une fuite ou un aller-retour va de 0,1 à 20 m/s.',
  'invalid-range': 'Une distance va de 10 cm à 1 km (ou 0 : toujours).',
  'invalid-goal': 'On poursuit ou on fuit le héros ou un seul objet, pas un groupe.',
  'invalid-path': 'Un aller-retour doit aller quelque part, à 500 m au plus sur chaque axe.',
  'hero-steered': 'Le héros suit le joueur : il ne peut ni poursuivre, ni fuir, ni faire des allers-retours tout seul.',
  'too-many-walkers': `Avec la physique, au plus ${PLAY_LIMITS.maxWalkers} objets peuvent poursuivre ou fuir.`,
  'invalid-rules': 'Les règles du jeu sont illisibles.',
  'not-editing': 'Une partie se joue dans la scène « éditeur ».',
};

export class PlayError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** La règle en cause (à partir de 0), si c'est une règle. */
    readonly rule?: number,
  ) {
    super(rule === undefined ? message : `Règle ${rule + 1} : ${message}`);
    this.name = 'PlayError';
  }
}

/** Une erreur du moteur (« code: Règle 2 : message ») devient une {@link PlayError}. */
export function toPlayError(error: unknown): PlayError {
  if (error instanceof PlayError) return error;
  const text = error instanceof Error ? error.message : String(error);
  const match = /^([a-z-]+): (?:Règle (\d+) : )?(.*)$/s.exec(text);
  if (!match) return new PlayError('invalid-rules', text);
  const code = match[1]!;
  const rule = match[2] === undefined ? undefined : Number(match[2]) - 1;
  return new PlayError(code, PLAY_MESSAGES[code] ?? match[3]!, rule);
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** Un nom bien formé : pas vide, pas trop long, sans caractère de contrôle ni espace autour. */
export function cleanName(name: unknown, max: number): name is string {
  if (typeof name !== 'string') return false;
  const chars = [...name].length;
  return chars > 0 && chars <= max && !CONTROL.test(name) && name.trim() === name;
}

const cleanText = (text: unknown): text is string => typeof text === 'string' && [...text].length <= PLAY_LIMITS.maxTextChars && !CONTROL.test(text);
const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Une clé de son (14j) : comme celle d'un modèle, de 1 à 64 chiffres, minuscules et tirets. */
export const soundKeyOk = (key: unknown): key is string => typeof key === 'string' && /^[0-9a-z-]{1,64}$/.test(key);
const timerOk = (ms: unknown): ms is number => isInt(ms, PLAY_LIMITS.minTimerMs, PLAY_LIMITS.maxTimerMs);
const valueOk = (v: unknown): v is number => isInt(v, -PLAY_LIMITS.maxCount, PLAY_LIMITS.maxCount);

/**
 * `true` si la scène a un héros, des compteurs, des règles ou la physique : elle se joue alors en
 * mode jeu.
 */
export function hasPlay(setup: PlaySetup | undefined): setup is PlaySetup {
  return setup !== undefined && (setup.rules.length > 0 || setup.counters.length > 0 || setup.hero !== undefined || setup.physics !== undefined);
}

/** Les sons que les règles jouent (14j) : leurs clés, chacune une fois, rangées. */
export function playSoundKeys(setup: PlaySetup | undefined): string[] {
  const keys = new Set<string>();
  for (const rule of setup?.rules ?? []) {
    for (const a of rule.actions) if ((a.kind === 'sound' || a.kind === 'music') && a.sound !== undefined) keys.add(a.sound);
  }
  return [...keys].sort();
}

/** Les actions venues avec 14j : une scène qui en a s'écrit en version 3. */
export const usesPhysicsOrSound = (setup: PlaySetup | undefined) => setup?.physics !== undefined || (setup?.rules ?? []).some((r) => r.actions.some((a) => a.kind === 'jump' || a.kind === 'sound' || a.kind === 'music'));

/** Ce qui est venu avec 14p (poursuivre, fuir, aller-retour, se tourner) : une scène qui en a s'écrit en version 7. */
export const usesSteering = (setup: PlaySetup | undefined) =>
  setup?.hero?.turn === true || (setup?.rules ?? []).some((r) => r.actions.some((a) => a.kind === 'chase' || a.kind === 'flee' || a.kind === 'patrol'));

/** Cette cible peut-elle désigner cet objet ? « Celui-ci » est un objet du déclencheur. */
function mayAim(rule: PlayRule, target: PlayTarget, object: EditorObject): boolean {
  switch (target.kind) {
    case 'object':
      return target.id === object.id;
    case 'group':
      return target.name === object.group;
    case 'hero':
      return false;
    case 'it': {
      const from = rule.when.kind === 'tap' ? rule.when.target : rule.when.kind === 'touch' ? rule.when.b : undefined;
      return from !== undefined && from.kind !== 'it' && mayAim(rule, from, object);
    }
  }
}

/**
 * Avec la physique, combien d'objets marchent d'eux-mêmes (14p) : les objets fixes qu'une règle peut
 * faire poursuivre ou fuir. Le moteur compte pareil (engine-scene : `PlaySetup::walks`).
 */
export function countWalkers(setup: PlaySetup, objects: readonly EditorObject[]): number {
  if (!setup.physics) return 0;
  return objects.filter((o) => o.body === undefined && o.id !== setup.hero?.object && setup.rules.some((r) => r.actions.some((a) => (a.kind === 'chase' || a.kind === 'flee') && mayAim(r, a.target, o)))).length;
}

/** Le jeu a-t-il une règle « quand on appuie sur le bouton » ? */
export const usesButton = (setup: PlaySetup) => setup.rules.some((r) => r.when.kind === 'button');

/** Comment {@link checkPlay} vérifie. */
export interface CheckPlayOptions {
  /**
   * `false` : un brouillon (l'éditeur, la scène gardée sur l'appareil). La forme et les valeurs
   * sont vérifiées, mais pas ce que les règles désignent (un objet supprimé depuis, un groupe vidé,
   * un compteur retiré, la gravité éteinte sous un « sauter », trop d'objets mobiles…) : l'éditeur le
   * signale avec {@link playProblems}, sans rien perdre. Un jeu se vérifie toujours en entier (par
   * défaut `true`).
   */
  strict?: boolean;
}

/**
 * Vérifie les règles (venues d'un fichier ou de l'éditeur) pour ces objets, comme le moteur le
 * fera, et en renvoie une copie propre (sans clé inconnue). Lève une {@link PlayError} sinon.
 */
export function checkPlay(value: unknown, objects: readonly EditorObject[], { strict = true }: CheckPlayOptions = {}): PlaySetup {
  const L = PLAY_LIMITS;
  const unreadable = (why: string) => new PlayError('invalid-rules', `${PLAY_MESSAGES['invalid-rules']} (${why})`);
  const only = (o: Record<string, unknown>, keys: readonly string[], what: string) => {
    for (const k of Object.keys(o)) if (!keys.includes(k)) throw unreadable(`${what} : « ${k} » inconnu`);
  };
  if (!isRecord(value)) throw unreadable('pas un objet');
  only(value, ['hero', 'physics', 'counters', 'rules'], 'les règles');
  const ids = new Set(objects.map((o) => o.id));
  const groups = new Set(objects.flatMap((o) => (o.group ? [o.group] : [])));

  const counters: PlayCounter[] = [];
  const rawCounters = value.counters ?? [];
  if (!Array.isArray(rawCounters)) throw unreadable('compteurs');
  if (rawCounters.length > L.maxCounters) throw new PlayError('too-many-counters', PLAY_MESSAGES['too-many-counters']!);
  for (const c of rawCounters) {
    if (!isRecord(c)) throw unreadable('compteur');
    only(c, ['id', 'name', 'start', 'shown'], 'un compteur');
    if (!isInt(c.id, 1, L.maxCounters) || !cleanName(c.name, L.maxCounterNameChars) || !valueOk(c.start) || typeof c.shown !== 'boolean') {
      throw new PlayError('invalid-counter', PLAY_MESSAGES['invalid-counter']!);
    }
    if (counters.some((k) => k.id === c.id)) throw new PlayError('duplicate-counter', PLAY_MESSAGES['duplicate-counter']!);
    counters.push({ id: c.id, name: c.name, start: c.start, shown: c.shown });
  }

  let hero: PlayHero | undefined;
  if (value.hero !== undefined) {
    const h = value.hero;
    if (!isRecord(h)) throw unreadable('héros');
    only(h, ['object', 'speed', 'turn'], 'le héros');
    if (h.turn !== undefined && typeof h.turn !== 'boolean') throw unreadable('le héros se tourne');
    if (!isInt(h.object, 0, 0xffff_ffff) || (strict && !ids.has(h.object)) || !isInt(h.speed, L.minHeroSpeed, L.maxHeroSpeed)) {
      throw new PlayError('invalid-hero', PLAY_MESSAGES['invalid-hero']!);
    }
    hero = { object: h.object, speed: h.speed, ...(h.turn ? { turn: true } : {}) };
  }

  let physics: PlayPhysics | undefined;
  if (value.physics !== undefined) {
    const p = value.physics;
    if (!isRecord(p)) throw unreadable('physique');
    only(p, ['gravity'], 'la physique');
    if (!isInt(p.gravity, 0, L.maxGravity)) throw new PlayError('invalid-gravity', PLAY_MESSAGES['invalid-gravity']!);
    if (strict && objects.filter((o) => o.body === 'mobile').length > L.maxMobile) throw new PlayError('too-many-mobile', PLAY_MESSAGES['too-many-mobile']!);
    physics = { gravity: p.gravity };
  }
  const gravity = (physics?.gravity ?? 0) > 0;

  const rawRules = value.rules ?? [];
  if (!Array.isArray(rawRules)) throw unreadable('règles');
  if (rawRules.length > L.maxRules) throw new PlayError('too-many-rules', PLAY_MESSAGES['too-many-rules']!);
  const rules: PlayRule[] = rawRules.map((raw, index) => {
    const fail = (code: string) => new PlayError(code, PLAY_MESSAGES[code]!, index);
    const counter = (id: unknown): number => {
      if (!isInt(id, 1, L.maxCounters) || (strict && !counters.some((c) => c.id === id))) throw fail('unknown-counter');
      return id;
    };
    const target = (t: unknown, itAllowed: boolean): PlayTarget => {
      if (!isRecord(t)) throw unreadable(`règle ${index + 1} : cible`);
      switch (t.kind) {
        case 'object':
          only(t, ['kind', 'id'], 'une cible');
          if (!isInt(t.id, 0, 0xffff_ffff) || (strict && !ids.has(t.id))) throw fail('unknown-object');
          return { kind: 'object', id: t.id };
        case 'group':
          only(t, ['kind', 'name'], 'une cible');
          if (!cleanName(t.name, L.maxGroupChars)) throw fail('invalid-group');
          if (strict && !groups.has(t.name)) throw fail('unknown-group');
          return { kind: 'group', name: t.name };
        case 'hero':
          only(t, ['kind'], 'une cible');
          if (strict && !hero) throw fail('no-hero');
          return { kind: 'hero' };
        case 'it':
          only(t, ['kind'], 'une cible');
          if (strict && !itAllowed) throw fail('it-outside-trigger');
          return { kind: 'it' };
        default:
          throw unreadable(`règle ${index + 1} : cible`);
      }
    };
    // Ce qui se conduit tout seul (14p) : jamais le héros, que le joueur dirige.
    const steered = (t: unknown, speed: unknown, itAllowed: boolean): PlayTarget => {
      const found = target(t, itAllowed);
      if (strict && (found.kind === 'hero' || (found.kind === 'object' && found.id === hero?.object))) throw fail('hero-steered');
      if (!isInt(speed, L.minPace, L.maxPace)) throw fail('invalid-pace');
      return found;
    };
    const turns = (turn: unknown) => {
      if (turn !== undefined && typeof turn !== 'boolean') throw unreadable(`règle ${index + 1} : se tourne`);
      return turn ? { turn: true } : {};
    };
    if (!isRecord(raw)) throw unreadable(`règle ${index + 1}`);
    only(raw, ['when', 'actions'], 'une règle');
    const w = raw.when;
    if (!isRecord(w)) throw unreadable(`règle ${index + 1} : déclencheur`);
    let when: PlayWhen;
    switch (w.kind) {
      case 'start':
      case 'button':
        only(w, ['kind'], 'un déclencheur');
        when = { kind: w.kind };
        break;
      case 'every':
      case 'after':
        only(w, ['kind', 'ms'], 'un déclencheur');
        if (!timerOk(w.ms)) throw fail('invalid-timer');
        when = { kind: w.kind, ms: w.ms };
        break;
      case 'tap':
        only(w, ['kind', 'target'], 'un déclencheur');
        when = { kind: 'tap', target: target(w.target, false) };
        break;
      case 'touch':
        only(w, ['kind', 'a', 'b'], 'un déclencheur');
        when = { kind: 'touch', a: target(w.a, false), b: target(w.b, false) };
        break;
      case 'counter':
        only(w, ['kind', 'counter', 'cmp', 'value'], 'un déclencheur');
        if (w.cmp !== 'atLeast' && w.cmp !== 'equal' && w.cmp !== 'atMost') throw unreadable(`règle ${index + 1} : comparaison`);
        {
          const c = counter(w.counter);
          if (!valueOk(w.value)) throw fail('invalid-value');
          when = { kind: 'counter', counter: c, cmp: w.cmp, value: w.value };
        }
        break;
      default:
        throw unreadable(`règle ${index + 1} : déclencheur`);
    }
    const itAllowed = when.kind === 'tap' || when.kind === 'touch';
    if (!Array.isArray(raw.actions)) throw unreadable(`règle ${index + 1} : actions`);
    if (raw.actions.length === 0) throw fail('no-action');
    if (raw.actions.length > L.maxActions) throw fail('too-many-actions');
    const actions = raw.actions.map((a): PlayAction => {
      if (!isRecord(a)) throw unreadable(`règle ${index + 1} : action`);
      switch (a.kind) {
        case 'hide':
        case 'show':
        case 'return':
          only(a, ['kind', 'target'], 'une action');
          return { kind: a.kind, target: target(a.target, itAllowed) };
        case 'move': {
          only(a, ['kind', 'target', 'velocity'], 'une action');
          const t = target(a.target, itAllowed);
          const v = a.velocity;
          if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => isInt(n, -L.maxVelocity, L.maxVelocity))) throw fail('invalid-velocity');
          const [x, y, z] = v as [number, number, number];
          return { kind: 'move', target: t, velocity: [x, y, z] };
        }
        case 'spin': {
          only(a, ['kind', 'target', 'speed'], 'une action');
          const t = target(a.target, itAllowed);
          if (!isInt(a.speed, -L.maxSpin, L.maxSpin)) throw fail('invalid-spin');
          return { kind: 'spin', target: t, speed: a.speed };
        }
        case 'color': {
          only(a, ['kind', 'target', 'color'], 'une action');
          const t = target(a.target, itAllowed);
          if (typeof a.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(a.color)) throw unreadable(`règle ${index + 1} : couleur`);
          return { kind: 'color', target: t, color: a.color.toLowerCase() };
        }
        case 'count': {
          only(a, ['kind', 'counter', 'op', 'value'], 'une action');
          const c = counter(a.counter);
          if (a.op !== 'add' && a.op !== 'set') throw unreadable(`règle ${index + 1} : opération`);
          if (!valueOk(a.value)) throw fail('invalid-value');
          return { kind: 'count', counter: c, op: a.op, value: a.value };
        }
        case 'say':
          only(a, ['kind', 'text', 'ms'], 'une action');
          if (!cleanText(a.text)) throw fail('invalid-text');
          if (a.ms !== 0 && !timerOk(a.ms)) throw fail('invalid-timer');
          return { kind: 'say', text: a.text, ms: a.ms as number };
        case 'end':
          only(a, ['kind', 'win', 'text'], 'une action');
          if (typeof a.win !== 'boolean') throw unreadable(`règle ${index + 1} : fin`);
          if (!cleanText(a.text)) throw fail('invalid-text');
          return { kind: 'end', win: a.win, text: a.text };
        case 'restart':
          only(a, ['kind'], 'une action');
          return { kind: 'restart' };
        case 'sound': {
          only(a, ['kind', 'sound', 'target'], 'une action');
          const t = a.target === undefined ? undefined : target(a.target, itAllowed);
          // Un brouillon peut attendre qu'on choisisse le son (« ») ; une clé fausse, jamais.
          if (!soundKeyOk(a.sound) && (strict || a.sound !== '')) throw fail('invalid-sound');
          return { kind: 'sound', sound: a.sound, ...(t ? { target: t } : {}) };
        }
        case 'music':
          only(a, ['kind', 'sound'], 'une action');
          if (a.sound !== undefined && !soundKeyOk(a.sound)) throw fail('invalid-sound');
          return a.sound === undefined ? { kind: 'music' } : { kind: 'music', sound: a.sound };
        case 'jump': {
          only(a, ['kind', 'target', 'height'], 'une action');
          const t = target(a.target, itAllowed);
          if (!isInt(a.height, L.minJumpMm, L.maxJumpMm)) throw fail('invalid-jump');
          if (strict && !gravity) throw fail('no-gravity');
          return { kind: 'jump', target: t, height: a.height };
        }
        case 'chase':
        case 'flee': {
          only(a, ['kind', 'target', 'goal', 'speed', 'range', 'turn'], 'une action');
          const t = steered(a.target, a.speed, itAllowed);
          if (isRecord(a.goal) && a.goal.kind === 'group') throw fail('invalid-goal');
          const goal = target(a.goal, itAllowed);
          if (a.range !== undefined && a.range !== 0 && !isInt(a.range, L.minRangeMm, L.maxRangeMm)) throw fail('invalid-range');
          return { kind: a.kind, target: t, goal, speed: a.speed as number, ...(a.range ? { range: a.range } : {}), ...turns(a.turn) };
        }
        case 'patrol': {
          only(a, ['kind', 'target', 'by', 'speed', 'turn'], 'une action');
          const t = steered(a.target, a.speed, itAllowed);
          const by = a.by;
          if (!Array.isArray(by) || by.length !== 3 || !by.every((n) => isInt(n, -L.maxPathMm, L.maxPathMm)) || by.every((n) => n === 0)) throw fail('invalid-path');
          const [x, y, z] = by as [number, number, number];
          return { kind: 'patrol', target: t, by: [x, y, z], speed: a.speed as number, ...turns(a.turn) };
        }
        default:
          throw unreadable(`règle ${index + 1} : action`);
      }
    });
    return { when, actions };
  });
  const setup: PlaySetup = { ...(hero ? { hero } : {}), ...(physics ? { physics } : {}), counters, rules };
  if (strict && countWalkers(setup, objects) > L.maxWalkers) throw new PlayError('too-many-walkers', PLAY_MESSAGES['too-many-walkers']!);
  return setup;
}

/**
 * Comment jouer, en une phrase, selon ce que le jeu utilise : le héros (sinon on tourne autour de
 * la scène), le bouton A, toucher un objet. Le même texte dans Boreal et dans ▶ Jouer de Forge.
 */
export function playerHelp(setup?: PlaySetup): string {
  const parts = [setup?.hero ? 'Flèches ou ZQSD (ou la croix à l’écran) pour te déplacer' : 'Glisse pour tourner autour, pince (ou la molette) pour t’approcher'];
  if (setup && usesButton(setup)) parts.push('espace (ou le bouton A) pour l’action');
  if (setup?.rules.some((r) => r.when.kind === 'tap')) parts.push('touche un objet pour agir sur lui');
  return `${parts.join(' ; ')}.${setup ? ' Échap ou ⏸ : pause.' : ''} Une manette marche aussi.`;
}

/** Comment jouer à la manette (14n-3), selon ce dont ce jeu se sert (`controls.ts`). */
export function gamepadHelp(setup?: PlaySetup): string {
  const parts = [`stick ou croix pour ${setup?.hero ? 'te déplacer' : 'tourner autour'}`];
  if (setup && usesButton(setup)) parts.push('A pour l’action');
  if (setup?.rules.some((r) => r.when.kind === 'tap')) parts.push(`stick droit pour viser, ${usesButton(setup) ? 'X' : 'A'} pour toucher`);
  return `À la manette : ${[...parts, 'gâchettes pour t’approcher', 'Start pour la pause'].join(' ; ')}.`;
}

/**
 * Ce qui empêche ce brouillon de règles de se jouer, règle par règle (vide : il se joue). Le héros
 * et les compteurs d'abord (sans numéro de règle), puis la première faute de chaque règle, avec son
 * numéro : l'éditeur la montre sous la phrase en cause.
 */
export function playProblems(setup: PlaySetup, objects: readonly EditorObject[]): PlayError[] {
  const problems: PlayError[] = [];
  const asError = (e: unknown, rule?: number) => {
    const error = toPlayError(e);
    // Chaque règle est vérifiée seule : son numéro vient d'ici, pas du message.
    const message = PLAY_MESSAGES[error.code] && error.code !== 'invalid-rules' ? PLAY_MESSAGES[error.code]! : error.message.replace(/^Règle \d+ : /, '').replace(/\(règle \d+ : /, '(');
    return new PlayError(error.code, message, rule);
  };
  const header = (hero: PlayHero | undefined, physics: PlayPhysics | undefined) =>
    checkPlay({ ...(hero ? { hero } : {}), ...(physics ? { physics } : {}), counters: setup.counters, rules: [] }, objects);
  let hero = setup.hero;
  let physics = setup.physics;
  // Les règles se vérifient avec ces objets : sans leur corps si la scène a trop d'objets mobiles
  // (c'est déjà dit une fois, en tête).
  let ruleObjects = objects;
  try {
    header(hero, physics);
  } catch (e) {
    problems.push(asError(e));
    try {
      header(undefined, undefined);
    } catch {
      return problems;
    }
    // Un héros qui n'est plus dans la scène : ses règles le disent aussi (« le jeu n'en a pas »).
    try {
      header(hero, undefined);
    } catch {
      hero = undefined;
    }
    if (physics) {
      try {
        header(undefined, physics);
      } catch (p) {
        const error = asError(p);
        if (error.code !== problems[0]!.code) problems.push(error);
        if (error.code === 'too-many-mobile') ruleObjects = objects.map(({ body: _body, ...o }) => o);
        else physics = undefined;
      }
    }
  }
  if (setup.rules.length > PLAY_LIMITS.maxRules) problems.push(new PlayError('too-many-rules', PLAY_MESSAGES['too-many-rules']!));
  setup.rules.forEach((rule, index) => {
    try {
      checkPlay({ ...(hero ? { hero } : {}), ...(physics ? { physics } : {}), counters: setup.counters, rules: [rule] }, ruleObjects);
    } catch (e) {
      const error = asError(e, index);
      // Les poursuivants se comptent sur tout le jeu, une fois, plus bas.
      if (error.code !== 'too-many-walkers') problems.push(error);
    }
  });
  if (countWalkers(setup, objects) > PLAY_LIMITS.maxWalkers) problems.push(new PlayError('too-many-walkers', PLAY_MESSAGES['too-many-walkers']!));
  return problems;
}

/**
 * Une ligne qui résume la partie (compteurs, fin) : pour le journal d'Android et les essais.
 * Ex. « partie : Score=3 · fin : gagné (Gagné !) ». Une partie finie avec la physique donne aussi
 * son empreinte (« · empreinte 2f5f… ») : la même sur chaque appareil.
 */
export function playSummary(state: Pick<PlayState, 'counters' | 'ended'> & Partial<Pick<PlayState, 'physics' | 'fingerprint'>>): string {
  const counters = state.counters.map((c) => `${c.name}=${c.value}`).join(' ');
  const end = state.ended ? ` · fin : ${state.ended.win ? 'gagné' : 'perdu'} (${state.ended.text})` : '';
  const print = state.ended && state.physics && state.fingerprint ? ` · empreinte ${state.fingerprint}` : '';
  return `partie : ${counters || 'sans compteur'}${end}${print}`;
}

/* ------------------------------------------------------------------------------------------ */
/* Manette : clavier et croix à l'écran                                                       */
/* ------------------------------------------------------------------------------------------ */

/**
 * Les touches de direction, par position sur le clavier (`KeyboardEvent.code`) : les flèches, et
 * ZQSD sur un clavier AZERTY (WASD sur un QWERTY, ce sont les mêmes touches).
 */
export const DIRECTION_KEYS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
  KeyA: [-1, 0],
  KeyD: [1, 0],
  KeyW: [0, 1],
  KeyS: [0, -1],
};

/** Les touches du bouton d'action. */
export const ACTION_KEYS: readonly string[] = ['Space', 'Enter', 'NumpadEnter'];

/** La direction des touches enfoncées (`dy` = 1 : vers le haut de l'écran). */
export function keysDirection(pressed: Iterable<string>): { dx: number; dy: number } {
  let x = 0;
  let y = 0;
  const seen = new Set<string>();
  for (const code of pressed) {
    const d = DIRECTION_KEYS[code];
    // Flèche gauche et Q ensemble ne vont pas deux fois plus vite.
    if (!d || seen.has(`${d[0]},${d[1]}`)) continue;
    seen.add(`${d[0]},${d[1]}`);
    x += d[0];
    y += d[1];
  }
  return { dx: Math.sign(x), dy: Math.sign(y) };
}

/** Au centre de la croix (cette part du rayon), le héros ne bouge pas. */
export const PAD_DEAD_ZONE = 0.3;

/**
 * La direction d'un doigt sur la croix : `x`, `y` en pixels depuis son centre (Y vers le bas, comme
 * l'écran), `radius` son rayon. Huit directions, une par huitième de tour.
 */
export function padDirection(x: number, y: number, radius: number): { dx: number; dy: number } {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !(radius > 0) || Math.hypot(x, y) < radius * PAD_DEAD_ZONE) return { dx: 0, dy: 0 };
  const sector = Math.round(Math.atan2(-y, x) / (Math.PI / 4));
  const dirs: Record<number, [number, number]> = { 0: [1, 0], 1: [1, 1], 2: [0, 1], 3: [-1, 1], 4: [-1, 0], [-4]: [-1, 0], [-3]: [-1, -1], [-2]: [0, -1], [-1]: [1, -1] };
  const [dx, dy] = dirs[sector] ?? [0, 0];
  return { dx, dy };
}
