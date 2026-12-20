import type { EditorObject, PlaySetup } from '../src/index.ts';

export const object = (id: number, extra: Partial<EditorObject> = {}): EditorObject => ({ id, name: `Objet ${id}`, kind: 'cube', position: [0, 0, 0], yaw: 0, size: [500, 500, 500], color: '#e07a5f', ...extra });

/** Le jeu de référence : un héros, trois pièces ; trois pièces ramassées → « Gagné ! ». */
export const COIN_OBJECTS: EditorObject[] = [object(0, { name: 'Héros' }), ...[1, 2, 3].map((i) => object(i, { name: `Pièce ${i}`, kind: 'sphere', position: [i * 1000, 0, 0], group: 'Pièce' }))];
export const COIN_PLAY: PlaySetup = {
  hero: { object: 0, speed: 2000 },
  counters: [{ id: 1, name: 'Score', start: 0, shown: true }],
  rules: [
    {
      when: { kind: 'touch', a: { kind: 'hero' }, b: { kind: 'group', name: 'Pièce' } },
      actions: [
        { kind: 'hide', target: { kind: 'it' } },
        { kind: 'count', counter: 1, op: 'add', value: 1 },
      ],
    },
    { when: { kind: 'counter', counter: 1, cmp: 'atLeast', value: 3 }, actions: [{ kind: 'end', win: true, text: 'Gagné !' }] },
  ],
};

