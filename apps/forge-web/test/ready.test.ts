import { MemoryStorage } from '@eco/core';
import { completeWithDefaults, createForge } from '@eco/forge';
import { contentKey, countCopies, isModel, memoryStore, PLAY_LIMITS, playProblems, playSoundKeys, readGame, writeGame, type EditorObject, type GameScene, type PlayAction, type PlayRule } from '@eco/engine';
import { describe, expect, it } from 'vitest';
import { LevelShelf, readBook } from '../src/views/engine/levels.ts';
import { ModelShelf, type KeptModel } from '../src/views/engine/models.ts';
import { createReadyGame } from '../src/views/ready/create.ts';
import { FIRST_BOMBS, fruitRain, STAGES } from '../src/views/ready/fruit-rain.ts';
import { READY_GAMES, readyGame } from '../src/views/ready/list.ts';
import { treasureHunt } from '../src/views/ready/treasure-hunt.ts';

const memoryLocal = () => {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
    key: (i: number) => [...items.keys()][i] ?? null,
    get length() {
      return items.size;
    },
  };
};
const actions = (scene: GameScene): PlayAction[] => scene.play!.rules.flatMap((r) => r.actions);

/** Les endroits où le héros peut aller à pied depuis son départ (cases de 5 cm), sans traverser ce qui est solide. */
function walkable({ objects, play }: GameScene) {
  const hero = objects.find((o) => o.id === play!.hero!.object)!;
  const radius = Math.max(hero.size[0], hero.size[2]) / 2 + 20;
  // Ce qui bouge tout seul finit par laisser le passage ; un fantôme (au sens de la physique) ne bloque rien.
  const moving = new Set(actions({ objects, play } as GameScene).flatMap((a) => ((a.kind === 'patrol' || a.kind === 'chase' || a.kind === 'flee') && a.target.kind === 'object' ? [a.target.id] : [])));
  const solids = objects.filter((o) => o !== hero && o.body !== 'ghost' && !moving.has(o.id) && o.position[1] + o.size[1] > 0);
  const blocked = (x: number, z: number) =>
    solids.some((o) => {
      const [sin, cos] = [Math.sin((o.yaw * Math.PI) / 180), Math.cos((o.yaw * Math.PI) / 180)];
      const [dx, dz] = [x - o.position[0], z - o.position[2]];
      return Math.hypot(Math.max(0, Math.abs(dx * cos - dz * sin) - o.size[0] / 2), Math.max(0, Math.abs(dx * sin + dz * cos) - o.size[2] / 2)) < radius;
    });
  const seen = new Set<string>();
  const queue: [number, number][] = [[hero.position[0], hero.position[2]]];
  while (queue.length) {
    const [x, z] = queue.pop()!;
    const key = `${x},${z}`;
    if (seen.has(key) || blocked(x, z)) continue;
    // Dehors : une haie manque.
    if (Math.abs(x) > 6000 || Math.abs(z) > 6000) return { reaches: () => false, outside: true };
    seen.add(key);
    for (const [dx, dz] of [[50, 0], [-50, 0], [0, 50], [0, -50]] as const) queue.push([x + dx, z + dz]);
  }
  const places = [...seen].map((k) => k.split(',').map(Number) as [number, number]);
  return { reaches: (o: EditorObject) => places.some(([x, z]) => Math.hypot(x - o.position[0], z - o.position[2]) < radius + Math.min(o.size[0], o.size[2]) / 2), outside: false };
}

