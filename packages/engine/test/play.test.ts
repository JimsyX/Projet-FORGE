import { describe, expect, it } from 'vitest';
import { checkPlay, countCopies, counterText, countWalkers, GRAVITIES, hasPlay, gamepadHelp, isModel, playerHelp, playProblems, keysDirection, padDirection, PAD_DEAD_ZONE, PlayError, playGestures, PLAY_GESTURES, PLAY_LIMITS, PLAY_MOODS, playSoundKeys, playSummary, soundKeyOk, toPlayError, usesButton, usesFaces, usesGait, usesLife, usesLuck, shownAround, upIsAction, usesPhysicsOrSound, usesSteering, type EditorObject, type PlayAction, type PlayRule, type PlaySetup } from '../src/index.ts';
import { APPEAR_OBJECTS, APPEAR_PLAY } from './appear.ts';
import { FACE_OBJECTS, FACE_PLAY } from './faces.ts';
import { GAIT_OBJECTS, GAIT_PLAY } from './gait.ts';
import { LIVELY_OBJECTS, LIVELY_PLAY } from './lively.ts';
import { SIDE_OBJECTS, SIDE_PLAY } from './side.ts';
import { COIN_OBJECTS, COIN_PLAY, SOUND_PLAY } from './coins.ts';
import { PHYSICS_OBJECTS, PHYSICS_PLAY } from './physics.ts';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe('règles du jeu (14i)', () => {
  it('le jeu de référence est accepté tel quel', () => {
    expect(checkPlay(clone(COIN_PLAY), COIN_OBJECTS)).toEqual(COIN_PLAY);
    expect(hasPlay(COIN_PLAY)).toBe(true);
    expect(hasPlay({ counters: [], rules: [] })).toBe(false);
    expect(hasPlay(undefined)).toBe(false);
    expect(usesButton(COIN_PLAY)).toBe(false);
  });

  it('chaque valeur est vérifiée comme dans le moteur, avec la règle en cause', () => {
    const check = (edit: (p: any) => void) => {
      const p = clone(COIN_PLAY) as any;
      edit(p);
      try {
        checkPlay(p, COIN_OBJECTS);
        return 'accepté';
      } catch (e) {
        expect(e).toBeInstanceOf(PlayError);
        const err = e as PlayError;
        return err.rule === undefined ? err.code : `${err.code} @${err.rule}`;
      }
    };
    expect(check(() => {})).toBe('accepté');
    expect(check((p) => (p.rules[1].actions = []))).toBe('no-action @1');
    expect(check((p) => (p.rules[1].actions = Array(9).fill({ kind: 'restart' })))).toBe('too-many-actions @1');
    expect(check((p) => (p.rules[0].when = { kind: 'every', ms: 99 }))).toBe('invalid-timer @0');
    expect(check((p) => (p.rules[0].when = { kind: 'after', ms: 1.5 }))).toBe('invalid-timer @0');
    expect(check((p) => (p.rules[0].when.b = { kind: 'group', name: 'Clé' }))).toBe('unknown-group @0');
    expect(check((p) => (p.rules[0].when.b = { kind: 'group', name: ' Pièce' }))).toBe('invalid-group @0');
    expect(check((p) => (p.rules[0].when.b = { kind: 'object', id: 99 }))).toBe('unknown-object @0');
    expect(check((p) => (p.rules[0].when.b = { kind: 'it' }))).toBe('it-outside-trigger @0');
    expect(check((p) => (p.rules[1].actions = [{ kind: 'hide', target: { kind: 'it' } }]))).toBe('it-outside-trigger @1');
    expect(check((p) => delete p.hero)).toBe('no-hero @0');
    expect(check((p) => (p.rules[1].when.counter = 2))).toBe('unknown-counter @1');
    expect(check((p) => (p.rules[1].when.value = PLAY_LIMITS.maxCount + 1))).toBe('invalid-value @1');
    expect(check((p) => (p.rules[1].actions = [{ kind: 'move', target: { kind: 'hero' }, velocity: [0, 50_001, 0] }]))).toBe('invalid-velocity @1');
    expect(check((p) => (p.rules[1].actions = [{ kind: 'spin', target: { kind: 'hero' }, speed: 3601 }]))).toBe('invalid-spin @1');
    expect(check((p) => (p.rules[1].actions = [{ kind: 'say', text: 'a\nb', ms: 0 }]))).toBe('invalid-text @1');
    expect(check((p) => (p.rules[1].actions = [{ kind: 'say', text: 'ok', ms: 50 }]))).toBe('invalid-timer @1');
    expect(check((p) => (p.rules[1].actions = [{ kind: 'end', win: false, text: 'é'.repeat(121) }]))).toBe('invalid-text @1');
    expect(check((p) => (p.hero.speed = 99))).toBe('invalid-hero');
    expect(check((p) => (p.hero.object = 42))).toBe('invalid-hero');
    expect(check((p) => p.counters.push(p.counters[0]))).toBe('duplicate-counter');
    expect(check((p) => (p.counters[0].id = 17))).toBe('invalid-counter');
    expect(check((p) => (p.counters[0].name = 'a'.repeat(31)))).toBe('invalid-counter');
    expect(check((p) => (p.counters = Array.from({ length: 17 }, (_, i) => ({ id: i + 1, name: 'c', start: 0, shown: false }))))).toBe('too-many-counters');
    expect(check((p) => (p.rules = Array(PLAY_LIMITS.maxRules + 1).fill(p.rules[0])))).toBe('too-many-rules');
    // Rien de caché : un champ inconnu, une action inconnue, un code… refusés.
    expect(check((p) => (p.script = 'alert(1)'))).toBe('invalid-rules');
    expect(check((p) => (p.rules[0].actions[0].code = 'x'))).toBe('invalid-rules');
    expect(check((p) => (p.rules[0].actions[0] = { kind: 'eval', target: { kind: 'hero' } }))).toBe('invalid-rules');
    expect(check((p) => (p.rules[0].when = { kind: 'jamais' }))).toBe('invalid-rules');
    expect(check((p) => (p.rules[1].actions = [{ kind: 'color', target: { kind: 'hero' }, color: 'red' }]))).toBe('invalid-rules');
    const err = (() => {
      try {
        checkPlay({ ...clone(COIN_PLAY), rules: [{ ...COIN_PLAY.rules[0]!, actions: [] }] }, COIN_OBJECTS);
      } catch (e) {
        return e as PlayError;
      }
    })();
    expect(err?.message).toBe('Règle 1 : Cette règle ne fait rien : ajoutez-lui une action.');
  });

  it('un brouillon garde une règle qui vise un objet supprimé ; ses problèmes sont dits règle par règle', () => {
    // Le héros (0) et la pièce 2 ont été supprimés de la scène, le groupe « Pièce » n'a plus que la 1 et la 3.
    const objects = COIN_OBJECTS.filter((o) => o.id !== 0 && o.id !== 2);
    const draft = clone(COIN_PLAY);
    draft.rules.push({ when: { kind: 'tap', target: { kind: 'object', id: 2 } }, actions: [{ kind: 'say', text: 'Ici', ms: 0 }] });
    draft.rules.push({ when: { kind: 'start' }, actions: [{ kind: 'hide', target: { kind: 'it' } }] });
    draft.rules.push({ when: { kind: 'counter', counter: 5, cmp: 'equal', value: 1 }, actions: [{ kind: 'restart' }] });
    expect(() => checkPlay(clone(draft), objects)).toThrow(PlayError);
    expect(checkPlay(clone(draft), objects, { strict: false })).toEqual(draft);
    // La forme et les valeurs restent vérifiées, même en brouillon.
    expect(() => checkPlay({ ...clone(draft), script: 'x' }, objects, { strict: false })).toThrow(/illisibles/);
    expect(() => checkPlay({ ...clone(draft), rules: [{ when: { kind: 'every', ms: 5 }, actions: [{ kind: 'restart' }] }] }, objects, { strict: false })).toThrow(/durée/);

    const problems = playProblems(draft, objects);
    expect(problems.map((p) => [p.code, p.rule])).toEqual([
      ['invalid-hero', undefined],
      ['no-hero', 0],
      ['unknown-object', 2],
      ['it-outside-trigger', 3],
      ['unknown-counter', 4],
    ]);
    expect(problems[2]!.message).toBe('Règle 3 : Cet objet n’est plus dans la scène.');
    // Le jeu de référence complet n'a aucun problème.
    expect(playProblems(COIN_PLAY, COIN_OBJECTS)).toEqual([]);
    // Un compteur faux : les règles qui l'utilisent ne peuvent pas être vérifiées, seul lui est dit.
    expect(playProblems({ ...clone(COIN_PLAY), counters: [{ id: 1, name: '', start: 0, shown: true }] }, COIN_OBJECTS).map((p) => p.code)).toEqual(['invalid-counter']);
  });

  it('dit comment jouer selon ce que le jeu utilise', () => {
    expect(playerHelp()).toBe('Glisse pour tourner autour, pince (ou la molette) pour t’approcher. Une manette marche aussi.');
    expect(playerHelp(COIN_PLAY)).toBe('Flèches ou ZQSD (ou la croix à l’écran) pour te déplacer. Échap ou ⏸ : pause. Une manette marche aussi.');
    const all = { ...clone(COIN_PLAY), rules: [...COIN_PLAY.rules, { when: { kind: 'button' }, actions: [{ kind: 'restart' }] }, { when: { kind: 'tap', target: { kind: 'hero' } }, actions: [{ kind: 'restart' }] }] } as typeof COIN_PLAY;
    expect(playerHelp(all)).toBe('Flèches ou ZQSD (ou la croix à l’écran) pour te déplacer ; espace (ou le bouton A) pour l’action ; touche un objet pour agir sur lui. Échap ou ⏸ : pause. Une manette marche aussi.');
    const { hero: _h, ...noHero } = all;
    expect(playerHelp(noHero)).toMatch(/^Glisse pour tourner autour.* ; espace/);
  });

  it('14n-3 · dit comment jouer à la manette, selon ce que le jeu utilise', () => {
    expect(gamepadHelp()).toBe('À la manette : stick ou croix pour tourner autour ; gâchettes pour t’approcher ; Start pour la pause.');
    expect(gamepadHelp(COIN_PLAY)).toBe('À la manette : stick ou croix pour te déplacer ; gâchettes pour t’approcher ; Start pour la pause.');
    const tap = { when: { kind: 'tap', target: { kind: 'hero' } }, actions: [{ kind: 'restart' }] } as const;
    const button = { when: { kind: 'button' }, actions: [{ kind: 'restart' }] } as const;
    const help = (...rules: unknown[]) => gamepadHelp({ ...clone(COIN_PLAY), rules } as typeof COIN_PLAY);
    expect(help(tap)).toContain('stick droit pour viser, A pour toucher');
    expect(help(tap, button)).toContain('A pour l’action ; stick droit pour viser, X pour toucher');
  });

  it('résume une partie en une ligne (journal Android)', () => {
    expect(playSummary({ counters: [{ id: 1, name: 'Score', value: 3, shown: true }], ended: { win: true, text: 'Gagné !' } })).toBe('partie : Score=3 · fin : gagné (Gagné !)');
    expect(playSummary({ counters: [], ended: null })).toBe('partie : sans compteur');
    // Avec la physique, l'empreinte de la partie finie (seulement finie).
    expect(playSummary({ counters: [], ended: { win: true, text: 'Fin' }, physics: true, fingerprint: '2f5fa2b347966eaf' })).toBe('partie : sans compteur · fin : gagné (Fin) · empreinte 2f5fa2b347966eaf');
    expect(playSummary({ counters: [], ended: null, physics: true, fingerprint: '00' })).toBe('partie : sans compteur');
    expect(playSummary({ counters: [], ended: { win: true, text: 'Fin' }, physics: false, fingerprint: '00' })).toBe('partie : sans compteur · fin : gagné (Fin)');
  });

  it('une erreur du moteur garde son code et la règle en cause', () => {
    const e = toPlayError(new Error('unknown-group: Règle 3 : Aucun objet de la scène n’est dans ce groupe.'));
    expect(e).toMatchObject({ code: 'unknown-group', rule: 2 });
    expect(e.message).toBe('Règle 3 : Aucun objet de la scène n’est dans ce groupe.');
    expect(toPlayError(new Error('invalid-hero: Le héros doit…'))).toMatchObject({ code: 'invalid-hero', rule: undefined });
    expect(toPlayError('n’importe quoi').code).toBe('invalid-rules');
  });

  it('le clavier : flèches ou ZQSD, sans aller deux fois plus vite', () => {
    expect(keysDirection([])).toEqual({ dx: 0, dy: 0 });
    expect(keysDirection(['ArrowRight'])).toEqual({ dx: 1, dy: 0 });
    // Z et Q d'un clavier AZERTY sont les touches KeyW et KeyA.
    expect(keysDirection(['KeyW', 'KeyA'])).toEqual({ dx: -1, dy: 1 });
    expect(keysDirection(['ArrowLeft', 'KeyA'])).toEqual({ dx: -1, dy: 0 });
    expect(keysDirection(['ArrowLeft', 'ArrowRight'])).toEqual({ dx: 0, dy: 0 });
    expect(keysDirection(['KeyS', 'Escape'])).toEqual({ dx: 0, dy: -1 });
  });

  it('la croix à l’écran : huit directions et un centre mort', () => {
    const r = 60;
    expect(padDirection(0, 0, r)).toEqual({ dx: 0, dy: 0 });
    expect(padDirection(r * PAD_DEAD_ZONE * 0.9, 0, r)).toEqual({ dx: 0, dy: 0 });
    expect(padDirection(50, 0, r)).toEqual({ dx: 1, dy: 0 });
    expect(padDirection(0, -50, r)).toEqual({ dx: 0, dy: 1 });
    expect(padDirection(-40, 40, r)).toEqual({ dx: -1, dy: -1 });
    expect(padDirection(-50, 1, r)).toEqual({ dx: -1, dy: 0 });
    expect(padDirection(-50, -1, r)).toEqual({ dx: -1, dy: 0 });
    expect(padDirection(Number.NaN, 0, r)).toEqual({ dx: 0, dy: 0 });
    expect(counterText({ name: 'Score', value: 1200 })).toMatch(/^Score : 1\s?200$/);
  });

  it('pendant une partie, un toucher touche l’objet ; glisser tourne la caméra', () => {
    const taps: { x: number; y: number }[] = [];
    const orbits: number[][] = [];
    const g = playGestures({ orbit: (dx, dy) => void orbits.push([dx, dy]), zoom: () => undefined }, { tap: (p) => (taps.push(p), 3) });
    expect(g.pick({ x: 0.25, y: -0.5 })).toBeNull();
    g.select(null);
    expect(taps).toEqual([{ x: 0.25, y: -0.5 }]);
    g.select(null);
    expect(taps).toHaveLength(1);
    g.orbit(4, 2);
    expect(orbits).toEqual([[4, 2]]);
    expect(g.begin(1, 'move', { x: 0, y: 0 })).toBe(false);
  });
});

