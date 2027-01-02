/**
 * L'éditeur de scène (phase 14e), côté page : les types du document, le fichier de scène et le
 * **traducteur de gestes**.
 *
 * En clair : le doigt, la souris et le stylet arrivent tous comme des « pointer events » du
 * navigateur. Le traducteur en fait des ordres simples pour le moteur (« qu'y a-t-il sous ce
 * point ? », « commence à déplacer cet objet », « glisse jusque-là », « fin du geste »). Les
 * calculs de position se font dans le moteur, en mètres : la même scène sort, au doigt comme à
 * la souris, sur un téléphone comme sur un grand écran.
 */
import { checkLook, type SceneLook } from './look.ts';
import { checkMap, type MapData } from './map.ts';
import { checkMatter, type Matter } from './matter.ts';
import { checkRecipes, type Recipe } from './recipe.ts';
import { checkPlay, cleanName, hasPlay, isMood, playSoundKeys, usesAppearing, usesFaces, usesGait, usesLife, usesPhysicsOrSound, usesSteering, usesViews, type CheckPlayOptions, type PlayMood, type PlaySetup } from './play.ts';

/** Les formes de base (engine-scene : ObjectKind). */
export type EditorShape = 'cube' | 'sphere' | 'cylinder' | 'plane' | 'ramp' | 'stairs';
export type EditorKind = EditorShape | 'asset';
export const EDITOR_SHAPES: readonly { id: EditorShape; label: string }[] = [
  { id: 'cube', label: 'Cube' },
  { id: 'sphere', label: 'Sphère' },
  { id: 'cylinder', label: 'Cylindre' },
  { id: 'plane', label: 'Dalle' },
  { id: 'ramp', label: 'Pente' },
  { id: 'stairs', label: 'Escalier' },
];

/**
 * Le corps d'un objet quand la physique est allumée (14j, engine-scene : BodyKind) : **fixe** (il
 * ne bouge que si une règle le fait avancer), **mobile** (il tombe, rebondit, se fait pousser),
 * **fantôme** (on le traverse, mais il sent qu'on le touche).
 */
export type EditorBody = 'fixed' | 'mobile' | 'ghost';
export const EDITOR_BODIES: readonly { id: EditorBody; label: string; hint: string }[] = [
  { id: 'fixed', label: 'Fixe', hint: 'Ne tombe pas ; les autres s’y cognent.' },
  { id: 'mobile', label: 'Mobile', hint: 'Tombe, rebondit, se fait pousser.' },
  { id: 'ghost', label: 'Fantôme', hint: 'Se traverse, mais sent qu’on le touche.' },
];

/** Ce que fait un glissement sur un objet (engine-scene : Tool). */
export type EditorTool = 'move' | 'lift' | 'turn' | 'resize';
export const EDITOR_TOOLS: readonly { id: EditorTool; label: string; hint: string }[] = [
  { id: 'move', label: 'Déplacer', hint: 'Glisser l’objet sur le sol.' },
  { id: 'lift', label: 'Hauteur', hint: 'Monter ou descendre l’objet.' },
  { id: 'turn', label: 'Tourner', hint: 'Tourner l’objet autour de lui-même.' },
  { id: 'resize', label: 'Taille', hint: 'Agrandir ou rapetisser l’objet.' },
];
export const isEditorTool = (id: string): id is EditorTool => EDITOR_TOOLS.some((t) => t.id === id);

/** Un objet du document : positions et tailles en millimètres, angle en degrés. */
export interface EditorObject {
  id: number;
  name: string;
  kind: EditorKind;
  /** Clé du contenu du modèle importé (seulement pour `asset`). */
  asset?: string;
  position: [number, number, number];
  yaw: number;
  size: [number, number, number];
  /** Couleur `#rrggbb`. */
  color: string;
  /** Le groupe de l'objet (14i) : une règle peut viser « toutes les pièces » d'un coup. */
  group?: string;
  /** Son corps quand la physique est allumée (14j) ; absent : fixe. */
  body?: Exclude<EditorBody, 'fixed'>;
  /** Son rebond, de 1 à 100 % (14j) ; absent : aucun. */
  bounce?: number;
  /** Sa matière vivante (14k-3) : eau, lave… ; absente : une surface simple de sa couleur. */
  matter?: Matter;
  /** Ce qui fait bouger un personnage à squelette (14q, seulement pour `asset`) ; absent : il reste immobile. */
  motion?: EditorMotion;
  /** L'expression qu'il a au départ (14q-2, seulement avec `motion`), s'il a un visage ; absente : calme. */
  mood?: PlayMood;
  /** Son visage vit tout seul (14q-2) : il cligne des yeux, respire et regarde le héros tout proche ; absent : non. */
  alive?: true;
  /** L'ensemble dont il fait partie : le toucher choisit tout l'ensemble ; absent : aucun. */
  set?: number;
}

