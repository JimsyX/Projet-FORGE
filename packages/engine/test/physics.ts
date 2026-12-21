import type { EditorObject, PlayAction, PlaySetup } from '../src/index.ts';

/**
 * La scène de référence de la physique (14j), la même que dans le moteur
 * (engine-scene : play/physics_tests.rs, `reference`) : une chute, une pile, une balle qui rebondit,
 * un héros qui saute et pousse une caisse, un plateau qui avance. Rien au clavier : tout vient des
 * règles et du temps, la partie finit à 10 s.
 */
const thing = (id: number, extra: Partial<EditorObject> = {}): EditorObject => ({ id, name: `o${id}`, kind: 'cube', position: [0, 0, 0], yaw: 0, size: [500, 500, 500], color: '#c8c8c8', ...extra });

export const PHYSICS_OBJECTS: EditorObject[] = [
  thing(1),
  thing(2, { position: [1500, 0, 0], body: 'mobile' }),
  thing(3, { position: [3000, 0, 1000], body: 'mobile' }),
  thing(4, { position: [3000, 500, 1000], body: 'mobile' }),
  thing(5, { kind: 'sphere', position: [-2000, 3000, 500], size: [300, 300, 300], body: 'mobile', bounce: 70 }),
  thing(6, { position: [-3000, 0, -2000], size: [1000, 300, 1000], group: 'Plateau' }),
  thing(7, { kind: 'cylinder', position: [-3000, 1500, -2000], size: [400, 600, 400], body: 'mobile' }),
  thing(100, { position: [0, -200, 0], size: [20_000, 200, 20_000] }),
];

const heroMoves = (x: number, z: number): PlayAction => ({ kind: 'move', target: { kind: 'hero' }, velocity: [x, 0, z] });

export const PHYSICS_PLAY: PlaySetup = {
  hero: { object: 1, speed: 2000 },
  physics: { gravity: 9810 },
  counters: [],
  rules: [
    { when: { kind: 'every', ms: 1500 }, actions: [{ kind: 'jump', target: { kind: 'hero' }, height: 600 }] },
    { when: { kind: 'after', ms: 500 }, actions: [heroMoves(2000, 0)] },
    { when: { kind: 'after', ms: 1000 }, actions: [{ kind: 'move', target: { kind: 'group', name: 'Plateau' }, velocity: [500, 0, 0] }] },
    { when: { kind: 'after', ms: 4000 }, actions: [heroMoves(0, -1000)] },
    { when: { kind: 'after', ms: 7000 }, actions: [heroMoves(0, 0)] },
    { when: { kind: 'after', ms: 10_000 }, actions: [{ kind: 'end', win: true, text: 'Fin' }] },
  ],
};

/** L'empreinte de cette partie à sa fin, calculée par le moteur (REFERENCE_PRINT). */
export const PHYSICS_PRINT = '2f5fa2b347966eaf';