describe('physique (14j)', () => {
  const check = (edit: (p: any) => void, objects = PHYSICS_OBJECTS, strict = true) => {
    const p = clone(PHYSICS_PLAY) as any;
    edit(p);
    try {
      checkPlay(p, objects, { strict });
      return 'accepté';
    } catch (e) {
      expect(e).toBeInstanceOf(PlayError);
      const err = e as PlayError;
      return err.rule === undefined ? err.code : `${err.code} @${err.rule}`;
    }
  };
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ ...PHYSICS_OBJECTS[1]!, id: 1000 + i }));

  it('la scène de référence est acceptée telle quelle ; la physique seule suffit pour jouer', () => {
    expect(checkPlay(clone(PHYSICS_PLAY), PHYSICS_OBJECTS)).toEqual(PHYSICS_PLAY);
    expect(hasPlay({ physics: { gravity: 0 }, counters: [], rules: [] })).toBe(true);
    expect(GRAVITIES.map((g) => g.gravity)).toEqual([9810, 18_000, 1620, 0]);
  });

  it('la gravité, les sauts et le nombre d’objets mobiles sont vérifiés comme dans le moteur', () => {
    expect(check((p) => (p.physics.gravity = -1))).toBe('invalid-gravity');
    expect(check((p) => (p.physics.gravity = PLAY_LIMITS.maxGravity + 1))).toBe('invalid-gravity');
    expect(check((p) => (p.physics.gravity = 9.81))).toBe('invalid-gravity');
    expect(check((p) => (p.physics.gravity = PLAY_LIMITS.maxGravity))).toBe('accepté');
    expect(check((p) => (p.physics.air = 1))).toBe('invalid-rules');
    expect(check((p) => (p.physics = 9810))).toBe('invalid-rules');
    expect(check((p) => (p.rules[0].actions[0].height = PLAY_LIMITS.minJumpMm - 1))).toBe('invalid-jump @0');
    expect(check((p) => (p.rules[0].actions[0].height = PLAY_LIMITS.maxJumpMm + 1))).toBe('invalid-jump @0');
    expect(check((p) => (p.rules[0].actions[0].height = PLAY_LIMITS.maxJumpMm))).toBe('accepté');
    expect(check((p) => (p.rules[0].actions[0].target = { kind: 'object', id: 99 }))).toBe('unknown-object @0');
    expect(check((p) => delete p.physics)).toBe('no-gravity @0');
    expect(check((p) => (p.physics.gravity = 0))).toBe('no-gravity @0');
    expect(check(() => {}, [...PHYSICS_OBJECTS, ...many(PLAY_LIMITS.maxMobile - 5)])).toBe('accepté');
    expect(check(() => {}, [...PHYSICS_OBJECTS, ...many(PLAY_LIMITS.maxMobile - 4)])).toBe('too-many-mobile');
    // Sans physique, un objet mobile est un objet comme un autre.
    expect(check((p) => ((p.rules = []), delete p.physics), [...PHYSICS_OBJECTS, ...many(PLAY_LIMITS.maxMobile + 1)])).toBe('accepté');
  });

  it('un brouillon garde un saut sans gravité et trop d’objets mobiles, et le dit', () => {
    const draft = clone(PHYSICS_PLAY);
    delete draft.physics;
    expect(check((p) => delete p.physics, PHYSICS_OBJECTS, false)).toBe('accepté');
    expect(playProblems(draft, PHYSICS_OBJECTS).map((p) => [p.code, p.rule])).toEqual([['no-gravity', 0]]);
    const crowded = [...PHYSICS_OBJECTS, ...many(PLAY_LIMITS.maxMobile)];
    expect(check(() => {}, crowded, false)).toBe('accepté');
    // Trop d'objets mobiles : dit une fois, en tête ; les règles sont quand même vérifiées.
    const tooMany = clone(PHYSICS_PLAY);
    tooMany.rules[1]!.actions = [{ kind: 'jump', target: { kind: 'hero' }, height: 5 }];
    expect(playProblems(tooMany, crowded).map((p) => [p.code, p.rule])).toEqual([
      ['too-many-mobile', undefined],
      ['invalid-jump', 1],
    ]);
    // Un héros supprimé et trop d'objets mobiles : les deux sont dits.
    const noHero = crowded.filter((o) => o.id !== 1);
    expect(playProblems(clone(PHYSICS_PLAY), noHero).map((p) => p.code)).toEqual(['invalid-hero', 'too-many-mobile', 'no-hero', 'no-hero', 'no-hero', 'no-hero']);
    expect(playProblems(PHYSICS_PLAY, PHYSICS_OBJECTS)).toEqual([]);
  });

  it('une erreur de physique du moteur garde son code', () => {
    expect(toPlayError(new Error('no-gravity: Règle 2 : « Sauter » demande la gravité : allume la physique du jeu, avec une gravité.'))).toMatchObject({ code: 'no-gravity', rule: 1 });
    expect(toPlayError(new Error('too-many-mobile: Un jeu a au plus 300 objets mobiles.')).message).toBe('Un jeu a au plus 300 objets mobiles, copies comprises.');
  });
});

