import { writeGame } from '../../packages/engine/src/game.ts';

/**
 * Un petit jeu de Forge fait de formes simples (sans modèle importé), pour vérifier le lecteur
 * Android et les APK publiés (14h). Les couleurs sont faciles à reconnaître sur une image : un
 * grand cube rouge et une boule bleue, sur le fond sombre du moteur.
 */
export function shapesGame(): Uint8Array {
  const cube = { id: 1, name: 'Cube', kind: 'cube' as const, position: [0, 0, 0] as [number, number, number], yaw: 25, size: [1200, 1200, 1200] as [number, number, number], color: '#e04a3a' };
  const ball = { ...cube, id: 2, name: 'Boule', kind: 'sphere' as const, position: [1500, 0, 0] as [number, number, number], color: '#3a8ee0' };
  return writeGame({ name: 'Aurore boréale', version: '1.2.3', madeWith: 'Forge', entry: 'main', scenes: [{ id: 'main', name: 'Scène principale', objects: [cube, ball] }], assets: [] });
}
