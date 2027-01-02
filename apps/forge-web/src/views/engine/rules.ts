/**
 * L'éditeur de règles de Forge (14i), sans React : les choix proposés dans les listes, les règles
 * neuves, et la phrase qui dit chaque règle en français (« Quand le héros touche un objet du groupe
 * « Pièce » → cacher celui-ci, ajouter 1 à Score »).
 *
 * Les règles restent des données (@eco/engine : play.ts) : on choisit dans des listes, on n'écrit
 * jamais de code. 14j : la gravité du jeu, et les actions « faire sauter », « jouer un son » et
 * « musique ». 14p : « faire poursuivre », « faire fuir » et « faire aller et venir ». 14p-2 : « faire
 * apparaître », « seulement si… » et un temps au hasard. 14p-3 : la vue du jeu (de biais, de côté, de
 * dessus), « le héros tombe sur… » et « reprendre d'ici ». 14p-4 : les personnages bougent, « faire un geste ».
 * 14q-2 : « exprimer une émotion », et quelqu'un qui dit le texte, avec sa voix. 14q-4 : comment on marche.
 */
import { GRAVITIES, isModel, itFrom, PLAY_GESTURES, PLAY_LIMITS, PLAY_MOODS, type EditorObject, type PlayAction, type PlayAngle, type PlayCompare, type PlayCondition, type PlayCounter, type PlayFeeling, type PlayGait, type PlayRule, type PlaySetup, type PlayTarget, type PlayWhen } from '@eco/engine';

export const EMPTY_PLAY: PlaySetup = { counters: [], rules: [] };
/** Un jeu neuf : ses personnages bougent (14p-4) et marchent juste (14q-4). Un jeu fait avant garde ses choix. */
export const NEW_PLAY: PlaySetup = { ...EMPTY_PLAY, lively: true, gait: 'smooth' };

/** Le jeu où les personnages bougent, ou glissent (il s'écrit alors comme avant 14p-4). */
export function withLife(setup: PlaySetup, lively: boolean): PlaySetup {
  const { lively: _before, ...rest } = setup;
  return lively ? { ...rest, lively: true } : rest;
}

/** Comment on marche dans ce jeu (14q-4) ; sans choix, il s'écrit comme avant 14q-4. */
export function withGait(setup: PlaySetup, gait: PlayGait | undefined): PlaySetup {
  const { gait: _before, ...rest } = setup;
  return gait ? { ...rest, gait } : rest;
}

/** On y bouge et on y marche comme dans ce jeu-là. */
export const movesLike = (setup: PlaySetup, { lively, gait }: Pick<PlaySetup, 'lively' | 'gait'>): PlaySetup => withGait(withLife(setup, lively === true), gait);

/** Ce que l'on choisit pour la marche ; « comme avant » n'est montré qu'aux jeux qui marchaient ainsi. */
export const GAITS: readonly { id: PlayGait | 'before'; label: string }[] = [
  { id: 'smooth', label: 'naturelle : élan et arrêts doux' },
  { id: 'quick', label: 'immédiate : pour un jeu de plateforme' },
  { id: 'before', label: 'comme avant' },
];

/** La vitesse du héros proposée, en mm/s (2 m/s : un pas tranquille). */
export const DEFAULT_HERO_SPEED = 2000;

type Choice<T extends string> = { id: T; label: string };

export const WHEN_KINDS: readonly Choice<PlayWhen['kind']>[] = [
  { id: 'start', label: 'la partie commence' },
  { id: 'touch', label: 'un objet en touche un autre' },
  { id: 'land', label: 'le héros tombe sur un objet' },
  { id: 'tap', label: 'on touche un objet du doigt' },
  { id: 'button', label: 'on appuie sur le bouton A' },
  { id: 'counter', label: 'un compteur atteint une valeur' },
  { id: 'every', label: 'toutes les … secondes' },
  { id: 'after', label: 'au bout de … secondes' },
];

export const ACTION_KINDS: readonly Choice<PlayAction['kind']>[] = [
  { id: 'hide', label: 'cacher' },
  { id: 'show', label: 'montrer' },
  { id: 'spawn', label: 'faire apparaître' },
  { id: 'count', label: 'compter' },
  { id: 'say', label: 'afficher un texte, ou faire parler' },
  { id: 'end', label: 'finir la partie' },
  { id: 'move', label: 'faire avancer' },
  { id: 'chase', label: 'faire poursuivre' },
  { id: 'flee', label: 'faire fuir' },
  { id: 'patrol', label: 'faire aller et venir' },
  { id: 'spin', label: 'faire tourner' },
  { id: 'return', label: 'remettre à sa place' },
  { id: 'resume', label: 'reprendre d’ici, la prochaine fois' },
  { id: 'color', label: 'changer la couleur de' },
  { id: 'restart', label: 'recommencer la partie' },
  { id: 'jump', label: 'faire sauter' },
  { id: 'gesture', label: 'faire un geste' },
  { id: 'feel', label: 'exprimer une émotion' },
  { id: 'sound', label: 'jouer un son' },
  { id: 'music', label: 'musique de fond' },
];

