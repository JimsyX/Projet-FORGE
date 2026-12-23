import { describe, expect, it } from 'vitest';
import {
  checkProgress,
  checkRecord,
  GameRun,
  keepsSave,
  recordLabel,
  recordLine,
  WHOLE_GAME,
  type EditorObject,
  type GameFlow,
  type GameRecord,
  type GameScene,
  type LevelResult,
  type PlaySetup,
  type RunProgress,
} from '../src/index.ts';

const cube: EditorObject = { id: 1, name: 'Cube', kind: 'cube', position: [0, 0, 0], yaw: 0, size: [1000, 1000, 1000], color: '#e07a5f' };
const counter = (id: number, name: string, start = 0) => ({ id, name, start, shown: true });
const play: PlaySetup = {
  counters: [counter(1, 'Score'), counter(2, 'Vies', 3)],
  rules: [
    { when: { kind: 'button' }, actions: [{ kind: 'end', win: true, text: 'Gagné' }] },
    { when: { kind: 'after', ms: 9000 }, actions: [{ kind: 'end', win: false, text: 'Perdu' }] },
  ],
};
const level = (id: string, setup: PlaySetup | undefined = play): GameScene => ({ id, name: `Niveau ${id}`, objects: [cube], ...(setup ? { play: setup } : {}) });
const visit = (id: string): GameScene => ({ id, name: `Salle ${id}`, objects: [cube] });
const run = (scenes: GameScene[], flow?: Partial<GameFlow>, record?: GameRecord) => new GameRun({ entry: scenes[0]!.id, scenes, ...(flow ? { flow: { order: 'win', carry: [], ...flow } } : {}), ...(record ? { record } : {}) });
const result = (win: boolean | null, score = 0, lives = 3): LevelResult => ({ ended: win === null ? null : { win, text: '' }, counters: [{ ...counter(1, 'Score'), value: score }, { ...counter(2, 'Vies'), value: lives }] });
const starts = (r: GameRun) => r.setup()?.counters.map((c) => c.start);
const opened = (r: GameRun) => r.levels().map((l) => l.open);
/** La partie, telle qu'elle revient du disque. */
const kept = (progress: RunProgress | null) => checkProgress(JSON.parse(JSON.stringify(progress)))!;

describe('reprendre une partie (14n-2)', () => {
  it('aventure : garde le niveau atteint et le score à son début, et les retrouve', () => {
    const scenes = [level('a'), level('b'), level('c')];
    const r = run(scenes, { carry: ['Score'] });
    // Le premier niveau n'est pas passé : rien à reprendre.
    expect([r.progress(null), r.progress(result(null, 5)), r.progress(result(false, 5))]).toEqual([null, null, null]);
    // Gagné : dès l'écran de fin, c'est le suivant qu'on reprendra.
    expect(r.progress(result(true, 7))).toEqual({ level: 'b', open: [{ id: 'a', counters: {} }, { id: 'b', counters: { Score: 7 } }] });
    r.next(result(true, 7));
    r.progress(result(null, 20));
    const again = run(scenes, { carry: ['Score'] });
    expect(again.resume(kept(r.progress(result(false, 20))))).toBe(true);
    expect([again.level.id, starts(again), opened(again)]).toEqual(['b', [7, 3], [true, true, false]]);
    expect(again.carried()).toEqual([{ name: 'Score', value: 7 }]);
    // La partie reprise se garde telle quelle, puis avance ; recommencer oublie tout.
    expect(again.progress(null)).toEqual(r.progress(null));
    again.next(result(true, 30));
    expect(again.progress(result(true, 41))).toMatchObject({ level: 'c', done: true });
    again.restart();
    expect([again.progress(null), starts(again), opened(again)]).toEqual([null, [0, 3], [true, false, false]]);
  });

  it('mini-jeux : perdre avance aussi ; visite : on revient dans la salle où l’on était', () => {
    const games = run([level('a'), level('b')], { order: 'chain' });
    expect(games.progress(result(false))?.level).toBe('b');
    const rooms = [visit('a'), visit('b'), visit('c')];
    const museum = run(rooms, { order: 'free' });
    expect(museum.progress(null)).toBeNull();
    museum.go('c', null);
    const again = run(rooms, { order: 'free' });
    expect([again.resume(kept(museum.progress(null))), again.level.id]).toEqual([true, 'c']);
    // Revenu dans la première salle : il n'y a plus rien à reprendre, le jeu s'ouvre comme la première fois.
    museum.go('a', null);
    expect(museum.progress(null)?.level).toBe('a');
    expect(run(rooms, { order: 'free' }).resume(kept(museum.progress(null)))).toBe(false);
  });

  it('un jeu d’un seul niveau n’a rien à reprendre', () => {
    const r = run([level('a')]);
    expect(r.progress(result(true))).toBeNull();
    expect(r.resume({ level: 'a', open: [{ id: 'a', counters: {} }] })).toBe(false);
  });

  it('une nouvelle version du jeu reprend au bon endroit, même rangée autrement', () => {
    const old = run([level('a'), level('b'), level('c')], { carry: ['Score'] });
    old.next(result(true, 4));
    old.next(result(true, 9));
    const saved = kept(old.progress(null));
    // Un niveau ajouté au milieu : il est ouvert aussi, et le score est le bon.
    const more = run([level('a'), level('neuf'), level('b'), level('c'), level('d')], { carry: ['Score'] });
    expect([more.resume(saved), more.level.id, starts(more), opened(more)]).toEqual([true, 'c', [9, 3], [true, true, true, true, false]]);
    // Le niveau atteint n'existe plus : le plus avancé de ceux qui restent.
    const less = run([level('a'), level('b'), level('d')], { carry: ['Score'] });
    expect([less.resume(saved), less.level.id, starts(less)]).toEqual([true, 'b', [4, 3]]);
    // Plus rien de connu, ou un compteur qui ne continue plus : le jeu commence normalement.
    expect(run([level('x'), level('y')]).resume(saved)).toBe(false);
    const reset = run([level('a'), level('b'), level('c')]);
    expect([reset.resume(saved), starts(reset)]).toEqual([true, [0, 3]]);
  });

  it('une partie gardée abîmée est refusée', () => {
    const good = { level: 'b', open: [{ id: 'b', counters: { Score: 3 } }] };
    expect(checkProgress({ ...good, done: true, plus: 1 })).toEqual({ ...good, done: true });
    const bad = [null, 3, [], {}, { level: 'b' }, { ...good, level: '' }, { ...good, open: [null] }, { ...good, open: [{ id: 'b' }] }];
    for (const counters of [{ Score: 1.5 }, { Score: 2e9 }, { Score: '3' }, { ' ': 1 }]) bad.push({ ...good, open: [{ id: 'b', counters }] } as never);
    for (const wrong of bad) expect(checkProgress(wrong)).toBeNull();
  });
});

