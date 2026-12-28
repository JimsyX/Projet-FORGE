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
  /** `to` (14p-2) : un temps tiré au sort de `ms` à `to`, à chaque fois ; absent : toujours `ms`. */
  | { kind: 'every'; ms: number; to?: number }
  | { kind: 'after'; ms: number }
  | { kind: 'button' }
  | { kind: 'tap'; target: PlayTarget }
  | { kind: 'touch'; a: PlayTarget; b: PlayTarget }
  /**
   * Quand le héros retombe sur l'un de ces objets, par le dessus (14p-3) : « celui-ci » est cet objet. Pour
   * eux, « quand … touche … » ne se déclenche alors pas : sauter sur un ennemi n'est pas le toucher.
   */
  | { kind: 'land'; target: PlayTarget }
  | { kind: 'counter'; counter: number; cmp: PlayCompare; value: number };

/** « Seulement si… » (14p-2) : ce qu'il faut en plus quand la règle se déclenche. */
export type PlayCondition =
  /** Ce compteur a la bonne valeur à ce moment-là. */
  | { kind: 'counter'; counter: number; cmp: PlayCompare; value: number }
  /** Une chance sur `of`, tirée à chaque fois. */
  | { kind: 'chance'; of: number };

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
  /**
   * `ms` = 0 : le texte reste jusqu'au suivant. `who` (14q-2) : qui le dit, dans une bulle près de sa tête, et
   * sa bouche suit les lettres. `voice` : sa voix enregistrée (la clé d'un son) ; la bouche suit alors le son.
   */
  | { kind: 'say'; text: string; ms: number; who?: PlayTarget; voice?: string }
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
  | { kind: 'patrol'; target: PlayTarget; by: [number, number, number]; speed: number; turn?: boolean }
  /**
   * Fait apparaître une copie (14p-2). `what` : un objet, ou un groupe (l'un de ses objets est tiré au
   * sort), jamais le héros ; il devient un **modèle** : dans la partie, on ne voit que ses copies, qui
   * suivent ses règles. `at` : où, un objet ou l'un des objets d'un groupe ; `spread` : quelque part
   * sur lui, au hasard, sinon exactement à sa place. `velocity` : sa vitesse de départ en mm/s ;
   * absente : les ordres donnés au modèle. `most` : au plus tant à la fois, au-delà rien n'apparaît.
   */
  | { kind: 'spawn'; what: PlayTarget; at: PlayTarget; spread?: boolean; velocity?: [number, number, number]; most: number }
  /**
   * Il reprendra d'ici (14p-3) : « remettre à sa place » le ramènera là où est `at` (le héros, un objet ou
   * « celui-ci », jamais un groupe), jusqu'à ce que la partie recommence. Sur lui, s'il est plein.
   */
  | { kind: 'resume'; target: PlayTarget; at: PlayTarget }
  /** Fait un geste (14p-4), pour le regarder seulement : ce sont les autres actions qui en décident l'effet. */
  | { kind: 'gesture'; target: PlayTarget; gesture: PlayGesture }
  /**
   * Montre une expression sur son visage (14q-2) pendant `ms`, puis revient à la sienne ; 0 : jusqu'à la
   * prochaine. Sans effet sur ce qui n'a pas de visage.
   */
  | { kind: 'feel'; target: PlayTarget; mood: PlayFeeling; ms: number };

/** Une expression (14q-2, engine-core : face::Mood). */
export type PlayMood = 'joy' | 'laugh' | 'sad' | 'angry' | 'surprise' | 'fear' | 'wink';
/** Celles qu'une règle peut demander : une expression, ou plus aucune. */
export type PlayFeeling = PlayMood | 'calm';
/** Leur nom dans une phrase (« Léa exprime … »), sur un bouton, et le visage qui les résume. */
export const PLAY_MOODS: readonly { id: PlayMood; label: string; short: string; face: string }[] = [
  { id: 'joy', label: 'la joie', short: 'Joie', face: '😊' },
  { id: 'laugh', label: 'le rire', short: 'Rire', face: '😄' },
  { id: 'sad', label: 'la tristesse', short: 'Tristesse', face: '😢' },
  { id: 'angry', label: 'la colère', short: 'Colère', face: '😠' },
  { id: 'surprise', label: 'la surprise', short: 'Surprise', face: '😮' },
  { id: 'fear', label: 'la peur', short: 'Peur', face: '😨' },
  { id: 'wink', label: 'un clin d’œil', short: 'Clin d’œil', face: '😉' },
];
export const isMood = (v: unknown): v is PlayMood => PLAY_MOODS.some((m) => m.id === v);