describe('les jeux prêts à modifier (14p)', () => {
  it('chacun est complet, léger, et toujours le même', async () => {
    for (const ready of READY_GAMES) {
      const game = await ready.make();
      const bytes = writeGame(game);
      expect(Buffer.from(writeGame(await ready.make())).equals(Buffer.from(bytes)), ready.id).toBe(true);
      expect(bytes.length, ready.id).toBeLessThan(300_000);
      // Relu comme dans Boreal : rien ne manque, aucune règle à reprendre.
      const again = readGame(bytes);
      expect(again.scenes.map((s) => s.name)).toEqual(game.scenes.map((s) => s.name));
      const given = new Set(game.assets.map((a) => a.key));
      for (const scene of again.scenes) {
        expect(playProblems(scene.play!, scene.objects), scene.name).toEqual([]);
        const used = [...scene.objects.flatMap((o) => (o.asset ? [o.asset] : [])), ...playSoundKeys(scene.play!)];
        expect(used.filter((key) => !given.has(key)), scene.name).toEqual([]);
      }
      for (const a of game.assets) expect(a.key).toBe(contentKey(a.files[0]!.bytes));
      expect(ready.ideas.length).toBeGreaterThan(2);
      expect(readyGame(ready.id)).toBe(ready);
    }
    expect(readyGame('inconnu')).toBeUndefined();
    expect(readyGame(undefined)).toBeUndefined();
  });

  it('la chasse au trésor : tout se ramasse, on ne sort pas du jardin, et l’on a trois vies', () => {
    const game = treasureHunt();
    expect(game.scenes.map((s) => s.name)).toEqual(['La clairière', 'La forêt', 'Les ruines']);
    for (const scene of game.scenes) {
      const { reaches, outside } = walkable(scene);
      expect(outside, scene.name).toBe(false);
      const treasures = scene.objects.filter((o) => o.group === 'Pièce' || o.name.startsWith('Coffre'));
      expect(treasures.filter((o) => !reaches(o)).map((o) => o.name), scene.name).toEqual([]);
      // Le but est exactement le nombre de trésors du niveau.
      const goal = scene.play!.rules.find((r) => r.actions.some((a) => a.kind === 'end' && a.win))!.when;
      expect(goal).toEqual({ kind: 'counter', counter: 1, cmp: 'atLeast', value: treasures.length });
      expect(scene.play!.counters.find((c) => c.name === 'Vies')!.start).toBe(3);
      // Au départ, aucun fantôme n'est à portée du héros : on a le temps de lire.
      const hero = scene.objects[0]!;
      const far = (id: number) => {
        const o = scene.objects.find((x) => x.id === id)!;
        return Math.hypot(o.position[0] - hero.position[0], o.position[2] - hero.position[2]);
      };
      for (const a of actions(scene)) if (a.kind === 'chase' && a.target.kind === 'object') expect(far(a.target.id), scene.name).toBeGreaterThan(a.range ?? 0);
    }
    const kinds = game.scenes.map((s) => new Set(actions(s).map((a) => a.kind)));
    expect(kinds.map((k) => ['patrol', 'chase', 'flee'].filter((x) => k.has(x as PlayAction['kind'])))).toEqual([['patrol'], ['patrol', 'chase'], ['patrol', 'chase', 'flee']]);
  });

  it('la pluie de fruits : des copies tombent de la branche, et les bombes attendent les premiers points', () => {
    const game = fruitRain();
    expect(game.record).toEqual({ counter: 'Points', best: 'high' });
    const { objects, play } = game.scenes[0]!;
    // L'image ne bouge pas avec le panier, et chaque partie a son propre tirage.
    expect(play).toMatchObject({ view: 'scene', hero: { object: 1 } });
    expect(play).not.toHaveProperty('seed');
    const models = objects.filter((o) => isModel(play, o));
    expect(models.map((o) => [o.name, o.group])).toEqual([['Pomme', 'Fruit'], ['Poire', 'Fruit'], ['Orange', 'Fruit'], ['Fruit d’or', 'Fruit d’or'], ['Bombe', 'Bombe']]);
    expect(models.every((o) => o.body === 'ghost')).toBe(true);
    expect(objects.reduce((n, o) => n + countCopies(play, o), 0)).toBeLessThan(PLAY_LIMITS.maxCopies);

    const falls = play!.rules.flatMap((r) => r.actions.flatMap((a) => (a.kind === 'spawn' ? [{ r, a, what: a.what.kind === 'group' ? a.what.name : '' }] : [])));
    const branch = objects.find((o) => o.name === 'Branche')!;
    for (const { a } of falls) expect(a).toMatchObject({ at: { kind: 'object', id: branch.id }, spread: true });
    // Aucune bombe avant les premiers points, et toujours plus vite d'une étape à l'autre.
    const from = (r: PlayRule) => r.if?.flatMap((c) => (c.kind === 'counter' ? [c.value] : []))[0] ?? 0;
    const bombs = falls.filter((f) => f.what === 'Bombe');
    expect(bombs.map((f) => from(f.r))).toEqual([FIRST_BOMBS, ...STAGES]);
    const speeds = bombs.map((f) => -f.a.velocity![1]);
    expect(speeds).toEqual([...speeds].sort((x, y) => x - y));
    // On a le temps de traverser tout le couloir pendant qu'un fruit tombe, même le plus rapide.
    const wide = objects.find((o) => o.name === 'Haie du fond')!.size[0];
    for (const { a } of falls) expect(branch.position[1] / -a.velocity![1], 'chute').toBeGreaterThan(wide / play!.hero!.speed / 2);
    // Le panier passe dans le couloir, mais n'a pas la place d'y éviter un fruit.
    const basket = objects[0]!;
    expect(basket.size[2]).toBeLessThan(900);
    expect(basket.size[2]).toBeGreaterThan(900 * 0.8);
    // Tout ce qui tombe disparaît par terre : les copies ne s'accumulent pas.
    const ground = objects.find((o) => o.name === 'Sol')!.id;
    const swept = play!.rules.flatMap((r) => (r.when.kind === 'touch' && r.when.a.kind === 'object' && r.when.a.id === ground && r.when.b.kind === 'group' ? [r.when.b.name] : []));
    expect(swept.sort()).toEqual(['Bombe', 'Fruit', 'Fruit d’or']);
  });

  it('« Créer ce jeu » : un projet, ses niveaux, ses modèles et ses sons', async () => {
    const forge = createForge({ storage: new MemoryStorage() });
    await forge.start();
    const ready = READY_GAMES[0]!;
    const models = new ModelShelf(memoryStore<KeptModel>(), memoryLocal());
    const levels = new LevelShelf(memoryStore<string>(), memoryLocal());
    const project = await createReadyGame(ready, forge.core(), models, levels);
    expect(project.name).toBe('Ma chasse au trésor');
    expect((await forge.core().projects.get(project.id))?.blueprint.projectType).toBe('game');
    const kept = await levels.levels(project.id);
    const game = await ready.make();
    expect(kept.levels).toEqual(game.scenes);
    expect(kept).toMatchObject({ flow: { order: 'win', carry: ['Secondes'] }, record: { counter: 'Secondes', best: 'low' }, open: 'main' });
    expect(models.list().map((e) => e.key).sort()).toEqual(game.assets.map((a) => a.key).sort());
    // Le carnet retient les idées, jusqu'à ce qu'on les cache.
    const book = await levels.book(project.id);
    expect(book.ready).toBe(ready.id);
    expect(readBook(JSON.stringify({ ...book, ready: '<b>' }))).not.toHaveProperty('ready');
  });

  it('si l’appareil refuse les modèles, aucun projet n’est créé', async () => {
    const forge = createForge({ storage: new MemoryStorage() });
    await forge.start();
    const levels = new LevelShelf(memoryStore<string>(), memoryLocal());
    for (const [answer, words] of [['full', /plus de place/], ['failed', /Rien n’a été créé/]] as const) {
      await expect(createReadyGame(READY_GAMES[0]!, forge.core(), { keep: async () => answer }, levels)).rejects.toThrow(words);
    }
    expect(await forge.core().projects.list()).toEqual([]);
    // Sans place pour les niveaux, le message dit que le projet existe.
    const models = new ModelShelf(memoryStore<KeptModel>(), memoryLocal());
    await expect(createReadyGame(READY_GAMES[0]!, forge.core(), models, { saveScene: async () => false, saveBook: async () => true })).rejects.toThrow(/est créé, mais ses niveaux/);
  });

  it('les idées parlent de ce qui est dans le jeu', async () => {
    for (const ready of READY_GAMES) {
      const game = await ready.make();
      // Chaque groupe cité entre guillemets par une idée existe vraiment.
      const groups = new Set(game.scenes.flatMap((s) => s.objects.flatMap((o) => [o.name, ...(o.group ? [o.group] : [])])));
      for (const { how } of ready.ideas) for (const [, name] of how.matchAll(/(?:groupe|écris|règle « Quand) « ([^»]+) »/g)) expect(groups, how).toContain(name);
    }
  });

  it('le questionnaire d’un jeu prêt est complet', () => {
    for (const { pitch, genre } of READY_GAMES) expect(completeWithDefaults({ type: 'game', pitch, game_genre: genre }).answers).toMatchObject({ type: 'game', game_genre: genre });
  });
});
