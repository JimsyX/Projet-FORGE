import { GAME_LIMITS, memoryStore, projectSceneKey, readGame, SCENE_STORAGE_KEY, writeSceneFile, type EditorObject, type Game, type PlayGait, type PlaySetup } from '@eco/engine';
import { describe, expect, it } from 'vitest';
import { exportGame, exportLevels, importGame, levelProblem } from '../src/views/engine/game-export.ts';
import { addLevel, joinLevels, levelFacts, othersMove, LevelShelf, LEVELS_NOTE, MAIN_SCENE, MAX_LEVELS, moveLevel, newLevelId, readBook, recordHint, removeLevel, renameLevel, type LevelBook, type LevelFacts } from '../src/views/engine/levels.ts';
import { ModelShelf, type KeptModel } from '../src/views/engine/models.ts';

/** Un localStorage en mémoire ; `limit` : au-delà, il refuse d'écrire, comme un appareil plein. */
function memoryLocal(limit = Infinity) {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (v.length > limit) throw new Error('quota');
      items.set(k, v);
    },
    removeItem: (k: string) => void items.delete(k),
    key: (i: number) => [...items.keys()][i] ?? null,
    get length() {
      return items.size;
    },
  };
}
const cube = (id: number, extra: Partial<EditorObject> = {}): EditorObject => ({ id, name: `Objet ${id}`, kind: 'cube', position: [0, 0, 0], yaw: 0, size: [500, 500, 500], color: '#e07a5f', ...extra });
const model = (id: number, asset: string) => cube(id, { kind: 'asset', asset });
const play = (win: boolean | null, counters = ['Score']): PlaySetup => ({
  counters: counters.map((name, i) => ({ id: i + 1, name, start: 0, shown: true })),
  rules: win === null ? [{ when: { kind: 'start' }, actions: [{ kind: 'say', text: 'Bonjour', ms: 1000 }] }] : [{ when: { kind: 'start' }, actions: [{ kind: 'end', win, text: '' }] }],
});
const FIRST: LevelBook = { levels: [{ ...MAIN_SCENE }], flow: { order: 'win', carry: [] }, open: MAIN_SCENE.id };
const names = (b: LevelBook) => b.levels.map((l) => l.name);

