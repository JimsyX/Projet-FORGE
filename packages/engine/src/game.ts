/**
 * Le format des jeux (v2 en 14g, v3 en 14i, v4 en 14j, v5 en 14k-2, v6 et v7 en 14k-3, v8 en 14n-1, v9 en 14n-2, v10 en 14p, v11 en 14p-2, v12 en 14p-3, v13 en 14p-4, v14 en 14q, v15 en 14q-2, v16 en 14q-4, v17 avec les cartes) : un seul fichier `.forgejeu`, lu par le
 * lecteur universel (Forge, Boreal et les APK de 14h). La version 3 ajoute les règles du jeu et les
 * groupes d'objets, la version 4 la physique et les sons des règles, la version 5 le style graphique
 * de chaque scène, la version 6 les matières vivantes des objets, la version 7 les matières faites
 * soi-même (leurs recettes sont des données, comme les règles), la version 8 les jeux à plusieurs niveaux
 * (leur ordre, et ce qui ouvre le suivant : voir `flow.ts`), la version 9 le record du jeu (`record.ts`), la version 10
 * les objets qui se conduisent tout seuls (poursuivre, fuir, aller-retour), la version 11 les apparitions et le hasard, la version 12
 * les vues de côté et de dessus, « tomber sur » et « reprendre d'ici », la version 13 les personnages qui bougent et leurs gestes,
 * la version 14 les personnages à squelette, la version 15 leur visage, la version 16 les escaliers, les pentes et
 * la marche qui prend son élan, la version 17 les cartes (pièces, murs, portes) et les ensembles d'objets. Un jeu s'écrit toujours dans la plus petite version qui lui suffit (une version plus ancienne de Forge ou de Boreal le lit encore).
 *
 * En clair : c'est une boîte (un ZIP sans compression, voir `zip.ts`) qui contient
 * - `game.json` : la fiche du jeu (nom, version, scène de départ, liste de tout ce qu'il y a dedans) ;
 * - `scenes/<id>.forge-scene.json` : les scènes, au format de l'éditeur (14e), avec leurs règles (14i) ;
 * - `assets/<clé>/<fichier>` : les modèles, images et sons, chacun avec son empreinte SHA-256 ;
 * - `flow.json` : comment les niveaux s'enchaînent (14n-1, seulement s'il y en a plusieurs) ;
 * - `plans/<clé>.json` : le plan d'un objet de la Conception 3D (pour le retoucher plus tard) ;
 * - `cover.png` : une image du jeu (facultative).
 *
 * La lecture vérifie **tout** (fiche, scènes, empreintes, et qu'aucun fichier n'est caché) ou ne prend
 * **rien**. Un jeu ne contient aucun code : il n'y a rien à exécuter. Ses règles (14i) sont des données
 * vérifiées, appliquées par le moteur. L'écriture est déterministe : le même jeu donne le même fichier.
 */
import { checkFlow, DEFAULT_FLOW, type GameFlow } from './flow.ts';
import { readScene, SCENE_FILE_MAX_BYTES, sceneFileVersion, writeSceneFile, type EditorObject, type SceneFileVersion } from './editor.ts';
import { checkLook, type SceneLook } from './look.ts';
import { checkMap, type MapData } from './map.ts';
import { checkPlay, playSoundKeys, type PlaySetup } from './play.ts';
import { checkRecipes, type Recipe } from './recipe.ts';
import { checkRecord, type GameRecord } from './record.ts';
import { sha256Hex } from './sha256.ts';
import { isSafePath, readZip, writeZip, ZipError, type ZipEntry } from './zip.ts';

