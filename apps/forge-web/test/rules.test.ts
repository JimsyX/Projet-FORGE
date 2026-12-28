import { checkPlay, memoryStore, PLAY_MOODS, playProblems, readGame, type EditorObject, type PlayRule, type PlaySetup, type PlayTarget, type PlayWhen } from '@eco/engine';
import { describe, expect, it } from 'vitest';
import { exportGame, importGame } from '../src/views/engine/game-export.ts';
import type { KeptModel } from '../src/views/engine/models.ts';
import { ModelShelf } from '../src/views/engine/models.ts';
import {
  ACTION_KINDS,
  CONDITION_KINDS,
  EMPTY_PLAY,
  faceless,
  FEELINGS,
  movesLike,
  NEW_PLAY,
  withGait,
  withLife,
  moveAt,
  moveParts,
  moveVelocity,
  newAction,
  newCondition,
  newCounterName,
  newRule,
  newWhen,
  nextCounterId,
  parseInteger,
  parseThousandths,
  gravityChoice,
  GRAVITY_CHOICES,
  ruleSentence,
  sceneGroups,
  sceneModels,
  single,
  spawnable,
  steerable,
  withConditions,
  withGravity,
  targetFromKey,
  targetKey,
  targetOptions,
  thousandths,
  WHEN_KINDS,
  AROUND_CHOICES,
  aroundOptions,
  DEFAULT_AROUND,
  itAllowed,
  MOVE_DIRECTIONS,
  seenAs,
  withAngle,
  withAround,
} from '../src/views/engine/rules.ts';
import { editorAim, fillsView } from '../src/views/engine/view.ts';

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
    // (Avec une gravité pour « faire sauter », et un son du jeu pour « jouer un son ».)
    const physics = { ...COINS, physics: { gravity: 9810 } };
    for (const w of WHEN_KINDS) {
      for (const a of ACTION_KINDS) {
        const when = newWhen(w.id, OBJECTS, physics);
        const rules = [{ when, actions: [newAction(a.id, OBJECTS, physics, when, ['ding'])] }];
        expect(playProblems({ ...physics, rules }, OBJECTS), `${w.id} → ${a.id}`).toEqual([]);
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

describe('physique et sons dans les règles (14j)', () => {
  const SOUNDS = [
    { key: 'a1', name: 'ding' },
    { key: 'b2', name: 'Air du parc' },
  ];

  it('sauter, jouer un son ou une musique se lisent aussi comme des phrases', () => {
    const rule: PlayRule = {
      when: { kind: 'touch', a: { kind: 'hero' }, b: { kind: 'group', name: 'Pièce' } },
      actions: [
        { kind: 'jump', target: { kind: 'hero' }, height: 1500 },
        { kind: 'sound', sound: 'a1', target: { kind: 'it' } },
        { kind: 'sound', sound: 'a1' },
        { kind: 'music', sound: 'b2' },
        { kind: 'music' },
        { kind: 'sound', sound: 'zz' },
        { kind: 'sound', sound: '' },
      ],
    };
    expect(ruleSentence(rule, OBJECTS, COINS, SOUNDS)).toBe(
      'Quand le héros touche un objet du groupe « Pièce » → faire sauter le héros de 1,5 m, jouer le son « ding » depuis celui-ci, jouer le son « ding », lancer la musique « Air du parc », arrêter la musique, jouer le son « un son introuvable », jouer le son « un son à choisir »',
    );
  });

  it('une action neuve prend le premier son du jeu, et « celui-ci » après « … touche … »', () => {
    const touch = COINS.rules[0]!.when;
    expect(newAction('sound', OBJECTS, COINS, touch, ['a1'])).toEqual({ kind: 'sound', sound: 'a1', target: { kind: 'it' } });
    expect(newAction('sound', OBJECTS, COINS, { kind: 'start' }, ['a1'])).toEqual({ kind: 'sound', sound: 'a1' });
    expect(newAction('music', OBJECTS, COINS, { kind: 'start' }, ['a1'])).toEqual({ kind: 'music', sound: 'a1' });
    expect(newAction('music', OBJECTS, COINS, { kind: 'start' })).toEqual({ kind: 'music' });
    expect(newAction('jump', OBJECTS, COINS, { kind: 'button' })).toEqual({ kind: 'jump', target: { kind: 'hero' }, height: 1000 });
    // Sans son dans le jeu, ou sans gravité : la règle le dit (le brouillon est gardé).
    const noSound = { ...COINS, rules: [{ when: { kind: 'start' as const }, actions: [newAction('sound', OBJECTS, COINS, { kind: 'start' })] }] };
    expect(playProblems(noSound, OBJECTS).map((p) => p.code)).toEqual(['invalid-sound']);
    const noGravity = { ...COINS, rules: [{ when: { kind: 'button' as const }, actions: [newAction('jump', OBJECTS, COINS, { kind: 'button' })] }] };
    expect(playProblems(noGravity, OBJECTS).map((p) => p.code)).toEqual(['no-gravity']);
    expect(playProblems(withGravity(noGravity, '9810'), OBJECTS)).toEqual([]);
  });

  it('la gravité se choisit : sans physique, Terre, sauts vifs, Lune, aucune ; une valeur à part est gardée', () => {
    expect(GRAVITY_CHOICES.map((g) => g.id)).toEqual(['off', '9810', '18000', '1620', '0']);
    expect(gravityChoice(COINS)).toBe('off');
    const moon = withGravity(COINS, '1620');
    expect(moon.physics).toEqual({ gravity: 1620 });
    expect(gravityChoice(moon)).toBe('1620');
    expect(gravityChoice(withGravity(COINS, '0'))).toBe('0');
    expect(withGravity(moon, 'off')).toEqual(COINS);
    expect(gravityChoice({ ...COINS, physics: { gravity: 3000 } })).toBe('3000');
  });
});

describe('poursuivre, fuir, aller et venir dans les règles (14p)', () => {
  const FOE: EditorObject[] = [...OBJECTS, object(6, { name: 'Fantôme', group: 'Gardien' })];

  it('ces actions se lisent comme des phrases', () => {
    const rule: PlayRule = {
      when: { kind: 'touch', a: { kind: 'hero' }, b: { kind: 'object', id: 6 } },
      actions: [
        { kind: 'chase', target: { kind: 'group', name: 'Gardien' }, goal: { kind: 'hero' }, speed: 1500, range: 6000, turn: true },
        { kind: 'chase', target: { kind: 'it' }, goal: { kind: 'object', id: 5 }, speed: 2000 },
        { kind: 'flee', target: { kind: 'object', id: 2 }, goal: { kind: 'it' }, speed: 800, range: 500 },
        { kind: 'flee', target: { kind: 'object', id: 2 }, goal: { kind: 'object', id: 42 }, speed: 800 },
        { kind: 'patrol', target: { kind: 'object', id: 6 }, by: [0, 0, -4500], speed: 1000 },
        { kind: 'patrol', target: { kind: 'object', id: 6 }, by: [3000, 4000, 0], speed: 1000 },
      ],
    };
    expect(ruleSentence(rule, FOE, COINS).split(' → ')[1]).toBe(
      'lancer un objet du groupe « Gardien » à la poursuite du héros (à 1,5 m/s, à moins de 6 m), ' +
        'lancer celui-ci à la poursuite de « Mur » (à 2 m/s), ' +
        'faire fuir « Pièce 1 » loin de celui-ci (à 0,8 m/s, à moins de 0,5 m), ' +
        'faire fuir « Pièce 1 » loin d’un objet supprimé (à 0,8 m/s), ' +
        'faire aller et venir « Fantôme » vers Z −, sur 4,5 m (à 1 m/s), ' +
        'faire aller et venir « Fantôme » en biais, sur 5 m (à 1 m/s)',
    );
  });

  it('on ne propose ni le héros à conduire, ni un groupe à poursuivre', () => {
    const who = targetOptions(FOE, COINS, true, undefined, steerable).map((o) => o.value);
    expect(who).not.toContain('hero');
    expect(who).not.toContain('o:1');
    expect(who).toEqual(expect.arrayContaining(['it', 'g:Gardien', 'o:6']));
    const goals = targetOptions(FOE, COINS, false, undefined, single).map((o) => o.value);
    expect(goals).toEqual(['hero', 'o:1', 'o:2', 'o:3', 'o:4', 'o:5', 'o:6']);
    // Un choix qui ne convient plus reste montré, marqué ⚠.
    expect(targetOptions(FOE, COINS, false, { kind: 'hero' }, steerable)[0]).toEqual({ value: 'hero', label: 'le héros ⚠' });
  });

  it('une action neuve poursuit le héros, jamais elle-même', () => {
    expect(newAction('chase', FOE, COINS, { kind: 'start' })).toEqual({ kind: 'chase', target: { kind: 'group', name: 'Décor' }, goal: { kind: 'hero' }, speed: 1500, turn: true });
    expect(newAction('flee', FOE, COINS, COINS.rules[0]!.when)).toEqual({ kind: 'flee', target: { kind: 'it' }, goal: { kind: 'hero' }, speed: 1500, range: 4000, turn: true });
    const two = [object(1), object(2)];
    expect(newAction('chase', two, EMPTY_PLAY, { kind: 'start' })).toMatchObject({ target: { kind: 'object', id: 1 }, goal: { kind: 'object', id: 2 } });
    const heroOnly = { ...EMPTY_PLAY, hero: { object: 1, speed: 2000 } };
    expect(newAction('patrol', two, heroOnly, { kind: 'start' })).toMatchObject({ target: { kind: 'object', id: 2 }, by: [3000, 0, 0] });
  });
});

describe('apparitions et hasard dans les règles (14p-2)', () => {
  const YARD: EditorObject[] = [...OBJECTS, object(6, { name: 'Ciel' }), object(7, { name: 'Bombe', body: 'ghost' })];
  const action = (a: PlayRule['actions'][number]) => ruleSentence({ when: { kind: 'start' }, actions: [a] }, YARD, COINS).split(' → ')[1];

  it('faire apparaître, « seulement si » et un temps au hasard se lisent comme des phrases', () => {
    const rule: PlayRule = {
      when: { kind: 'every', ms: 1000, to: 2500 },
      if: [{ kind: 'counter', counter: 1, cmp: 'atLeast', value: 10 }, { kind: 'chance', of: 5 }, { kind: 'counter', counter: 1, cmp: 'atMost', value: 20 }],
      actions: [{ kind: 'spawn', what: { kind: 'group', name: 'Pièce' }, at: { kind: 'object', id: 6 }, spread: true, velocity: [0, -2500, 0], most: 12 }],
    };
    expect(ruleSentence(rule, YARD, COINS)).toBe(
      'Quand toutes les 1 à 2,5 s, au hasard, seulement si Score vaut au moins 10 et Score vaut au plus 20, une fois sur 5 au hasard → ' +
        'faire apparaître un objet du groupe « Pièce » quelque part sur « Ciel », vers le bas à 2,5 m/s (12 à la fois au plus)',
    );
    const bomb = { kind: 'object', id: 7 } as const;
    expect(action({ kind: 'spawn', what: bomb, at: { kind: 'hero' }, most: 1 })).toBe('faire apparaître « Bombe » à la place du héros (1 à la fois au plus)');
    expect(action({ kind: 'spawn', what: bomb, at: { kind: 'it' }, velocity: [1000, 2000, 0], most: 3 })).toBe('faire apparaître « Bombe » à la place de celui-ci, en biais à 2,236 m/s (3 à la fois au plus)');
    expect(ruleSentence({ ...COINS.rules[0]!, if: [{ kind: 'chance', of: 2 }] }, OBJECTS, COINS)).toContain('« Pièce », une fois sur 2 au hasard → cacher');
  });

  it('une action neuve marche tout de suite, et ne copie jamais le héros', () => {
    const start = { kind: 'start' } as const;
    expect(newAction('spawn', YARD, COINS, start)).toEqual({ kind: 'spawn', what: { kind: 'group', name: 'Décor' }, at: { kind: 'object', id: 2 }, spread: true, most: 10 });
    expect(newAction('spawn', YARD, COINS, COINS.rules[0]!.when)).toEqual({ kind: 'spawn', what: { kind: 'group', name: 'Décor' }, at: { kind: 'it' }, most: 10 });
    const two = [object(1), object(2)];
    const heroOnly = { ...EMPTY_PLAY, hero: { object: 1, speed: 2000 } };
    expect(newAction('spawn', two, heroOnly, start)).toEqual({ kind: 'spawn', what: { kind: 'object', id: 2 }, at: { kind: 'hero' }, spread: true, most: 10 });
    for (const [objects, setup] of [[YARD, COINS], [two, heroOnly], [two, EMPTY_PLAY]] as const) {
      expect(playProblems({ ...setup, rules: [{ when: start, actions: [newAction('spawn', objects, setup, start)] }] }, objects)).toEqual([]);
    }
    const what = targetOptions(YARD.map((o) => (o.id === 1 ? { ...o, group: 'Équipe' } : o)), COINS, true, undefined, spawnable(YARD.map((o) => (o.id === 1 ? { ...o, group: 'Équipe' } : o)))).map((o) => o.value);
    expect(what).toEqual(['g:Décor', 'g:Pièce', 'o:2', 'o:3', 'o:4', 'o:5', 'o:6', 'o:7']);
  });

  it('un « seulement si » s’ajoute et s’enlève ; sans aucun, la règle s’écrit comme avant', () => {
    const rule = COINS.rules[0]!;
    for (const { id } of CONDITION_KINDS) {
      const added = withConditions(rule, [newCondition(id, COINS)]);
      expect(added.if).toHaveLength(1);
      expect(playProblems({ ...COINS, rules: [added] }, OBJECTS)).toEqual([]);
      expect(withConditions(added, [])).toEqual(rule);
    }
  });

  it('les modèles du jeu sont ceux qu’une règle fait apparaître', () => {
    const setup: PlaySetup = { ...COINS, rules: [{ when: { kind: 'start' }, actions: [{ kind: 'spawn', what: { kind: 'group', name: 'Pièce' }, at: { kind: 'hero' }, most: 2 }, { kind: 'spawn', what: { kind: 'object', id: 7 }, at: { kind: 'hero' }, most: 2 }] }] };
    expect(sceneModels(YARD, setup).map((o) => o.id)).toEqual([2, 3, 4, 7]);
    expect(sceneModels(YARD, COINS)).toEqual([]);
  });
});

describe('vues de côté et de dessus dans les règles (14p-3)', () => {
  const hero = { kind: 'hero' } as const;
  const it_ = { kind: 'it' } as const;
  const foes = { kind: 'group', name: 'Pièce' } as const;
  const side: PlaySetup = { ...COINS, physics: { gravity: 9810 }, angle: 'side' };

  it('« tomber sur » et « reprendre d’ici » se lisent comme des phrases', () => {
    const stomp: PlayRule = { when: { kind: 'land', target: foes }, actions: [{ kind: 'hide', target: it_ }, { kind: 'jump', target: hero, height: 800 }] };
    expect(ruleSentence(stomp, OBJECTS, side)).toBe('Quand le héros tombe sur un objet du groupe « Pièce » → cacher celui-ci, faire sauter le héros de 0,8 m');
    const flag: PlayRule = { when: { kind: 'touch', a: hero, b: { kind: 'object', id: 5 } }, actions: [{ kind: 'resume', target: hero, at: it_ }] };
    expect(ruleSentence(flag, OBJECTS, side)).toBe('Quand le héros touche « Mur » → faire reprendre le héros à la place de celui-ci, la prochaine fois');
    expect(ruleSentence({ ...flag, actions: [{ kind: 'resume', target: foes, at: hero }] }, OBJECTS, side)).toContain('faire reprendre un objet du groupe « Pièce » à la place du héros');
  });

  it('une règle neuve qui en parle marche tout de suite', () => {
    const when = newWhen('land', OBJECTS, side);
    expect(when).toEqual({ kind: 'land', target: { kind: 'group', name: 'Décor' } });
    expect(itAllowed(when)).toBe(true);
    expect(newAction('resume', OBJECTS, side, when)).toEqual({ kind: 'resume', target: hero, at: it_ });
    const start = newWhen('start', OBJECTS, side);
    for (const actions of [[newAction('resume', OBJECTS, side, when)], [newAction('hide', OBJECTS, side, when)]]) expect(playProblems({ ...side, rules: [{ when, actions }] }, OBJECTS)).toEqual([]);
    expect(playProblems({ ...side, rules: [{ when: start, actions: [newAction('resume', OBJECTS, side, start)] }] }, OBJECTS)).toEqual([]);
    for (const { id } of WHEN_KINDS) expect(playProblems({ ...side, rules: [{ when: newWhen(id, OBJECTS, side), actions: [{ kind: 'restart' }] }] }, OBJECTS), id).toEqual([]);
  });

  it('les directions se disent comme on les voit', () => {
    const labels = (setup: PlaySetup) => seenAs(MOVE_DIRECTIONS, setup).map((d) => d.label);
    expect(labels(COINS)).toEqual(MOVE_DIRECTIONS.map((d) => d.label));
    expect(labels(side)).toEqual(['vers la droite', 'vers la gauche', 'vers nous', 'vers le fond', 'vers le haut', 'vers le bas', 'arrêter']);
    expect(labels({ ...COINS, angle: 'top' })).toEqual(['vers la droite', 'vers la gauche', 'vers le bas de l’écran', 'vers le haut de l’écran', 'en l’air', 'vers le sol', 'arrêter']);
    const lift: PlayRule = { when: { kind: 'start' }, actions: [{ kind: 'patrol', target: { kind: 'object', id: 5 }, by: [3000, 0, 0], speed: 1500 }] };
    expect(ruleSentence(lift, OBJECTS, side)).toContain('faire aller et venir « Mur » vers la droite, sur 3 m');
  });

  it('choisir la vue : de côté, le héros de près ; revenir de biais rend le jeu d’avant', () => {
    const chosen = withAngle(COINS, 'side');
    expect(chosen).toEqual({ ...COINS, angle: 'side', around: DEFAULT_AROUND });
    expect(withAngle(chosen, 'slant')).toEqual(COINS);
    expect(withAngle(chosen, 'top')).toEqual({ ...COINS, angle: 'top' });
    // Une largeur choisie soi-même est gardée d'une vue à l'autre.
    const wide = withAround(chosen, '14000');
    expect(withAngle(wide, 'top')).toEqual({ ...COINS, angle: 'top', around: 14_000 });
    expect(withAngle(withAngle(wide, 'top'), 'slant')).toEqual({ ...COINS, around: 14_000 });
    expect(withAround(wide, '0')).toEqual({ ...COINS, angle: 'side' });
    expect(aroundOptions(wide)).toBe(AROUND_CHOICES);
    expect(aroundOptions({ ...wide, around: 7500 }).at(-1)).toEqual({ id: '7500', label: '7,5 m de large' });
    for (const { id } of AROUND_CHOICES) expect(playProblems(withAround(chosen, id), OBJECTS)).toEqual([]);
  });

  it('l’éditeur regarde l’objet choisi, à la profondeur du héros', () => {
    const scene = [object(1, { position: [1000, 0, 2000] }), object(2, { position: [8000, 3000, -4000], size: [500, 1000, 500] })];
    const play = { ...EMPTY_PLAY, hero: { object: 1, speed: 2000 } };
    expect(editorAim(scene, play, null)).toEqual({ at: [1, 0.25, 2], width: 12.6 });
    expect(editorAim(scene, { ...play, around: 30_000 }, 2)).toEqual({ at: [8, 3.5, 2], width: 40 });
    expect(editorAim(scene, EMPTY_PLAY, 2).at).toEqual([8, 3.5, -4]);
    expect(editorAim([], EMPTY_PLAY, null).at).toEqual([0, 0.5, 0]);
  });

  it('un décor qui déborde de l’image des deux côtés ne se déplace pas par mégarde', () => {
    // Une image de 10 m de large, centrée sur x = 0.
    const camera = { project: (x: number, y: number, z: number) => (z > 50 ? null : { x: x / 5, y: y / 5 }) };
    expect(fillsView(camera, object(1, { size: [12_000, 500, 200] }))).toBe(true);
    expect(fillsView(camera, object(1, { size: [12_000, 500, 200], position: [3000, 0, 0] }))).toBe(false);
    expect(fillsView(camera, object(1, { size: [12_000, 500, 200], yaw: 90 }))).toBe(false);
    expect(fillsView(camera, object(1, { size: [12_000, 500, 200], position: [0, 0, 60_000] }))).toBe(false);
  });
});

describe('les personnages bougent dans les règles (14p-4)', () => {
  it('un geste se lit comme une phrase', () => {
    const rule: PlayRule = {
      when: { kind: 'touch', a: { kind: 'hero' }, b: { kind: 'group', name: 'Pièce' } },
      actions: [
        { kind: 'gesture', target: { kind: 'hero' }, gesture: 'cheer' },
        { kind: 'gesture', target: { kind: 'it' }, gesture: 'fall' },
        { kind: 'gesture', target: { kind: 'group', name: 'Pièce' }, gesture: 'wave' },
        { kind: 'gesture', target: { kind: 'object', id: 5 }, gesture: 'strike' },
      ],
    };
    const name = OBJECTS.find((o) => o.id === 5)!.name;
    expect(ruleSentence(rule, OBJECTS, COINS)).toBe(`Quand le héros touche un objet du groupe « Pièce » → le héros saute de joie, celui-ci tombe, un objet du groupe « Pièce » salue, « ${name} » frappe`);
  });

  it('un geste neuf est pour le héros, et marche tout de suite', () => {
    const touch = COINS.rules[0]!.when;
    const action = newAction('gesture', OBJECTS, COINS, touch);
    expect(action).toEqual({ kind: 'gesture', target: { kind: 'hero' }, gesture: 'cheer' });
    expect(playProblems({ ...COINS, rules: [{ when: touch, actions: [action] }] }, OBJECTS)).toEqual([]);
    expect(newAction('gesture', OBJECTS, EMPTY_PLAY, touch)).toMatchObject({ target: { kind: 'it' } });
    expect(ACTION_KINDS.map((k) => k.id)).toContain('gesture');
  });

  it('dans un jeu neuf ils bougent ; un jeu d’avant garde son choix, et s’écrit comme avant', () => {
    expect(NEW_PLAY).toEqual({ counters: [], rules: [], lively: true, gait: 'smooth' });
    expect(withLife(COINS, false)).toEqual(COINS);
    expect(withLife(withLife(COINS, true), false)).toEqual(COINS);
    expect(withLife(COINS, true)).toEqual({ ...COINS, lively: true });
  });

  it('dans un jeu neuf on marche juste (14q-4) ; un jeu d’avant garde sa marche, et s’écrit comme avant', () => {
    expect(withGait(COINS, 'quick')).toEqual({ ...COINS, gait: 'quick' });
    expect(withGait(withGait(COINS, 'smooth'), undefined)).toEqual(COINS);
    expect(movesLike(EMPTY_PLAY, NEW_PLAY)).toEqual(NEW_PLAY);
    expect(movesLike(NEW_PLAY, COINS)).toEqual(EMPTY_PLAY);
  });
});

describe('exprimer et parler dans les règles (14q-2)', () => {
  const person = (id: number, name: string, asset: string, extra: Partial<EditorObject> = {}) => object(id, { name, kind: 'asset', asset, motion: 'auto', ...extra });
  const TOWN: EditorObject[] = [...OBJECTS, person(6, 'Léa', 'lea'), person(7, 'Robot', 'robot', { group: 'Garde' })];
  const lea = { kind: 'object', id: 6 } as const;
  const start = { kind: 'start' } as const;

  it('se lit comme une phrase', () => {
    const rule: PlayRule = {
      when: { kind: 'touch', a: { kind: 'hero' }, b: lea },
      actions: [
        { kind: 'feel', target: lea, mood: 'joy', ms: 2000 },
        { kind: 'feel', target: { kind: 'it' }, mood: 'wink', ms: 0 },
        { kind: 'feel', target: { kind: 'hero' }, mood: 'calm', ms: 1500 },
        { kind: 'say', text: 'Bonjour !', ms: 2000, who: lea },
        { kind: 'say', text: 'Salut', ms: 0, who: { kind: 'it' }, voice: 'v1' },
      ],
    };
    expect(ruleSentence(rule, TOWN, COINS, [{ key: 'v1', name: 'salut.wav' }])).toBe(
      'Quand le héros touche « Léa » → « Léa » exprime la joie pendant 2 s, celui-ci exprime un clin d’œil, le héros reste calme pendant 1,5 s, « Léa » dit « Bonjour ! » (2 s), celui-ci dit « Salut », avec la voix « salut.wav »',
    );
  });

  it('une émotion neuve est pour le premier personnage, et marche tout de suite', () => {
    const action = newAction('feel', TOWN, COINS, start);
    expect(action).toEqual({ kind: 'feel', target: lea, mood: 'joy', ms: 2000 });
    expect(playProblems({ ...COINS, rules: [{ when: start, actions: [action] }] }, TOWN)).toEqual([]);
    expect(newAction('feel', TOWN, COINS, COINS.rules[0]!.when)).toMatchObject({ target: { kind: 'it' } });
    expect(newAction('feel', OBJECTS, COINS, start)).toMatchObject({ target: { kind: 'hero' } });
    expect(FEELINGS.map((f) => f.id)).toEqual([...PLAY_MOODS.map((m) => m.id), 'calm']);
  });

  it('prévient quand personne n’a de visage, jamais dans le doute', () => {
    const faces = new Map([['lea', true], ['robot', false]]);
    const no = (target: PlayTarget, when: PlayWhen = start, objects = TOWN, known: typeof faces = faces) => faceless(target, when, objects, COINS, known);
    expect([no(lea), no({ kind: 'object', id: 7 }), no({ kind: 'group', name: 'Garde' }), no({ kind: 'hero' })]).toEqual([false, true, true, true]);
    expect(no({ kind: 'it' }, { kind: 'tap', target: { kind: 'group', name: 'Garde' } })).toBe(true);
    // Un groupe où l'un d'eux en a un, un modèle pas encore chargé, un objet supprimé : rien à dire ici.
    const mixed = TOWN.map((o) => (o.id === 6 ? { ...o, group: 'Garde' } : o));
    expect([no({ kind: 'group', name: 'Garde' }, start, mixed), no({ kind: 'object', id: 7 }, start, TOWN, new Map()), no({ kind: 'object', id: 42 })]).toEqual([false, false, false]);
    // Immobile, son visage l'est aussi.
    const { motion: _motion, ...still } = TOWN[5]!;
    expect(no(lea, start, [...TOWN.slice(0, 5), still])).toBe(true);
  });
});