describe('se conduire tout seul (14p)', () => {
  const GUARD: EditorObject = { ...COIN_OBJECTS[1]!, id: 50, name: 'Gardien', group: 'Gardien' };
  const objects = [...COIN_OBJECTS, GUARD];
  const HERO = COIN_PLAY.hero!;
  const CHASE: PlayAction = { kind: 'chase', target: { kind: 'group', name: 'Gardien' }, goal: { kind: 'hero' }, speed: 1500, range: 6000, turn: true };
  const FLEE: PlayAction = { kind: 'flee', target: { kind: 'object', id: 50 }, goal: { kind: 'object', id: COIN_OBJECTS[1]!.id }, speed: 100 };
  const PATROL: PlayAction = { kind: 'patrol', target: { kind: 'object', id: 50 }, by: [3000, 0, -200], speed: 20_000, turn: true };
  const play = (...actions: unknown[]): PlaySetup => ({ ...COIN_PLAY, rules: [{ when: { kind: 'start' }, actions: actions as PlayAction[] }] });
  const check = (setup: unknown, strict = true) => {
    try {
      checkPlay(clone(setup), objects, { strict });
      return 'accepté';
    } catch (e) {
      expect(e).toBeInstanceOf(PlayError);
      return (e as PlayError).code;
    }
  };

  it('poursuivre, fuir et aller et venir se relisent tels quels ; « toujours » et « ne se tourne pas » ne s’écrivent pas', () => {
    const setup = { ...play(CHASE, FLEE, PATROL), hero: { ...HERO, turn: true } };
    expect(checkPlay(clone(setup), objects)).toEqual(setup);
    expect(usesSteering(setup)).toBe(true);
    expect(checkPlay({ ...play({ ...CHASE, range: 0, turn: false }), hero: { ...HERO, turn: false } }, objects)).toEqual(play({ kind: 'chase', target: CHASE.target, goal: { kind: 'hero' }, speed: 1500 }));
    // Un héros qui se tourne suffit pour changer de version ; un jeu d'avant ne change pas.
    expect(usesSteering({ ...COIN_PLAY, hero: { ...HERO, turn: true } })).toBe(true);
    expect(usesSteering(COIN_PLAY)).toBe(false);
    expect(usesSteering(undefined)).toBe(false);
  });

  it('chaque valeur est vérifiée comme dans le moteur', () => {
    const one = (action: PlayAction, change: Record<string, unknown>) => check(play({ ...action, ...change }));
    for (const speed of [99, 20_001, 1500.5, '1500', undefined]) expect(one(CHASE, { speed })).toBe('invalid-pace');
    for (const range of [99, 1_000_001, 1.5, '6000', null]) expect(one(CHASE, { range })).toBe('invalid-range');
    expect(one(CHASE, { range: 1_000_000 })).toBe('accepté');
    for (const by of [[0, 0, 0], [500_001, 0, 0], [1, 2], [1.5, 0, 0], 'loin', undefined]) expect(one(PATROL, { by })).toBe('invalid-path');
    expect(one(PATROL, { by: [0, -500_000, 0] })).toBe('accepté');
    expect(one(CHASE, { goal: { kind: 'group', name: 'Gardien' } })).toBe('invalid-goal');
    expect(one(CHASE, { goal: { kind: 'object', id: 99 } })).toBe('unknown-object');
    expect(one(CHASE, { goal: { kind: 'it' } })).toBe('it-outside-trigger');
    expect(one(CHASE, { goal: undefined })).toBe('invalid-rules');
    expect(one(CHASE, { turn: 1 })).toBe('invalid-rules');
    expect(one(CHASE, { via: 'autour' })).toBe('invalid-rules');
    expect(one(PATROL, { goal: { kind: 'hero' } })).toBe('invalid-rules');
    expect(check({ ...COIN_PLAY, hero: { ...HERO, turn: 'oui' } })).toBe('invalid-rules');
    // Le joueur dirige le héros : une règle ne peut pas le conduire à sa place.
    for (const target of [{ kind: 'hero' }, { kind: 'object', id: HERO.object }]) for (const action of [CHASE, FLEE, PATROL]) expect(one(action, { target })).toBe('hero-steered');
  });

  it('un brouillon garde une règle à reprendre, et le dit une seule fois', () => {
    const draft = play({ ...CHASE, target: { kind: 'hero' } });
    expect(check(draft, false)).toBe('accepté');
    expect(playProblems(draft, objects).map((p) => [p.code, p.rule])).toEqual([['hero-steered', 0]]);
    expect(playProblems(play(CHASE, FLEE, PATROL), objects)).toEqual([]);
  });

  it('avec la physique, au plus 60 objets fixes marchent d’eux-mêmes ; les autres corps ne comptent pas', () => {
    const crowd = (n: number, extra: Partial<EditorObject> = {}) => [...COIN_OBJECTS, ...Array.from({ length: n }, (_, i) => ({ ...GUARD, id: 1000 + i, ...extra }))];
    const setup: PlaySetup = { ...play(CHASE), physics: { gravity: 9810 } };
    expect(countWalkers(setup, crowd(60))).toBe(60);
    expect(checkPlay(setup, crowd(60))).toEqual(setup);
    expect(() => checkPlay(setup, crowd(61))).toThrow(/au plus 60/);
    // Dans l'éditeur : dit une fois, pour tout le jeu.
    expect(playProblems({ ...setup, rules: [...setup.rules, ...setup.rules] }, crowd(61)).map((p) => [p.code, p.rule])).toEqual([['too-many-walkers', undefined]]);
    expect(checkPlay(setup, crowd(61), { strict: false })).toEqual(setup);
    expect(countWalkers(setup, crowd(61, { body: 'ghost' }))).toBe(0);
    expect(countWalkers(play(CHASE), crowd(61))).toBe(0);
    // Un aller-retour glisse sur des rails : il ne marche pas. « Celui-ci » compte les objets qu'il peut désigner.
    expect(countWalkers({ ...play({ ...PATROL, target: CHASE.target }), physics: { gravity: 9810 } }, crowd(61))).toBe(0);
    const touch: PlaySetup = { ...setup, rules: [{ when: { kind: 'touch', a: { kind: 'hero' }, b: { kind: 'group', name: 'Gardien' } }, actions: [{ ...CHASE, target: { kind: 'it' } }] }] };
    expect(countWalkers(touch, crowd(7))).toBe(7);
  });
});