/** Un geste (14p-4, engine-scene : pose::Gesture) : `fall`, il tombe puis se relève, sauf à la fin de la partie. */
export type PlayGesture = 'wave' | 'cheer' | 'strike' | 'fall';
/** Leur nom dans une liste (`label`), et ce que fait celui qu'on regarde (`does`). */
export const PLAY_GESTURES: readonly { id: PlayGesture; label: string; does: string }[] = [
  { id: 'wave', label: 'saluer', does: 'salue' },
  { id: 'cheer', label: 'sauter de joie', does: 'saute de joie' },
  { id: 'strike', label: 'frapper', does: 'frappe' },
  { id: 'fall', label: 'tomber', does: 'tombe' },
];

export interface PlayRule {
  when: PlayWhen;
  /** « Seulement si… » (14p-2) : tout doit être vrai ; absent : toujours. */
  if?: PlayCondition[];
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
  /** Le hasard (14p-2) : le même tirage à chaque partie ; absent : un autre à chaque fois. */
  seed?: number;
  /** La caméra (14p-2) : `scene`, elle reste fixe et montre toute la scène ; absent : elle suit le héros. */
  view?: PlayViewpoint;
  /**
   * D'où l'on regarde (14p-3) : de côté (le héros reste alors sur son chemin, sans aller vers le fond ni
   * vers l'avant) ou de dessus ; absent : de biais.
   */
  angle?: PlayAngle;
  /** Combien on voit de large autour du héros que la caméra suit (14p-3), en mm ; absent : toute la scène. */
  around?: number;
  /** Les personnages bougent (14p-4) : jambes, bras, ailes, roues… suivent ce qu'ils font ; absent : ils glissent. */
  lively?: boolean;
  /** Marcher juste (14q-4) : voir {@link PlayGait} ; absent : comme dans les jeux d'avant. */
  gait?: PlayGait;
}

/**
 * Comment on marche (14q-4). Dans les deux cas, on monte et on descend les escaliers et les pentes, les pieds se
 * posent sans glisser et une plateforme porte toujours. `smooth` : le héros prend son élan et s'arrête en douceur,
 * comme quelqu'un de vrai ; `quick` : il part et s'arrête d'un coup, au doigt près, pour les jeux de plateforme.
 */
export type PlayGait = 'smooth' | 'quick';

export type PlayViewpoint = 'scene';
export type PlayAngle = 'side' | 'top';

/** Le jeu se joue de côté avec la gravité (14p-3) : « haut » ne déplace pas le héros, il sert à l'action. */
export const upIsAction = (setup: PlaySetup) => setup.angle === 'side' && setup.hero !== undefined && (setup.physics?.gravity ?? 0) > 0 && usesButton(setup);

/** La caméra suit le héros de près (14p-3), en mm de large ; `undefined` : on cadre toute la scène. */
export const shownAround = (setup: PlaySetup | undefined) => (setup?.hero && setup.view !== 'scene' ? setup.around : undefined);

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
  /**
   * Qui dit ce texte (14q-2), et où est le dessus de sa tête sur l'image (de -1 à 1, y vers le haut), s'il est
   * devant la caméra. Il bouge sans que `revision` change.
   */
  speaker: { name: string; x?: number; y?: number } | null;
  ended: { win: boolean; text: string } | null;
  /** Quelqu'un fait un geste (14p-4) : la partie finie, on attend qu'il ait terminé pour montrer l'écran de fin. */
  acting: boolean;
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
  maxConditions: 3,
  maxOdds: 1_000,
  maxAlive: 50,
  maxCopies: 300,
  maxSeed: 0xffff_ffff,
  minAroundMm: 3_000,
  maxAroundMm: 40_000,
} as const;

