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


/**
 * Le même jeu avec des sons (14j), comme dans le moteur : « ding » depuis la pièce ramassée, la
 * fanfare à la fin (partout pareil, la musique s'arrête), et une musique de fond dès le départ.
 */
export const SOUND_PLAY: PlaySetup = {
  ...COIN_PLAY,
  rules: [
    { ...COIN_PLAY.rules[0]!, actions: [...COIN_PLAY.rules[0]!.actions, { kind: 'sound', sound: 'ding', target: { kind: 'it' } }] },
    { ...COIN_PLAY.rules[1]!, actions: [{ kind: 'music' }, { kind: 'sound', sound: 'fanfare' }, ...COIN_PLAY.rules[1]!.actions] },
    { when: { kind: 'start' }, actions: [{ kind: 'music', sound: 'air-0a1b' }] },
  ],
};