/**
 * Ce qui fait bouger un personnage à squelette (14q) : `auto` (les mouvements de son fichier s'il sait marcher,
 * sinon ceux de Forge), `forge` (la démarche et les gestes de Forge), ou un mouvement de son fichier, en boucle.
 */
export type EditorMotion = 'auto' | 'forge' | `clip:${string}`;
/** Le nom du mouvement de fichier désigné, s'il y en a un. */
export const motionClip = (motion: EditorMotion | undefined): string | undefined => (motion?.startsWith('clip:') ? motion.slice('clip:'.length) : undefined);

/** Vérifie un choix de mouvement comme le moteur le fera ; `null` s'il est illisible. */
export function checkMotion(value: unknown): EditorMotion | null {
  if (value === 'auto' || value === 'forge') return value;
  if (typeof value !== 'string' || !value.startsWith('clip:')) return null;
  const name = value.slice('clip:'.length);
  const chars = [...name].length;
  // eslint-disable-next-line no-control-regex
  return chars < 1 || chars > EDITOR_LIMITS.maxClipChars || /[\u0000-\u001f\u007f-\u009f]/.test(name) ? null : (value as EditorMotion);
}

export interface EditorState {
  objects: EditorObject[];
  selection: number | null;
  /** Tous les objets choisis, `selection` compris. */
  chosen: number[];
  /** La carte de la scène ; `null` : il n'y en a pas. */
  map: MapData | null;
  canUndo: boolean;
  canRedo: boolean;
  snap: boolean;
  revision: number;
  gesture: boolean;
  /** Modèles introuvables (montrés en boîtes grises) : à réimporter. */
  missing: string[];
}

/** Les mêmes limites que le moteur (engine-scene : editor::doc). */
export const EDITOR_LIMITS = {
  maxObjects: 2000,
  maxNameChars: 60,
  maxAssetKey: 64,
  maxGroupChars: 40,
  maxPositionMm: 500_000,
  minSizeMm: 10,
  maxSizeMm: 100_000,
  maxBounce: 100,
  maxClipChars: 100,
} as const;

/** Codes d'erreur de l'éditeur, en français. */
export const EDITOR_MESSAGES: Record<string, string> = {
  'too-many-objects': `La scène a déjà ${EDITOR_LIMITS.maxObjects} objets, le maximum.`,
  'invalid-name': 'Le nom doit faire de 1 à 60 caractères.',
  'invalid-position': 'La position doit rester à moins de 500 m du centre.',
  'invalid-size': 'Les dimensions vont de 1 cm à 100 m.',
  'invalid-angle': 'L’angle va de 0 à 359 degrés.',
  'invalid-asset': 'Le modèle désigné n’est pas valable.',
  'invalid-group': 'Le nom du groupe doit faire de 1 à 40 caractères, sans espace au début ni à la fin.',
  'invalid-bounce': 'Le rebond va de 0 à 100 %.',
  'invalid-matter': 'La matière est inconnue ou un de ses réglages sort de 0 à 100 %.',
  'invalid-motion': 'Le mouvement choisi n’est pas valable pour cet objet.',
  'map-out-of-bounds': 'La carte s’arrête ici : elle fait 64 m de côté au plus.',
  'map-too-many-rooms': 'La carte a déjà 62 pièces, le maximum.',
  'map-no-wall': 'Il n’y a pas de mur ici : touche la ligne entre deux cases.',
  'map-too-complex': 'La carte a trop de murs : dessine des pièces plus simples.',
  'map-damaged': 'La carte de cette scène est abîmée.',
  'map-too-new': 'Cette carte vient d’une version plus récente de Forge : mets Forge à jour.',
  'invalid-map': 'Cet ordre sur la carte est illisible.',
  'duplicate-id': 'Deux objets ont le même numéro.',
  'unknown-object': 'Cet objet n’existe plus.',
  'invalid-object': 'Un objet de la scène est illisible.',
  'not-a-model': 'Seul un modèle 3D peut être placé dans la scène.',
  'not-ready': 'Le modèle n’est pas encore prêt.',
  'bad-file': 'Ce fichier n’est pas une scène de Forge.',
};

