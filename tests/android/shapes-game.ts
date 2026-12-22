import { writeGame } from '../../packages/engine/src/game.ts';
import type { EditorObject } from '../../packages/engine/src/editor.ts';
import type { SceneLook } from '../../packages/engine/src/look.ts';
import { checkRecipes, usualNode } from '../../packages/engine/src/recipe.ts';

/**
 * Un petit jeu de Forge fait de formes simples (sans modèle importé), pour vérifier le lecteur
 * Android et les APK publiés (14h). Les couleurs sont faciles à reconnaître sur une image : un
 * grand cube rouge et une boule bleue, sur le fond sombre du moteur. Avec un style graphique (14k-2),
 * le même jeu : en crayonné, il est dessiné sur du papier. Avec `made` (14k-3) : « living », le cube est
 * fait de lave et la boule d'eau, tous deux figés (la même image à chaque fois) ; « recipe », le cube est
 * d'une matière faite soi-même, un damier de sa couleur et de vert, un peu bosselé.
 */
export function shapesGame(look?: SceneLook, made?: 'living' | 'recipe'): Uint8Array {
  const cube = { id: 1, name: 'Cube', kind: 'cube' as const, position: [0, 0, 0] as [number, number, number], yaw: 25, size: [1200, 1200, 1200] as [number, number, number], color: '#e04a3a' };
  const ball = { ...cube, id: 2, name: 'Boule', kind: 'sphere' as const, position: [1500, 0, 0] as [number, number, number], color: '#3a8ee0' };
  const objects: EditorObject[] =
    made === 'living'
      ? [{ ...cube, matter: { kind: 'lava', settings: [80, 60, 0] } }, { ...ball, matter: { kind: 'water', settings: [40, 20, 0] } }]
      : made === 'recipe'
        ? [{ ...cube, matter: { kind: 'custom', recipe: 1, settings: [40, 50, 0] } }, ball]
        : [cube, ball];
  return writeGame({ name: 'Aurore boréale', version: '1.2.3', madeWith: 'Forge', entry: 'main', scenes: [{ id: 'main', name: 'Scène principale', objects, ...(look ? { look } : {}), ...(made === 'recipe' ? { matters: checkered() } : {}) }], assets: [] });
}

/** « Damier » : la couleur de l'objet et du vert ; la taille des cases vient du réglage A, les bosses d'un nuage. */
function checkered() {
  const at: [number, number] = [0, 0];
  const nodes = [
    { ...usualNode(1, 'output', at), values: [0, 0, 0, 90, 0, 30, 100], links: [2, null, null, null, 6, null, null] },
    { ...usualNode(2, 'mix', at), values: [0, 0x20d040, 0], links: [3, null, 4] },
    usualNode(3, 'tint', at),
    { ...usualNode(4, 'squares', at), links: [5] },
    usualNode(5, 'setting-a', at),
    usualNode(6, 'cloud', at),
  ];
  return checkRecipes([{ id: 1, name: 'Damier', nodes }]);
}