/** « Seulement si… » (14p-2) : ce qu'il faut en plus quand la règle se déclenche. */
export const CONDITION_KINDS: readonly Choice<PlayCondition['kind']>[] = [
  { id: 'counter', label: 'un compteur a la bonne valeur' },
  { id: 'chance', label: 'la chance le veut : une fois sur …' },
];

/** Ce qu'un visage peut exprimer (14q-2), ou plus rien. */
export const FEELINGS: readonly Choice<PlayFeeling>[] = [...PLAY_MOODS.map((m) => ({ id: m.id, label: `${m.face} ${m.label}` })), { id: 'calm', label: '😐 plus rien : visage calme' }];
/** « Exprime la joie pendant 2 secondes » : le temps proposé. */
export const DEFAULT_FEELING_MS = 2000;

/** Les modèles de la scène dont on sait s'ils ont un visage (14q-2), par clé. */
export type Faces = ReadonlyMap<string, boolean>;

/**
 * Aucun de ceux que vise cette cible n'a de visage : l'expression, ou la bouche qui parle, ne se verra pas. Un
 * modèle pas encore chargé garde le bénéfice du doute.
 */
export function faceless(target: PlayTarget, when: PlayWhen, objects: readonly EditorObject[], setup: PlaySetup, faces: Faces): boolean {
  const from = target.kind === 'it' ? itFrom(when) : target;
  if (!from || from.kind === 'it') return false;
  const hero = setup.hero?.object;
  const aimed = objects.filter((o) => (from.kind === 'hero' ? o.id === hero : from.kind === 'object' ? o.id === from.id : o.group === from.name));
  return aimed.length > 0 && aimed.every((o) => (o.kind === 'asset' && o.asset !== undefined ? faces.get(o.asset) === false || (o.motion === undefined && faces.has(o.asset)) : true));
}

/** Un son du jeu (14j) à choisir dans une règle : sa clé (celle du fichier) et le nom montré. */
export interface SoundChoice {
  key: string;
  name: string;
}

/** Ce qui se conduit tout seul (14p), au départ : un peu moins vite que le héros, on peut lui échapper. */
export const DEFAULT_PACE = 1500;
/** On fuit ce qui approche à moins de 4 m. */
export const DEFAULT_FLEE_RANGE = 4000;
/** Un aller-retour de 3 m. */
export const DEFAULT_PATH = 3000;

/** « Faire apparaître » (14p-2) : au plus tant de copies à la fois, au départ. */
export const DEFAULT_ALIVE = 10;
/** Un temps au hasard (14p-2) : jusqu'à deux secondes de plus. */
export const DEFAULT_RHYTHM = 2000;

/** La hauteur de saut proposée, en mm (1 m). */
export const DEFAULT_JUMP = 1000;

/** La physique du jeu (14j) : sans (les objets ne tombent pas, comme en 14i), ou une gravité. */
/** La gravité de la Terre : ce que « Allumer la gravité » choisit. */
export const EARTH = { gravity: GRAVITIES.find((g) => g.id === 'earth')!.gravity };

export const GRAVITY_CHOICES: readonly Choice<string>[] = [{ id: 'off', label: 'Sans physique : rien ne tombe' }, ...GRAVITIES.map((g) => ({ id: String(g.gravity), label: g.label }))];

/** Le choix de gravité d'un jeu (« off » : sans physique ; une valeur à part est gardée telle quelle). */
export const gravityChoice = (setup: PlaySetup): string => (setup.physics === undefined ? 'off' : String(setup.physics.gravity));

/** Le jeu avec cette gravité (« off » : sans physique). */
export function withGravity(setup: PlaySetup, choice: string): PlaySetup {
  const { physics: _gone, ...rest } = setup;
  const gravity = Number(choice);
  return choice === 'off' || !Number.isInteger(gravity) ? rest : { ...rest, physics: { gravity } };
}

