/**
 * Un personnage et les jeux où il est (14q-3b). Chaque jeu garde **sa propre version** : changer le personnage ici ne
 * change aucun jeu. « Mettre à jour dans ce jeu » remplace sa version par la nouvelle, dans tous les niveaux.
 */
import { contentKey, EDITOR_LIMITS, type AssetFile, type EditorObject } from '@eco/engine';
import { levelShelf, type LevelShelf } from '../engine/levels.ts';
import { modelShelf, type ModelShelf } from '../engine/models.ts';
import type { CharacterStamp } from './shelf.ts';

export interface GameUse {
  project: string;
  /** Les niveaux où il est. */
  levels: string[];
  /** Combien de fois il y est placé. */
  count: number;
  /** Au moins un de ses exemplaires est d'une autre version que celle d'ici. */
  stale: boolean;
}

/** Les versions de ce personnage gardées sur l'appareil, par clé de contenu. */
const versions = (models: ModelShelf, id: string) => new Map(models.list().flatMap((e) => (e.character?.id === id ? [[e.key, e.character] as const] : [])));

/** Dans quels projets il est, et si sa version y est à jour. Un niveau illisible est laissé de côté. */
export async function gamesWith(id: string, print: string, projects: readonly string[], levels: LevelShelf = levelShelf(), models: ModelShelf = modelShelf()): Promise<GameUse[]> {
  const known = versions(models, id);
  if (known.size === 0) return [];
  const uses: GameUse[] = [];
  for (const project of projects) {
    const use: GameUse = { project, levels: [], count: 0, stale: false };
    for (const level of (await levels.book(project)).levels) {
      const scene = await levels.scene(project, level.id).catch(() => null);
      const own = (scene?.objects ?? []).filter((o) => o.asset !== undefined && known.has(o.asset));
      if (!own.length) continue;
      use.levels.push(level.id);
      use.count += own.length;
      use.stale ||= own.some((o) => known.get(o.asset!)!.print !== print);
    }
    if (use.count) uses.push(use);
  }
  return uses;
}

/** L'objet avec la nouvelle version : agrandi ou rapetissé comme le personnage l'a été, à la même place. */
export function renewed(object: EditorObject, before: CharacterStamp, after: CharacterStamp, key: string): EditorObject {
  const { minSizeMm, maxSizeMm } = EDITOR_LIMITS;
  const size = object.size.map((v, i) => Math.min(maxSizeMm, Math.max(minSizeMm, Math.round((v * after.extent[i]!) / before.extent[i]!)))) as [number, number, number];
  return { ...object, asset: key, size };
}

/** Met la nouvelle version partout où il est dans ce projet. Lève une erreur claire si l'appareil refuse. */
export async function updateInGame(use: Pick<GameUse, 'project' | 'levels'>, file: AssetFile, stamp: CharacterStamp, levels: LevelShelf = levelShelf(), models: ModelShelf = modelShelf()): Promise<number> {
  const key = contentKey(file.bytes);
  const known = versions(models, stamp.id);
  // D'abord le fichier : si la place manque, aucun niveau n'a changé.
  const kept = await models.keep({ key, files: [file], character: stamp });
  if (kept === 'full') throw new Error('Il n’y a plus de place pour garder cette version sur l’appareil. Dans l’éditeur de scène, « Retirer ceux qui ne servent plus » en libère.');
  if (kept === 'failed') throw new Error('Cette version n’a pas pu être gardée sur l’appareil : le jeu garde l’ancienne.');
  let count = 0;
  for (const level of use.levels) {
    const scene = await levels.scene(use.project, level);
    let changed = 0;
    const objects = scene.objects.map((o) => {
      const before = o.asset === undefined ? undefined : known.get(o.asset);
      if (!before || before.print === stamp.print) return o;
      changed++;
      return renewed(o, before, stamp, key);
    });
    if (!changed) continue;
    if (!(await levels.saveScene(use.project, level, { ...scene, objects }))) throw new Error('Un niveau n’a pas pu être enregistré : l’appareil est plein.');
    count += changed;
  }
  // Les versions remplacées qu'aucune scène ne désigne plus rendent leur place ; rien d'autre n'est retiré.
  const used = await levels.modelKeys().catch(() => null);
  if (used) await models.tidy(new Set(models.list().flatMap((e) => (used.has(e.key) || !known.has(e.key) ? [e.key] : []))));
  return count;
}