export const GAME_FORMAT = 'forge-game';
/** La version la plus récente : un jeu qui a une carte ou un ensemble d'objets, avec ou sans record, d'un ou plusieurs niveaux. */
export const GAME_VERSION = 17;
/** La version d'un jeu où l'on marche juste, ou qui a une pente ou un escalier (14q-4), avec ou sans record, d'un ou plusieurs niveaux, toujours lue. */
export const GAME_VERSION_GAIT = 16;
/** La version d'un jeu où un visage vit, exprime quelque chose ou parle (14q-2), avec ou sans record, d'un ou plusieurs niveaux, toujours lue. */
export const GAME_VERSION_FACES = 15;
/** La version d'un jeu avec un personnage à squelette qui bouge (14q), avec ou sans record, d'un ou plusieurs niveaux, toujours lue. */
export const GAME_VERSION_RIGGED = 14;
/** La version d'un jeu dont les personnages bougent ou font des gestes (14p-4), sans squelette, avec ou sans record, d'un ou plusieurs niveaux, toujours lue. */
export const GAME_VERSION_LIVELY = 13;
/** La version d'un jeu vu de côté ou de dessus, ou qui sait « tomber sur » et « reprendre d'ici » (14p-3), avec ou sans record, d'un ou plusieurs niveaux, toujours lue. */
export const GAME_VERSION_VIEWS = 12;
/** La version d'un jeu où des objets apparaissent, ou qui tire au sort (14p-2), avec ou sans record, d'un ou plusieurs niveaux, toujours lue. */
export const GAME_VERSION_APPEARING = 11;
/** La version d'un jeu où des objets se conduisent tout seuls (14p), avec ou sans record, d'un ou plusieurs niveaux, toujours lue. */
export const GAME_VERSION_STEERING = 10;
/** La version d'un jeu avec un record (14n-2), d'un ou plusieurs niveaux, toujours lue. */
export const GAME_VERSION_RECORD = 9;
/** La version d'un jeu à plusieurs niveaux sans record (14n-1), toujours lue. */
export const GAME_VERSION_LEVELS = 8;
/** La version d'un jeu d'un seul niveau avec des matières faites soi-même (14k-3b), toujours lue. */
export const GAME_VERSION_RECIPE = 7;
/** La version d'un jeu avec des matières vivantes prêtes à l'emploi seulement (14k-3a), toujours lue. */
export const GAME_VERSION_MATTER = 6;
/** La version d'un jeu avec un style graphique, sans matière vivante (14k-2), toujours lue. */
export const GAME_VERSION_LOOK = 5;
/** La version d'un jeu avec de la physique ou des sons, sans style (14j), toujours lue. */
export const GAME_VERSION_PHYSICS = 4;
/** La version d'un jeu avec des règles ou des groupes, sans physique (14i), toujours lue. */
export const GAME_VERSION_RULES = 3;
/** La version d'un jeu sans règle ni groupe (14g), toujours lue. */
export const GAME_VERSION_PLAIN = 2;
/** Les versions lues, et la plus récente version de scène que chacune peut contenir. */
const SCENES_IN_GAME: Record<number, SceneFileVersion> = { [GAME_VERSION_PLAIN]: 1, [GAME_VERSION_RULES]: 2, [GAME_VERSION_PHYSICS]: 3, [GAME_VERSION_LOOK]: 4, [GAME_VERSION_MATTER]: 5, [GAME_VERSION_RECIPE]: 6, [GAME_VERSION_LEVELS]: 6, [GAME_VERSION_RECORD]: 6, [GAME_VERSION_STEERING]: 7, [GAME_VERSION_APPEARING]: 8, [GAME_VERSION_VIEWS]: 9, [GAME_VERSION_LIVELY]: 10, [GAME_VERSION_RIGGED]: 11, [GAME_VERSION_FACES]: 12, [GAME_VERSION_GAIT]: 13, [GAME_VERSION]: 14 };
/** Dans l'autre sens : la version de jeu qu'il faut pour chaque version de scène. */
const GAME_FOR_SCENE: Record<SceneFileVersion, number> = { 1: GAME_VERSION_PLAIN, 2: GAME_VERSION_RULES, 3: GAME_VERSION_PHYSICS, 4: GAME_VERSION_LOOK, 5: GAME_VERSION_MATTER, 6: GAME_VERSION_RECIPE, 7: GAME_VERSION_STEERING, 8: GAME_VERSION_APPEARING, 9: GAME_VERSION_VIEWS, 10: GAME_VERSION_LIVELY, 11: GAME_VERSION_RIGGED, 12: GAME_VERSION_FACES, 13: GAME_VERSION_GAIT, 14: GAME_VERSION };
/** Celles qui peuvent avoir un record, et un ou plusieurs niveaux. */
const withRecord = (version: unknown) => typeof version === 'number' && version >= GAME_VERSION_RECORD && version <= GAME_VERSION;

