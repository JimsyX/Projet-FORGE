/**
 * Faire un jeu `.forgejeu` des scènes de Forge, et le relire (14g).
 *
 * Les objets « modèle » d'une scène désignent leur modèle par sa clé de contenu : ses fichiers sont
 * repris des modèles gardés sur l'appareil. S'il en manque un, le jeu n'est pas fait, et Forge dit
 * lesquels (le jeu doit se lancer ailleurs exactement comme ici). Les sons que jouent les règles
 * (14j) sont repris de la même façon, de la bibliothèque de sons de l'appareil.
 *
 * 14n-1 : un projet donne tous ses niveaux, dans l'ordre. Un modèle dont se servent plusieurs niveaux
 * n'est rangé qu'une fois dans le jeu.
 *
 * 14n-2 : le record choisi dans le projet part avec le jeu, si un niveau a encore son compteur.
 */
import { GameFileError, hasPlay, playProblems, playSoundKeys, readGame, writeGame, type EditorObject, type Game, type GameAsset, type GameFlow, type GameRecord, type GameScene, type MapData, type PlaySetup, type Recipe, type SceneData, type SceneLook } from '@eco/engine';
import { MAIN_SCENE } from './levels.ts';
import { modelShelf, type KeptModel, type ModelShelf } from './models.ts';

export interface GameInfo {
  name: string;
  version: string;
  cover?: Uint8Array;
}

/** Un jeu d'une seule scène. */
export interface GameSource extends GameInfo {
  objects: readonly EditorObject[];
  /** Les règles du jeu (14i) ; sans elles, la scène se visite. */
  play?: PlaySetup;
  /** Le style graphique de la scène (14k-2) ; sans lui, l'image normale. */
  look?: SceneLook;
  /** Ses matières faites soi-même (14k-3b). */
  matters?: readonly Recipe[];
  /** Sa carte. */
  map?: MapData;
}

/** Un jeu de plusieurs niveaux (14n-1), dans l'ordre. */
export interface LevelsSource extends GameInfo {
  levels: readonly GameScene[];
  flow?: GameFlow;
  record?: GameRecord;
}

/** Ce qu'il faut reprendre dans les règles d'une scène, en une phrase ; `null` s'il n'y a rien. */
export function rulesToFix({ objects, play }: Pick<GameScene, 'objects' | 'play'>): string | null {
  const problems = hasPlay(play) ? playProblems(play, objects) : [];
  return problems.length ? `${problems.slice(0, 3).map((p) => p.message).join(' ; ')}${problems.length > 3 ? '…' : ''}` : null;
}

/** Pourquoi ce niveau ne peut pas être joué ; `null` s'il est prêt. */
export function levelProblem(level: Pick<GameScene, 'objects' | 'play' | 'map'>): string | null {
  if (level.objects.length === 0 && !level.map) return 'la scène est vide';
  const rules = rulesToFix(level);
  return rules && `règles à reprendre (${rules})`;
}

/** Le nom d'un son à montrer : celui de son fichier, sans l'extension (« ding.wav » → « ding »). */
export const soundLabel = (fileName: string) => fileName.replace(/\.(wav|ogg)$/i, '') || fileName;

/** Le jeu décrit par une scène (sans l'écrire) ; lève {@link GameFileError} si un modèle ou un son manque. */
export async function gameFromScene({ objects, play, look, matters, map, ...info }: GameSource, shelf?: Pick<ModelShelf, 'get'>): Promise<Game> {
  return gameFromLevels({ ...info, levels: [{ ...MAIN_SCENE, objects: [...objects], ...(play ? { play } : {}), ...(look ? { look } : {}), ...(matters ? { matters: [...matters] } : {}), ...(map ? { map } : {}) }] }, shelf);
}

/**
 * Le jeu fait de ces niveaux (sans l'écrire). Lève {@link GameFileError} si un modèle ou un son manque,
 * ou, à plusieurs niveaux, si l'un d'eux n'est pas prêt : le message dit lequel.
 */