/** D'où l'on regarde le jeu (14p-3). « slant » : de biais, comme avant ; le jeu n'écrit alors rien. */
export const ANGLES: readonly (Choice<'slant' | PlayAngle> & { hint: string })[] = [
  { id: 'slant', label: 'de biais', hint: 'La scène en 3D, vue d’en haut et de côté à la fois.' },
  { id: 'side', label: 'de côté', hint: 'Comme un jeu de plateforme : le héros va à droite et à gauche, et reste sur son chemin.' },
  { id: 'top', label: 'de dessus', hint: 'Comme un plan, un peu penché : le héros va dans toutes les directions.' },
];

/** Ce qu'on voit autour du héros (14p-3), en mm de large ; « 0 » : toute la scène du départ. */
export const AROUND_CHOICES: readonly Choice<string>[] = [
  { id: '0', label: 'toute la scène' },
  { id: '6000', label: 'tout près (6 m de large)' },
  { id: '9000', label: 'près (9 m de large)' },
  { id: '14000', label: 'large (14 m)' },
  { id: '22000', label: 'très large (22 m)' },
];
/** De côté, on suit le héros de près : c'est ce qui donne un vrai jeu de plateforme. */
export const DEFAULT_AROUND = 9000;

/** Le jeu avec cette vue. De côté, on voit d'abord le héros de près ; revenir de biais rend le jeu d'avant. */
export function withAngle(setup: PlaySetup, angle: 'slant' | PlayAngle): PlaySetup {
  const { angle: _before, around, ...rest } = setup;
  if (angle === 'side') return { ...rest, angle, around: around ?? DEFAULT_AROUND };
  const kept = setup.angle === 'side' && around === DEFAULT_AROUND ? undefined : around;
  return { ...rest, ...(angle === 'top' ? { angle } : {}), ...(kept !== undefined ? { around: kept } : {}) };
}

/** Le jeu où l'on voit tant de large autour du héros (« 0 » : toute la scène). */
export function withAround(setup: PlaySetup, choice: string): PlaySetup {
  const { around: _before, ...rest } = setup;
  const around = Number(choice);
  return around > 0 && Number.isInteger(around) ? { ...rest, around } : rest;
}

/** Les réglages de largeur proposés ; une valeur à part (venue d'un fichier) est gardée telle quelle. */
export function aroundOptions(setup: PlaySetup): readonly Choice<string>[] {
  const now = String(setup.around ?? 0);
  return AROUND_CHOICES.some((c) => c.id === now) ? AROUND_CHOICES : [...AROUND_CHOICES, { id: now, label: `${thousandths(setup.around!)} m de large` }];
}

export const COMPARES: readonly Choice<PlayCompare>[] = [
  { id: 'atLeast', label: 'atteint au moins' },
  { id: 'equal', label: 'vaut exactement' },
  { id: 'atMost', label: 'descend à' },
];

/** Les mêmes comparaisons dans un « seulement si… » (14p-2), où rien ne vient de changer. */
export const HOLDS: readonly Choice<PlayCompare>[] = [
  { id: 'atLeast', label: 'vaut au moins' },
  { id: 'equal', label: 'vaut exactement' },
  { id: 'atMost', label: 'vaut au plus' },
];

/** Les directions d'un déplacement (axes de la scène : X, hauteur, Z, comme dans les propriétés). */
export const MOVE_DIRECTIONS: readonly (Choice<string> & { axis: [number, number, number] })[] = [
  { id: 'x+', label: 'vers X +', axis: [1, 0, 0] },
  { id: 'x-', label: 'vers X −', axis: [-1, 0, 0] },
  { id: 'z+', label: 'vers Z +', axis: [0, 0, 1] },
  { id: 'z-', label: 'vers Z −', axis: [0, 0, -1] },
  { id: 'y+', label: 'vers le haut', axis: [0, 1, 0] },
  { id: 'y-', label: 'vers le bas', axis: [0, -1, 0] },
  { id: 'stop', label: 'arrêter', axis: [0, 0, 0] },
];

/** Vu de côté ou de dessus (14p-3), une direction se dit comme on la voit à l'écran. */
const SEEN_DIRECTIONS: Record<PlayAngle, Record<string, string>> = {
  side: { 'x+': 'vers la droite', 'x-': 'vers la gauche', 'z+': 'vers nous', 'z-': 'vers le fond' },
  top: { 'x+': 'vers la droite', 'x-': 'vers la gauche', 'z+': 'vers le bas de l’écran', 'z-': 'vers le haut de l’écran', 'y+': 'en l’air', 'y-': 'vers le sol' },
};
/** Ces directions, avec leur nom dans la vue de ce jeu. */
export const seenAs = <T extends Choice<string>>(directions: readonly T[], setup: PlaySetup): T[] => directions.map((d) => ({ ...d, label: (setup.angle && SEEN_DIRECTIONS[setup.angle][d.id]) ?? d.label }));
const seenLabel = (id: string, setup: PlaySetup) => seenAs(MOVE_DIRECTIONS, setup).find((d) => d.id === id)?.label ?? 'en biais';

