/**
 * D'où vient chaque ressource chargée dans le moteur (14g) : ses fichiers d'origine, et le plan
 * s'il s'agit d'un objet de la Conception 3D. Le moteur ne rend pas les octets qu'il a lus ; on les
 * retient ici, le temps de la visite, pour garder le modèle sur l'appareil quand il est placé dans
 * une scène (voir `models.ts`).
 */
import type { EngineHandle, GameFile } from '@eco/engine';
import type { CharacterStamp } from '../characters/shelf.ts';

export interface AssetSource {
  files: GameFile[];
  plan?: unknown;
  /** Un personnage de « Mes personnages » (14q-3b). */
  character?: Pick<CharacterStamp, 'id' | 'print'>;
}

const registry = new WeakMap<EngineHandle, Map<number, AssetSource>>();

/** Retient les fichiers de la ressource `id` de ce moteur. */
export function rememberSource(engine: EngineHandle, id: number, source: AssetSource): void {
  let map = registry.get(engine);
  if (!map) registry.set(engine, (map = new Map()));
  map.set(id, source);
}

/** Les fichiers d'origine de la ressource `id`, s'ils sont connus. */
export function sourceOf(engine: EngineHandle, id: number): AssetSource | undefined {
  return registry.get(engine)?.get(id);
}

/** Charge des fichiers dans le moteur en retenant d'où ils viennent ; renvoie le numéro de la ressource. */
export function loadWithSource(engine: EngineHandle, source: AssetSource): number {
  const [main, ...extra] = source.files;
  if (!main) throw new Error('aucun fichier');
  const id = engine.loadAsset(main, extra);
  rememberSource(engine, id, source);
  return id;
}
