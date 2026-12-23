import type { EditorObject } from '../../packages/engine/src/editor.ts';
import { writeGame } from '../../packages/engine/src/game.ts';
import type { PlaySetup } from '../../packages/engine/src/play.ts';

/**
 * Un jeu sans héros (14n-3) : on y touche des objets, et un bouton agit. Toucher le cube rouge compte
 * un point, l'action en compte dix, toucher la boule bleue finit la partie. À la manette, un viseur
 * remplace le doigt.
 */
export const TAP_GAME = 'Vise juste';

const OBJECTS: EditorObject[] = [
  { id: 1, name: 'Rouge', kind: 'cube', position: [-900, 0, 0], yaw: 0, size: [700, 700, 700], color: '#ff2020' },
  { id: 2, name: 'Bleue', kind: 'sphere', position: [900, 0, 0], yaw: 0, size: [700, 700, 700], color: '#2020ff' },
];
const PLAY: PlaySetup = {
  counters: [{ id: 1, name: 'Points', start: 0, shown: true }],
  rules: [
    { when: { kind: 'tap', target: { kind: 'object', id: 1 } }, actions: [{ kind: 'count', counter: 1, op: 'add', value: 1 }] },
    { when: { kind: 'button' }, actions: [{ kind: 'count', counter: 1, op: 'add', value: 10 }] },
    { when: { kind: 'tap', target: { kind: 'object', id: 2 } }, actions: [{ kind: 'end', win: true, text: 'Dans le mille !' }] },
  ],
};

export function tapGame(): Uint8Array {
  return writeGame({ name: TAP_GAME, version: '1.0.0', madeWith: 'Forge', entry: 'tir', scenes: [{ id: 'tir', name: 'Le tir', objects: OBJECTS, play: PLAY }], assets: [] });
}