describe('apparitions et hasard (14p-2)', () => {
  const setup = APPEAR_PLAY;
  const spawn = setup.rules[1]!.actions[0] as Extract<PlayAction, { kind: 'spawn' }>;
  const with1 = (rule: Partial<PlayRule>): PlaySetup => ({ ...setup, rules: [{ when: { kind: 'every', ms: 1000 }, actions: [spawn], ...rule }] });
  const check = (value: unknown, objects = APPEAR_OBJECTS, strict = true) => {
    try {
      checkPlay(clone(value), objects, { strict });
      return 'accepté';
    } catch (e) {
      expect(e).toBeInstanceOf(PlayError);
      return (e as PlayError).code;
    }
  };

  it('tout se relit tel quel ; « à sa place », « les ordres du modèle » et « toujours » ne s’écrivent pas', () => {
    expect(checkPlay(clone(setup), APPEAR_OBJECTS)).toEqual(setup);
    const plain = with1({ actions: [{ kind: 'spawn', what: spawn.what, at: spawn.at, most: 3 }] });
    expect(checkPlay({ ...with1({ actions: [{ ...spawn, spread: false, velocity: [0, 0, 0], most: 3 }] }), rules: [{ ...with1({}).rules[0], if: [], actions: [{ ...spawn, spread: false, velocity: [0, 0, 0], most: 3 }] }] }, APPEAR_OBJECTS)).toEqual(plain);
    expect(usesLuck(setup)).toBe(true);
    expect(usesLuck(COIN_PLAY)).toBe(false);
    expect(usesLuck(undefined)).toBe(false);
  });

  it('chaque valeur est vérifiée comme dans le moteur', () => {
    const action = (change: Record<string, unknown>) => check(with1({ actions: [{ ...spawn, ...change } as PlayAction] }));
    for (const what of [{ kind: 'hero' }, { kind: 'it' }, { kind: 'object', id: 1 }]) expect(action({ what })).toBe('invalid-spawn');
    expect(action({ what: { kind: 'object', id: 99 } })).toBe('unknown-object');
    expect(action({ what: { kind: 'group', name: 'Rien' } })).toBe('unknown-group');
    expect(action({ at: { kind: 'it' } })).toBe('it-outside-trigger');
    expect(action({ at: { kind: 'hero' } })).toBe('accepté');
    expect(action({ velocity: [0, 50_001, 0] })).toBe('invalid-velocity');
    for (const most of [0, 51, 1.5, '3', undefined]) expect(action({ most })).toBe('invalid-most');
    expect(action({ spread: 1 })).toBe('invalid-rules');
    expect(action({ where: 'là' })).toBe('invalid-rules');
    // Le héros est dans le groupe : il ne peut pas servir de modèle.
    expect(check(setup, APPEAR_OBJECTS.map((o) => (o.id === 1 ? { ...o, group: 'Tombe' } : o)))).toBe('invalid-spawn');

    const when = (w: Record<string, unknown>) => check(with1({ when: { kind: 'every', ms: 1000, ...w } as PlayRule['when'] }));
    for (const to of [1000, 500]) expect(when({ to })).toBe('invalid-rhythm');
    for (const to of [3_600_001, 99, '2000', null]) expect(when({ to })).toBe('invalid-timer');
    expect(when({ to: 1001 })).toBe('accepté');
    expect(when({ kind: 'after', to: 2000 })).toBe('invalid-rules');

    const only = (...c: unknown[]) => check(with1({ if: c as PlayRule['if'] }));
    const chance = (of: unknown) => ({ kind: 'chance', of });
    for (const of of [1, 1001, 2.5, undefined]) expect(only(chance(of))).toBe('invalid-chance');
    expect(only(chance(2), chance(1000), chance(3))).toBe('accepté');
    expect(only(chance(2), chance(2), chance(2), chance(2))).toBe('too-many-conditions');
    const counter = { kind: 'counter', counter: 1, cmp: 'equal', value: 0 };
    expect(only({ ...counter, counter: 9 })).toBe('unknown-counter');
    expect(only({ ...counter, value: 1_000_000_001 })).toBe('invalid-value');
    for (const bad of [{ ...counter, cmp: 'plus' }, { ...counter, of: 2 }, { kind: 'humeur' }, 3]) expect(only(bad)).toBe('invalid-rules');
    expect(check({ ...setup, rules: [{ ...setup.rules[0], if: 'oui' }] })).toBe('invalid-rules');
    for (const seed of [-1, 1.5, 4_294_967_296, '7']) expect(check({ ...setup, seed })).toBe('invalid-rules');
    expect(check({ ...setup, seed: 4_294_967_295 })).toBe('accepté');
    // La caméra : fixe sur toute la scène, ou (absente) sur le héros.
    for (const view of ['hero', '', true, null]) expect(check({ ...setup, view })).toBe('invalid-rules');
    expect(check({ ...setup, view: 'scene' })).toBe('accepté');
  });

  it('un modèle compte pour ses copies : la réserve, les objets mobiles, ceux qui marchent', () => {
    const [, apple, , , , , ball, wolf] = APPEAR_OBJECTS;
    expect([apple!, ball!, wolf!, APPEAR_OBJECTS[0]!].map((o) => countCopies(setup, o))).toEqual([12, 8, 4, 0]);
    expect(isModel(setup, ball!)).toBe(true);
    expect(isModel(undefined, ball!)).toBe(false);
    expect(countWalkers(setup, APPEAR_OBJECTS)).toBe(4);

    const many = (n: number, extra: Partial<EditorObject>) => [...APPEAR_OBJECTS, ...Array.from({ length: n }, (_, i) => ({ ...apple!, id: 100 + i, group: 'Foule', body: undefined, ...extra }))];
    const crowd = (most: number, ...more: PlayAction[]) => ({ ...with1({ actions: [{ ...spawn, what: { kind: 'group', name: 'Foule' }, most }, ...more] }) });
    const chase: PlayAction = { kind: 'chase', target: { kind: 'group', name: 'Foule' }, goal: { kind: 'hero' }, speed: 1000 };
    for (const [value, objects, expected] of [
      [crowd(43), many(7, {}), 'too-many-copies'],
      [crowd(42), many(7, {}), 'accepté'],
      [crowd(9, chase), many(7, {}), 'too-many-walkers'],
      [crowd(8, chase), many(7, {}), 'accepté'],
      [crowd(50), [...many(6, { body: 'mobile' }), { ...ball!, id: 900 }], 'too-many-mobile'],
    ] as const) {
      expect(check(value, [...objects])).toBe(expected);
      // Dans l'éditeur : dit une seule fois, pour tout le jeu, et le brouillon se garde.
      const twice = { ...value, rules: [...value.rules, ...value.rules] };
      expect(playProblems(twice, objects).map((p) => [p.code, p.rule])).toEqual(expected === 'accepté' ? [] : [[expected, undefined]]);
      expect(check(value, [...objects], false)).toBe('accepté');
    }
  });

  it('un brouillon garde une apparition à reprendre, et dit laquelle', () => {
    const draft = with1({ actions: [{ ...spawn, what: { kind: 'object', id: 1 } }] });
    expect(check(draft, APPEAR_OBJECTS, false)).toBe('accepté');
    expect(playProblems(draft, APPEAR_OBJECTS).map((p) => [p.code, p.rule])).toEqual([['invalid-spawn', 0]]);
    expect(playProblems(setup, APPEAR_OBJECTS)).toEqual([]);
  });
});

