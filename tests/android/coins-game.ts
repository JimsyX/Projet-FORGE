import { writeGame } from '../../packages/engine/src/game.ts';
import type { EditorObject, PlaySetup } from '../../packages/engine/src/index.ts';

/**
 * Le jeu de référence de 14i, fait sans une ligne de code : un héros (le cube rouge) et trois pièces
 * dorées. Règles : « Quand le héros touche une pièce → celle-ci disparaît, Score +1 » ; « Quand Score
 * atteint 3 → « Gagné ! », fin de partie » ; et « Quand on touche le héros → « Hop ! » ».
 *
 * Les pièces sont alignées vers la droite de l'écran, vue depuis la caméra de départ du lecteur
 * (engine-scene : demo::EDITOR_EYE, soit 33° autour de l'axe vertical) : en gardant « droite »
 * enfoncée (flèche, D, ou la croix à l'écran), le héros les ramasse toutes les trois.
 */
export const COINS_CAMERA_YAW_DEG = 33;
const right = [Math.cos((COINS_CAMERA_YAW_DEG * Math.PI) / 180), -Math.sin((COINS_CAMERA_YAW_DEG * Math.PI) / 180)] as const;

export const COINS_OBJECTS: EditorObject[] = [
  { id: 1, name: 'Héros', kind: 'cube', position: [0, 0, 0], yaw: 0, size: [600, 600, 600], color: '#e04a3a' },
  ...[1, 2, 3].map(
    (n): EditorObject => ({
      id: 1 + n,
      name: `Pièce ${n}`,
      kind: 'sphere',
      position: [Math.round(right[0] * 1500 * n), 100, Math.round(right[1] * 1500 * n)],
      yaw: 0,
      size: [400, 400, 400],
      color: '#f2c14e',
      group: 'Pièce',
    }),
  ),
];

export const COINS_PLAY: PlaySetup = {
  hero: { object: 1, speed: 2000 },
  counters: [{ id: 1, name: 'Score', start: 0, shown: true }],
  rules: [
    { when: { kind: 'start' }, actions: [{ kind: 'say', text: 'Ramasse les 3 pièces !', ms: 3000 }] },
    {
      when: { kind: 'touch', a: { kind: 'hero' }, b: { kind: 'group', name: 'Pièce' } },
      actions: [
        { kind: 'hide', target: { kind: 'it' } },
        { kind: 'count', counter: 1, op: 'add', value: 1 },
      ],
    },
    { when: { kind: 'counter', counter: 1, cmp: 'atLeast', value: 3 }, actions: [{ kind: 'end', win: true, text: 'Gagné !' }] },
    { when: { kind: 'tap', target: { kind: 'hero' } }, actions: [{ kind: 'say', text: 'Hop !', ms: 1500 }] },
  ],
};

export function coinsGame(): Uint8Array {
  return writeGame({ name: 'Les trois pièces', version: '1.0.0', madeWith: 'Forge', entry: 'main', scenes: [{ id: 'main', name: 'Le parc', objects: COINS_OBJECTS, play: COINS_PLAY }], assets: [] });
}