/** Les directions d'un aller-retour (14p) : les mêmes, sauf « arrêter ». */
export const PATH_DIRECTIONS = MOVE_DIRECTIONS.filter((d) => d.id !== 'stop');

/** Comment une copie part (14p-2) : lancée dans une direction, sinon avec les ordres de son modèle. */
export const LAUNCH_DIRECTIONS = [{ ...MOVE_DIRECTIONS.find((d) => d.id === 'stop')!, label: 'suit les ordres de son modèle' }, ...PATH_DIRECTIONS];

/** Une cible de règle → la valeur de sa liste (« hero », « it », « o:12 », « g:Pièce »). */
export function targetKey(target: PlayTarget): string {
  switch (target.kind) {
    case 'hero':
    case 'it':
      return target.kind;
    case 'object':
      return `o:${target.id}`;
    case 'group':
      return `g:${target.name}`;
  }
}

/** La valeur d'une liste → la cible (voir {@link targetKey}). */
export function targetFromKey(key: string): PlayTarget {
  if (key === 'hero' || key === 'it') return { kind: key };
  if (key.startsWith('g:')) return { kind: 'group', name: key.slice(2) };
  return { kind: 'object', id: Number(key.slice(2)) };
}

/** Les groupes de la scène, dans l'ordre alphabétique. */
export const sceneGroups = (objects: readonly EditorObject[]) => [...new Set(objects.flatMap((o) => (o.group ? [o.group] : [])))].sort((a, b) => a.localeCompare(b, 'fr'));

/** Une règle déclenchée ainsi peut-elle dire « celui-ci » ? */
export const itAllowed = (when: PlayWhen) => itFrom(when) !== undefined;

/** Ce que désigne une cible, en français (« le héros », « un objet du groupe « Pièce » », « « Cube 2 » »). */
export function targetLabel(target: PlayTarget, objects: readonly EditorObject[]): string {
  switch (target.kind) {
    case 'hero':
      return 'le héros';
    case 'it':
      return 'celui-ci (l’objet touché)';
    case 'group':
      return `un objet du groupe « ${target.name} »`;
    case 'object': {
      const o = objects.find((x) => x.id === target.id);
      return o ? `« ${o.name} »` : 'un objet supprimé';
    }
  }
}

/**
 * Les cibles proposées dans une liste : le héros (s'il y en a un), « celui-ci » (si la règle le
 * permet), les groupes, puis les objets. La cible actuelle est toujours proposée, même si elle ne
 * convient plus (l'éditeur dit alors pourquoi) : rien ne change sans qu'on le choisisse.
 * `fits` : celles que l'action accepte (voir {@link steerable} et {@link single}).
 */
export function targetOptions(objects: readonly EditorObject[], setup: PlaySetup, withIt: boolean, current?: PlayTarget, fits: (target: PlayTarget, setup: PlaySetup) => boolean = () => true): { value: string; label: string }[] {
  const options: PlayTarget[] = [];
  if (setup.hero) options.push({ kind: 'hero' });
  if (withIt) options.push({ kind: 'it' });
  for (const name of sceneGroups(objects)) options.push({ kind: 'group', name });
  for (const o of objects) options.push({ kind: 'object', id: o.id });
  const list = options.filter((t) => fits(t, setup)).map((t) => ({ value: targetKey(t), label: targetLabel(t, objects) }));
  if (current && !list.some((o) => o.value === targetKey(current))) list.unshift({ value: targetKey(current), label: `${targetLabel(current, objects)} ⚠` });
  return list;
}

/** Ce qui peut se conduire tout seul (14p) : tout, sauf le héros, que le joueur dirige. */
export const steerable = (target: PlayTarget, setup: PlaySetup) => target.kind !== 'hero' && !(target.kind === 'object' && target.id === setup.hero?.object);
/** Ce qu'on peut poursuivre ou fuir (14p) : une seule chose à la fois, pas un groupe. */
export const single = (target: PlayTarget) => target.kind !== 'group';