describe('sons (14j)', () => {
  const check = (edit: (p: any) => void, strict = true) => {
    const p = clone(SOUND_PLAY) as any;
    edit(p);
    try {
      checkPlay(p, COIN_OBJECTS, { strict });
      return 'accepté';
    } catch (e) {
      expect(e).toBeInstanceOf(PlayError);
      const err = e as PlayError;
      return err.rule === undefined ? err.code : `${err.code} @${err.rule}`;
    }
  };

  it('le jeu des pièces avec des sons est accepté tel quel, et dit quels sons il joue', () => {
    expect(checkPlay(clone(SOUND_PLAY), COIN_OBJECTS)).toEqual(SOUND_PLAY);
    expect(playSoundKeys(SOUND_PLAY)).toEqual(['air-0a1b', 'ding', 'fanfare']);
    expect(playSoundKeys(COIN_PLAY)).toEqual([]);
    expect(playSoundKeys(undefined)).toEqual([]);
    expect(usesPhysicsOrSound(SOUND_PLAY)).toBe(true);
    expect(usesPhysicsOrSound(COIN_PLAY)).toBe(false);
  });

  it('une clé de son fausse est refusée, comme dans le moteur ; la cible est vérifiée d’abord', () => {
    for (const key of ['', 'Ding', 'son ding', 'a'.repeat(65), 'ding.wav', 3]) {
      expect(soundKeyOk(key)).toBe(false);
      expect(check((p) => (p.rules[0].actions[2].sound = key))).toBe('invalid-sound @0');
      expect(check((p) => (p.rules[2].actions[0].sound = key))).toBe('invalid-sound @2');
    }
    expect(soundKeyOk('a'.repeat(64))).toBe(true);
    expect(check((p) => delete p.rules[0].actions[2].sound)).toBe('invalid-sound @0');
    expect(check((p) => delete p.rules[0].actions[2].target)).toBe('accepté');
    expect(check((p) => (p.rules[0].actions[2].volume = 1))).toBe('invalid-rules');
    expect(check((p) => (p.rules[2].actions[0].loop = true))).toBe('invalid-rules');
    // La cible d'abord : « celui-ci » hors d'une règle « … touche … », même avec une clé fausse.
    expect(check((p) => (p.rules[2].actions = [{ kind: 'sound', sound: 'Faux', target: { kind: 'it' } }]))).toBe('it-outside-trigger @2');
    expect(check((p) => (p.rules[2].actions = [{ kind: 'sound', sound: 'ding', target: { kind: 'object', id: 99 } }]))).toBe('unknown-object @2');
  });

  it('un brouillon garde un son pas encore choisi, et le dit dans sa règle ; jamais une clé fausse', () => {
    const draft = clone(SOUND_PLAY);
    (draft.rules[0]!.actions[2] as { sound: string }).sound = '';
    expect(check((p) => (p.rules[0].actions[2].sound = ''), false)).toBe('accepté');
    expect(playProblems(draft, COIN_OBJECTS).map((p) => [p.code, p.rule])).toEqual([['invalid-sound', 0]]);
    expect(check((p) => (p.rules[0].actions[2].sound = 'Faux'), false)).toBe('invalid-sound @0');
    // La musique sans son, c'est « arrêter la musique » : une clé vide n'y a pas de sens.
    expect(check((p) => (p.rules[2].actions[0].sound = ''), false)).toBe('invalid-sound @2');
    expect(toPlayError(new Error('invalid-sound: Règle 3 : Le son choisi n’est pas valable.'))).toMatchObject({ code: 'invalid-sound', rule: 2 });
  });
});

