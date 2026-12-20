import { checkPlay, memoryStore, playProblems, readGame, type EditorObject, type PlayRule, type PlaySetup } from '@eco/engine';
import { describe, expect, it } from 'vitest';
import { exportGame, importGame } from '../src/views/engine/game-export.ts';
import type { KeptModel } from '../src/views/engine/models.ts';
import { ModelShelf } from '../src/views/engine/models.ts';
import {
  ACTION_KINDS,
  EMPTY_PLAY,
  moveAt,
  moveParts,
  moveVelocity,
  newAction,
  newCounterName,
  newRule,
  newWhen,
  nextCounterId,
  parseInteger,
  parseThousandths,
  ruleSentence,
  sceneGroups,
  targetFromKey,
  targetKey,
  targetOptions,
  thousandths,
  WHEN_KINDS,
} from '../src/views/engine/rules.ts';

const object = (id: number, extra: Partial<EditorObject> = {}): EditorObject => ({ id, name: `Objet ${id}`, kind: 'cube', position: [0, 0, 0], yaw: 0, size: [500, 500, 500], color: '#e07a5f', ...extra });
const OBJECTS: EditorObject[] = [object(1, { name: 'Héros' }), ...[2, 3, 4].map((id) => object(id, { name: `Pièce ${id - 1}`, kind: 'sphere', group: 'Pièce' })), object(5, { name: 'Mur', group: 'Décor' })];
const COINS: PlaySetup = {
  hero: { object: 1, speed: 2000 },
  counters: [{ id: 1, name: 'Score', start: 0, shown: true }],
  rules: [
    { when: { kind: 'touch', a: { kind: 'hero' }, b: { kind: 'group', name: 'Pièce' } }, actions: [{ kind: 'hide', target: { kind: 'it' } }, { kind: 'count', counter: 1, op: 'add', value: 1 }] },
    { when: { kind: 'counter', counter: 1, cmp: 'atLeast', value: 3 }, actions: [{ kind: 'end', win: true, text: 'Gagné !' }] },
  ],
};