describe('le record (14n-2)', () => {
  const high: GameRecord = { counter: 'Score', best: 'high' };
  const low: GameRecord = { counter: 'Score', best: 'low' };

  it('un seul niveau : le plus grand compte toujours, le plus petit seulement si l’on gagne', () => {
    const entry = (value: number, goal: 'high' | 'low') => ({ key: WHOLE_GAME, entry: { name: 'Score', goal, value } });
    expect(run([level('a')], undefined, high).score(result(null, 8))).toBeNull();
    expect(run([level('a')], undefined, high).score(result(false, 8))).toEqual(entry(8, 'high'));
    expect(run([level('a')], undefined, low).score(result(false, 1))).toBeNull();
    expect(run([level('a')], undefined, low).score(result(true, 1))).toEqual(entry(1, 'low'));
    // Un jeu qu'on ne peut que perdre (tenir le moins de coups possible…) : la fin compte.
    const endless: PlaySetup = { ...play, rules: [play.rules[1]!] };
    expect(run([level('a', endless)], undefined, low).score(result(false, 6))).toEqual(entry(6, 'low'));
    expect(run([level('a')]).score(result(true, 1))).toBeNull();
  });

  it('un compteur qui continue : un record pour le jeu ; le plus petit attend la fin du dernier niveau', () => {
    const scenes = [level('a'), visit('salle'), level('b')];
    const best = run(scenes, { carry: ['Score'] }, high);
    expect(best.score(result(false, 5))).toMatchObject({ key: WHOLE_GAME, entry: { value: 5 } });
    expect(best.recordPlace('salle')).toEqual({ key: WHOLE_GAME });
    const least = run(scenes, { carry: ['Score'] }, low);
    expect(least.score(result(true, 5))).toBeNull();
    least.next(result(true, 5));
    least.next(null);
    expect(least.score(result(false, 6))).toBeNull();
    expect(least.score(result(true, 9))).toMatchObject({ key: WHOLE_GAME, entry: { value: 9 } });
  });

  it('un compteur qui repart à chaque niveau : un record par niveau', () => {
    const r = run([level('a'), visit('salle'), level('b')], { order: 'chain' }, low);
    expect(r.score(result(true, 3))).toEqual({ key: 'a', entry: { name: 'Score', goal: 'low', value: 3, place: 'Niveau a' } });
    expect([r.recordPlace('salle'), r.recordPlace('b')]).toEqual([null, { key: 'b', place: 'Niveau b' }]);
  });

  it('ce que dit l’écran de fin', () => {
    const e = (value: number) => ({ name: 'Score', goal: 'high' as const, value });
    expect(recordLine(e(8), null, true)).toEqual({ text: '🏆 Record à battre · Score : 8', beaten: false });
    expect(recordLine(e(12), e(8), true)).toEqual({ text: '🏆 Nouveau record ! Score : 12', beaten: true });
    expect(recordLine(e(3), e(12), false)).toEqual({ text: 'Score : 3 · 🏆 Record : 12', beaten: false });
    // Cette fin ne compte pas : le record d'avant se montre quand même, s'il y en a un.
    expect(recordLine(null, e(12), false)?.text).toBe(recordLabel(e(12)));
    expect(recordLine(null, null, false)).toBeNull();
  });

  it('vérifie un réglage venu d’un fichier, et dit quels jeux ont quelque chose à garder', () => {
    expect(checkRecord(high)).toEqual(high);
    for (const wrong of [null, [], {}, { counter: 'Score' }, { counter: '', best: 'high' }, { counter: 'Score', best: 'max' }, { ...high, plus: 1 }]) expect(checkRecord(wrong)).toBeNull();
    expect([keepsSave({ scenes: [level('a')] }), keepsSave({ scenes: [level('a')], record: high }), keepsSave({ scenes: [level('a'), level('b')] })]).toEqual([false, true, true]);
  });
});
