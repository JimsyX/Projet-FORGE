import { describe, expect, it } from 'vitest';
import { checkPlay, counterText, hasPlay, keysDirection, padDirection, PAD_DEAD_ZONE, PlayError, playGestures, PLAY_LIMITS, playSummary, toPlayError, usesButton } from '../src/index.ts';
import { COIN_OBJECTS, COIN_PLAY } from './coins.ts';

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

  it('résume une partie en une ligne (journal Android)', () => {
    expect(playSummary({ counters: [{ id: 1, name: 'Score', value: 3, shown: true }], ended: { win: true, text: 'Gagné !' } })).toBe('partie : Score=3 · fin : gagné (Gagné !)');
    expect(playSummary({ counters: [], ended: null })).toBe('partie : sans compteur');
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
