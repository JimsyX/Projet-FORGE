import { MemoryStorage } from '@eco/core';
import { completeWithDefaults, createForge, STARTERS } from '@eco/forge';
import { contentKey, countCopies, isModel, memoryStore, PLAY_LIMITS, playProblems, playSoundKeys, readGame, writeGame, type EditorObject, type GameScene, type PlayAction, type PlayRule } from '@eco/engine';
import { describe, expect, it } from 'vitest';
import { LevelShelf, readBook } from '../src/views/engine/levels.ts';
import { ModelShelf, type KeptModel } from '../src/views/engine/models.ts';
import { createReadyGame } from '../src/views/ready/create.ts';
import { FIRST_BOMBS, fruitRain, STAGES } from '../src/views/ready/fruit-rain.ts';
import { READY_GAMES, readyGame } from '../src/views/ready/list.ts';
import { BOUNCE, COIN_POINTS, GRAVITY, JUMP, LIFT, MONSTER_POINTS, platformGame, SPEED, SPRING, WATER } from '../src/views/ready/platform-game.ts';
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
      expect(bytes.length, ready.id).toBeLessThan(350_000);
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

  it('les personnages bougent : le héros saute de joie quand il gagne, et tombe quand il perd (14p-4)', () => {
    for (const game of [treasureHunt(), platformGame()])
      for (const { name, play } of game.scenes) {
        expect(play!.lively, name).toBe(true);
        const endings = play!.rules.flatMap((r) => r.actions.flatMap((a) => (a.kind === 'end' ? [[a.win, r.actions.find((x) => x.kind === 'gesture')]] : [])));
        expect(endings, name).toEqual([
          [true, { kind: 'gesture', target: { kind: 'hero' }, gesture: 'cheer' }],
          [false, { kind: 'gesture', target: { kind: 'hero' }, gesture: 'fall' }],
        ]);
      }
    // Rien n'a de jambes dans la pluie de fruits : elle s'ouvre encore dans un Boreal plus ancien.
    expect(fruitRain().scenes[0]!.play).not.toHaveProperty('lively');
    expect(fruitRain().scenes[0]!.play).not.toHaveProperty('gait');
  });

  it('on marche juste : avec de l’élan au jardin, au doigt près dans le jeu de plateforme (14q-4)', () => {
    expect(treasureHunt().scenes.map((s) => s.play!.gait)).toEqual(['smooth', 'smooth', 'smooth']);
    expect(new Set(platformGame().scenes.map((s) => s.play!.gait))).toEqual(new Set(['quick']));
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

  it('cap sur le drapeau : tout s’atteint en sautant, avec de la marge, et rien n’est posé dans le vide', () => {
    const game = platformGame();
    expect(game.scenes.map((s) => s.play!.angle)).toEqual(['side', 'side', 'side']);
    for (const scene of game.scenes) {
      const { objects, play } = scene;
      const patrol = new Map(actions(scene).flatMap((a) => (a.kind === 'patrol' && a.target.kind === 'object' ? [[a.target.id, a.by] as const] : [])));
      // Où se poser : d'où à où, à quelle hauteur, et de combien on monte en sautant de là.
      const spots = objects
        .filter((o) => ['Sol', 'Planche', 'Ressort'].includes(o.group ?? '') && !/^(Terre|Butte|Dessus)/.test(o.name))
        .map((o) => {
          const by = patrol.get(o.id) ?? [0, 0, 0];
          const [x, top] = [o.position[0], o.position[1] + o.size[1]];
          return { o, from: Math.min(x, x + by[0]) - o.size[0] / 2, to: Math.max(x, x + by[0]) + o.size[0] / 2, low: Math.min(top, top + by[1]), high: Math.max(top, top + by[1]), jump: o.group === 'Ressort' ? SPRING : JUMP };
        });
      type Spot = (typeof spots)[number];
      const air = (jump: number, up: number) => (up < jump ? Math.sqrt((2 * jump) / GRAVITY) + Math.sqrt((2 * (jump - up)) / GRAVITY) : 0);
      // Avec un quart de marge : on ne demande jamais le saut parfait.
      const reaches = (a: Spot, b: Spot) => {
        const up = b.low - a.high;
        return up <= a.jump * 0.85 && Math.max(b.from - a.to, a.from - b.to, 0) <= SPEED * air(a.jump, up) * 0.75;
      };
      const hero = objects.find((o) => o.id === play!.hero!.object)!;
      const seen = new Set(spots.filter((s) => s.from < hero.position[0] && hero.position[0] < s.to && s.low === LIFT));
      expect(seen.size, scene.name).toBe(1);
      for (const a of seen) for (const b of spots) if (reaches(a, b)) seen.add(b);
      expect(spots.filter((s) => !seen.has(s)).map((s) => s.o.name), scene.name).toEqual([]);
      // Chaque pièce est à portée d'un endroit où l'on se pose.
      const near = (o: EditorObject) => [...seen].some((s) => { const up = o.position[1] - s.high; return up < s.jump + 400 && up > -400 && Math.max(s.from - o.position[0], o.position[0] - s.to, 0) < (SPEED * air(s.jump, Math.min(up, s.jump - 1))) / 2; });
      expect(objects.filter((o) => o.group === 'Pièce' && !near(o)).map((o) => o.name), scene.name).toEqual([]);
      // Sous une planche, il y a la place de passer (sinon, elle arrêterait le héros).
      for (const p of spots.filter((s) => s.o.group === 'Planche'))
        for (const under of spots.filter((s) => s.o.group === 'Sol' && s.from < p.to && p.from < s.to && s.low < p.low)) expect(p.low - p.o.size[1] - under.low, `${scene.name}, ${p.o.name}`).toBeGreaterThan(hero.size[1] + 50);
      // Les drapeaux et les monstres sont posés sur le sol, et un monstre n'en sort jamais.
      for (const o of objects.filter((x) => ['Monstre', 'Piquant', 'Reprise'].includes(x.group ?? '') || x.name === 'Drapeau d’arrivée')) {
        const ends = [o.position[0], o.position[0] + (patrol.get(o.id)?.[0] ?? 0)];
        expect(spots.some((s) => s.low === o.position[1] && ends.every((x) => s.from + o.size[0] / 2 <= x && x <= s.to - o.size[0] / 2)), `${scene.name}, ${o.name}`).toBe(true);
      }
      // L'eau est sous tous les sols, et va d'un bout à l'autre.
      const water = objects.find((o) => o.name === 'Eau')!;
      expect(water.position[1] + water.size[1]).toBe(WATER + LIFT);
      expect(Math.min(...spots.map((s) => s.low))).toBeGreaterThan(WATER + LIFT + 1_000);
      expect(objects.filter((o) => o.group === 'Reprise').length, scene.name).toBeGreaterThan(0);
      // Rebondir sur un monstre permet de repasser au-dessus de lui.
      expect(BOUNCE).toBeGreaterThan(objects.find((o) => o.group === 'Monstre')!.size[1]);
    }
    // Les trois vies reviennent à chaque niveau, les points s'ajoutent d'un niveau à l'autre.
    expect(game.flow).toEqual({ order: 'win', carry: ['Points'] });
    const most = game.scenes.flatMap((s) => s.objects).reduce((sum, o) => sum + (o.group === 'Pièce' ? COIN_POINTS : o.group === 'Monstre' ? MONSTER_POINTS : 0), 0);
    expect(most).toBeGreaterThan(50);
  });

  it('la carte « Plateforme 2D » ouvre un jeu prêt', () => {
    const cards = STARTERS.filter((s) => s.ready !== undefined);
    expect(cards.map((s) => s.name)).toEqual(['Plateforme 2D']);
    for (const s of cards) expect(readyGame(s.ready)?.projectName).toBe(s.projectName);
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
