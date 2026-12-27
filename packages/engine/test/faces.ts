import type { EditorObject, PlayAction, PlayFeeling, PlayRule, PlaySetup, PlayTarget } from '../src/index.ts';

/**
 * La partie de référence des visages (14q-2), la même que dans le moteur (engine-scene : visage_tests.rs,
 * `reference`), « La rencontre » : Malik dit bonjour à Léa avec le sourire, une gardienne toujours en colère la
 * rattrape, éclate de rire et le dit avec sa voix ; deux témoins s'étonnent. Toujours le même tirage : la partie
 * finit à 7 s avec la même empreinte sur chaque appareil, que les visages vivent ou non.
 */
const thing = (id: number, kind: EditorObject['kind'], position: EditorObject['position'], size: EditorObject['size'], extra: Partial<EditorObject> = {}): EditorObject => ({ id, name: `o${id}`, kind, position, yaw: 0, size, color: '#c8c8c8', ...extra });
const person = (id: number, name: string, asset: string, position: EditorObject['position'], { mood, ...extra }: Partial<EditorObject> = {}): EditorObject => thing(id, 'asset', position, [500, 1700, 320], { name, asset, ...extra, motion: 'auto', ...(mood ? { mood } : {}), alive: true });

export const FACE_OBJECTS: EditorObject[] = [
  person(1, 'Léa', 'lea', [0, 0, 0]),
  thing(2, 'cube', [0, -200, 0], [20_000, 200, 16_000], { color: '#96aa8c' }),
  person(3, 'Malik', 'malik', [-1300, 0, 300], { yaw: 90 }),
  person(4, 'La gardienne', 'lea', [4000, 0, 1500], { mood: 'angry', yaw: 270 }),
  person(5, 'Témoin 1', 'malik', [1800, 0, -2200], { group: 'Témoin' }),
  person(6, 'Témoin 2', 'lea', [-2200, 0, -2200], { group: 'Témoin', mood: 'sad' }),
];

const hero = { kind: 'hero' } as const;
const it = { kind: 'it' } as const;
const witnesses = { kind: 'group', name: 'Témoin' } as const;
const one = (id: number) => ({ kind: 'object', id }) as const;
const add = (counter: number): PlayAction => ({ kind: 'count', counter, op: 'add', value: 1 });
const feel = (target: PlayTarget, mood: PlayFeeling, ms: number): PlayAction => ({ kind: 'feel', target, mood, ms });
const rule = (when: PlayRule['when'], ...actions: PlayAction[]): PlayRule => ({ when, actions });

export const FACE_PLAY: PlaySetup = {
  hero: { object: 1, speed: 2000, turn: true },
  physics: { gravity: 9810 },
  counters: [
    { id: 1, name: 'Surprises', start: 0, shown: true },
    { id: 2, name: 'Rires', start: 0, shown: true },
  ],
  rules: [
    rule({ kind: 'start' }, { kind: 'say', text: 'Bonjour Léa ! Comment vas-tu ?', ms: 2500, who: one(3) }, feel(one(3), 'joy', 2000), { kind: 'chase', target: one(4), goal: hero, speed: 1400, turn: true }),
    rule({ kind: 'every', ms: 1500, to: 2200 }, feel(witnesses, 'surprise', 800), add(1)),
    rule({ kind: 'touch', a: hero, b: one(4) }, feel(it, 'laugh', 0), { kind: 'say', text: 'Ah ah ah !', ms: 1500, who: it, voice: 'voix' }, add(2)),
    rule({ kind: 'after', ms: 7000 }, feel(hero, 'wink', 1000), feel(witnesses, 'calm', 0), { kind: 'end', win: true, text: 'Fin' }),
  ],
  seed: 2028,
};

/** Ce que le jeu a compté et l'empreinte à la fin, calculés par le moteur (REFERENCE_COUNTS, REFERENCE_PRINT). */
export const FACE_COUNTS = [3, 1] as const;
export const FACE_PRINT = '71d3722385497cff';
