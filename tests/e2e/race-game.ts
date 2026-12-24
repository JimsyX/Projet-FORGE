import { writeGame } from '../../packages/engine/src/game.ts';
import type { EditorObject } from '../../packages/engine/src/index.ts';
import { COINS_CAMERA_YAW_DEG } from '../android/coins-game.ts';

/**
 * Une course : le héros (bleu) longe une borne jaune, à droite, et une verte, à gauche, sans les toucher.
 * Il ne part pas du milieu de la scène : la caméra, qui le suit, non plus.
 */
export function raceGame(): Uint8Array {
  const yaw = (COINS_CAMERA_YAW_DEG * Math.PI) / 180;
  const at = (right: number, near: number): [number, number, number] => [Math.round(Math.cos(yaw) * right + Math.sin(yaw) * near), 0, Math.round(-Math.sin(yaw) * right + Math.cos(yaw) * near)];
  const cube = (id: number, name: string, position: [number, number, number], color: string): EditorObject => ({ id, name, kind: 'cube', position, yaw: COINS_CAMERA_YAW_DEG, size: [500, 500, 500], color });
  return writeGame({
    name: 'La course',
    version: '1.0.0',
    madeWith: 'Forge',
    entry: 'main',
    scenes: [
      {
        id: 'main',
        name: 'La piste',
        objects: [cube(1, 'Héros', at(-1200, 1200), '#2040ff'), cube(2, 'Arrivée', at(2400, -600), '#f2c14e'), cube(3, 'Départ', at(-2400, -600), '#20d040')],
        play: { hero: { object: 1, speed: 1200 }, counters: [], rules: [{ when: { kind: 'touch', a: { kind: 'hero' }, b: { kind: 'object', id: 2 } }, actions: [{ kind: 'end', win: true, text: 'Arrivé !' }] }] },
      },
    ],
    assets: [],
  });
}