/** Ce qu'on peut faire apparaître (14p-2) : un objet ou un groupe, sans le héros. */
export const spawnable = (objects: readonly EditorObject[]) => (target: PlayTarget, setup: PlaySetup) => {
  const hero = objects.find((o) => o.id === setup.hero?.object);
  return steerable(target, setup) && target.kind !== 'it' && !(target.kind === 'group' && hero?.group === target.name);
};

/** Les modèles du jeu (14p-2) : dans la partie, on ne voit que leurs copies. */
export const sceneModels = (objects: readonly EditorObject[], setup: PlaySetup) => objects.filter((o) => isModel(setup, o));

/** Une règle avec ces « seulement si… » (aucun : elle s'écrit comme avant 14p-2). */
export function withConditions(rule: PlayRule, conditions: readonly PlayCondition[]): PlayRule {
  return { when: rule.when, ...(conditions.length > 0 ? { if: [...conditions] } : {}), actions: rule.actions };
}

/** Un « seulement si… » neuf de cette sorte. */
export function newCondition(kind: PlayCondition['kind'], setup: PlaySetup): PlayCondition {
  return kind === 'chance' ? { kind, of: 5 } : { kind, counter: setup.counters[0]?.id ?? 1, cmp: 'atLeast', value: 10 };
}

/** La cible proposée d'abord pour une règle neuve : le héros, sinon un groupe, sinon le premier objet. */
function firstTarget(objects: readonly EditorObject[], setup: PlaySetup): PlayTarget {
  if (setup.hero) return { kind: 'hero' };
  const group = sceneGroups(objects)[0];
  if (group) return { kind: 'group', name: group };
  return { kind: 'object', id: objects[0]?.id ?? 0 };
}

/** Une autre cible que `not` (pour « … touche … ») : un groupe, sinon un autre objet que le héros. */
function otherTarget(objects: readonly EditorObject[], setup: PlaySetup, not: PlayTarget): PlayTarget {
  const group = sceneGroups(objects)[0];
  if (group && !(not.kind === 'group' && not.name === group)) return { kind: 'group', name: group };
  const taken = not.kind === 'object' ? not.id : not.kind === 'hero' ? setup.hero?.object : undefined;
  const other = objects.find((o) => o.id !== taken);
  return { kind: 'object', id: (other ?? objects[0])?.id ?? 0 };
}

/** Un déclencheur neuf de cette sorte, avec des valeurs qui marchent tout de suite. */
export function newWhen(kind: PlayWhen['kind'], objects: readonly EditorObject[], setup: PlaySetup): PlayWhen {
  switch (kind) {
    case 'start':
    case 'button':
      return { kind };
    case 'every':
    case 'after':
      return { kind, ms: 1000 };
    case 'tap':
      return { kind, target: firstTarget(objects, setup) };
    case 'touch': {
      const a = firstTarget(objects, setup);
      return { kind, a, b: otherTarget(objects, setup, a) };
    }
    case 'land':
      return { kind, target: otherTarget(objects, setup, { kind: 'hero' }) };
    case 'counter':
      return { kind, counter: setup.counters[0]?.id ?? 1, cmp: 'atLeast', value: 3 };
  }
}

/**
 * Une action neuve de cette sorte ; dans une règle « … touche … », elle vise d'abord « celui-ci ».
 * Un son (14j) prend d'abord le premier des sons du jeu (`sounds`, leurs clés).
 */