describe('éditeur de règles (14i) : des phrases, pas de code', () => {
  it('chaque règle se lit comme une phrase', () => {
    expect(ruleSentence(COINS.rules[0]!, OBJECTS, COINS)).toBe('Quand le héros touche un objet du groupe « Pièce » → cacher celui-ci, ajouter 1 à Score');
    expect(ruleSentence(COINS.rules[1]!, OBJECTS, COINS)).toBe('Quand Score atteint au moins 3 → finir la partie : gagné (« Gagné ! »)');
    const more: PlayRule = {
      when: { kind: 'every', ms: 1500 },
      actions: [
        { kind: 'move', target: { kind: 'object', id: 5 }, velocity: [0, 0, -500] },
        { kind: 'say', text: 'Attention', ms: 0 },
        { kind: 'count', counter: 1, op: 'add', value: -2 },
        { kind: 'count', counter: 9, op: 'set', value: 0 },
        { kind: 'move', target: { kind: 'object', id: 42 }, velocity: [0, 0, 0] },
        { kind: 'spin', target: { kind: 'hero' }, speed: 90 },
        { kind: 'restart' },
      ],
    };
    expect(ruleSentence(more, OBJECTS, COINS)).toBe(
      'Quand toutes les 1,5 s → faire avancer « Mur » vers Z − à 0,5 m/s, afficher « Attention », retirer 2 à Score, mettre un compteur supprimé à 0, arrêter un objet supprimé, faire tourner le héros (90 °/s), recommencer la partie',
    );
  });

  it('propose les bonnes cibles : héros, « celui-ci » seulement après « touche », groupes, objets', () => {
    const labels = (withIt: boolean, setup = COINS) => targetOptions(OBJECTS, setup, withIt).map((o) => o.label);
    expect(labels(true).slice(0, 4)).toEqual(['le héros', 'celui-ci (l’objet touché)', 'un objet du groupe « Décor »', 'un objet du groupe « Pièce »']);
    expect(labels(false)).not.toContain('celui-ci (l’objet touché)');
    expect(labels(false, { ...COINS, hero: undefined } as unknown as PlaySetup)[0]).toBe('un objet du groupe « Décor »');
    // Une cible qui ne convient plus reste proposée (rien ne change sans qu'on le choisisse), marquée ⚠.
    expect(targetOptions(OBJECTS, COINS, false, { kind: 'object', id: 42 })[0]).toEqual({ value: 'o:42', label: 'un objet supprimé ⚠' });
    for (const t of [{ kind: 'hero' }, { kind: 'it' }, { kind: 'object', id: 7 }, { kind: 'group', name: 'Pièce d’or : 1' }] as const) expect(targetFromKey(targetKey(t))).toEqual(t);
    expect(sceneGroups(OBJECTS)).toEqual(['Décor', 'Pièce']);
  });

  it('une règle neuve, un déclencheur ou une action neufs sont jouables tout de suite', () => {
    for (const w of WHEN_KINDS) {
      for (const a of ACTION_KINDS) {
        const when = newWhen(w.id, OBJECTS, COINS);
        const rules = [{ when, actions: [newAction(a.id, OBJECTS, COINS, when)] }];
        expect(playProblems({ ...COINS, rules }, OBJECTS), `${w.id} → ${a.id}`).toEqual([]);
      }
    }
    expect(playProblems({ ...COINS, rules: [newRule(OBJECTS, COINS)] }, OBJECTS)).toEqual([]);
    // « … touche … » vise deux objets différents, même sans groupe ni héros.
    const plain = [object(1), object(2)];
    expect(newWhen('touch', plain, EMPTY_PLAY)).toEqual({ kind: 'touch', a: { kind: 'object', id: 1 }, b: { kind: 'object', id: 2 } });
    // Après « … touche … », une action vise « celui-ci ».
    expect(newAction('hide', OBJECTS, COINS, COINS.rules[0]!.when)).toEqual({ kind: 'hide', target: { kind: 'it' } });
  });

  it('les compteurs prennent un numéro libre (16 au plus) et un nom libre', () => {
    expect(nextCounterId([])).toBe(1);
    expect(nextCounterId([{ id: 1, name: 'a', start: 0, shown: true }, { id: 3, name: 'b', start: 0, shown: true }])).toBe(2);
    expect(nextCounterId(Array.from({ length: 16 }, (_, i) => ({ id: i + 1, name: 'c', start: 0, shown: false })))).toBeUndefined();
    expect(newCounterName([])).toBe('Score');
    expect(newCounterName(COINS.counters)).toBe('Compteur 2');
  });

  it('les nombres s’écrivent à la française, les déplacements par direction', () => {
    expect(thousandths(1500)).toBe('1,5');
    expect(parseThousandths(' 2,25 ')).toBe(2250);
    expect(parseThousandths('vite')).toBeNull();
    expect(parseThousandths('')).toBeNull();
    expect(parseInteger('3,6')).toBe(4);
    expect(moveParts([0, 0, -500])).toEqual({ direction: 'z-', speed: 500 });
    expect(moveParts([0, 0, 0])).toEqual({ direction: 'stop', speed: 0 });
    expect(moveParts([300, 0, 400])).toEqual({ direction: 'other', speed: 500 });
    expect(moveVelocity('y+', 800)).toEqual([0, 800, 0]);
    expect(Object.is(moveVelocity('x-', 800)[1], -0)).toBe(false);
    expect(moveVelocity('stop', 800)).toEqual([0, 0, 0]);
    expect(moveAt(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveAt(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
  });

  it('le jeu exporté garde ses règles, et Forge les retrouve en l’ouvrant', async () => {
    const bytes = await exportGame({ name: 'Les pièces', version: '1.0.0', objects: OBJECTS, play: COINS }, { get: () => Promise.resolve(undefined) });
    const game = readGame(bytes);
    expect(game.scenes[0]!.play).toEqual(COINS);
    expect(checkPlay(game.scenes[0]!.play, game.scenes[0]!.objects)).toEqual(COINS);
    const index = new Map<string, string>();
    const shelf = new ModelShelf(memoryStore<KeptModel>(), { getItem: (k) => index.get(k) ?? null, setItem: (k, v) => void index.set(k, v) });
    const opened = await importGame(bytes, shelf);
    expect(opened.play).toEqual(COINS);
    // Sans règle, rien n'est écrit : la scène se visite, comme en 14g.
    const visit = readGame(await exportGame({ name: 'Visite', version: '1.0.0', objects: OBJECTS, play: EMPTY_PLAY }, { get: () => Promise.resolve(undefined) }));
    expect(visit.scenes[0]!.play).toBeUndefined();
    // Une règle à reprendre empêche de faire le jeu, avec la phrase qui dit pourquoi.
    const broken = { ...COINS, rules: [{ when: { kind: 'tap', target: { kind: 'object', id: 42 } }, actions: [{ kind: 'restart' }] }] } as PlaySetup;
    await expect(exportGame({ name: 'Cassé', version: '1.0.0', objects: OBJECTS, play: broken }, { get: () => Promise.resolve(undefined) })).rejects.toThrow('Règle 1 : Cet objet n’est plus dans la scène.');
  });
});