/** La version de jeu qu'il faut pour ces scènes, avec ou sans record. */
export function gameVersion(scenes: readonly Pick<GameScene, 'objects' | 'play' | 'look' | 'matters' | 'map'>[], record?: GameRecord): number {
  const forScenes = Math.max(GAME_VERSION_PLAIN, ...scenes.map((s) => GAME_FOR_SCENE[sceneFileVersion(s.objects, s.play, s.look, s.matters, s.map)]));
  if (forScenes >= GAME_VERSION_STEERING) return forScenes;
  if (record) return GAME_VERSION_RECORD;
  return scenes.length > 1 ? GAME_VERSION_LEVELS : forScenes;
}
export const GAME_EXTENSION = '.forgejeu';

const MIB = 1024 * 1024;
export const GAME_LIMITS = {
  /** Le fichier entier. */
  maxBytes: 64 * MIB,
  maxEntries: 600,
  maxPathChars: 180,
  maxScenes: 16,
  maxAssets: 256,
  /** Un modèle `.gltf` peut venir avec ses fichiers `.bin` et ses images. */
  maxFilesPerAsset: 33,
  maxNameChars: 80,
  maxFileNameChars: 120,
  maxManifestBytes: 256 * 1024,
  maxPlanBytes: 64 * 1024,
  maxCoverBytes: 1 * MIB,
} as const;

export type GameAssetKind = 'model' | 'image' | 'sound';
export const GAME_ASSET_KINDS: readonly GameAssetKind[] = ['model', 'image', 'sound'];

/** Les extensions acceptées pour le fichier principal d'une ressource. */
const MAIN_EXTENSIONS: Record<GameAssetKind, RegExp> = {
  model: /\.(glb|gltf)$/i,
  image: /\.(png|jpe?g)$/i,
  sound: /\.(wav|ogg)$/i,
};

export interface GameFile {
  /** Nom du fichier d'origine (un `.gltf` désigne ses fichiers par leur nom). */
  name: string;
  bytes: Uint8Array;
}

export interface GameAsset {
  /** Clé de contenu du moteur (celle que les objets de la scène désignent). */
  key: string;
  kind: GameAssetKind;
  /** Le fichier principal en premier, puis ceux qui l'accompagnent. */
  files: GameFile[];
  /** Le plan d'un objet de la Conception 3D (vérifié par Forge quand il s'en sert). */
  plan?: unknown;
}

export interface GameScene {
  id: string;
  name: string;
  objects: EditorObject[];
  /** Les règles du jeu dans cette scène (14i). */
  play?: PlaySetup;
  /** Son style graphique (14k-2) ; absent : l'image normale. */
  look?: SceneLook;
  /** Ses matières faites soi-même (14k-3b). */
  matters?: Recipe[];
  /** Sa carte : pièces, murs, portes et fenêtres. */
  map?: MapData;
}

export interface Game {
  name: string;
  /** Version du jeu (ex. `0.1.0`). */
  version: string;
  /** Avec quoi le jeu a été fait (ex. `Forge 0.22.0`). */
  madeWith?: string;
  /** La scène de départ. */
  entry: string;
  /** Les niveaux (14n-1), dans l'ordre du jeu ; un seul pour un jeu simple. */
  scenes: GameScene[];
  /** Ce qui ouvre le niveau suivant (14n-1) ; sans lui, gagner l'ouvre. Sans effet avec un seul niveau. */
  flow?: GameFlow;
  /** Le compteur dont on garde le meilleur résultat (14n-2) ; sans lui, le jeu n'a pas de record. */
  record?: GameRecord;
  assets: GameAsset[];
  /** Une image PNG du jeu. */
  cover?: Uint8Array;
}

export type GameErrorCode = 'bad-file' | 'too-big' | 'incomplete' | 'bad-game';

export class GameFileError extends Error {
  constructor(
    readonly code: GameErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'GameFileError';
  }
}

const NOT_A_GAME = 'Ce fichier n’est pas un jeu de Forge';
const bad = (why: string) => new GameFileError('bad-file', `${NOT_A_GAME} (${why}).`);