/** Les gravités proposées (mm/s²). */
export const GRAVITIES: readonly { id: 'earth' | 'quick' | 'moon' | 'none'; label: string; gravity: number }[] = [
  { id: 'earth', label: 'Terre', gravity: 9_810 },
  // Presque deux fois la Terre (14p-3) : le héros retombe vite, on le dirige mieux.
  { id: 'quick', label: 'Sauts vifs (jeu de plateforme)', gravity: 18_000 },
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
  'it-outside-trigger': '« Celui-ci » ne se dit que dans une règle « quand … touche … », « quand on touche … » ou « quand le héros tombe sur … ».',
  'invalid-timer': 'Une durée va de 0,1 seconde à une heure.',
  'invalid-velocity': 'Une vitesse va jusqu’à 50 m/s sur chaque axe.',
  'invalid-spin': 'Une rotation va jusqu’à 10 tours par seconde.',
  'invalid-value': 'Une valeur va de moins à plus un milliard.',
  'invalid-text': 'Un texte a au plus 120 caractères, sans retour à la ligne ni caractère de contrôle.',
  'invalid-gravity': 'La gravité va de 0 à 50 m/s².',
  'too-many-mobile': `Un jeu a au plus ${PLAY_LIMITS.maxMobile} objets mobiles, copies comprises.`,
  'invalid-jump': 'Un saut va de 1 cm à 10 m de haut.',
  'no-gravity': '« Sauter » et « tomber sur » demandent la gravité : allume la physique du jeu, avec une gravité.',
  'invalid-sound': 'Le son choisi n’est pas valable.',
  'unknown-sound': 'Ce son n’est plus dans le jeu.',
  'invalid-pace': 'Une poursuite, une fuite ou un aller-retour va de 0,1 à 20 m/s.',
  'invalid-range': 'Une distance va de 10 cm à 1 km (ou 0 : toujours).',
  'invalid-goal': 'On poursuit ou on fuit le héros ou un seul objet, pas un groupe.',
  'invalid-path': 'Un aller-retour doit aller quelque part, à 500 m au plus sur chaque axe.',
  'hero-steered': 'Le héros suit le joueur : il ne peut ni poursuivre, ni fuir, ni faire des allers-retours tout seul.',
  'too-many-walkers': `Avec la physique, au plus ${PLAY_LIMITS.maxWalkers} objets peuvent poursuivre ou fuir, copies comprises.`,
  'too-many-conditions': `Une règle a au plus ${PLAY_LIMITS.maxConditions} « seulement si ».`,
  'invalid-chance': 'Une chance va d’une sur 2 à une sur 1 000.',
  'invalid-rhythm': 'Pour un temps au hasard, le second doit être plus long que le premier.',
  'invalid-spawn': 'On fait apparaître un objet ou un groupe d’objets, jamais le héros ni « celui-ci ».',
  'invalid-most': `On garde de 1 à ${PLAY_LIMITS.maxAlive} copies à la fois.`,
  'too-many-copies': `Un jeu a au plus ${PLAY_LIMITS.maxCopies} copies en réserve : baisse un « au plus … à la fois ».`,
  'invalid-place': 'On reprend à la place du héros ou d’un seul objet, pas d’un groupe.',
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
 * `true` si la scène a un héros, des compteurs, des règles, la physique ou une vue de côté ou de dessus :
 * elle se joue alors en mode jeu.
 */
export function hasPlay(setup: PlaySetup | undefined): setup is PlaySetup {
  return setup !== undefined && (setup.rules.length > 0 || setup.counters.length > 0 || setup.hero !== undefined || setup.physics !== undefined || setup.angle !== undefined);
}

/** Les sons que les règles jouent (14j) : leurs clés, chacune une fois, rangées. */
export function playSoundKeys(setup: PlaySetup | undefined): string[] {
  const keys = new Set<string>();
  for (const rule of setup?.rules ?? []) {
    for (const a of rule.actions) {
      if ((a.kind === 'sound' || a.kind === 'music') && a.sound !== undefined) keys.add(a.sound);
      if (a.kind === 'say' && a.voice !== undefined) keys.add(a.voice);
    }
  }
  return [...keys].sort();
}

/** Les actions venues avec 14j : une scène qui en a s'écrit en version 3. */
export const usesPhysicsOrSound = (setup: PlaySetup | undefined) => setup?.physics !== undefined || (setup?.rules ?? []).some((r) => r.actions.some((a) => a.kind === 'jump' || a.kind === 'sound' || a.kind === 'music'));

/** Ce qui est venu avec 14p (poursuivre, fuir, aller-retour, se tourner) : une scène qui en a s'écrit en version 7. */
export const usesSteering = (setup: PlaySetup | undefined) =>
  setup?.hero?.turn === true || (setup?.rules ?? []).some((r) => r.actions.some((a) => a.kind === 'chase' || a.kind === 'flee' || a.kind === 'patrol'));

/** Ce qui est venu avec 14p-2 (les apparitions, le hasard, « seulement si… », la caméra fixe) : une scène qui en a s'écrit en version 8. */
export const usesAppearing = (setup: PlaySetup | undefined) => usesLuck(setup) || setup?.view !== undefined;

/** Ce qui est venu avec 14p-3 (de côté, de dessus, ce qu'on voit autour, « tomber sur », « reprendre d'ici ») : une scène qui en a s'écrit en version 9. */
export const usesViews = (setup: PlaySetup | undefined) =>
  setup?.angle !== undefined || setup?.around !== undefined || (setup?.rules ?? []).some((r) => r.when.kind === 'land' || r.actions.some((a) => a.kind === 'resume'));

/** Ce qui est venu avec 14p-4 (les personnages bougent, « faire un geste ») : une scène qui en a s'écrit en version 10. */
export const usesLife = (setup: PlaySetup | undefined) => setup?.lively === true || (setup?.rules ?? []).some((r) => r.actions.some((a) => a.kind === 'gesture'));

/** Ce qui est venu avec 14q-4 (marcher juste) : une scène qui en a s'écrit en version 13. */
export const usesGait = (setup: PlaySetup | undefined) => setup?.gait !== undefined;

/** Ce qui est venu avec 14q-2 (exprimer, quelqu'un qui parle, une voix) : une scène qui en a s'écrit en version 12. */
export const usesFaces = (setup: PlaySetup | undefined) =>
  (setup?.rules ?? []).some((r) => r.actions.some((a) => a.kind === 'feel' || (a.kind === 'say' && (a.who !== undefined || a.voice !== undefined))));

/** Le jeu tire au sort, ou fait apparaître des copies (14p-2) : faire apparaître, « seulement si… », un temps au hasard, un tirage fixe. */
export const usesLuck = (setup: PlaySetup | undefined) =>
  setup?.seed !== undefined || (setup?.rules ?? []).some((r) => (r.if?.length ?? 0) > 0 || (r.when.kind === 'every' && r.when.to !== undefined) || r.actions.some((a) => a.kind === 'spawn'));

/**
 * Combien de copies de cet objet la partie garde en réserve (14p-2) ; 0 : aucune règle ne le fait
 * apparaître, il est dans la partie lui-même. Le moteur compte pareil (engine-scene : `PlaySetup::copies`).
 */
export function countCopies(setup: PlaySetup | undefined, object: Pick<EditorObject, 'id' | 'group'>): number {
  const spawns = (setup?.rules ?? []).flatMap((r) => r.actions.flatMap((a) => (a.kind === 'spawn' ? [a] : [])));
  return Math.max(0, ...spawns.filter(({ what }) => (what.kind === 'object' && what.id === object.id) || (what.kind === 'group' && what.name === object.group)).map((a) => a.most));
}

/** Cet objet sert-il de modèle ? On ne le voit pas dans la partie : on voit ses copies (14p-2). */
export const isModel = (setup: PlaySetup | undefined, object: Pick<EditorObject, 'id' | 'group'>) => countCopies(setup, object) > 0;

/** Combien de ces objets peuvent être dans la partie à la fois : un modèle compte pour ses copies. */
const inPlay = (setup: PlaySetup, objects: readonly EditorObject[]) => objects.reduce((n, o) => n + Math.max(1, countCopies(setup, o)), 0);

/** Combien d'objets mobiles la partie peut avoir à la fois, copies comprises. */
const countMobile = (setup: PlaySetup, objects: readonly EditorObject[]) => (setup.physics ? inPlay(setup, objects.filter((o) => o.body === 'mobile')) : 0);

/** Combien de copies la partie garde en réserve, tous modèles compris. */
const countReserve = (setup: PlaySetup, objects: readonly EditorObject[]) => objects.reduce((n, o) => n + countCopies(setup, o), 0);

/** Parmi quels objets est « celui-ci » dans une règle qui se déclenche ainsi ; `undefined` : elle ne peut pas le dire. */
export function itFrom(when: PlayWhen): PlayTarget | undefined {
  if (when.kind === 'tap' || when.kind === 'land') return when.target;
  return when.kind === 'touch' ? when.b : undefined;
}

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
      const from = itFrom(rule.when);
      return from !== undefined && from.kind !== 'it' && mayAim(rule, from, object);
    }
  }
}