export class EditorError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'EditorError';
  }
}

/** Une erreur du moteur (« code: message ») devient une {@link EditorError} lisible. */
export function toEditorError(error: unknown): EditorError {
  if (error instanceof EditorError) return error;
  const text = error instanceof Error ? error.message : String(error);
  const match = /^([a-z-]+): (.*)$/s.exec(text);
  const code = match ? match[1]! : 'failed';
  return new EditorError(code, EDITOR_MESSAGES[code] ?? (match ? match[2]! : text));
}

/* ------------------------------------------------------------------------------------------ */
/* Fichier de scène                                                                           */
/* ------------------------------------------------------------------------------------------ */

/**
 * Le format du fichier de scène. Version 2 (14i) : les groupes des objets et les règles du jeu.
 * Version 3 (14j) : la physique (le corps et le rebond des objets, la gravité). Version 4 (14k-2) :
 * le style graphique de la scène. Version 5 (14k-3) : les matières vivantes des objets. Version 6
 * (14k-3b) : les recettes des matières faites soi-même. Version 7 (14p) : les objets qui se conduisent
 * tout seuls (poursuivre, fuir, aller-retour), et se tourner vers où l'on va. Version 8 (14p-2) : les
 * apparitions et le hasard. Version 9 (14p-3) : les vues de côté et de dessus. Version 10 (14p-4) : les
 * personnages qui bougent et leurs gestes. Version 11 (14q) : les personnages à squelette. Version 12 (14q-2) :
 * leur visage. Version 13 (14q-4) : marcher juste, la pente et l'escalier. Version 14 : la carte (pièces et arènes)
 * et les ensembles d'objets. Une scène s'écrit toujours dans la plus petite version qui lui suffit (une version plus ancienne de Forge ou de Boreal la lit encore).
 */
export const SCENE_FILE_FORMAT = 'forge-scene';
/** Toutes les versions lues. */
export const SCENE_FILE_VERSIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14] as const;
export type SceneFileVersion = (typeof SCENE_FILE_VERSIONS)[number];
export const SCENE_FILE_VERSION: SceneFileVersion = 14;
export const SCENE_FILE_EXTENSION = '.forge-scene.json';
/** Où la scène est gardée sur l'appareil (jamais synchronisée). */
export const SCENE_STORAGE_KEY = 'forge.engine.scene.v1';
/** Un fichier de scène plus lourd est refusé avant même d'être lu. */
export const SCENE_FILE_MAX_BYTES = 2 * 1024 * 1024;

export interface SceneFile {
  format: typeof SCENE_FILE_FORMAT;
  version: SceneFileVersion;
  objects: EditorObject[];
  play?: PlaySetup;
  look?: SceneLook;
  matters?: Recipe[];
  map?: MapData;
}

/** Une scène lue : ses objets, ses règles, son style et ses matières (s'il y en a) et la version de son fichier. */
export interface SceneData {
  objects: EditorObject[];
  play?: PlaySetup;
  /** Son style graphique (14k-2) ; absent : l'image normale. */
  look?: SceneLook;
  /** Ses matières faites soi-même (14k-3b), que les objets désignent par leur numéro. */
  matters?: Recipe[];
  /** Sa carte : pièces, murs, portes et fenêtres. */
  map?: MapData;
  version: SceneFileVersion;
}

/** Les formes venues avec 14q-4 : la pente et l'escalier. */
const isClimb = (kind: unknown) => kind === 'ramp' || kind === 'stairs';

const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

const isPhysicsIn = (play: unknown) => typeof play === 'object' && play !== null && 'physics' in play;
const isTriple = (v: unknown, min: number, max: number): v is [number, number, number] => Array.isArray(v) && v.length === 3 && v.every((n) => isInt(n, min, max));

/**
 * Vérifie un objet comme le moteur le fera (le moteur revérifie quand même tout). `version` : celle
 * du fichier (le groupe vient en version 2, le corps et le rebond en version 3, la matière en version 5, une
 * matière faite soi-même en version 6, ce qui fait bouger un squelette en version 11, son visage en version 12, la
 * pente et l'escalier en version 13, l'ensemble en version 14).
 */