describe('vues de côté et de dessus (14p-3)', () => {
  const code = (change: object, strict = true) => {
    try {
      checkPlay({ ...clone(SIDE_PLAY), ...change }, SIDE_OBJECTS, { strict });
      return 'accepté';
    } catch (e) {
      return (e as PlayError).code;
    }
  };
  const land = (target: unknown, ...actions: unknown[]) => ({ rules: [{ when: { kind: 'land', target }, actions: actions.length ? actions : [{ kind: 'restart' }] }] });
  const foes = { kind: 'group', name: 'Ennemi' };

  it('la scène de référence passe telle quelle', () => {
    expect(checkPlay(clone(SIDE_PLAY), SIDE_OBJECTS)).toEqual(SIDE_PLAY);
    expect(playProblems(SIDE_PLAY, SIDE_OBJECTS)).toEqual([]);
  });

  it('refuse une vue inconnue ou une largeur impossible', () => {
    for (const angle of ['slant', 'dos', 1, null]) expect(code({ angle }), String(angle)).toBe('invalid-rules');
    for (const around of [2999, 40_001, 9000.5, '9000', null]) expect(code({ around }), String(around)).toBe('invalid-rules');
    for (const around of [3000, 40_000, undefined]) expect(code({ around })).toBe('accepté');
  });

  it('« tomber sur » demande un héros et la gravité, et peut dire « celui-ci »', () => {
    expect(code(land(foes, { kind: 'hide', target: { kind: 'it' } }))).toBe('accepté');
    expect(code({ ...land(foes), hero: undefined })).toBe('no-hero');
    expect(code({ ...land(foes), physics: undefined })).toBe('no-gravity');
    expect(code({ ...land(foes), physics: { gravity: 0 } })).toBe('no-gravity');
    expect(code(land({ kind: 'it' }))).toBe('it-outside-trigger');
    expect(code(land({ kind: 'object', id: 99 }))).toBe('unknown-object');
    // Un brouillon garde la règle, et l'éditeur dit ce qui manque.
    expect(code({ ...land(foes), physics: undefined }, false)).toBe('accepté');
    const draft = { ...SIDE_PLAY, ...land(foes), physics: undefined } as unknown as PlaySetup;
    expect(playProblems(draft, SIDE_OBJECTS).map((p) => [p.code, p.rule])).toEqual([['no-gravity', 0]]);
  });

  it('on reprend à la place d’un seul objet', () => {
    const resume = (at: unknown, when: object = { kind: 'start' }) => code({ rules: [{ when, actions: [{ kind: 'resume', target: { kind: 'hero' }, at }] }] });
    expect(resume({ kind: 'object', id: 3 })).toBe('accepté');
    expect(resume({ kind: 'hero' })).toBe('accepté');
    expect(resume(foes)).toBe('invalid-place');
    expect(resume({ kind: 'it' })).toBe('it-outside-trigger');
    expect(resume({ kind: 'it' }, { kind: 'land', target: foes })).toBe('accepté');
  });

  it('un ennemi qui poursuit après qu’on lui tombe dessus compte comme un marcheur', () => {
    const solid = SIDE_OBJECTS.map((o) => (o.group === 'Ennemi' ? { ...o, body: undefined } : o));
    const setup = { ...SIDE_PLAY, ...land(foes, { kind: 'chase', target: { kind: 'it' }, goal: { kind: 'hero' }, speed: 1000 }) } as PlaySetup;
    expect(countWalkers(setup, solid)).toBe(2);
  });

  it('« haut » sert à l’action de côté avec la gravité, et l’aide le dit', () => {
    const button: PlaySetup = { ...SIDE_PLAY, rules: [{ when: { kind: 'button' }, actions: [{ kind: 'jump', target: { kind: 'hero' }, height: 1500 }] }] };
    expect(upIsAction(button)).toBe(true);
    expect(playerHelp(button)).toBe('Flèches gauche et droite, ou Q et D (ou la croix à l’écran), pour te déplacer ; espace ou flèche du haut (ou le bouton A) pour l’action. Échap ou ⏸ : pause. Une manette marche aussi.');
    for (const change of [{ angle: 'top' }, { angle: undefined }, { physics: undefined }, { physics: { gravity: 0 } }, { hero: undefined }, { rules: [] }]) expect(upIsAction({ ...button, ...change } as PlaySetup)).toBe(false);
    // Sans héros, une vue fixe ne tourne pas : l'aide n'en parle pas.
    const { hero: _hero, ...still } = button;
    expect(playerHelp(still)).toMatch(/^Pince \(ou la molette\) pour t’approcher/);
    expect(gamepadHelp(still)).toBe('À la manette : A pour l’action ; gâchettes pour t’approcher ; Start pour la pause.');
  });

  it('on voit de près autour du héros que la caméra suit, jamais autrement', () => {
    expect(shownAround(SIDE_PLAY)).toBe(9000);
    expect(shownAround({ ...SIDE_PLAY, view: 'scene' })).toBeUndefined();
    expect(shownAround({ ...SIDE_PLAY, hero: undefined })).toBeUndefined();
    expect(shownAround(undefined)).toBeUndefined();
  });
});