export async function gameFromLevels(source: LevelsSource, shelf: Pick<ModelShelf, 'get'> = modelShelf()): Promise<Game> {
  const { levels } = source;
  const several = levels.length > 1;
  const unready = several ? levels.flatMap((l) => (levelProblem(l) ? [`« ${l.name} » : ${levelProblem(l)}`] : [])) : [];
  if (unready.length) {
    throw new GameFileError('incomplete', `Le jeu ne peut pas être fait : ${unready.length === 1 ? 'un niveau n’est pas prêt' : `${unready.length} niveaux ne sont pas prêts`}. ${unready.join('. ')}.`);
  }
  const objects = levels.flatMap((l) => l.objects);
  const keys = [...new Set(objects.flatMap((o) => (o.kind === 'asset' && o.asset ? [o.asset] : [])))].sort();
  const assets: GameAsset[] = [];
  const missing: string[] = [];
  for (const key of keys) {
    const kept: KeptModel | undefined = await shelf.get(key);
    if (!kept) {
      const names = levels.flatMap((l) => l.objects.filter((o) => o.asset === key).map((o) => `« ${o.name} »${several ? ` (${l.name})` : ''}`));
      missing.push(names.slice(0, 3).join(', ') + (names.length > 3 ? '…' : ''));
      continue;
    }
    assets.push({ key, kind: 'model', files: kept.files, ...(kept.plan !== undefined ? { plan: kept.plan } : {}) });
  }
  if (missing.length) {
    throw new GameFileError(
      'incomplete',
      `Le jeu ne peut pas être fait : ${missing.length === 1 ? 'le modèle de' : 'les modèles de'} ${missing.join(' ; ')} ${missing.length === 1 ? 'n’est' : 'ne sont'} pas sur cet appareil. Réimporte le fichier d’origine (ou retire l’objet), puis recommence.`,
    );
  }
  // Les sons des règles (14j) : un son qui manque ici manquerait partout.
  const silent: string[] = [];
  for (const key of new Set(levels.flatMap((l) => (hasPlay(l.play) ? playSoundKeys(l.play) : [])))) {
    const kept = await shelf.get(key);
    if (!kept || kept.kind !== 'sound') {
      silent.push(key);
      continue;
    }
    assets.push({ key, kind: 'sound', files: kept.files });
  }
  if (silent.length) {
    throw new GameFileError(
      'incomplete',
      `Le jeu ne peut pas être fait : ${silent.length === 1 ? 'un son des règles n’est' : `${silent.length} sons des règles ne sont`} plus sur cet appareil. Réimporte-le dans « Sons du jeu » (ou change la règle), puis recommence.`,
    );
  }
  // Un compteur renommé ou retiré depuis ne continue plus nulle part, et n'a plus de record.
  const counters = new Set(levels.flatMap((l) => (l.play?.counters ?? []).map((c) => c.name)));
  return {
    name: source.name,
    version: source.version,
    madeWith: 'Forge',
    entry: levels[0]!.id,
    scenes: levels.map(({ id, name, objects: own, play, look, matters, map }) => ({ id, name, objects: own, ...(hasPlay(play) ? { play } : {}), ...(look ? { look } : {}), ...(matters?.length ? { matters } : {}), ...(map ? { map } : {}) })),
    ...(several && source.flow ? { flow: { ...source.flow, carry: source.flow.carry.filter((n) => counters.has(n)) } } : {}),
    ...(source.record && counters.has(source.record.counter) ? { record: source.record } : {}),
    assets,
    ...(source.cover ? { cover: source.cover } : {}),
  };
}

/** Le fichier `.forgejeu` d'une scène. */
export async function exportGame(source: GameSource, shelf?: Pick<ModelShelf, 'get'>): Promise<Uint8Array> {
  return writeGame(await gameFromScene(source, shelf));
}

/** Le fichier `.forgejeu` de plusieurs niveaux (14n-1). */
export async function exportLevels(source: LevelsSource, shelf?: Pick<ModelShelf, 'get'>): Promise<Uint8Array> {
  return writeGame(await gameFromLevels(source, shelf));
}

/** Un jeu ouvert : sa scène de départ, et combien de modèles et de sons ont été gardés sur l'appareil. */
export interface OpenedGame extends Omit<SceneData, 'version'> {
  game: Game;
  kept: number;
  refused: number;
}

/** Ouvre un `.forgejeu` dans Forge : sa scène de départ (ses autres niveaux sont dans `game`), et ses modèles et ses sons gardés sur l'appareil. */
export async function importGame(bytes: Uint8Array, shelf: Pick<ModelShelf, 'keep'> = modelShelf()): Promise<OpenedGame> {
  const game = readGame(bytes);
  const scene = game.scenes.find((s) => s.id === game.entry)!;
  let kept = 0;
  let refused = 0;
  for (const asset of game.assets) {
    if (asset.kind !== 'model' && asset.kind !== 'sound') continue;
    const result = await shelf.keep({ key: asset.key, ...(asset.kind === 'sound' ? { kind: 'sound' as const } : {}), files: asset.files.map((f) => ({ name: f.name, bytes: f.bytes.slice() })), ...(asset.plan !== undefined ? { plan: asset.plan } : {}) });
    if (result === 'kept' || result === 'already') kept++;
    else refused++;
  }
  return { game, objects: scene.objects, ...(scene.play ? { play: scene.play } : {}), ...(scene.look ? { look: scene.look } : {}), ...(scene.matters ? { matters: scene.matters } : {}), ...(scene.map ? { map: scene.map } : {}), kept, refused };
}

/** Une image PNG de la scène (pour la carte du jeu dans Boreal), à partir d'une photo du moteur. */
export async function coverFromPhoto(photo: { width: number; height: number; data: Uint8Array }): Promise<Uint8Array | undefined> {
  if (typeof document === 'undefined') return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = photo.width;
  canvas.height = photo.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(photo.data), photo.width, photo.height), 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : undefined;
}

/** Le milieu de la couverture d'un jeu, en carré. Une image illisible n'empêche jamais de publier : le jeu n'a alors pas d'icône. */
async function coverSquare(cover: Uint8Array, side: number): Promise<HTMLCanvasElement | undefined> {
  try {
    const image = await createImageBitmap(new Blob([cover as BlobPart], { type: 'image/png' }));
    const from = Math.min(image.width, image.height);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = side;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, (image.width - from) / 2, (image.height - from) / 2, from, from, 0, 0, side, side);
    image.close();
    return canvas;
  } catch {
    return undefined;
  }
}

/** L'icône d'un jeu, en PNG : l'onglet du navigateur, ou la grande icône de Windows. */
export async function iconFromCover(cover: Uint8Array, side = 64): Promise<Uint8Array | undefined> {
  const canvas = await coverSquare(cover, side);
  const blob = canvas && (await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png')));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : undefined;
}

/** La même icône, point par point (rouge, vert, bleu, opacité). */
export async function iconPixels(cover: Uint8Array, side: number): Promise<{ side: number; rgba: Uint8Array } | undefined> {
  const pixels = (await coverSquare(cover, side))?.getContext('2d')!.getImageData(0, 0, side, side).data;
  return pixels && { side, rgba: new Uint8Array(pixels) };
}