describe('ranger les niveaux d’un jeu (14n-1)', () => {
  it('ajoute et copie après le niveau ouvert, avec des noms libres', () => {
    const two = addLevel(FIRST);
    // « Scène principale » n'aurait rien dit au joueur : le premier niveau prend un numéro.
    expect(names(two)).toEqual(['Niveau 1', 'Niveau 2']);
    expect(two.open).toBe('niveau-2');
    const park = renameLevel(two, 'niveau-2', '  Le parc ');
    expect(names(addLevel(park, true))).toEqual(['Niveau 1', 'Le parc', 'Le parc (copie)']);
    expect(names(addLevel(addLevel({ ...park }, true), true))).toContain('Le parc (copie) (copie)');
    const back = addLevel({ ...addLevel(park, true), open: 'niveau-2' }, true);
    expect(names(back)).toEqual(['Niveau 1', 'Le parc', 'Le parc (copie 2)', 'Le parc (copie)']);
    expect(new Set(back.levels.map((l) => l.id)).size).toBe(4);
    expect(names(addLevel({ ...two, open: 'main' }))).toEqual(['Niveau 1', 'Niveau 3', 'Niveau 2']);
  });

  it('renomme, déplace, supprime, sans jamais sortir des bornes', () => {
    const two = addLevel(FIRST);
    expect(renameLevel(two, 'main', '   ')).toBe(two);
    expect(renameLevel(two, 'main', 'x'.repeat(61))).toBe(two);
    expect(moveLevel(two, 'main', -1)).toBe(two);
    expect(names(moveLevel(two, 'main', 1))).toEqual(['Niveau 2', 'Niveau 1']);
    const one = removeLevel(two, 'niveau-2');
    expect(one).toMatchObject({ levels: [{ id: 'main' }], open: 'main' });
    expect(removeLevel(one, 'main')).toBe(one);
    let full = FIRST;
    for (let i = 0; i < 40; i++) full = addLevel(full);
    expect(full.levels).toHaveLength(MAX_LEVELS);
    expect(MAX_LEVELS).toBe(GAME_LIMITS.maxScenes);
    expect(newLevelId(full.levels)).toBe('niveau-17');
  });

  it('reçoit les niveaux d’un jeu : à la suite, ou à la place d’un projet encore vide', () => {
    const game: Pick<Game, 'scenes' | 'flow'> = { scenes: [{ id: 'parc', name: 'Le parc', objects: [cube(1)] }, { id: 'main', name: 'La cave', objects: [cube(2)] }], flow: { order: 'chain', carry: ['Vies'] } };
    const empty = joinLevels(FIRST, game, true)!;
    expect(empty.book).toEqual({ levels: [{ id: 'parc', name: 'Le parc' }, { id: 'main', name: 'La cave' }], flow: game.flow, open: 'parc' });
    const after = joinLevels({ ...FIRST, flow: { order: 'win', carry: ['Score'] } }, game, false)!;
    expect(names(after.book)).toEqual(['Niveau 1', 'Le parc', 'La cave']);
    // Le projet garde sa façon d'avancer ; les compteurs qui continuent s'ajoutent.
    expect(after.book.flow).toEqual({ order: 'win', carry: ['Score', 'Vies'] });
    expect(after.scenes.map((s) => [s.id, s.scene.objects[0]!.id])).toEqual([['niveau-2', 1], ['niveau-3', 2]]);
    expect(after.book.open).toBe('niveau-2');
    const many = { scenes: Array.from({ length: MAX_LEVELS }, (_, i) => ({ id: `s${i}`, name: `S${i}`, objects: [] })) };
    expect(joinLevels(FIRST, many, false)).toBeNull();
    expect(joinLevels(FIRST, many, true)!.book.levels).toHaveLength(MAX_LEVELS);
  });

  it('relit un carnet, et refuse un carnet abîmé', () => {
    const two = addLevel(FIRST);
    expect(readBook(JSON.stringify(two))).toEqual(two);
    expect(readBook(JSON.stringify({ ...two, open: 'ailleurs' }))!.open).toBe('main');
    expect(readBook(JSON.stringify({ ...two, flow: { order: 'hasard', carry: [] } }))!.flow).toEqual({ order: 'win', carry: [] });
    for (const wrong of ['{', '{}', 'null', JSON.stringify({ levels: [] }), JSON.stringify({ levels: [{ id: 'main', name: 'A' }, { id: 'main', name: 'B' }] }), JSON.stringify({ levels: [{ id: '../x', name: 'A' }] })]) expect(readBook(wrong)).toBeNull();
  });

  it('dit comment finit un niveau, et ses compteurs', () => {
    expect(levelFacts({ objects: [cube(1)] })).toEqual({ objects: 1, counters: [], ends: 'visit' });
    expect(levelFacts({ objects: [], play: play(null, ['Score', 'Score', 'Vies']) })).toEqual({ objects: 0, counters: ['Score', 'Vies'], ends: 'never', lively: false });
    expect(levelFacts({ objects: [], play: play(false) }).ends).toBe('lose');
    expect(levelFacts({ objects: [], play: play(true) }).ends).toBe('win');
  });

  it('un niveau neuf fait comme les autres : on y bouge et on y marche pareil (14p-4, 14q-4)', () => {
    const facts = (lively?: boolean, gait?: PlayGait) => levelFacts({ objects: [], ...(lively === undefined ? {} : { play: { ...play(true), ...(lively ? { lively } : {}), ...(gait ? { gait } : {}) } }) });
    const book = { levels: ['a', 'b', 'neuf'].map((id) => ({ id, name: id })) };
    expect(othersMove(book, 'neuf', { a: facts(false), b: facts(), neuf: facts() })).toEqual({ lively: false });
    expect(othersMove(book, 'neuf', { a: facts(false), b: facts(true) })).toEqual({ lively: true });
    expect(othersMove(book, 'neuf', { a: facts(true, 'quick'), b: facts() })).toEqual({ lively: true, gait: 'quick' });
    // Aucun autre jeu : il est vraiment neuf.
    expect(othersMove(book, 'neuf', { a: facts(), neuf: facts(false) })).toBeUndefined();
  });
});

