import type { EditorObject } from '../../packages/engine/src/editor.ts';
import { contentKey } from '../../packages/engine/src/content-key.ts';
import type { GameAsset } from '../../packages/engine/src/game.ts';

/**
 * Range des modèles dans un jeu d'essai comme Forge le fait : chacun porte la clé de son contenu. Le moteur
 * retrouve un modèle par cette clé ; sous un autre nom, la partie se joue pareil mais on ne voit que des
 * boîtes grises.
 */
export function withModels(objects: readonly EditorObject[], files: Record<string, Uint8Array>): { objects: EditorObject[]; assets: GameAsset[] } {
  const key = (name: string) => contentKey(files[name]!);
  return {
    objects: objects.map((o) => (o.kind === 'asset' ? { ...o, asset: key(o.asset!) } : o)),
    assets: Object.entries(files).map(([name, bytes]) => ({ key: key(name), kind: 'model', files: [{ name: `${name}.glb`, bytes }] })),
  };
}