export function checkObject(value: unknown, version: SceneFileVersion = SCENE_FILE_VERSION): EditorObject | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  const L = EDITOR_LIMITS;
  if (!isInt(o.id, 0, 0xffff_ffff)) return null;
  if (typeof o.name !== 'string') return null;
  const chars = [...o.name].length;
  // eslint-disable-next-line no-control-regex
  if (chars < 1 || chars > L.maxNameChars || /[\u0000-\u001f\u007f-\u009f]/.test(o.name)) return null;
  const kinds: readonly string[] = ['cube', 'sphere', 'cylinder', 'plane', 'ramp', 'stairs', 'asset'];
  if (typeof o.kind !== 'string' || !kinds.includes(o.kind) || (isClimb(o.kind) && version < 13)) return null;
  if (o.kind === 'asset') {
    if (typeof o.asset !== 'string' || !/^[0-9a-z-]{1,64}$/.test(o.asset)) return null;
  } else if (o.asset !== undefined) return null;
  if (!isTriple(o.position, -L.maxPositionMm, L.maxPositionMm)) return null;
  if (!isTriple(o.size, L.minSizeMm, L.maxSizeMm)) return null;
  if (!isInt(o.yaw, 0, 359)) return null;
  if (typeof o.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(o.color)) return null;
  if (o.group !== undefined && (version < 2 || !cleanName(o.group, L.maxGroupChars))) return null;
  if (o.body !== undefined && (version < 3 || (o.body !== 'fixed' && o.body !== 'mobile' && o.body !== 'ghost'))) return null;
  if (o.bounce !== undefined && (version < 3 || !isInt(o.bounce, 0, L.maxBounce))) return null;
  const matter = o.matter === undefined ? null : checkMatter(o.matter);
  if (o.matter !== undefined && (version < 5 || !matter)) return null;
  if (matter?.kind === 'custom' && version < 6) return null;
  const motion = o.motion === undefined ? null : checkMotion(o.motion);
  if (o.motion !== undefined && (version < 11 || o.kind !== 'asset' || !motion)) return null;
  if (o.mood !== undefined && (version < 12 || !motion || !isMood(o.mood))) return null;
  if (o.alive !== undefined && (version < 12 || !motion || typeof o.alive !== 'boolean')) return null;
  if (o.set !== undefined && (version < 14 || !isInt(o.set, 1, 0xffff_ffff))) return null;
  const object: EditorObject = {
    id: o.id,
    name: o.name,
    kind: o.kind as EditorKind,
    position: [...o.position] as [number, number, number],
    yaw: o.yaw,
    size: [...o.size] as [number, number, number],
    color: o.color.toLowerCase(),
  };
  if (o.kind === 'asset') object.asset = o.asset as string;
  if (typeof o.group === 'string') object.group = o.group;
  // « Fixe » et « sans rebond » ne s'écrivent pas : c'est ce que vaut un objet par défaut.
  if (o.body === 'mobile' || o.body === 'ghost') object.body = o.body;
  if (typeof o.bounce === 'number' && o.bounce > 0) object.bounce = o.bounce;
  if (matter) object.matter = matter;
  if (motion) object.motion = motion;
  if (isMood(o.mood)) object.mood = o.mood;
  if (o.alive === true) object.alive = true;
  if (typeof o.set === 'number') object.set = o.set;
  return object;
}

/** Les règles à garder avec la scène (rien s'il n'y a ni héros, ni compteur, ni règle). */
const keptPlay = (play: PlaySetup | undefined) => (hasPlay(play) ? play : undefined);

/**
 * Les objets, sans les matières dont la recette n'existe plus (l'objet garde sa couleur) : un fichier
 * ne désigne jamais une recette absente.
 */
export function withKnownMatters(objects: readonly EditorObject[], matters: readonly Recipe[] = []): EditorObject[] {
  return objects.map((o) => {
    if (o.matter?.kind !== 'custom') return o;
    const { matter, ...plain } = o;
    return matters.some((r) => r.id === matter.recipe) ? o : plain;
  });
}

/**
 * La version de fichier qu'il faut pour cette scène : 14 si elle a une carte ou un ensemble d'objets, 13 si l'on y marche juste, ou s'il y a une pente ou un escalier, 12 si un visage vit, exprime quelque chose ou parle, 11 si un personnage à squelette bouge, 10 si ses personnages bougent ou font des gestes, 9 si elle se joue de côté ou de dessus, ou si une règle dit
 * « tomber sur » ou « reprendre d'ici », 8 si des objets apparaissent, si le hasard s'en mêle ou
 * si la caméra reste fixe, 7 si un objet se
 * conduit tout seul, 6 avec une matière faite soi-même, 5 avec une matière vivante, 4 avec un style
 * graphique, 3 avec de la physique (gravité, corps ou rebond) ou des actions de 14j (sauter, jouer un
 * son, musique), 2 avec des groupes ou des règles, 1 sinon.
 */