describe('les personnages bougent (14p-4)', () => {
  const code = (change: object, strict = true) => {
    try {
      checkPlay({ ...clone(LIVELY_PLAY), ...change }, LIVELY_OBJECTS, { strict });
      return 'accepté';
    } catch (e) {
      return (e as PlayError).code;
    }
  };
  const act = (target: unknown, gesture: unknown, when: object = { kind: 'start' }) => code({ rules: [{ when, actions: [{ kind: 'gesture', target, gesture }] }] });

  it('la scène de référence passe telle quelle', () => {
    expect(checkPlay(clone(LIVELY_PLAY), LIVELY_OBJECTS)).toEqual(LIVELY_PLAY);
    expect(playProblems(LIVELY_PLAY, LIVELY_OBJECTS)).toEqual([]);
    expect(usesLife(LIVELY_PLAY)).toBe(true);
    expect(usesLife(SIDE_PLAY)).toBe(false);
  });

  it('l’interrupteur est vrai ou faux ; éteint, il ne s’écrit pas', () => {
    for (const lively of ['oui', 1, null]) expect(code({ lively }), String(lively)).toBe('invalid-rules');
    expect(checkPlay({ ...clone(LIVELY_PLAY), lively: false }, LIVELY_OBJECTS)).not.toHaveProperty('lively');
  });

  it('un geste vise le héros, un objet, un groupe ou « celui-ci », et il est connu', () => {
    for (const { id } of PLAY_GESTURES) expect(act({ kind: 'hero' }, id)).toBe('accepté');
    for (const gesture of ['danser', '', undefined, 3]) expect(act({ kind: 'hero' }, gesture), String(gesture)).toBe('invalid-rules');
    expect(act({ kind: 'group', name: 'Monstre' }, 'cheer')).toBe('accepté');
    expect(act({ kind: 'it' }, 'cheer')).toBe('it-outside-trigger');
    expect(act({ kind: 'it' }, 'cheer', { kind: 'tap', target: { kind: 'object', id: 7 } })).toBe('accepté');
    expect(act({ kind: 'object', id: 99 }, 'cheer')).toBe('unknown-object');
  });
});