/**
 * Avec la physique, combien d'objets marchent d'eux-mêmes (14p) : les objets fixes qu'une règle peut
 * faire poursuivre ou fuir, copies comprises. Le moteur compte pareil (engine-scene : `PlaySetup::walks`).
 */
export function countWalkers(setup: PlaySetup, objects: readonly EditorObject[]): number {
  if (!setup.physics) return 0;
  const walkers = objects.filter((o) => o.body === undefined && o.id !== setup.hero?.object && setup.rules.some((r) => r.actions.some((a) => (a.kind === 'chase' || a.kind === 'flee') && mayAim(r, a.target, o))));
  return inPlay(setup, walkers);
}

/** Les limites qui se comptent sur tout le jeu (14p-2), copies comprises. */
function wholeGame(setup: PlaySetup, objects: readonly EditorObject[]): PlayError[] {
  const over: [string, boolean][] = [
    ['too-many-copies', countReserve(setup, objects) > PLAY_LIMITS.maxCopies],
    ['too-many-mobile', countMobile(setup, objects) > PLAY_LIMITS.maxMobile],
    ['too-many-walkers', countWalkers(setup, objects) > PLAY_LIMITS.maxWalkers],
  ];
  return over.flatMap(([code, yes]) => (yes ? [new PlayError(code, PLAY_MESSAGES[code]!)] : []));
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
  only(value, ['hero', 'physics', 'counters', 'rules', 'seed', 'view', 'angle', 'around', 'lively', 'gait'], 'les règles');
  if (value.seed !== undefined && !isInt(value.seed, 0, L.maxSeed)) throw unreadable('le tirage');
  if (value.view !== undefined && value.view !== 'scene') throw unreadable('la caméra');
  if (value.angle !== undefined && value.angle !== 'side' && value.angle !== 'top') throw unreadable('la vue');
  if (value.around !== undefined && !isInt(value.around, L.minAroundMm, L.maxAroundMm)) throw unreadable('ce qu’on voit autour du héros');
  if (value.lively !== undefined && typeof value.lively !== 'boolean') throw unreadable('les personnages bougent');
  if (value.gait !== undefined && value.gait !== 'smooth' && value.gait !== 'quick') throw unreadable('la marche');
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
    const compare = (c: Record<string, unknown>) => {
      if (c.cmp !== 'atLeast' && c.cmp !== 'equal' && c.cmp !== 'atMost') throw unreadable(`règle ${index + 1} : comparaison`);
      const id = counter(c.counter);
      if (!valueOk(c.value)) throw fail('invalid-value');
      return { kind: 'counter' as const, counter: id, cmp: c.cmp as PlayCompare, value: c.value };
    };
    const speed = (v: unknown): [number, number, number] => {
      if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => isInt(n, -L.maxVelocity, L.maxVelocity))) throw fail('invalid-velocity');
      return [v[0], v[1], v[2]] as [number, number, number];
    };
    const turns = (turn: unknown) => {
      if (turn !== undefined && typeof turn !== 'boolean') throw unreadable(`règle ${index + 1} : se tourne`);
      return turn ? { turn: true } : {};
    };
    if (!isRecord(raw)) throw unreadable(`règle ${index + 1}`);
    only(raw, ['when', 'if', 'actions'], 'une règle');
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
        only(w, ['kind', 'ms', 'to'], 'un déclencheur');
        if (!timerOk(w.ms) || (w.to !== undefined && !timerOk(w.to))) throw fail('invalid-timer');
        if (w.to !== undefined && w.to <= w.ms) throw fail('invalid-rhythm');
        when = { kind: 'every', ms: w.ms, ...(w.to !== undefined ? { to: w.to } : {}) };
        break;
      case 'after':
        only(w, ['kind', 'ms'], 'un déclencheur');
        if (!timerOk(w.ms)) throw fail('invalid-timer');
        when = { kind: 'after', ms: w.ms };
        break;
      case 'tap':
        only(w, ['kind', 'target'], 'un déclencheur');
        when = { kind: 'tap', target: target(w.target, false) };
        break;
      case 'touch':
        only(w, ['kind', 'a', 'b'], 'un déclencheur');
        when = { kind: 'touch', a: target(w.a, false), b: target(w.b, false) };
        break;
      case 'land':
        only(w, ['kind', 'target'], 'un déclencheur');
        if (strict && !hero) throw fail('no-hero');
        when = { kind: 'land', target: target(w.target, false) };
        if (strict && !gravity) throw fail('no-gravity');
        break;
      case 'counter':
        only(w, ['kind', 'counter', 'cmp', 'value'], 'un déclencheur');
        when = compare(w);
        break;
      default:
        throw unreadable(`règle ${index + 1} : déclencheur`);
    }
    const itAllowed = itFrom(when) !== undefined;
    const rawConditions = raw.if ?? [];
    if (!Array.isArray(rawConditions)) throw unreadable(`règle ${index + 1} : seulement si`);
    if (rawConditions.length > L.maxConditions) throw fail('too-many-conditions');
    const conditions = rawConditions.map((c): PlayCondition => {
      if (!isRecord(c)) throw unreadable(`règle ${index + 1} : seulement si`);
      switch (c.kind) {
        case 'counter':
          only(c, ['kind', 'counter', 'cmp', 'value'], 'un « seulement si »');
          return compare(c);
        case 'chance':
          only(c, ['kind', 'of'], 'un « seulement si »');
          if (!isInt(c.of, 2, L.maxOdds)) throw fail('invalid-chance');
          return { kind: 'chance', of: c.of };
        default:
          throw unreadable(`règle ${index + 1} : seulement si`);
      }
    });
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
          return { kind: 'move', target: t, velocity: speed(a.velocity) };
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
          only(a, ['kind', 'text', 'ms', 'who', 'voice'], 'une action');
          if (!cleanText(a.text)) throw fail('invalid-text');
          if (a.ms !== 0 && !timerOk(a.ms)) throw fail('invalid-timer');
          if (a.voice !== undefined && !soundKeyOk(a.voice)) throw fail('invalid-sound');
          return { kind: 'say', text: a.text, ms: a.ms as number, ...(a.who === undefined ? {} : { who: target(a.who, itAllowed) }), ...(a.voice === undefined ? {} : { voice: a.voice }) };
        case 'feel': {
          only(a, ['kind', 'target', 'mood', 'ms'], 'une action');
          const t = target(a.target, itAllowed);
          if (a.mood !== 'calm' && !isMood(a.mood)) throw unreadable(`règle ${index + 1} : expression`);
          if (a.ms !== 0 && !timerOk(a.ms)) throw fail('invalid-timer');
          return { kind: 'feel', target: t, mood: a.mood, ms: a.ms as number };
        }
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
        case 'resume': {
          only(a, ['kind', 'target', 'at'], 'une action');
          const t = target(a.target, itAllowed);
          if (isRecord(a.at) && a.at.kind === 'group') throw fail('invalid-place');
          return { kind: 'resume', target: t, at: target(a.at, itAllowed) };
        }
        case 'gesture': {
          only(a, ['kind', 'target', 'gesture'], 'une action');
          const t = target(a.target, itAllowed);
          const gesture = PLAY_GESTURES.find((g) => g.id === a.gesture)?.id;
          if (!gesture) throw unreadable(`règle ${index + 1} : geste`);
          return { kind: 'gesture', target: t, gesture };
        }
        case 'spawn': {
          only(a, ['kind', 'what', 'at', 'spread', 'velocity', 'most'], 'une action');
          if (isRecord(a.what) && (a.what.kind === 'hero' || a.what.kind === 'it')) throw fail('invalid-spawn');
          const what = target(a.what, false);
          const heroObject = hero && objects.find((o) => o.id === hero.object);
          if (strict && heroObject && ((what.kind === 'object' && what.id === heroObject.id) || (what.kind === 'group' && what.name === heroObject.group))) throw fail('invalid-spawn');
          const at = target(a.at, itAllowed);
          if (a.spread !== undefined && typeof a.spread !== 'boolean') throw unreadable(`règle ${index + 1} : quelque part`);
          const v = a.velocity === undefined ? [0, 0, 0] : speed(a.velocity);
          if (!isInt(a.most, 1, L.maxAlive)) throw fail('invalid-most');
          return { kind: 'spawn', what, at, ...(a.spread ? { spread: true } : {}), ...(v.some((n) => n !== 0) ? { velocity: v as [number, number, number] } : {}), most: a.most };
        }
        default:
          throw unreadable(`règle ${index + 1} : action`);
      }
    });
    return { when, ...(conditions.length > 0 ? { if: conditions } : {}), actions };
  });
  const setup: PlaySetup = { ...(hero ? { hero } : {}), ...(physics ? { physics } : {}), counters, rules, ...(value.seed !== undefined ? { seed: value.seed } : {}), ...(value.view !== undefined ? { view: value.view } : {}), ...(value.angle !== undefined ? { angle: value.angle } : {}), ...(value.around !== undefined ? { around: value.around } : {}), ...(value.lively ? { lively: true } : {}), ...(value.gait !== undefined ? { gait: value.gait } : {}) };
  if (strict) for (const error of wholeGame(setup, objects)) throw error;
  return setup;
}