export function sceneFileVersion(objects: readonly EditorObject[], play?: PlaySetup, look?: SceneLook, matters?: readonly Recipe[], map?: MapData): SceneFileVersion {
  if (map || objects.some((o) => o.set !== undefined)) return 14;
  if (usesGait(keptPlay(play)) || objects.some((o) => isClimb(o.kind))) return 13;
  if (usesFaces(keptPlay(play)) || objects.some((o) => o.mood !== undefined || o.alive)) return 12;
  if (objects.some((o) => o.motion !== undefined)) return 11;
  if (usesLife(keptPlay(play))) return 10;
  if (usesViews(keptPlay(play))) return 9;
  if (usesAppearing(keptPlay(play))) return 8;
  if (usesSteering(play)) return 7;
  if (matters?.length) return 6;
  if (withKnownMatters(objects).some((o) => o.matter !== undefined)) return 5;
  if (look) return 4;
  const kept = keptPlay(play);
  if (usesPhysicsOrSound(kept) || objects.some((o) => o.body !== undefined || o.bounce !== undefined)) return 3;
  return kept || objects.some((o) => o.group !== undefined) ? 2 : 1;
}

/** Le texte d'un fichier de scène (objets rangés par numéro : le même document donne le même texte). */
export function writeSceneFile(objects: readonly EditorObject[], play?: PlaySetup, look?: SceneLook, matters?: readonly Recipe[], map?: MapData): string {
  const kept = keptPlay(play);
  const file: SceneFile = {
    format: SCENE_FILE_FORMAT,
    version: sceneFileVersion(objects, play, look, matters, map),
    objects: withKnownMatters(objects, matters).sort((a, b) => a.id - b.id),
    ...(kept ? { play: kept } : {}),
    ...(look ? { look: { style: look.style, intensity: look.intensity } } : {}),
    ...(matters?.length ? { matters: [...matters].sort((a, b) => a.id - b.id) } : {}),
    ...(map ? { map } : {}),
  };
  return JSON.stringify(file, null, 2) + '\n';
}

/**
 * Lit un fichier de scène (version 1 à 14) : tout est vérifié, règles, style, matières et carte compris, ou rien
 * n'est pris. `strict: false` : les règles sont lues comme un brouillon (voir {@link CheckPlayOptions}), pour
 * l'éditeur, qui montre ce qu'il faut y reprendre au lieu de refuser toute la scène ; un style
 * illisible y laisse l'image normale, et des matières illisibles la couleur des objets.
 */