describe('exprimer et parler (14q-2)', () => {
  const act = (action: object, when: object = { kind: 'start' }) => {
    try {
      checkPlay({ ...clone(FACE_PLAY), rules: [{ when, actions: [action] }] }, FACE_OBJECTS);
      return 'accepté';
    } catch (e) {
      return (e as PlayError).code;
    }
  };
  const hero = { kind: 'hero' };

  it('la partie de référence passe telle quelle ; sa voix est un son du jeu', () => {
    expect(checkPlay(clone(FACE_PLAY), FACE_OBJECTS)).toEqual(FACE_PLAY);
    expect(playProblems(FACE_PLAY, FACE_OBJECTS)).toEqual([]);
    expect(playSoundKeys(FACE_PLAY)).toEqual(['voix']);
    expect([usesFaces(FACE_PLAY), usesFaces(LIVELY_PLAY), usesFaces(undefined)]).toEqual([true, false, false]);
  });

  it('une expression connue, un moment ou jusqu’à la prochaine', () => {
    for (const mood of [...PLAY_MOODS.map((m) => m.id), 'calm']) expect(act({ kind: 'feel', target: hero, mood, ms: 2000 })).toBe('accepté');
    for (const mood of ['', 'heureux', undefined, 3]) expect(act({ kind: 'feel', target: hero, mood, ms: 0 }), String(mood)).toBe('invalid-rules');
    expect([0, 50, 1.5, undefined].map((ms) => act({ kind: 'feel', target: hero, mood: 'joy', ms }))).toEqual(['accepté', 'invalid-timer', 'invalid-timer', 'invalid-timer']);
    expect(act({ kind: 'feel', target: { kind: 'it' }, mood: 'joy', ms: 0 })).toBe('it-outside-trigger');
    expect(act({ kind: 'feel', target: { kind: 'object', id: 99 }, mood: 'joy', ms: 0 })).toBe('unknown-object');
  });

  it('un texte dit par quelqu’un, avec sa voix ou sans', () => {
    const say = (extra: object) => act({ kind: 'say', text: 'Oh !', ms: 0, ...extra });
    expect([say({}), say({ who: hero }), say({ who: hero, voice: 'voix' }), say({ voice: 'voix' })]).toEqual(Array(4).fill('accepté'));
    expect(say({ who: { kind: 'it' } })).toBe('it-outside-trigger');
    expect(say({ who: hero, voice: '' })).toBe('invalid-sound');
    expect(say({ who: 'Léa' })).toBe('invalid-rules');
    // Un texte tout simple ne gagne aucun champ.
    const plain = { kind: 'say', text: 'Oh !', ms: 0 } as const;
    expect(checkPlay({ rules: [{ when: { kind: 'start' }, actions: [plain] }] }, []).rules[0]!.actions).toEqual([plain]);
  });
});

describe('marcher juste (14q-4)', () => {
  it('la scène de référence passe telle quelle ; un choix inconnu est refusé', () => {
    expect(checkPlay(clone(GAIT_PLAY), GAIT_OBJECTS)).toEqual(GAIT_PLAY);
    expect(playProblems(GAIT_PLAY, GAIT_OBJECTS)).toEqual([]);
    expect(checkPlay({ ...clone(GAIT_PLAY), gait: 'quick' }, GAIT_OBJECTS).gait).toBe('quick');
    for (const gait of ['vite', '', true, 1, null]) expect(() => checkPlay({ ...clone(GAIT_PLAY), gait }, GAIT_OBJECTS), String(gait)).toThrow(PlayError);
    expect(usesGait(GAIT_PLAY)).toBe(true);
    expect(usesGait(LIVELY_PLAY)).toBe(false);
  });
});