const ZIP_LIMITS = { maxEntries: GAME_LIMITS.maxEntries, maxTotalBytes: GAME_LIMITS.maxBytes, maxPathChars: GAME_LIMITS.maxPathChars };
const KEY = /^[0-9a-z-]{1,64}$/;
const SCENE_ID = /^[a-z0-9-]{1,40}$/;
const SHA = /^[0-9a-f]{64}$/;
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && [...v].length <= max && !CONTROL.test(v) && v.trim() === v;
const isPng = (b: Uint8Array) => PNG.every((x, i) => b[i] === x);
const isFileName = (name: unknown): name is string => typeof name === 'string' && !name.includes('/') && isSafePath(name, GAME_LIMITS.maxFileNameChars);

/** Les modèles que des objets désignent mais que le jeu ne contient pas. */
export function missingAssets(scenes: readonly Pick<GameScene, 'objects'>[], assets: readonly Pick<GameAsset, 'key' | 'kind'>[]): string[] {
  const models = new Set(assets.filter((a) => a.kind === 'model').map((a) => a.key));
  const missing = new Set<string>();
  for (const s of scenes) for (const o of s.objects) if (o.kind === 'asset' && o.asset && !models.has(o.asset)) missing.add(o.asset);
  return [...missing].sort();
}

/** Les sons que des règles jouent (14j) mais que le jeu ne contient pas. */
export function missingSounds(scenes: readonly Pick<GameScene, 'play'>[], assets: readonly Pick<GameAsset, 'key' | 'kind'>[]): string[] {
  const sounds = new Set(assets.filter((a) => a.kind === 'sound').map((a) => a.key));
  const missing = new Set<string>();
  for (const s of scenes) for (const key of playSoundKeys(s.play)) if (!sounds.has(key)) missing.add(key);
  return [...missing].sort();
}

/** Un niveau au moins a le compteur du record. */
const recordCounts = (record: GameRecord, scenes: readonly Pick<GameScene, 'play'>[]) => scenes.some((s) => s.play?.counters.some((c) => c.name === record.counter));

/** Un nom de fichier sûr tiré du nom du jeu (« BoréalFX » → « BoréalFX.forgejeu »). */
export function gameFileName(name: string, extension: string = GAME_EXTENSION): string {
  const clean = name
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return `${clean || 'Mon jeu'}${extension}`;
}