export function readScene(text: string, options: CheckPlayOptions = {}): SceneData {
  const bad = (why: string) => new EditorError('bad-file', `${EDITOR_MESSAGES['bad-file']} (${why})`);
  if (text.length > SCENE_FILE_MAX_BYTES) throw bad('fichier trop lourd');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw bad('texte illisible');
  }
  if (typeof data !== 'object' || data === null) throw bad('contenu inattendu');
  const file = data as Record<string, unknown>;
  if (file.format !== SCENE_FILE_FORMAT) throw bad('format inconnu');
  const version = SCENE_FILE_VERSIONS.find((v) => v === file.version);
  if (version === undefined) throw bad(`version ${String(file.version)} non prise en charge`);
  if (!Array.isArray(file.objects)) throw bad('liste d’objets absente');
  if (file.objects.length > EDITOR_LIMITS.maxObjects) throw new EditorError('too-many-objects', EDITOR_MESSAGES['too-many-objects']!);
  let objects: EditorObject[] = [];
  const ids = new Set<number>();
  for (const [i, raw] of file.objects.entries()) {
    const object = checkObject(raw, version);
    if (!object) throw bad(`objet n°${i + 1} invalide`);
    if (ids.has(object.id)) throw new EditorError('duplicate-id', EDITOR_MESSAGES['duplicate-id']!);
    ids.add(object.id);
    objects.push(object);
  }
  let styled: Pick<SceneData, 'look' | 'matters' | 'map'> = {};
  if (file.look !== undefined) {
    if (version < 4) throw bad(`un style graphique dans un fichier de version ${version}`);
    const look = checkLook(file.look);
    if (look) styled = { look };
    else if (options.strict !== false) throw bad('style graphique invalide');
  }
  let matters: Recipe[] = [];
  if (file.matters !== undefined) {
    if (version < 6) throw bad(`des matières faites soi-même dans un fichier de version ${version}`);
    try {
      matters = checkRecipes(file.matters);
    } catch (e) {
      if (options.strict !== false) throw bad(e instanceof Error ? e.message : String(e));
    }
  }
  const known = withKnownMatters(objects, matters);
  if (options.strict !== false && known.some((o, n) => o !== objects[n])) throw bad('un objet désigne une matière absente');
  objects = known;
  if (matters.length) styled.matters = matters;
  if (file.map !== undefined) {
    if (version < 14) throw bad(`une carte dans un fichier de version ${version}`);
    const map = checkMap(file.map);
    // Même dans un brouillon : la perdre sans rien dire effacerait le travail au prochain enregistrement.
    if (!map) throw bad('carte illisible');
    styled.map = map;
  }
  if (file.play === undefined) return { objects, version, ...styled };
  if (version < 2) throw bad('des règles dans un fichier de version 1');
  if (version < 3 && isPhysicsIn(file.play)) throw bad('de la physique dans un fichier de version 2');
  let play: PlaySetup;
  try {
    play = checkPlay(file.play, objects, options);
  } catch (e) {
    throw bad(e instanceof Error ? e.message : String(e));
  }
  if (version < 3 && usesPhysicsOrSound(play)) throw bad('des actions de la version 3 dans un fichier de version 2');
  if (version < 7 && usesSteering(play)) throw bad(`des actions de la version 7 dans un fichier de version ${version}`);
  if (version < 8 && usesAppearing(play)) throw bad(`des actions de la version 8 dans un fichier de version ${version}`);
  if (version < 9 && usesViews(play)) throw bad(`des vues ou des actions de la version 9 dans un fichier de version ${version}`);
  if (version < 10 && usesLife(play)) throw bad(`des personnages de la version 10 dans un fichier de version ${version}`);
  if (version < 12 && usesFaces(play)) throw bad(`des visages de la version 12 dans un fichier de version ${version}`);
  if (version < 13 && usesGait(play)) throw bad(`une marche de la version 13 dans un fichier de version ${version}`);
  return { objects, version, ...(hasPlay(play) ? { play } : {}), ...styled };
}

/** Lit les objets d’un fichier de scène (version 1 à 14) ; voir {@link readScene}. */
export function readSceneFile(text: string): EditorObject[] {
  return readScene(text).objects;
}

/** Où est gardée la scène d'un projet (14g : une scène par projet de jeu ou de moteur). */
export const projectSceneKey = (projectId: string) => `${SCENE_STORAGE_KEY}:${projectId}`;

/**
 * Garde la scène sur l'appareil (sous `key`), avec ses règles (14i), son style (14k-2) et ses matières
 * (14k-3b). Renvoie `false` si le stockage est plein ou refusé.
 */
export function saveLocalScene(objects: readonly EditorObject[], storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.localStorage, key: string = SCENE_STORAGE_KEY, play?: PlaySetup, look?: SceneLook, matters?: readonly Recipe[], map?: MapData): boolean {
  try {
    if (objects.length === 0 && !hasPlay(play) && !look && !matters?.length && !map) storage?.removeItem(key);
    else storage?.setItem(key, writeSceneFile(objects, play, look, matters, map));
    return storage !== undefined;
  } catch {
    return false;
  }
}

/**
 * Retrouve la scène gardée sur l'appareil, ses règles et son style (vide s'il n'y en a pas ou si elle est
 * abîmée). Les règles sont un brouillon : une règle qui vise un objet supprimé depuis ne fait pas
 * perdre la scène (voir {@link playProblems}).
 */
export function loadLocalSceneData(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage, key: string = SCENE_STORAGE_KEY): Omit<SceneData, 'version'> {
  try {
    const text = storage?.getItem(key);
    if (!text) return { objects: [] };
    const { version: _version, ...scene } = readScene(text, { strict: false });
    return scene;
  } catch {
    return { objects: [] };
  }
}

/** Retrouve les objets de la scène gardée sur l'appareil (`[]` s'il n'y en a pas ou si elle est abîmée). */
export function loadLocalScene(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage, key: string = SCENE_STORAGE_KEY): EditorObject[] {
  return loadLocalSceneData(storage, key).objects;
}