/** Cette partie a sa propre vue : le joueur ne tourne pas autour de la scène. */
const stands = (setup: PlaySetup) => setup.angle !== undefined || setup.view !== undefined;

/**
 * Comment jouer, en une phrase, selon ce que le jeu utilise : le héros (sinon on tourne autour de
 * la scène), le bouton A, toucher un objet. Le même texte dans Boreal et dans ▶ Jouer de Forge.
 */
export function playerHelp(setup?: PlaySetup): string {
  const up = setup !== undefined && upIsAction(setup);
  // Une vue fixe, de côté ou de dessus (14p-3) ne tourne pas.
  const camera = setup && stands(setup) ? 'Pince (ou la molette) pour t’approcher' : 'Glisse pour tourner autour, pince (ou la molette) pour t’approcher';
  const parts = [!setup?.hero ? camera : up ? 'Flèches gauche et droite, ou Q et D (ou la croix à l’écran), pour te déplacer' : 'Flèches ou ZQSD (ou la croix à l’écran) pour te déplacer'];
  if (setup && usesButton(setup)) parts.push(`espace${up ? ' ou flèche du haut' : ''} (ou le bouton A) pour l’action`);
  if (setup?.rules.some((r) => r.when.kind === 'tap')) parts.push('touche un objet pour agir sur lui');
  return `${parts.join(' ; ')}.${setup ? ' Échap ou ⏸ : pause.' : ''} Une manette marche aussi.`;
}

/** Comment jouer à la manette (14n-3), selon ce dont ce jeu se sert (`controls.ts`). */
export function gamepadHelp(setup?: PlaySetup): string {
  const parts = setup && !setup.hero && stands(setup) ? [] : [`stick ou croix pour ${setup?.hero ? 'te déplacer' : 'tourner autour'}`];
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
      // Les poursuivants et les copies se comptent sur tout le jeu, une fois, plus bas.
      if (error.code !== 'too-many-walkers' && error.code !== 'too-many-copies' && error.code !== 'too-many-mobile') problems.push(error);
    }
  });
  problems.push(...wholeGame(setup, objects).filter(({ code }) => !problems.some((p) => p.code === code)));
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
