import type { EditorMotion, EditorObject, PlayAction, PlayGesture, PlayRule, PlaySetup, PlayTarget } from '../src/index.ts';

/**
 * La partie de référence des vrais corps (14q), la même que dans le moteur (engine-scene :
 * play/human_tests.rs, `reference`), « La balade » : Léa saute et salue, une autre Léa salue, tombe et se
 * relève ; quatre mannequins marchent avec les mouvements de leur fichier, courent, dansent en boucle et la
 * rattrapent. Toujours le même tirage : la partie finit à 9 s avec la même empreinte sur chaque appareil.
 */
const thing = (id: number, kind: EditorObject['kind'], position: EditorObject['position'], size: EditorObject['size'], extra: Partial<EditorObject> = {}): EditorObject => ({ id, name: `o${id}`, kind, position, yaw: 0, size, color: '#c8c8c8', ...extra });
const lea = (id: number, position: EditorObject['position'], motion: EditorMotion): EditorObject => thing(id, 'asset', position, [476, 1599, 313], { asset: 'lea', motion });
const mannequin = (id: number, position: EditorObject['position'], motion: EditorMotion, extra: Partial<EditorObject> = {}): EditorObject => thing(id, 'asset', position, [588, 1779, 294], { asset: 'mannequin', ...extra, motion });

export const HUMAN_OBJECTS: EditorObject[] = [
  lea(1, [0, 0, 0], 'auto'),
  thing(2, 'cube', [0, -200, 0], [20_000, 200, 16_000], { color: '#96aa8c' }),
  mannequin(3, [-3000, 0, 3000], 'auto'),
  mannequin(4, [-4000, 0, -2500], 'forge'),
  mannequin(5, [5000, 0, -3000], 'auto', { group: 'Coureur' }),
  mannequin(6, [2600, 0, 1200], 'clip:Danse'),
  lea(7, [-2000, 0, 800], 'forge'),
  thing(8, 'sphere', [-1200, 2000, -2500], [400, 400, 400], { body: 'mobile', bounce: 50 }),
];

const hero = { kind: 'hero' } as const;
const it = { kind: 'it' } as const;
const runners = { kind: 'group', name: 'Coureur' } as const;
const one = (id: number) => ({ kind: 'object', id }) as const;
const add = (counter: number): PlayAction => ({ kind: 'count', counter, op: 'add', value: 1 });
const act = (target: PlayTarget, gesture: PlayGesture): PlayAction => ({ kind: 'gesture', target, gesture });
const parade = (id: number, by: [number, number, number], speed: number): PlayAction => ({ kind: 'patrol', target: one(id), by, speed, turn: true });
const rule = (when: PlayRule['when'], ...actions: PlayAction[]): PlayRule => ({ when, actions });

export const HUMAN_PLAY: PlaySetup = {
  hero: { object: 1, speed: 2000, turn: true },
  physics: { gravity: 9810 },
  counters: [
    { id: 1, name: 'Sauts', start: 0, shown: true },
    { id: 2, name: 'Saluts', start: 0, shown: true },
    { id: 3, name: 'Coups', start: 0, shown: true },
  ],
  rules: [
    rule({ kind: 'start' }, parade(3, [6000, 0, 0], 1400), parade(4, [8000, 0, 0], 3800), { kind: 'chase', target: runners, goal: hero, speed: 2600, turn: true }),
    rule({ kind: 'every', ms: 1700, to: 2600 }, { kind: 'jump', target: hero, height: 700 }, add(1)),
    rule({ kind: 'every', ms: 2500 }, act(one(7), 'wave'), add(2)),
    rule({ kind: 'touch', a: hero, b: runners }, act(it, 'strike'), add(3)),
    rule({ kind: 'after', ms: 5500 }, act(one(7), 'fall')),
    rule({ kind: 'after', ms: 9000 }, act(hero, 'cheer'), { kind: 'end', win: true, text: 'Fin' }),
  ],
  seed: 2027,
};

/** Ce que le jeu a compté et l'empreinte à la fin, calculés par le moteur (REFERENCE_COUNTS, REFERENCE_PRINT). */
export const HUMAN_COUNTS = [4, 3, 1] as const;
export const HUMAN_PRINT = '47478d40f97e7b9b';