/**
 * Les modèles (et, 14j, les sons des règles) désignés par toutes les scènes gardées sur l'appareil
 * (celle du Laboratoire et celles des projets). Une scène gardée illisible lève une {@link EditorError} : on ne saurait pas quels
 * modèles elle utilise, donc rien ne doit être retiré en se fiant à cette liste.
 */
export function sceneModelKeys(storage: Pick<Storage, 'getItem' | 'key' | 'length'> | undefined = globalThis.localStorage): Set<string> {
  const keys = new Set<string>();
  if (!storage) return keys;
  for (let i = 0; i < storage.length; i++) {
    const name = storage.key(i);
    if (!name || (name !== SCENE_STORAGE_KEY && !name.startsWith(`${SCENE_STORAGE_KEY}:`))) continue;
    const text = storage.getItem(name);
    if (!text) continue;
    const scene = readScene(text, { strict: false });
    for (const o of scene.objects) if (o.kind === 'asset' && o.asset) keys.add(o.asset);
    // Les sons que ses règles jouent (14j) : eux aussi sont gardés sur l'appareil.
    for (const key of playSoundKeys(scene.play)) keys.add(key);
  }
  return keys;
}

/* ------------------------------------------------------------------------------------------ */
/* Traducteur de gestes                                                                       */
/* ------------------------------------------------------------------------------------------ */

/** Un point de l'écran normalisé : de -1 à 1, Y vers le haut (celui du moteur). */
export interface NdcPoint {
  x: number;
  y: number;
}

/** Ce que le traducteur demande au moteur. */
export interface GestureTarget {
  pick(p: NdcPoint): number | null;
  select(id: number | null): void;
  begin(id: number, tool: EditorTool, p: NdcPoint): boolean;
  drag(p: NdcPoint): void;
  resizeBy(factor: number): void;
  end(): void;
  cancel(): void;
  /** Tourne la caméra d'un glissement en pixels CSS. */
  orbit(dx: number, dy: number): void;
  /** Zoom de la caméra (`factor` < 1 : plus près). */
  zoom(factor: number): void;
  selection(): number | null;
}

export interface PointerInput {
  id: number;
  /** Position en pixels CSS, depuis le coin haut gauche du canvas. */
  x: number;
  y: number;
  /** 0 : bouton principal (ou doigt), 1 : milieu, 2 : droit. */
  button?: number;
}

/** En dessous de ce déplacement (pixels CSS), un appui est un simple toucher. */
export const TAP_SLOP_PX = 8;
/** Agrandissement par cran de molette avec Maj. */
export const WHEEL_RESIZE_STEP = 1.1;

type State =
  | { kind: 'idle' }
  | { kind: 'pressed'; pointer: number; start: Pt; last: Pt; picked: number | null; camera: boolean }
  | { kind: 'editing'; pointer: number; last: Pt }
  | { kind: 'orbiting'; pointer: number; last: Pt }
  | { kind: 'pinching'; resize: boolean; startSpread: number; lastSpread: number }
  // Un doigt reste après un pincement : on attend qu'il se lève (pas de saut).
  | { kind: 'waiting' };

interface Pt {
  x: number;
  y: number;
}

/**
 * Le traducteur de gestes. Un appui sur un objet puis un glissement le modifie avec l'outil
 * choisi ; sur le vide, il tourne la caméra. Un toucher sans glisser choisit (ou ne choisit plus
 * rien). Deux doigts pincent : sur un objet, ils changent sa taille ; sur le vide, ils zooment.
 */
export class EditorGestures {
  private state: State = { kind: 'idle' };
  private readonly pointers = new Map<number, Pt>();

  constructor(
    private readonly target: GestureTarget,
    private readonly viewport: () => { width: number; height: number },
    private readonly tool: () => EditorTool,
  ) {}

  /** Le point normalisé d'une position en pixels CSS. */
  ndc(p: Pt): NdcPoint {
    const { width, height } = this.viewport();
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    return { x: (p.x / w) * 2 - 1, y: 1 - (p.y / h) * 2 };
  }

  get phase(): State['kind'] {
    return this.state.kind;
  }

