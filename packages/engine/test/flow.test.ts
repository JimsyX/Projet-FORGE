import { describe, expect, it } from 'vitest';
import { canEnd, checkFlow, GameRun, type EditorObject, type GameFlow, type GameScene, type LevelResult, type PlaySetup } from '../src/index.ts';

const cube: EditorObject = { id: 1, name: 'Cube', kind: 'cube', position: [0, 0, 0], yaw: 0, size: [1000, 1000, 1000], color: '#e07a5f' };
const counter = (id: number, name: string, start = 0) => ({ id, name, start, shown: true });
/** Un niveau qui se gagne et se perd, avec un score et des vies. */
const play: PlaySetup = {
  counters: [counter(1, 'Score'), counter(2, 'Vies', 3)],
  rules: [
    { when: { kind: 'button' }, actions: [{ kind: 'end', win: true, text: 'Gagné' }] },
    { when: { kind: 'after', ms: 9000 }, actions: [{ kind: 'end', win: false, text: 'Perdu' }] },
  ],
};
const level = (id: string, setup: PlaySetup | undefined = play): GameScene => ({ id, name: `Niveau ${id}`, objects: [cube], ...(setup ? { play: setup } : {}) });
const visit = (id: string): GameScene => ({ id, name: `Salle ${id}`, objects: [cube] });
const run = (scenes: GameScene[], flow?: Partial<GameFlow>, start?: string) => new GameRun({ entry: scenes[0]!.id, scenes, ...(flow ? { flow: { order: 'win', carry: [], ...flow } } : {}) }, start);
const result = (win: boolean | null, score = 0, lives = 3): LevelResult => ({ ended: win === null ? null : { win, text: '' }, counters: [{ ...counter(1, 'Score'), value: score }, { ...counter(2, 'Vies'), value: lives }] });
const starts = (r: GameRun) => r.setup()?.counters.map((c) => c.start);

describe('déroulement des niveaux (14n-1)', () => {
  it('aventure : seul un niveau gagné ouvre le suivant, et le dernier finit le jeu', () => {
    const r = run([level('a'), level('b')]);
    expect(r.levels().map((l) => l.open)).toEqual([true, false]);
    expect(r.outcome(result(null))).toEqual({ next: null, over: false });
    expect(r.outcome(result(false))).toEqual({ next: null, over: false });
    expect(r.next(result(false))).toBe(false);
    expect(r.go('b', result(false))).toBe(false);
    expect(r.level.id).toBe('a');
    expect(r.outcome(result(true))).toEqual({ next: { id: 'b', name: 'Niveau b' }, over: false });
    expect(r.next(result(true))).toBe(true);
    expect(r.level.id).toBe('b');
    expect(r.outcome(result(false))).toEqual({ next: null, over: false });
    expect(r.outcome(result(true))).toEqual({ next: null, over: true });
    // Un niveau ouvert le reste, même s'il est perdu en le rejouant.
    expect(r.go('a', result(true))).toBe(true);
    expect(r.outcome(result(false)).next?.id).toBe('b');
  });

  it('mini-jeux, quiz, histoire : on continue, gagné ou perdu, mais pas avant la fin', () => {
    const r = run([level('a'), level('b')], { order: 'chain' });
    expect(r.outcome(result(null)).next).toBeNull();
    expect(r.outcome(result(false)).next?.id).toBe('b');
    expect(r.next(result(false))).toBe(true);
    expect(r.outcome(result(false)).over).toBe(true);
  });

  it('visite : tout est ouvert, et l’on va où l’on veut', () => {
    const r = run([visit('a'), visit('b'), visit('c')], { order: 'free' });
    expect(r.levels().every((l) => l.open)).toBe(true);
    expect(r.setup()).toBeUndefined();
    expect(r.outcome(null).next?.id).toBe('b');
    expect(r.go('c', null)).toBe(true);
    expect(r.go('a', null)).toBe(true);
    expect(r.go('inconnue', null)).toBe(false);
  });

  it('un niveau sans fin (introduction, salle, jeu sans victoire) ne bloque jamais la suite', () => {
    const endless: PlaySetup = { counters: [], rules: [{ when: { kind: 'after', ms: 1000 }, actions: [{ kind: 'end', win: false, text: '' }] }] };
    expect([canEnd(play), canEnd(play, true), canEnd(endless), canEnd(endless, true), canEnd(undefined)]).toEqual([true, true, true, false, false]);
    for (const order of ['win', 'chain', 'free'] as const) expect(run([visit('a'), level('b')], { order }).outcome(null).next?.id).toBe('b');
    // Impossible à gagner : l'aventure continue quand même. À la suite : il faut le finir.
    expect(run([level('a', endless), level('b')]).outcome({ ended: null, counters: [] }).next?.id).toBe('b');
    expect(run([level('a', endless), level('b')], { order: 'chain' }).outcome({ ended: null, counters: [] }).next).toBeNull();
  });

  it('les compteurs choisis continuent, les autres repartent ; rejouer revient à l’entrée du niveau', () => {
    const r = run([level('a'), visit('salle'), level('b'), level('c')], { carry: ['Score'] });
    expect(starts(r)).toEqual([0, 3]);
    r.next(result(true, 12, 1));
    // Une salle sans compteur ne fait rien perdre.
    expect(r.setup()).toBeUndefined();
    r.next(null);
    expect(starts(r)).toEqual([12, 3]);
    r.next(result(true, 30, 2));
    expect(starts(r)).toEqual([30, 3]);
    // Revenir en arrière : le score est celui de l'entrée dans ce niveau, on ne le gagne pas deux fois.
    expect(r.go('b', result(null, 99))).toBe(true);
    expect(starts(r)).toEqual([12, 3]);
    r.next(result(true, 40));
    expect(starts(r)).toEqual([40, 3]);
    // Le jeu d'origine n'est pas touché, et recommencer remet tout à zéro.
    expect(play.counters[0]!.start).toBe(0);
    r.restart();
    expect([r.level.id, starts(r), r.levels().map((l) => l.open)]).toEqual(['a', [0, 3], [true, false, false, false]]);
  });

  it('au choix du joueur, les compteurs suivent partout où il va', () => {
    const r = run([level('a'), level('b')], { order: 'free', carry: ['Score', 'Vies'] });
    r.go('b', result(null, 5, 2));
    expect(starts(r)).toEqual([5, 2]);
    r.go('a', result(true, 9, 1));
    expect(starts(r)).toEqual([9, 1]);
  });

  it('peut commencer à un autre niveau (ceux d’avant sont ouverts) ; un seul niveau n’a pas de suite', () => {
    const r = run([level('a'), level('b'), level('c')], {}, 'b');
    expect([r.index, r.levels().map((l) => l.open)]).toEqual([1, [true, true, false]]);
    expect(() => run([level('a')], {}, 'z')).toThrow('scène inconnue : z');
    const one = run([level('a')]);
    expect([one.several, one.outcome(result(true)), one.next(result(true))]).toEqual([false, { next: null, over: false }, false]);
  });

  it('vérifie un déroulement venu d’un fichier', () => {
    expect(checkFlow({ order: 'free', carry: ['Score'] })).toEqual({ order: 'free', carry: ['Score'] });
    for (const wrong of [null, [], {}, { order: 'x', carry: [] }, { order: 'win' }, { order: 'win', carry: [1] }, { order: 'win', carry: ['a', 'a'] }, { order: 'win', carry: [], plus: 1 }, { order: 'win', carry: Array.from({ length: 17 }, (_, i) => `c${i}`) }]) expect(checkFlow(wrong)).toBeNull();
  });
});
