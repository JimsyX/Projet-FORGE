import type { EditorObject, PlayAction, PlayGesture, PlayRule, PlaySetup, PlayTarget } from '../src/index.ts';

/**
 * La partie de référence des personnages animés (14p-4), la même que dans le moteur (engine-scene :
 * play/lively_tests.rs, `reference`) : une parade. Un chien, une voiture et un oiseau vont et viennent, des
 * monstres apparaissent et poursuivent le héros, qui saute tout seul ; un ami salue, tombe et se relève.
 * Toujours le même tirage : la partie finit à 10 s avec la même empreinte sur chaque appareil, et le héros
 * saute de joie avant l'écran de fin.
 */
const thing = (id: number, kind: EditorObject['kind'], position: EditorObject['position'], size: EditorObject['size'], extra: Partial<EditorObject> = {}): EditorObject => ({ id, name: `o${id}`, kind, position, yaw: 0, size, color: '#c8c8c8', ...extra });
const model = (id: number, asset: string, position: EditorObject['position'], size: EditorObject['size'], extra: Partial<EditorObject> = {}) => thing(id, 'asset', position, size, { asset, ...extra });

export const LIVELY_OBJECTS: EditorObject[] = [
  model(1, 'heros', [0, 0, 0], [700, 1200, 450]),
  thing(2, 'cube', [0, -200, 0], [20_000, 200, 16_000], { color: '#7ec850' }),
  model(3, 'chien', [-3500, 0, 3000], [400, 700, 1000]),
  model(4, 'voiture', [-4000, 0, -2500], [900, 800, 1800]),
  model(5, 'oiseau', [-3000, 2500, -1000], [800, 400, 600], { body: 'ghost' }),
  model(6, 'monstre', [4500, 0, 2500], [600, 600, 500], { group: 'Monstre' }),
  model(7, 'heros', [-2000, 0, 800], [700, 1200, 450]),
  thing(8, 'sphere', [-1000, 2000, -2500], [500, 500, 500], { body: 'mobile', bounce: 60 }),
];

const hero = { kind: 'hero' } as const;
const it = { kind: 'it' } as const;
const monsters = { kind: 'group', name: 'Monstre' } as const;
const one = (id: number) => ({ kind: 'object', id }) as const;
const add = (counter: number): PlayAction => ({ kind: 'count', counter, op: 'add', value: 1 });
const act = (target: PlayTarget, gesture: PlayGesture): PlayAction => ({ kind: 'gesture', target, gesture });
const parade = (id: number, by: [number, number, number], speed: number): PlayAction => ({ kind: 'patrol', target: one(id), by, speed, turn: true });
const rule = (when: PlayRule['when'], ...actions: PlayAction[]): PlayRule => ({ when, actions });

export const LIVELY_PLAY: PlaySetup = {
  hero: { object: 1, speed: 2000, turn: true },
  physics: { gravity: 9810 },
  counters: [
    { id: 1, name: 'Sauts', start: 0, shown: true },
    { id: 2, name: 'Saluts', start: 0, shown: true },
    { id: 3, name: 'Coups', start: 0, shown: true },
  ],
  rules: [
    rule({ kind: 'start' }, parade(3, [7000, 0, 0], 1800), parade(4, [8000, 0, 0], 3500), parade(5, [6000, 500, 1500], 2600), { kind: 'chase', target: monsters, goal: hero, speed: 900, turn: true }),
    rule({ kind: 'every', ms: 1300, to: 2100 }, { kind: 'jump', target: hero, height: 900 }, add(1)),
    rule({ kind: 'every', ms: 2600 }, act(one(7), 'wave'), add(2)),
    rule({ kind: 'every', ms: 1500, to: 2500 }, { kind: 'spawn', what: one(6), at: one(6), most: 3 }),
    rule({ kind: 'touch', a: hero, b: monsters }, act(it, 'strike'), add(3)),
    rule({ kind: 'after', ms: 4000 }, act(one(7), 'fall')),
    rule({ kind: 'after', ms: 10_000 }, act(hero, 'cheer'), { kind: 'end', win: true, text: 'Fin' }),
  ],
  seed: 2026,
  lively: true,
};

/** Ce que le jeu a compté et l'empreinte à la fin, calculés par le moteur (REFERENCE_COUNTS, REFERENCE_PRINT). */
export const LIVELY_COUNTS = [5, 3, 3] as const;
export const LIVELY_PRINT = '56b86a527714e7dc';