export function newAction(kind: PlayAction['kind'], objects: readonly EditorObject[], setup: PlaySetup, when: PlayWhen, sounds: readonly string[] = []): PlayAction {
  const target: PlayTarget = itAllowed(when) ? { kind: 'it' } : firstTarget(objects, setup);
  // Celui qui se conduit tout seul (14p) : jamais le héros.
  const steered = (): PlayTarget => (steerable(target, setup) ? target : otherTarget(objects, setup, target));
  switch (kind) {
    case 'hide':
    case 'show':
    case 'return':
      return { kind, target };
    case 'resume': {
      // Le héros, le plus souvent, à la place du drapeau qu'il vient de toucher.
      const who: PlayTarget = setup.hero ? { kind: 'hero' } : target;
      const other = objects.find((o) => o.id !== setup.hero?.object);
      return { kind, target: who, at: itAllowed(when) ? { kind: 'it' } : { kind: 'object', id: (other ?? objects[0])?.id ?? 0 } };
    }
    case 'move':
      return { kind, target, velocity: [1000, 0, 0] };
    case 'chase':
    case 'flee': {
      const t = steered();
      const other = objects.find((o) => !(t.kind === 'object' && t.id === o.id) && !(t.kind === 'group' && t.name === o.group));
      const goal: PlayTarget = setup.hero ? { kind: 'hero' } : { kind: 'object', id: (other ?? objects[0])?.id ?? 0 };
      return { kind, target: t, goal, speed: DEFAULT_PACE, ...(kind === 'flee' ? { range: DEFAULT_FLEE_RANGE } : {}), turn: true };
    }
    case 'patrol':
      return { kind, target: steered(), by: [DEFAULT_PATH, 0, 0], speed: DEFAULT_PACE, turn: true };
    case 'spawn': {
      // D'abord ce qui peut servir de modèle, puis un autre endroit que lui : ça marche tout de suite.
      const fits = spawnable(objects);
      const group = sceneGroups(objects).find((name) => fits({ kind: 'group', name }, setup));
      const free = objects.filter((o) => o.id !== setup.hero?.object);
      const what: PlayTarget = group !== undefined ? { kind: 'group', name: group } : { kind: 'object', id: (free[0] ?? objects[0])?.id ?? 0 };
      if (itAllowed(when)) return { kind, what, at: { kind: 'it' }, most: DEFAULT_ALIVE };
      const zone = free.find((o) => (what.kind === 'group' ? o.group !== what.name : what.kind === 'object' && o.id !== what.id));
      return { kind, what, at: zone ? { kind: 'object', id: zone.id } : setup.hero ? { kind: 'hero' } : what, spread: true, most: DEFAULT_ALIVE };
    }
    case 'spin':
      return { kind, target, speed: 90 };
    case 'color':
      return { kind, target, color: '#4ea8de' };
    case 'count':
      return { kind, counter: setup.counters[0]?.id ?? 1, op: 'add', value: 1 };
    case 'say':
      return { kind, text: 'Bravo !', ms: 2000 };
    case 'end':
      return { kind, win: true, text: 'Gagné !' };
    case 'restart':
      return { kind };
    case 'sound':
      // D'où il vient : « celui-ci » dans une règle « … touche … », sinon partout pareil.
      return { kind, sound: sounds[0] ?? '', ...(itAllowed(when) ? { target: { kind: 'it' as const } } : {}) };
    case 'music':
      return sounds[0] === undefined ? { kind } : { kind, sound: sounds[0] };
    case 'jump':
      // Le héros d'abord : c'est lui qui saute, le plus souvent.
      return { kind, target: setup.hero ? { kind: 'hero' } : target, height: DEFAULT_JUMP };
    case 'gesture':
      // Le héros aussi : « quand le héros touche le drapeau → il saute de joie ».
      return { kind, target: setup.hero ? { kind: 'hero' } : target, gesture: 'cheer' };
    case 'feel': {
      // Celui qu'on touche, sinon le premier personnage à squelette : lui seul peut avoir un visage.
      const someone = itAllowed(when) ? undefined : objects.find((o) => o.motion !== undefined);
      return { kind, target: someone ? { kind: 'object', id: someone.id } : target, mood: 'joy', ms: DEFAULT_FEELING_MS };
    }
  }
}

/** Une règle neuve : « Quand la partie commence → afficher « Bravo ! » ». */
export function newRule(objects: readonly EditorObject[], setup: PlaySetup): PlayRule {
  const when = newWhen('start', objects, setup);
  return { when, actions: [newAction('say', objects, setup, when)] };
}

/** Le numéro du prochain compteur (de 1 à 16), ou `undefined` s'il y en a déjà 16. */
export function nextCounterId(counters: readonly PlayCounter[]): number | undefined {
  for (let id = 1; id <= PLAY_LIMITS.maxCounters; id++) if (!counters.some((c) => c.id === id)) return id;
  return undefined;
}

/** Un nom de compteur libre : « Score », puis « Compteur 2 »… */
export function newCounterName(counters: readonly PlayCounter[]): string {
  if (!counters.some((c) => c.name === 'Score')) return 'Score';
  for (let n = counters.length + 1; ; n++) if (!counters.some((c) => c.name === `Compteur ${n}`)) return `Compteur ${n}`;
}

/** Des millièmes → l'unité affichée (1500 ms → « 1,5 » s ; 2000 mm/s → « 2 » m/s). */
export const thousandths = (n: number) => String(n / 1000).replace('.', ',');

/** Texte dans l'unité (secondes, m/s) → millièmes entiers (`null` s'il n'est pas lisible). */
export function parseThousandths(text: string): number | null {
  const n = Number(text.trim().replace(',', '.'));
  return Number.isFinite(n) && text.trim() !== '' ? Math.round(n * 1000) : null;
}

