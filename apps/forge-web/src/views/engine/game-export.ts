/**
 * Faire un jeu `.forgejeu` d'une scène de Forge, et le relire (14g).
 *
 * Les objets « modèle » de la scène désignent leur modèle par sa clé de contenu : ses fichiers sont
 * repris des modèles gardés sur l'appareil. S'il en manque un, le jeu n'est pas fait, et Forge dit
 * lesquels (le jeu doit se lancer ailleurs exactement comme ici). Les sons que jouent les règles
 * (14j) sont repris de la même façon, de la bibliothèque de sons de l'appareil.
 */
import { GameFileError, hasPlay, playSoundKeys, readGame, writeGame, type EditorObject, type Game, type GameAsset, type PlaySetup, type Recipe, type SceneLook } from '@eco/engine';
import { modelShelf, type KeptModel, type ModelShelf } from './models.ts';

export const MAIN_SCENE = { id: 'main', name: 'Scène principale' } as const;

export interface GameSource {
  name: string;
  version: string;
  objects: readonly EditorObject[];
  /** Les règles du jeu (14i) ; sans elles, la scène se visite. */
  play?: PlaySetup;
  /** Le style graphique de la scène (14k-2) ; sans lui, l'image normale. */
  look?: SceneLook;
  /** Ses matières faites soi-même (14k-3b). */
  matters?: readonly Recipe[];
  cover?: Uint8Array;
}

/** Le nom d'un son à montrer : celui de son fichier, sans l'extension (« ding.wav » → « ding »). */
export const soundLabel = (fileName: string) => fileName.replace(/\.(wav|ogg)$/i, '') || fileName;

/** Le jeu décrit par une scène (sans l'écrire) ; lève {@link GameFileError} si un modèle ou un son manque. */
export async function gameFromScene(source: GameSource, shelf: Pick<ModelShelf, 'get'> = modelShelf()): Promise<Game> {
  const keys = [...new Set(source.objects.flatMap((o) => (o.kind === 'asset' && o.asset ? [o.asset] : [])))].sort();
  const assets: GameAsset[] = [];
  const missing: string[] = [];
  for (const key of keys) {
    const kept: KeptModel | undefined = await shelf.get(key);
    if (!kept) {
      const names = source.objects.filter((o) => o.asset === key).map((o) => `« ${o.name} »`);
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
  for (const key of playSoundKeys(hasPlay(source.play) ? source.play : undefined)) {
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
  return {
    name: source.name,
    version: source.version,
    madeWith: 'Forge',
    entry: MAIN_SCENE.id,
    scenes: [{ ...MAIN_SCENE, objects: [...source.objects], ...(hasPlay(source.play) ? { play: source.play } : {}), ...(source.look ? { look: source.look } : {}), ...(source.matters?.length ? { matters: [...source.matters] } : {}) }],
    assets,
    ...(source.cover ? { cover: source.cover } : {}),
  };
}

/** Le fichier `.forgejeu` d'une scène. */
export async function exportGame(source: GameSource, shelf?: Pick<ModelShelf, 'get'>): Promise<Uint8Array> {
  return writeGame(await gameFromScene(source, shelf));
}

/** Ouvre un `.forgejeu` dans Forge : sa scène de départ, et ses modèles et ses sons gardés sur l'appareil. */
export async function importGame(bytes: Uint8Array, shelf: Pick<ModelShelf, 'keep'> = modelShelf()): Promise<{ game: Game; objects: EditorObject[]; play?: PlaySetup; look?: SceneLook; matters?: Recipe[]; kept: number; refused: number }> {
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
  return { game, objects: scene.objects, ...(scene.play ? { play: scene.play } : {}), ...(scene.look ? { look: scene.look } : {}), ...(scene.matters ? { matters: scene.matters } : {}), kept, refused };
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