describe('l’armoire des niveaux (14n-1)', () => {
  it('garde le carnet et une scène par niveau ; la note part une fois l’écriture confirmée', async () => {
    const store = memoryStore<string>();
    const local = memoryLocal();
    const shelf = new LevelShelf(store, local);
    expect(await shelf.book('p1')).toEqual(FIRST);
    const book = addLevel(FIRST);
    const writing = [shelf.saveBook('p1', book), shelf.saveScene('p1', 'main', { objects: [cube(1)], play: play(true) }), shelf.saveScene('p1', 'niveau-2', { objects: [cube(2)] })];
    // Tout de suite notée : une page fermée maintenant ne perd rien.
    expect(local.items.has(`${LEVELS_NOTE}p1/main`)).toBe(true);
    // … et déjà relue, même avant la fin de l'écriture.
    expect((await shelf.scene('p1', 'main')).objects).toEqual([cube(1)]);
    expect(await Promise.all(writing)).toEqual([true, true, true]);
    expect(local.items.size).toBe(0);
    const again = new LevelShelf(store, local);
    expect(await again.levels('p1')).toEqual({
      levels: [{ id: 'main', name: 'Niveau 1', objects: [cube(1)], play: play(true) }, { id: 'niveau-2', name: 'Niveau 2', objects: [cube(2)] }],
      flow: { order: 'win', carry: [] },
      open: 'niveau-2',
    });
    expect(await again.playable('p1')).toBe(true);
    expect(await again.playable('p2')).toBe(false);
  });

  it('reprend une écriture interrompue par la fermeture de la page, et garde la plus récente', async () => {
    const store = memoryStore<string>();
    const local = memoryLocal();
    // La page se ferme avant que l'armoire ait fini : sa promesse ne se résout jamais.
    const closed = new LevelShelf({ ...store, put: () => new Promise(() => undefined) }, local);
    void closed.saveScene('p1', 'main', { objects: [cube(1)] });
    void closed.saveScene('p1', 'main', { objects: [cube(1), cube(2)] });
    const reopened = new LevelShelf(store, local);
    expect((await reopened.scene('p1', 'main')).objects).toHaveLength(2);
    await expect.poll(() => local.items.size).toBe(0);
    expect((await new LevelShelf(store, memoryLocal()).scene('p1', 'main')).objects).toHaveLength(2);
  });

  it('garde un niveau trop gros pour la note, et ne laisse pas une vieille note passer pour la dernière', async () => {
    const store = memoryStore<string>();
    const local = memoryLocal(400);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const shelf = new LevelShelf({ ...store, put: async (k, v) => (await gate, store.put(k, v)) }, local);
    const small = shelf.saveScene('p1', 'main', { objects: [cube(1)] });
    expect(local.items.size).toBe(1);
    const big = shelf.saveScene('p1', 'main', { objects: Array.from({ length: 30 }, (_, i) => cube(i + 1)) });
    expect(local.items.size).toBe(0);
    release();
    expect(await Promise.all([small, big])).toEqual([true, true]);
    expect((await new LevelShelf(store, local).scene('p1', 'main')).objects).toHaveLength(30);
  });

  it('sans IndexedDB, les notes servent d’armoire ; un appareil plein est annoncé', async () => {
    const local = memoryLocal(2000);
    const session = () => new LevelShelf({ ...memoryStore<string>(), persistent: false }, local);
    const shelf = session();
    expect(await shelf.saveScene('p1', 'main', { objects: [cube(1)] })).toBe(true);
    expect((await session().scene('p1', 'main')).objects).toEqual([cube(1)]);
    expect(await shelf.saveScene('p1', 'main', { objects: Array.from({ length: 60 }, (_, i) => cube(i + 1)) })).toBe(false);
    await shelf.saveScene('p1', 'niveau-2', { objects: [cube(1)] });
    await shelf.removeScene('p1', 'niveau-2');
    expect([...local.items.keys()].filter((k) => k.includes('niveau-2'))).toEqual([]);
    const refusing = new LevelShelf({ ...memoryStore<string>(), put: () => Promise.reject(new Error('quota')) }, memoryLocal(10));
    expect(await refusing.saveScene('p1', 'main', { objects: [cube(1)] })).toBe(false);
  });

  it('la scène d’un projet d’avant devient son premier niveau ; l’ancienne copie part une fois relue', async () => {
    const store = memoryStore<string>();
    const local = memoryLocal();
    const old = writeSceneFile([cube(1)], play(true), undefined, undefined);
    local.items.set(projectSceneKey('p1'), old);
    const shelf = new LevelShelf(store, local);
    expect(await shelf.book('p1')).toEqual(FIRST);
    expect((await shelf.scene('p1', 'main')).objects).toEqual([cube(1)]);
    expect(local.items.size).toBe(0);
    expect(await store.get('p1/main')).toBe(old);

    // L'armoire refuse : l'ancienne scène reste là, et sert encore.
    const stuck = memoryLocal(10);
    stuck.items.set(projectSceneKey('p1'), old);
    const broken = new LevelShelf({ ...memoryStore<string>(), put: () => Promise.reject(new Error('quota')) }, stuck);
    await broken.book('p1');
    expect((await broken.scene('p1', 'main')).objects).toEqual([cube(1)]);
    expect(stuck.items.get(projectSceneKey('p1'))).toBe(old);
  });

  it('un carnet abîmé ne fait perdre aucune scène ; un projet supprimé emporte les siennes', async () => {
    const store = memoryStore<string>();
    const local = memoryLocal();
    const shelf = new LevelShelf(store, local);
    await shelf.saveScene('p1', 'main', { objects: [cube(1)] });
    await shelf.saveScene('p1', 'niveau-2', { objects: [cube(2)] });
    await shelf.saveScene('p10', 'main', { objects: [cube(3)] });
    await store.put('p1', '{abîmé');
    expect((await shelf.book('p1')).levels.map((l) => l.id)).toEqual(['main', 'niveau-2']);
    await shelf.remove('p1');
    expect(await store.keys()).toEqual(['p10/main']);
    expect(local.items.size).toBe(0);
  });

  it('« Retirer ceux qui ne servent plus » garde les modèles de tous les niveaux, et n’ôte rien si l’un est illisible', async () => {
    const store = memoryStore<string>();
    const local = memoryLocal();
    const shelf = new LevelShelf(store, local);
    local.items.set(SCENE_STORAGE_KEY, writeSceneFile([model(1, 'aa-1')]));
    await shelf.saveScene('p1', 'main', { objects: [model(1, 'bb-2')] });
    await shelf.saveScene('p1', 'niveau-2', { objects: [model(1, 'cc-3')], play: { ...play(true), rules: [{ when: { kind: 'start' }, actions: [{ kind: 'sound', sound: 'dd-4' }] }] } });
    expect([...(await shelf.modelKeys())].sort()).toEqual(['aa-1', 'bb-2', 'cc-3', 'dd-4']);
    await store.put('p2/main', '{abîmé');
    await expect(shelf.modelKeys()).rejects.toThrow();
  });
});