/** Texte → nombre entier (`null` s'il n'est pas lisible). */
export function parseInteger(text: string): number | null {
  const n = Number(text.trim().replace(',', '.'));
  return Number.isFinite(n) && text.trim() !== '' ? Math.round(n) : null;
}

/** Un déplacement : sa direction dans {@link MOVE_DIRECTIONS} (ou « autre ») et sa vitesse en mm/s. */
export function moveParts(velocity: readonly [number, number, number]): { direction: string; speed: number } {
  if (velocity.every((v) => v === 0)) return { direction: 'stop', speed: 0 };
  const nonZero = velocity.filter((v) => v !== 0);
  if (nonZero.length === 1) {
    const speed = Math.abs(nonZero[0]!);
    const found = MOVE_DIRECTIONS.find((d) => d.axis.every((a, i) => a * speed === velocity[i]));
    if (found) return { direction: found.id, speed };
  }
  return { direction: 'other', speed: Math.round(Math.hypot(...velocity)) };
}

/** Une direction et une vitesse (mm/s) → la vitesse sur chaque axe. */
export function moveVelocity(direction: string, speed: number): [number, number, number] {
  const d = MOVE_DIRECTIONS.find((x) => x.id === direction) ?? MOVE_DIRECTIONS[0]!;
  // `|| 0` : pas de « -0 » (zéro négatif) dans les fichiers.
  return [d.axis[0] * speed || 0, d.axis[1] * speed || 0, d.axis[2] * speed || 0];
}

const counterName = (setup: PlaySetup, id: number) => setup.counters.find((c) => c.id === id)?.name ?? 'un compteur supprimé';
const quoted = (text: string) => `« ${text} »`;

/** Le déclencheur en français, après « Quand ». */
export function whenSentence(when: PlayWhen, objects: readonly EditorObject[], setup: PlaySetup): string {
  switch (when.kind) {
    case 'start':
      return 'la partie commence';
    case 'button':
      return 'on appuie sur le bouton A';
    case 'every':
      return when.to === undefined ? `toutes les ${thousandths(when.ms)} s` : `toutes les ${thousandths(when.ms)} à ${thousandths(when.to)} s, au hasard`;
    case 'after':
      return `au bout de ${thousandths(when.ms)} s`;
    case 'tap':
      return `on touche ${targetLabel(when.target, objects)}`;
    case 'touch':
      return `${targetLabel(when.a, objects)} touche ${targetLabel(when.b, objects)}`;
    case 'land':
      return `le héros tombe sur ${targetLabel(when.target, objects)}`;
    case 'counter':
      return `${counterName(setup, when.counter)} ${COMPARES.find((c) => c.id === when.cmp)!.label} ${when.value}`;
  }
}

/** Les « seulement si… » en français, après le déclencheur (vide s'il n'y en a pas). */
export function conditionSentence(conditions: readonly PlayCondition[] | undefined, setup: PlaySetup): string {
  const counters = (conditions ?? []).flatMap((c) => (c.kind === 'counter' ? [`${counterName(setup, c.counter)} ${HOLDS.find((h) => h.id === c.cmp)!.label} ${c.value}`] : []));
  const chances = (conditions ?? []).flatMap((c) => (c.kind === 'chance' ? [`, une fois sur ${c.of} au hasard`] : []));
  return `${counters.length > 0 ? `, seulement si ${counters.join(' et ')}` : ''}${chances.join('')}`;
}

/** Le nom d'un son de la règle (sa clé seule ne dit rien). */
export const soundName = (sounds: readonly SoundChoice[], key: string) => (key === '' ? 'un son à choisir' : (sounds.find((s) => s.key === key)?.name ?? 'un son introuvable'));

