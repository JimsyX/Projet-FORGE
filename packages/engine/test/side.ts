import type { EditorObject, PlayAction, PlayRule, PlaySetup, PlayTarget } from '../src/index.ts';

/**
 * La scène de référence de la vue de côté (14p-3), la même que dans le moteur (engine-scene :
 * play/side_tests.rs, `reference`) : une plateforme emmène le héros, un mur l'en fait tomber, le vide le
 * ramène au drapeau, il saute tout seul et rebondit sur des ennemis, des balles roulent. Toujours le même
 * tirage : la partie finit à 20 s avec la même empreinte sur chaque appareil.
 */
const thing = (id: number, position: EditorObject['position'], size: EditorObject['size'], extra: Partial<EditorObject> = {}): EditorObject => ({ id, name: `o${id}`, kind: 'cube', position, yaw: 0, size, color: '#c8c8c8', ...extra });
const foe = (id: number, position: EditorObject['position']) => thing(id, position, [600, 500, 600], { kind: 'sphere', group: 'Ennemi', body: 'ghost' });

export const SIDE_OBJECTS: EditorObject[] = [
  thing(1, [0, 300, 0], [500, 900, 500]),
  thing(3, [3000, 700, 300], [200, 1200, 200], { body: 'ghost' }),
  thing(4, [0, 0, 0], [1600, 300, 1500]),
  thing(5, [2000, -4000, 0], [40_000, 1000, 4000], { body: 'ghost' }),
  thing(6, [5400, 0, 0], [600, 4000, 1500], { yaw: 25 }),
  thing(7, [-3000, 0, 0], [350, 350, 350], { kind: 'sphere', body: 'mobile', bounce: 50 }),
  thing(9, [-4500, -500, 0], [4000, 500, 2000]),
  foe(10, [0, 1000, 0]),
  foe(11, [5000, 1700, 0]),
  thing(12, [2500, 6000, 0], [6000, 100, 2000], { body: 'ghost' }),
];

const hero = { kind: 'hero' } as const;
const it = { kind: 'it' } as const;
const foes = { kind: 'group', name: 'Ennemi' } as const;
const one = (id: number) => ({ kind: 'object', id }) as const;
const add = (counter: number): PlayAction => ({ kind: 'count', counter, op: 'add', value: 1 });
const jump = (height: number): PlayAction => ({ kind: 'jump', target: hero, height });
const shuttle = (id: number, by: [number, number, number], speed: number): PlayRule => ({ when: { kind: 'start' }, actions: [{ kind: 'patrol', target: one(id), by, speed }] });
const touch = (b: PlayTarget, ...actions: PlayAction[]): PlayRule => ({ when: { kind: 'touch', a: hero, b }, actions });

export const SIDE_PLAY: PlaySetup = {
  hero: { object: 1, speed: 3000 },
  physics: { gravity: 9810 },
  counters: [
    { id: 1, name: 'Rebonds', start: 0, shown: true },
    { id: 2, name: 'Heurts', start: 0, shown: true },
    { id: 3, name: 'Chutes', start: 0, shown: true },
  ],
  rules: [
    shuttle(4, [7000, 1300, 0], 1900),
    shuttle(10, [7000, 1300, 0], 1900),
    shuttle(11, [-3000, 0, 0], 900),
    { when: { kind: 'every', ms: 700, to: 1600 }, actions: [jump(1300)] },
    { when: { kind: 'every', ms: 900, to: 1500 }, actions: [{ kind: 'spawn', what: one(7), at: one(12), spread: true, velocity: [-600, 0, 500], most: 8 }] },
    { when: { kind: 'land', target: foes }, actions: [add(1), jump(900), { kind: 'hide', target: it }] },
    { when: { kind: 'every', ms: 3000 }, actions: [{ kind: 'show', target: foes }] },
    touch(foes, add(2)),
    touch(one(3), { kind: 'resume', target: hero, at: it }),
    touch(one(5), add(3), { kind: 'return', target: hero }),
    { when: { kind: 'after', ms: 20_000 }, actions: [{ kind: 'end', win: true, text: 'Fin' }] },
  ],
  seed: 2026,
  angle: 'side',
  around: 9000,
};

/** Ce que le joueur a compté et l'empreinte à la fin, calculés par le moteur (REFERENCE_COUNTS, REFERENCE_PRINT). */
export const SIDE_COUNTS = [2, 8, 8] as const;
export const SIDE_PRINT = '2b4a3af01b56846d';