describe('un jeu fait de plusieurs niveaux (14n-1)', () => {
  const chair: KeptModel = { key: '00ab-8', files: [{ name: 'Chaise.glb', bytes: new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0]) }] };
  const shelves = async () => {
    const shelf = new ModelShelf(memoryStore<KeptModel>(), { getItem: () => null, setItem: () => undefined });
    await shelf.keep(chair);
    return shelf;
  };

  it('range un modèle partagé une seule fois, garde l’ordre, et oublie les compteurs disparus', async () => {
    const levels = [{ id: 'z', name: 'Intro', objects: [model(1, chair.key)] }, { id: 'a', name: 'La cave', objects: [model(1, chair.key), cube(2)], play: play(true) }];
    const bytes = await exportLevels({ name: 'Aventure', version: '0.2.0', levels, flow: { order: 'chain', carry: ['Score', 'Disparu'] } }, await shelves());
    const game = readGame(bytes);
    expect(game).toMatchObject({ entry: 'z', flow: { order: 'chain', carry: ['Score'] } });
    expect(game.scenes.map((s) => s.name)).toEqual(['Intro', 'La cave']);
    expect(game.assets).toHaveLength(1);
    const opened = await importGame(bytes, new ModelShelf(memoryStore<KeptModel>(), { getItem: () => null, setItem: () => undefined }));
    expect(opened).toMatchObject({ kept: 1, refused: 0, objects: [{ kind: 'asset' }] });
  });

  it('un projet d’un seul niveau donne exactement le même fichier qu’avant', async () => {
    const shelf = await shelves();
    const scene = { objects: [cube(1)], play: play(true) };
    const before = await exportGame({ name: 'Simple', version: '0.1.0', ...scene }, shelf);
    const now = await exportLevels({ name: 'Simple', version: '0.1.0', levels: [{ ...MAIN_SCENE, ...scene }], flow: { order: 'free', carry: ['Score'] } }, shelf);
    expect(now).toEqual(before);
  });

  it('nomme les niveaux qui ne sont pas prêts', async () => {
    const lost: PlaySetup = { ...play(true), hero: { object: 9, speed: 2000 } };
    const levels = [{ id: 'a', name: 'Le parc', objects: [] }, { id: 'b', name: 'La cave', objects: [cube(1)], play: lost }];
    expect(levelProblem(levels[0]!)).toBe('la scène est vide');
    expect(levelProblem({ objects: [cube(1)] })).toBeNull();
    const failed = exportLevels({ name: 'X', version: '0.1.0', levels }, await shelves());
    await expect(failed).rejects.toThrow(/2 niveaux ne sont pas prêts.*« Le parc » : la scène est vide.*« La cave » : règles à reprendre/);
    const absent = exportLevels({ name: 'X', version: '0.1.0', levels: [{ id: 'a', name: 'Le parc', objects: [cube(1)] }, { id: 'b', name: 'La cave', objects: [model(1, 'ff-9')] }] }, await shelves());
    await expect(absent).rejects.toThrow('« Objet 1 » (La cave)');
  });
});

