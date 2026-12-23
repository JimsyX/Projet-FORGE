import { describe, expect, it } from 'vitest';
import { checkPlay, counterText, GRAVITIES, hasPlay, gamepadHelp, playerHelp, playProblems, keysDirection, padDirection, PAD_DEAD_ZONE, PlayError, playGestures, PLAY_LIMITS, playSoundKeys, playSummary, soundKeyOk, toPlayError, usesButton, usesPhysicsOrSound } from '../src/index.ts';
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
    expect(GRAVITIES.map((g) => g.gravity)).toEqual([9810, 1620, 0]);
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
    expect(toPlayError(new Error('too-many-mobile: Un jeu a au plus 300 objets mobiles.')).message).toBe('Un jeu a au plus 300 objets mobiles.');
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