/** Une action en français. */
export function actionSentence(action: PlayAction, objects: readonly EditorObject[], setup: PlaySetup, sounds: readonly SoundChoice[] = []): string {
  const t = (target: PlayTarget) => (target.kind === 'it' ? 'celui-ci' : targetLabel(target, objects));
  switch (action.kind) {
    case 'hide':
      return `cacher ${t(action.target)}`;
    case 'show':
      return `montrer ${t(action.target)}`;
    case 'return':
      return `remettre ${t(action.target)} à sa place`;
    case 'resume':
      return `faire reprendre ${t(action.target)} à la place ${from(t(action.at))}, la prochaine fois`;
    case 'move': {
      const { direction, speed } = moveParts(action.velocity);
      if (direction === 'stop') return `arrêter ${t(action.target)}`;
      const label = seenLabel(direction, setup);
      return `faire avancer ${t(action.target)} ${label} à ${thousandths(speed)} m/s`;
    }
    case 'chase':
    case 'flee': {
      const how = `à ${thousandths(action.speed)} m/s${action.range ? `, à moins de ${thousandths(action.range)} m` : ''}`;
      return `${action.kind === 'chase' ? `lancer ${t(action.target)} à la poursuite` : `faire fuir ${t(action.target)} loin`} ${from(t(action.goal))} (${how})`;
    }
    case 'patrol': {
      const { direction, speed } = moveParts(action.by);
      const label = seenLabel(direction, setup);
      return `faire aller et venir ${t(action.target)} ${label}, sur ${thousandths(speed)} m (à ${thousandths(action.speed)} m/s)`;
    }
    case 'spawn': {
      const { direction, speed } = moveParts(action.velocity ?? [0, 0, 0]);
      const label = seenLabel(direction, setup);
      const how = direction === 'stop' ? '' : `, ${label} à ${thousandths(speed)} m/s`;
      return `faire apparaître ${t(action.what)} ${action.spread ? `quelque part sur ${t(action.at)}` : `à la place ${from(t(action.at))}`}${how} (${action.most} à la fois au plus)`;
    }
    case 'spin':
      return action.speed === 0 ? `arrêter de faire tourner ${t(action.target)}` : `faire tourner ${t(action.target)} (${action.speed} °/s)`;
    case 'color':
      return `peindre ${t(action.target)} en ${action.color}`;
    case 'count':
      return action.op === 'add' ? `${action.value < 0 ? `retirer ${-action.value} à` : `ajouter ${action.value} à`} ${counterName(setup, action.counter)}` : `mettre ${counterName(setup, action.counter)} à ${action.value}`;
    case 'say': {
      const voice = action.voice === undefined ? '' : `, avec la voix ${quoted(soundName(sounds, action.voice))}`;
      return `${action.who ? `${t(action.who)} dit` : 'afficher'} ${quoted(action.text)}${action.ms ? ` (${thousandths(action.ms)} s)` : ''}${voice}`;
    }
    case 'end':
      return `finir la partie : ${action.win ? 'gagné' : 'perdu'}${action.text ? ` (${quoted(action.text)})` : ''}`;
    case 'restart':
      return 'recommencer la partie';
    case 'jump':
      return `faire sauter ${t(action.target)} de ${thousandths(action.height)} m`;
    case 'gesture':
      return `${t(action.target)} ${PLAY_GESTURES.find((g) => g.id === action.gesture)!.does}`;
    case 'feel': {
      const how = action.mood === 'calm' ? 'reste calme' : `exprime ${PLAY_MOODS.find((m) => m.id === action.mood)!.label}`;
      return `${t(action.target)} ${how}${action.ms ? ` pendant ${thousandths(action.ms)} s` : ''}`;
    }
    case 'sound':
      return `jouer le son ${quoted(soundName(sounds, action.sound))}${action.target ? ` depuis ${t(action.target)}` : ''}`;
    case 'music':
      return action.sound === undefined ? 'arrêter la musique' : `lancer la musique ${quoted(soundName(sounds, action.sound))}`;
  }
}

/** « de » devant une cible : « du héros », « de « Cube 2 » », « d’un objet du groupe… ». */
const from = (label: string) => (label.startsWith('le ') ? `du ${label.slice(3)}` : label.startsWith('un ') ? `d’${label}` : `de ${label}`);

/** Toute la règle en une phrase : « Quand … → …, … ». */
export function ruleSentence(rule: PlayRule, objects: readonly EditorObject[], setup: PlaySetup, sounds: readonly SoundChoice[] = []): string {
  return `Quand ${whenSentence(rule.when, objects, setup)}${conditionSentence(rule.if, setup)} → ${rule.actions.map((a) => actionSentence(a, objects, setup, sounds)).join(', ') || 'rien'}`;
}

/** Remplace l'élément `index` d'une liste (sans toucher à l'original). */
export const replaceAt = <T>(list: readonly T[], index: number, item: T): T[] => list.map((x, i) => (i === index ? item : x));
/** Retire l'élément `index` d'une liste. */
export const removeAt = <T>(list: readonly T[], index: number): T[] => list.filter((_, i) => i !== index);
/** Échange l'élément `index` avec son voisin (`by` = -1 : au-dessus, 1 : en dessous). */
export function moveAt<T>(list: readonly T[], index: number, by: -1 | 1): T[] {
  const to = index + by;
  if (to < 0 || to >= list.length) return [...list];
  const next = [...list];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}