describe('le record d’un projet (14n-2)', () => {
  const HIGH = { counter: 'Score', best: 'high' as const };
  const book = (n: number, extra: Partial<LevelBook> = {}): LevelBook => ({ levels: Array.from({ length: n }, (_, i) => ({ id: `n${i}`, name: `Niveau ${i + 1}` })), flow: { order: 'win', carry: [] }, open: 'n0', ...extra });

  it('se garde dans le carnet ; abîmé, il est oublié sans perdre les niveaux', () => {
    expect(readBook(JSON.stringify(book(2, { record: HIGH })))).toEqual(book(2, { record: HIGH }));
    expect(readBook(JSON.stringify({ ...book(2), record: { counter: 'Score' } }))).toEqual(book(2));
  });

  it('part avec le jeu si un niveau a encore son compteur, même avec un seul niveau', async () => {
    const shelf = new ModelShelf(memoryStore<KeptModel>(), { getItem: () => null, setItem: () => undefined });
    const levels = [{ ...MAIN_SCENE, objects: [cube(1)], play: play(true) }];
    expect(readGame(await exportLevels({ name: 'X', version: '0.1.0', levels, record: HIGH }, shelf)).record).toEqual(HIGH);
    expect(readGame(await exportLevels({ name: 'X', version: '0.1.0', levels, record: { counter: 'Temps', best: 'low' } }, shelf))).not.toHaveProperty('record');
  });

  it('un jeu ouvert dans un projet vide y apporte son record ; un projet commencé garde le sien', () => {
    const scenes = [{ id: 'a', name: 'A', objects: [cube(1)], play: play(true) }, { id: 'b', name: 'B', objects: [cube(1)] }];
    expect(joinLevels(book(1), { scenes, record: HIGH }, true)!.book.record).toEqual(HIGH);
    expect(joinLevels(book(1, { record: { counter: 'Vies', best: 'low' } }), { scenes, record: HIGH }, false)!.book.record).toEqual({ counter: 'Vies', best: 'low' });
    expect(joinLevels(book(1, { record: HIGH }), { scenes }, true)!.book).not.toHaveProperty('record');
  });

  it('dit quand il se garde, selon le jeu', () => {
    const fact = (ends: LevelFacts['ends'], counters = ['Score']): LevelFacts => ({ objects: 1, counters, ends });
    const both = { n0: fact('win'), n1: fact('win') };
    const hint = (n: number, best: 'high' | 'low', carry: string[] = [], facts: Record<string, LevelFacts> = both) => recordHint({ ...book(n, { flow: { order: 'win', carry } }), record: { counter: 'Score', best } }, facts);
    expect(hint(1, 'high')).toBe('Gardé à chaque fin de partie, gagnée ou perdue.');
    expect(hint(1, 'low')).toBe('Gardé quand la partie est gagnée (perdre vite n’est pas un record).');
    expect(hint(2, 'high')).toMatch(/^Un record par niveau, parce que « Score » repart à chaque niveau\. Gardé à chaque fin/);
    expect(hint(2, 'high', ['Score'])).toMatch(/^Un record pour tout le jeu\. Gardé à chaque fin/);
    expect(hint(2, 'low', ['Score'])).toBe('Un record pour tout le jeu. Gardé quand on finit le dernier niveau.');
    expect(hint(2, 'high', [], { n0: fact('never'), n1: fact('visit', []) })).toMatch(/^Aucune partie ne finit encore/);
  });
});
