import type { EditorObject, PlayAction, PlayRule, PlaySetup } from '../src/index.ts';

/**
 * La partie de référence de la marche (14q-4), la même que dans le moteur (engine-scene : play/gait_tests.rs,
 * `reference`), « La montée » : deux personnes suivent une lanterne ; elles prennent leur élan, montent un
 * escalier, traversent le palier et redescendent par la pente, dans un sens puis dans l'autre. Léa saute sur une
 * plateforme qui va et vient. Toujours le même tirage : la partie finit à 12 s avec la même empreinte sur chaque
 * appareil.
 */
const thing = (id: number, kind: EditorObject['kind'], position: EditorObject['position'], size: EditorObject['size'], extra: Partial<EditorObject> = {}): EditorObject => ({ id, name: `o${id}`, kind, position, yaw: 0, size, color: '#c8a078', ...extra });
const person = (id: number, asset: string, position: EditorObject['position'], size: EditorObject['size'], extra: Partial<EditorObject> = {}) => thing(id, 'asset', position, size, { color: '#c8c8c8', asset, ...extra, motion: 'auto' });

export const GAIT_OBJECTS: EditorObject[] = [
  person(1, 'lea', [-1500, 300, 2000], [476, 1599, 313]),
  thing(2, 'cube', [0, -200, 0], [20_000, 200, 16_000], { color: '#96aa8c' }),
  thing(3, 'cube', [-1500, 0, 2000], [2000, 300, 2000], { color: '#6f8fb8' }),
  thing(4, 'stairs', [2500, 0, 1700], [2000, 1080, 1800]),
  thing(5, 'cube', [2500, 0, 0], [2000, 1080, 1600]),
  thing(6, 'ramp', [2500, 0, -2150], [2000, 1080, 2700], { yaw: 180 }),
  thing(7, 'sphere', [2500, 2600, 5500], [300, 300, 300], { body: 'ghost', color: '#ffd166' }),
  thing(8, 'cube', [2500, 1080, 0], [2000, 20, 300], { body: 'ghost', color: '#e4572e' }),
  person(9, 'lea', [2200, 0, 4200], [476, 1599, 313], { group: 'Grimpeur' }),
  person(10, 'mannequin', [2900, 0, 5200], [588, 1779, 294], { group: 'Grimpeur' }),
];

const hero = { kind: 'hero' } as const;
const climbers = { kind: 'group', name: 'Grimpeur' } as const;
const one = (id: number) => ({ kind: 'object', id }) as const;
const add = (counter: number): PlayAction => ({ kind: 'count', counter, op: 'add', value: 1 });
const parade = (id: number, by: [number, number, number], speed: number): PlayAction => ({ kind: 'patrol', target: one(id), by, speed, turn: true });
const rule = (when: PlayRule['when'], ...actions: PlayAction[]): PlayRule => ({ when, actions });

export const GAIT_PLAY: PlaySetup = {
  hero: { object: 1, speed: 1600, turn: true },
  physics: { gravity: 9810 },
  counters: [
    { id: 1, name: 'Sauts', start: 0, shown: true },
    { id: 2, name: 'Passages', start: 0, shown: true },
  ],
  rules: [
    rule({ kind: 'start' }, parade(3, [0, 0, -4500], 1600), parade(7, [0, 0, -11_000], 2400), { kind: 'chase', target: climbers, goal: one(7), speed: 2200, turn: true }),
    rule({ kind: 'every', ms: 1700, to: 2600 }, { kind: 'jump', target: hero, height: 600 }, add(1)),
    rule({ kind: 'touch', a: one(8), b: climbers }, add(2)),
    rule({ kind: 'after', ms: 12_000 }, { kind: 'gesture', target: hero, gesture: 'cheer' }, { kind: 'end', win: true, text: 'Fin' }),
  ],
  seed: 2028,
  gait: 'smooth',
};

/** Ce que le jeu a compté et l'empreinte à la fin, calculés par le moteur (REFERENCE_COUNTS, REFERENCE_PRINT). */
export const GAIT_COUNTS = [5, 4] as const;
export const GAIT_PRINT = '3ebf71dc8180ac26';