  private spread(): number {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  down(e: PointerInput): void {
    if (!Number.isFinite(e.x) || !Number.isFinite(e.y)) return;
    const p = { x: e.x, y: e.y };
    this.pointers.set(e.id, p);
    if (this.pointers.size === 1) {
      // Bouton droit ou du milieu : toujours la caméra.
      const camera = (e.button ?? 0) !== 0;
      const picked = camera ? null : this.target.pick(this.ndc(p));
      this.state = { kind: 'pressed', pointer: e.id, start: p, last: p, picked, camera };
      return;
    }
    if (this.pointers.size === 2) {
      const s = this.state;
      // L'objet sous le premier doigt (ou celui qu'on déplaçait) : le pincement change sa taille.
      let target: number | null = null;
      if (s.kind === 'pressed') target = s.picked;
      if (s.kind === 'editing') {
        target = this.target.selection();
        this.target.cancel();
      }
      let resize = false;
      if (target !== null) {
        const first = s.kind === 'pressed' ? s.start : p;
        resize = this.target.begin(target, 'resize', this.ndc(first));
      }
      const spread = this.spread();
      this.state = { kind: 'pinching', resize, startSpread: spread, lastSpread: spread };
    }
  }

  move(e: PointerInput): void {
    if (!this.pointers.has(e.id) || !Number.isFinite(e.x) || !Number.isFinite(e.y)) return;
    const p = { x: e.x, y: e.y };
    this.pointers.set(e.id, p);
    const s = this.state;
    switch (s.kind) {
      case 'pressed': {
        if (e.id !== s.pointer) return;
        if (Math.hypot(p.x - s.start.x, p.y - s.start.y) < TAP_SLOP_PX) return;
        if (s.picked !== null && this.target.begin(s.picked, this.tool(), this.ndc(s.start))) {
          this.state = { kind: 'editing', pointer: s.pointer, last: p };
          this.target.drag(this.ndc(p));
        } else {
          this.state = { kind: 'orbiting', pointer: s.pointer, last: p };
          this.target.orbit(p.x - s.start.x, p.y - s.start.y);
        }
        return;
      }
      case 'editing':
        if (e.id === s.pointer) {
          s.last = p;
          this.target.drag(this.ndc(p));
        }
        return;
      case 'orbiting':
        if (e.id === s.pointer) {
          this.target.orbit(p.x - s.last.x, p.y - s.last.y);
          s.last = p;
        }
        return;
      case 'pinching': {
        const spread = this.spread();
        if (!(spread > 0) || !(s.startSpread > 0)) return;
        if (s.resize) this.target.resizeBy(spread / s.startSpread);
        else if (s.lastSpread > 0) this.target.zoom(Math.max(0.5, Math.min(2, s.lastSpread / spread)));
        s.lastSpread = spread;
        return;
      }
      default:
        return;
    }
  }

  up(e: PointerInput): void {
    if (!this.pointers.delete(e.id)) return;
    const s = this.state;
    switch (s.kind) {
      case 'pressed':
        // Un simple toucher : choisit l'objet touché, ou plus rien sur le vide.
        if (!s.camera) this.target.select(s.picked);
        break;
      case 'editing':
        this.target.end();
        break;
      case 'pinching':
        if (s.resize) this.target.end();
        if (this.pointers.size > 0) {
          this.state = { kind: 'waiting' };
          return;
        }
        break;
      default:
        break;
    }
    this.state = this.pointers.size > 0 ? { kind: 'waiting' } : { kind: 'idle' };
  }

  /** Le geste est interrompu (appel, notification, fenêtre perdue) : rien n'est gardé. */
  cancel(e: PointerInput): void {
    if (!this.pointers.delete(e.id)) return;
    const s = this.state;
    if (s.kind === 'editing' || (s.kind === 'pinching' && s.resize)) this.target.cancel();
    this.state = this.pointers.size > 0 ? { kind: 'waiting' } : { kind: 'idle' };
  }

  /** Molette : zoom ; avec Maj, la taille de l'objet choisi (un cran = une étape). */
  wheel(deltaY: number, shift: boolean): boolean {
    if (!Number.isFinite(deltaY) || deltaY === 0) return false;
    const selected = this.target.selection();
    if (shift && selected !== null && this.state.kind === 'idle') {
      if (!this.target.begin(selected, 'resize', { x: 0, y: 0 })) return false;
      this.target.resizeBy(deltaY < 0 ? WHEEL_RESIZE_STEP : 1 / WHEEL_RESIZE_STEP);
      this.target.end();
      return true;
    }
    this.target.zoom(Math.exp(Math.max(-500, Math.min(500, deltaY)) * 0.0015));
    return true;
  }
}