/** Vérifie la description d'un jeu avant de l'écrire (mêmes règles qu'à la lecture). */
function checkGame(game: Game): void {
  const fail = (why: string) => new GameFileError('bad-game', `Le jeu ne peut pas être enregistré : ${why}.`);
  if (!isText(game.name, GAME_LIMITS.maxNameChars)) throw fail('le nom doit faire de 1 à 80 caractères');
  if (!VERSION.test(game.version)) throw fail('la version doit ressembler à 1.0.0');
  if (game.madeWith !== undefined && !isText(game.madeWith, 60)) throw fail('« fait avec » est illisible');
  if (game.scenes.length < 1 || game.scenes.length > GAME_LIMITS.maxScenes) throw fail(`il faut de 1 à ${GAME_LIMITS.maxScenes} scènes`);
  const ids = new Set<string>();
  for (const s of game.scenes) {
    if (!SCENE_ID.test(s.id) || ids.has(s.id)) throw fail(`numéro de scène refusé : ${s.id}`);
    if (!isText(s.name, GAME_LIMITS.maxNameChars)) throw fail('chaque scène a un nom de 1 à 80 caractères');
    if (s.play !== undefined) {
      try {
        checkPlay(s.play, s.objects);
      } catch (e) {
        throw fail(`les règles de la scène « ${s.name} » : ${(e instanceof Error ? e.message : String(e)).replace(/\.$/, '')}`);
      }
    }
    if (s.look !== undefined && !checkLook(s.look)) throw fail(`le style de la scène « ${s.name} » est invalide`);
    if (s.matters !== undefined) {
      try {
        checkRecipes(s.matters);
      } catch (e) {
        throw fail(`les matières de la scène « ${s.name} » : ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (s.map !== undefined && !checkMap(s.map)) throw fail(`la carte de la scène « ${s.name} » est illisible`);
    ids.add(s.id);
  }
  if (!ids.has(game.entry)) throw fail('la scène de départ n’existe pas');
  if (game.flow !== undefined && !checkFlow(game.flow)) throw fail('le déroulement des niveaux est invalide');
  if (game.record !== undefined && !(checkRecord(game.record) && recordCounts(game.record, game.scenes))) throw fail('le record parle d’un compteur qui n’existe pas');
  if (game.assets.length > GAME_LIMITS.maxAssets) throw fail(`${GAME_LIMITS.maxAssets} ressources au plus`);
  const keys = new Set<string>();
  for (const a of game.assets) {
    if (!KEY.test(a.key) || keys.has(a.key)) throw fail(`clé de ressource refusée : ${a.key}`);
    keys.add(a.key);
    if (!GAME_ASSET_KINDS.includes(a.kind)) throw fail(`sorte de ressource inconnue : ${String(a.kind)}`);
    if (a.files.length < 1 || a.files.length > GAME_LIMITS.maxFilesPerAsset) throw fail(`une ressource a de 1 à ${GAME_LIMITS.maxFilesPerAsset} fichiers`);
    const names = new Set<string>();
    for (const f of a.files) {
      if (!isFileName(f.name) || names.has(f.name.toLowerCase())) throw fail(`nom de fichier refusé : ${f.name}`);
      names.add(f.name.toLowerCase());
    }
    if (!MAIN_EXTENSIONS[a.kind].test(a.files[0]!.name)) throw fail(`« ${a.files[0]!.name} » n’est pas un fichier de cette sorte (${a.kind})`);
  }
  if (game.cover && (game.cover.length > GAME_LIMITS.maxCoverBytes || !isPng(game.cover))) throw fail('l’image du jeu doit être un PNG de 1 Mo au plus');
  const missing = missingAssets(game.scenes, game.assets);
  if (missing.length) throw new GameFileError('incomplete', `Le jeu ne peut pas être enregistré : ${missing.length === 1 ? 'un modèle de la scène est introuvable' : `${missing.length} modèles de la scène sont introuvables`} sur cet appareil.`);
  const silent = missingSounds(game.scenes, game.assets);
  if (silent.length) throw new GameFileError('incomplete', `Le jeu ne peut pas être enregistré : ${silent.length === 1 ? 'un son des règles est introuvable' : `${silent.length} sons des règles sont introuvables`} sur cet appareil.`);
}

const scenePath = (id: string) => `scenes/${id}.forge-scene.json`;
const FLOW_PATH = 'flow.json';
const planPath = (key: string) => `plans/${key}.json`;

/** Écrit un jeu dans un fichier `.forgejeu` (mêmes octets pour le même jeu). */
export function writeGame(game: Game): Uint8Array {
  checkGame(game);
  // L'ordre des scènes est celui des niveaux (14n-1) : il est gardé tel quel.
  const { scenes } = game;
  const assets = [...game.assets].sort((a, b) => a.key.localeCompare(b.key));
  const entries: ZipEntry[] = [];
  const manifest = {
    format: GAME_FORMAT,
    version: gameVersion(scenes, game.record),
    name: game.name,
    gameVersion: game.version,
    ...(game.madeWith ? { madeWith: game.madeWith } : {}),
    entry: game.entry,
    ...(game.record ? { record: checkRecord(game.record)! } : {}),
    scenes: scenes.map((s) => ({ id: s.id, name: s.name, path: scenePath(s.id) })),
    assets: assets.map((a) => ({
      key: a.key,
      kind: a.kind,
      files: a.files.map((f) => ({ name: f.name, path: `assets/${a.key}/${f.name}`, bytes: f.bytes.length, sha256: sha256Hex(f.bytes) })),
      ...(a.plan !== undefined ? { plan: planPath(a.key) } : {}),
    })),
    ...(game.cover ? { cover: { path: 'cover.png', bytes: game.cover.length, sha256: sha256Hex(game.cover) } } : {}),
  };
  entries.push({ path: 'game.json', bytes: encoder.encode(JSON.stringify(manifest, null, 2) + '\n') });
  if (game.cover) entries.push({ path: 'cover.png', bytes: game.cover });
  // À part de la fiche : une version plus ancienne dit alors que le format est trop récent pour elle,
  // au lieu de buter sur un champ qu'elle ne connaît pas.
  if (scenes.length > 1) entries.push({ path: FLOW_PATH, bytes: encoder.encode(JSON.stringify(checkFlow(game.flow ?? DEFAULT_FLOW), null, 2) + '\n') });
  for (const s of scenes) entries.push({ path: scenePath(s.id), bytes: encoder.encode(writeSceneFile(s.objects, s.play, s.look, s.matters, s.map)) });
  for (const a of assets) for (const f of a.files) entries.push({ path: `assets/${a.key}/${f.name}`, bytes: f.bytes });
  for (const a of assets) {
    if (a.plan === undefined) continue;
    const text = JSON.stringify(a.plan);
    if (text.length > GAME_LIMITS.maxPlanBytes) throw new GameFileError('bad-game', 'Le jeu ne peut pas être enregistré : un plan de la Conception 3D est trop long.');
    entries.push({ path: planPath(a.key), bytes: encoder.encode(text) });
  }
  try {
    return writeZip(entries, ZIP_LIMITS);
  } catch (e) {
    throw new GameFileError('too-big', `Le jeu ne peut pas être enregistré : ${e instanceof Error ? e.message : String(e)}.`);
  }
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Refuse tout champ inconnu : rien de caché dans la fiche. */
function onlyKeys(o: Json, allowed: readonly string[], where: string): void {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) throw bad(`champ inconnu « ${k.slice(0, 40)} » dans ${where}`);
}

/** Lit un fichier `.forgejeu` : tout est vérifié, ou {@link GameFileError} est levée et rien n'est pris. */
export function readGame(bytes: Uint8Array): Game {
  if (bytes.length > GAME_LIMITS.maxBytes) throw new GameFileError('too-big', `Ce jeu est trop lourd (${GAME_LIMITS.maxBytes / MIB} Mo au plus).`);
  let entries: ZipEntry[];
  try {
    entries = readZip(bytes, ZIP_LIMITS);
  } catch (e) {
    throw bad(e instanceof ZipError ? e.message : 'boîte illisible');
  }
  const files = new Map(entries.map((e) => [e.path, e.bytes]));
  const used = new Set<string>();
  const take = (path: unknown, what: string): Uint8Array => {
    if (typeof path !== 'string') throw bad(`${what} : chemin absent`);
    const content = files.get(path);
    if (!content) throw bad(`${what} introuvable : ${path.slice(0, 80)}`);
    if (used.has(path)) throw bad(`fichier désigné deux fois : ${path.slice(0, 80)}`);
    used.add(path);
    return content;
  };
  const text = (content: Uint8Array, what: string): string => {
    try {
      return decoder.decode(content);
    } catch {
      throw bad(`${what} : texte illisible`);
    }
  };
  const json = (content: Uint8Array, what: string): unknown => {
    try {
      return JSON.parse(text(content, what));
    } catch (e) {
      if (e instanceof GameFileError) throw e;
      throw bad(`${what} : JSON illisible`);
    }
  };
  const checkSum = (content: Uint8Array, declared: Json, what: string) => {
    if (declared.bytes !== content.length) throw bad(`${what} : taille différente de celle annoncée`);
    if (typeof declared.sha256 !== 'string' || !SHA.test(declared.sha256)) throw bad(`${what} : empreinte absente`);
    if (sha256Hex(content) !== declared.sha256) throw bad(`${what} : contenu abîmé ou modifié (empreinte différente)`);
  };

  const rawManifest = take('game.json', 'la fiche game.json');
  if (rawManifest.length > GAME_LIMITS.maxManifestBytes) throw bad('fiche trop longue');
  const m = json(rawManifest, 'game.json');
  if (!isObject(m)) throw bad('fiche inattendue');
  if (m.format !== GAME_FORMAT) throw bad('format inconnu');
  const newestScene = typeof m.version === 'number' ? SCENES_IN_GAME[m.version] : undefined;
  if (newestScene === undefined) {
    throw new GameFileError('bad-file', `${NOT_A_GAME} que cette version sait lire (format ${String(m.version)}, attendu de ${GAME_VERSION_PLAIN} à ${GAME_VERSION})${typeof m.version === 'number' && m.version > GAME_VERSION ? ' : il vient d’une version plus récente, mets l’application à jour' : ''}.`);
  }
  onlyKeys(m, ['format', 'version', 'name', 'gameVersion', 'madeWith', 'entry', 'scenes', 'assets', 'cover', ...(withRecord(m.version) ? ['record'] : [])], 'la fiche');
  if (!isText(m.name, GAME_LIMITS.maxNameChars)) throw bad('nom du jeu invalide');
  if (typeof m.gameVersion !== 'string' || !VERSION.test(m.gameVersion)) throw bad('version du jeu invalide');
  if (m.madeWith !== undefined && !isText(m.madeWith, 60)) throw bad('« fait avec » invalide');
  if (typeof m.entry !== 'string' || !SCENE_ID.test(m.entry)) throw bad('scène de départ invalide');

  // Un jeu de version 9 a toujours un record ; sans lui, il s'écrit dans une version plus ancienne. En version 10, il est facultatif.
  const record = m.version === GAME_VERSION_RECORD || m.record !== undefined ? checkRecord(m.record) : undefined;
  if (record === null) throw bad('record invalide');
  // Un jeu à plusieurs niveaux dit toujours comment ils s'enchaînent ; avant la version 8, il n'y en avait qu'un.
  const several = withRecord(m.version) && Array.isArray(m.scenes) && m.scenes.length > 1;
  const flow = m.version === GAME_VERSION_LEVELS || several ? checkFlow(json(take(FLOW_PATH, 'le déroulement des niveaux'), FLOW_PATH)) : undefined;
  if (flow === null) throw bad('déroulement des niveaux invalide');

  if (!Array.isArray(m.scenes) || m.scenes.length < 1 || m.scenes.length > GAME_LIMITS.maxScenes) throw bad(`il faut de 1 à ${GAME_LIMITS.maxScenes} scènes`);
  const scenes: GameScene[] = [];
  for (const [i, raw] of m.scenes.entries()) {
    if (!isObject(raw)) throw bad(`scène n°${i + 1} illisible`);
    onlyKeys(raw, ['id', 'name', 'path'], `la scène n°${i + 1}`);
    if (typeof raw.id !== 'string' || !SCENE_ID.test(raw.id) || scenes.some((s) => s.id === raw.id)) throw bad(`numéro de scène refusé (n°${i + 1})`);
    if (!isText(raw.name, GAME_LIMITS.maxNameChars)) throw bad(`nom de la scène n°${i + 1} invalide`);
    if (raw.path !== scenePath(raw.id)) throw bad(`chemin de la scène n°${i + 1} inattendu`);
    const content = take(raw.path, `la scène « ${raw.name} »`);
    if (content.length > SCENE_FILE_MAX_BYTES) throw bad(`la scène « ${raw.name} » est trop lourde`);
    let scene: ReturnType<typeof readScene>;
    try {
      scene = readScene(text(content, `la scène « ${raw.name} »`));
    } catch (e) {
      if (e instanceof GameFileError) throw e;
      throw bad(`la scène « ${raw.name} » : ${e instanceof Error ? e.message : String(e)}`);
    }
    // Un jeu de version 2 ne connaît ni les règles ni les groupes, un jeu de version 3 pas la physique,
    // un jeu de version 4 pas le style graphique, un jeu de version 6 pas les matières faites soi-même,
    // un jeu de version 9 pas les objets qui se conduisent tout seuls.
    if (scene.version > newestScene) throw bad(`la scène « ${raw.name} » est trop récente pour ce format de jeu`);
    scenes.push({ id: raw.id, name: raw.name, objects: scene.objects, ...(scene.play ? { play: scene.play } : {}), ...(scene.look ? { look: scene.look } : {}), ...(scene.matters ? { matters: scene.matters } : {}), ...(scene.map ? { map: scene.map } : {}) });
  }
  if (!scenes.some((s) => s.id === m.entry)) throw bad('la scène de départ n’existe pas');
  if (record && !recordCounts(record, scenes)) throw bad('le record parle d’un compteur qui n’existe pas');

  if (!Array.isArray(m.assets) || m.assets.length > GAME_LIMITS.maxAssets) throw bad(`${GAME_LIMITS.maxAssets} ressources au plus`);
  const assets: GameAsset[] = [];
  for (const [i, raw] of m.assets.entries()) {
    const where = `la ressource n°${i + 1}`;
    if (!isObject(raw)) throw bad(`${where} illisible`);
    onlyKeys(raw, ['key', 'kind', 'files', 'plan'], where);
    if (typeof raw.key !== 'string' || !KEY.test(raw.key) || assets.some((a) => a.key === raw.key)) throw bad(`${where} : clé refusée`);
    const kind = raw.kind as GameAssetKind;
    if (!GAME_ASSET_KINDS.includes(kind)) throw bad(`${where} : sorte inconnue`);
    if (!Array.isArray(raw.files) || raw.files.length < 1 || raw.files.length > GAME_LIMITS.maxFilesPerAsset) throw bad(`${where} : de 1 à ${GAME_LIMITS.maxFilesPerAsset} fichiers`);
    const list: GameFile[] = [];
    for (const f of raw.files) {
      if (!isObject(f)) throw bad(`${where} : fichier illisible`);
      onlyKeys(f, ['name', 'path', 'bytes', 'sha256'], where);
      if (!isFileName(f.name) || list.some((x) => x.name.toLowerCase() === (f.name as string).toLowerCase())) throw bad(`${where} : nom de fichier refusé`);
      if (f.path !== `assets/${raw.key}/${f.name}`) throw bad(`${where} : chemin inattendu`);
      const content = take(f.path, `le fichier « ${f.name} »`);
      checkSum(content, f, `le fichier « ${f.name} »`);
      list.push({ name: f.name, bytes: content });
    }
    if (!MAIN_EXTENSIONS[kind].test(list[0]!.name)) throw bad(`« ${list[0]!.name} » n’est pas un fichier de cette sorte`);
    const asset: GameAsset = { key: raw.key, kind, files: list };
    if (raw.plan !== undefined) {
      if (raw.plan !== planPath(raw.key)) throw bad(`${where} : chemin du plan inattendu`);
      const content = take(raw.plan, 'un plan de la Conception 3D');
      if (content.length > GAME_LIMITS.maxPlanBytes) throw bad('un plan de la Conception 3D est trop long');
      asset.plan = json(content, 'un plan de la Conception 3D');
    }
    assets.push(asset);
  }

  let cover: Uint8Array | undefined;
  if (m.cover !== undefined) {
    if (!isObject(m.cover)) throw bad('image du jeu illisible');
    onlyKeys(m.cover, ['path', 'bytes', 'sha256'], 'l’image du jeu');
    if (m.cover.path !== 'cover.png') throw bad('image du jeu : chemin inattendu');
    cover = take(m.cover.path, 'l’image du jeu');
    checkSum(cover, m.cover, 'l’image du jeu');
    if (cover.length > GAME_LIMITS.maxCoverBytes || !isPng(cover)) throw bad('l’image du jeu doit être un PNG de 1 Mo au plus');
  }

  // Rien de caché : chaque fichier de la boîte est annoncé dans la fiche.
  const extra = entries.find((e) => !used.has(e.path));
  if (extra) throw bad(`fichier inattendu : ${extra.path.slice(0, 80)}`);
  const missing = missingAssets(scenes, assets);
  if (missing.length) throw new GameFileError('incomplete', `${NOT_A_GAME} complet : ${missing.length} modèle(s) de la scène manque(nt).`);
  const silent = missingSounds(scenes, assets);
  if (silent.length) throw new GameFileError('incomplete', `${NOT_A_GAME} complet : ${silent.length} son(s) des règles manque(nt).`);

  return { name: m.name, version: m.gameVersion, ...(m.madeWith !== undefined ? { madeWith: m.madeWith as string } : {}), entry: m.entry, scenes, ...(flow ? { flow } : {}), ...(record ? { record } : {}), assets, ...(cover ? { cover } : {}) };
}
