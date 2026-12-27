import type { EditorObject, PlayAction, PlayRule, PlaySetup, PlayTarget } from '../src/index.ts';

/**
 * La scène de référence des apparitions et du hasard (14p-2), la même que dans le moteur (engine-scene :
 * play/appear_tests.rs, `reference`) : des pommes et des bombes tombent d'un ciel de biais, de plus en plus
 * vite ; des loups naissent dans un nid ; des balles rebondissent. Toujours le même tirage : la partie
 * finit à 20 s avec la même empreinte sur chaque appareil.
 */
const thing = (id: number, extra: Partial<EditorObject> = {}): EditorObject => ({ id, name: `o${id}`, kind: 'cube', position: [0, 0, 0], yaw: 0, size: [400, 400, 400], color: '#c8c8c8', ...extra });

export const APPEAR_OBJECTS: EditorObject[] = [
  thing(1, { size: [1500, 1000, 1500] }),
  thing(2, { position: [9000, 0, 4000], group: 'Tombe', body: 'ghost' }),
  thing(3, { kind: 'sphere', position: [9000, 0, 2000], size: [450, 450, 450], group: 'Tombe', body: 'ghost' }),
  thing(4, { position: [0, 5000, 0], yaw: 33, size: [7000, 100, 1200], body: 'ghost' }),
  thing(5, { position: [0, -200, 0], size: [20_000, 200, 20_000] }),
  thing(6, { kind: 'cylinder', position: [0, 0, -6000], size: [3000, 100, 3000], body: 'ghost' }),
  thing(7, { kind: 'sphere', position: [9000, 0, 0], size: [500, 500, 500], body: 'mobile', bounce: 60 }),
  thing(8, { position: [9000, 0, -4000], size: [500, 900, 500] }),
];

const hero = { kind: 'hero' } as const;
const it = { kind: 'it' } as const;
const one = (id: number) => ({ kind: 'object', id }) as const;
const falling = { kind: 'group', name: 'Tombe' } as const;
const hide: PlayAction = { kind: 'hide', target: it };
const add = (counter: number): PlayAction => ({ kind: 'count', counter, op: 'add', value: 1 });
const fall = (what: PlayTarget, speed: number): PlayAction => ({ kind: 'spawn', what, at: one(4), spread: true, velocity: [0, -speed, 0], most: 12 });
const beat = (ms: number, to: number, actions: PlayAction[], only?: PlayRule['if']): PlayRule => ({ when: { kind: 'every', ms, to }, ...(only ? { if: only } : {}), actions });
const touch = (a: PlayTarget, b: PlayTarget, actions: PlayAction[]): PlayRule => ({ when: { kind: 'touch', a, b }, actions });

export const APPEAR_PLAY: PlaySetup = {
  hero: { object: 1, speed: 3000 },
  physics: { gravity: 9810 },
  counters: [
    { id: 1, name: 'Attrapés', start: 0, shown: true },
    { id: 2, name: 'Loups', start: 0, shown: true },
  ],
  rules: [
    { when: { kind: 'start' }, actions: [{ kind: 'chase', target: one(8), goal: hero, speed: 1700, turn: true }, { kind: 'hide', target: one(4) }] },
    beat(300, 900, [fall(falling, 2500)]),
    beat(500, 700, [fall(one(2), 4000)], [{ kind: 'counter', counter: 1, cmp: 'atLeast', value: 3 }]),
    beat(400, 1000, [{ kind: 'spawn', what: one(8), at: one(6), spread: true, most: 4 }], [{ kind: 'chance', of: 2 }]),
    beat(800, 1200, [{ kind: 'spawn', what: one(7), at: one(4), spread: true, velocity: [700, 0, -300], most: 8 }]),
    touch(hero, falling, [add(1), hide]),
    touch(one(5), falling, [hide, { kind: 'spawn', what: one(7), at: it, velocity: [0, 3000, 0], most: 8 }]),
    touch(hero, one(8), [add(2), hide]),
    { when: { kind: 'after', ms: 20_000 }, actions: [{ kind: 'end', win: true, text: 'Fin' }] },
  ],
  seed: 2026,
};

/** Ce que le joueur a compté et l'empreinte à la fin, calculés par le moteur (REFERENCE_COUNTS, REFERENCE_PRINT). */
export const APPEAR_COUNTS = [14, 8] as const;
export const APPEAR_PRINT = '34e8e0fc6a5212b3';
