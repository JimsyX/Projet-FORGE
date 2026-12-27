import type { EditorObject, PlayAction, PlayRule, PlaySetup } from '../src/index.ts';

/**
 * La scène de référence de ce qui se conduit tout seul (14p), la même que dans le moteur (engine-scene :
 * play/steer_tests.rs, `reference`) : un loup poursuit le héros, un lapin le fuit, un garde fait sa ronde,
 * un ascenseur monte et descend avec un tonneau, une chauve-souris traverse le mur. Rien au clavier : tout
 * vient des règles et du temps, la partie finit à 10 s.
 */
const thing = (id: number, extra: Partial<EditorObject> = {}): EditorObject => ({ id, name: `o${id}`, kind: 'cube', position: [0, 0, 0], yaw: 0, size: [500, 500, 500], color: '#c8c8c8', ...extra });

export const STEER_OBJECTS: EditorObject[] = [
  thing(1),
  thing(2, { position: [3000, 0, 3000] }),
  thing(3, { position: [1500, 0, -1000] }),
  thing(4, { position: [-3000, 0, 1500] }),
  thing(5, { position: [-3000, 0, -3000], size: [1000, 200, 1000] }),
  thing(6, { kind: 'cylinder', position: [-3000, 200, -3000], size: [400, 600, 400], body: 'mobile' }),
  thing(7, { position: [4000, 1500, -3000], yaw: 90, body: 'ghost' }),
  thing(8, { position: [1500, 0, 1800], size: [1500, 800, 200] }),
  thing(100, { position: [0, -200, 0], size: [20_000, 200, 20_000] }),
];

const hero = { kind: 'hero' } as const;
const one = (id: number) => ({ kind: 'object', id }) as const;
const walk = (ms: number, x: number, z: number): PlayRule => ({ when: { kind: 'after', ms }, actions: [{ kind: 'move', target: hero, velocity: [x, 0, z] }] });
const start: PlayAction[] = [
  { kind: 'chase', target: one(2), goal: hero, speed: 1500, turn: true },
  { kind: 'flee', target: one(3), goal: hero, speed: 1200, range: 3000, turn: true },
  { kind: 'patrol', target: one(4), by: [2000, 0, 0], speed: 1000, turn: true },
  { kind: 'patrol', target: one(5), by: [0, 1500, 0], speed: 700 },
  { kind: 'chase', target: one(7), goal: hero, speed: 900, turn: true },
];

export const STEER_PLAY: PlaySetup = {
  hero: { object: 1, speed: 2000, turn: true },
  physics: { gravity: 9810 },
  counters: [{ id: 1, name: 'Touché', start: 0, shown: true }],
  rules: [
    { when: { kind: 'start' }, actions: start },
    { when: { kind: 'touch', a: hero, b: one(2) }, actions: [{ kind: 'count', counter: 1, op: 'add', value: 1 }, { kind: 'return', target: one(2) }] },
    walk(500, 1500, 0),
    walk(4000, 0, -1200),
    walk(7000, 0, 0),
    { when: { kind: 'after', ms: 10_000 }, actions: [{ kind: 'end', win: true, text: 'Fin' }] },
  ],
};

/** Ce que le joueur a compté et l'empreinte à la fin, calculés par le moteur (REFERENCE_CAUGHT, REFERENCE_PRINT). */
export const STEER_CAUGHT = 1;
export const STEER_PRINT = 'fd1be826385a20ae';
