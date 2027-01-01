import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { BASE, PRESETS, printOf, readLibrary, type Library, type Recipe } from '@boreal/characters-core';
import { AssetLoadError, contentKey, EDITOR_LIMITS, memoryStore, type AssetFile, type EditorObject } from '@eco/engine';
import { beforeAll, describe, expect, it } from 'vitest';
import { canPull, FACE_ZONES, metres, pulled, wordOf } from '../src/views/characters/choices.ts';
import { attachFaceGestures } from '../src/views/characters/gestures.ts';
import { gamesWith, renewed, updateInGame } from '../src/views/characters/in-games.ts';
import { addCharacter, CHARACTER_PLACE_KEY, CHARACTERS_AT_KEY, CHARACTERS_KEY, checkStamp, cleanCharacterName, keepCharacter, loadCharacters, MAX_CHARACTERS, queueCharacter, recoverCharacters, removeCharacter, restoreCharacter, saveCharacters, stampOf, takeCharacter, type CharactersCopy, type CharacterStamp } from '../src/views/characters/shelf.ts';
import { CharacterStage, type StageEngine } from '../src/views/characters/stage.ts';
import type { Look } from '../src/views/characters/studio.ts';
import { addLevel, LevelShelf } from '../src/views/engine/levels.ts';
import { MODELS_INDEX_KEY, ModelShelf, type KeptModel } from '../src/views/engine/models.ts';

/** Un localStorage en mémoire ; `full` : il refuse d'écrire. */
function memoryLocal(full = false) {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new Error('quota');
      items.set(k, v);
    },
    removeItem: (k: string) => void items.delete(k),
    key: (i: number) => [...items.keys()][i] ?? null,
    get length() {
      return items.size;
    },
  };
}
const omar = PRESETS[1]!.recipe;

describe('mes personnages, gardés sur l’appareil (14q-3b)', () => {
  it('garde la recette, la retrouve, la change, la supprime et la remet', () => {
    const store = memoryLocal();
    expect(loadCharacters(store)).toEqual([]);
    const ines = addCharacter('  Inès \u0007 ', BASE, store, 10)!;
    const other = addCharacter('Omar', omar, store, 20)!;
    expect(ines).toMatchObject({ name: 'Inès', recipe: BASE, created: 10, updated: 10 });
    // Le plus récent en tête ; quelques centaines d'octets chacun.
    expect(loadCharacters(store).map((c) => c.name)).toEqual(['Omar', 'Inès']);
    expect(store.items.get(CHARACTERS_KEY)!.length).toBeLessThan(1500);
    expect(keepCharacter(ines.id, { recipe: { ...BASE, height: 0.9 } }, store, 30)).toBe(true);
    expect(keepCharacter(ines.id, { name: '   ' }, store, 31)).toBe(true);
    expect(loadCharacters(store)[0]).toMatchObject({ id: ines.id, name: 'Sans nom', recipe: { height: 0.9 }, created: 10, updated: 31 });
    const gone = removeCharacter(other.id, store)!;
    expect(removeCharacter(other.id, store)).toBeNull();
    expect(keepCharacter(other.id, { name: 'Fantôme' }, store)).toBe(false);
    expect(restoreCharacter(gone, store)).toBe(true);
    expect(loadCharacters(store).map((c) => c.id)).toEqual([ines.id, other.id]);
  });

  it('dit quand l’appareil refuse, et ne dépasse pas la limite', () => {
    expect(addCharacter('Inès', BASE, memoryLocal(true))).toBeNull();
    expect(queueCharacter('a', memoryLocal(true))).toBe(false);
    const store = memoryLocal();
    const list = Array.from({ length: MAX_CHARACTERS }, (_, i) => ({ id: `p${i}`, name: 'P', recipe: {}, created: 0, updated: i }));
    store.setItem(CHARACTERS_KEY, JSON.stringify(list));
    expect(addCharacter('Un de trop', BASE, store)).toBeNull();
    expect(loadCharacters(store)).toHaveLength(MAX_CHARACTERS);
  });

  it('se remet d’une liste abîmée sans rien inventer', () => {
    const store = memoryLocal();
    for (const text of ['{', 'null', '{"a":1}', '3']) {
      store.setItem(CHARACTERS_KEY, text);
      expect(loadCharacters(store)).toEqual([]);
    }
    store.setItem(CHARACTERS_KEY, JSON.stringify([null, 4, { id: '../x', recipe: {} }, { id: 'bon', name: 5, recipe: { outfit: 'rien', height: 9 }, created: -3, updated: 'x' }, { id: 'bon', recipe: {} }, { id: 'sans' }]));
    const [only, ...rest] = loadCharacters(store);
    expect(rest).toEqual([]);
    // Une tenue inconnue devient la tenue de sport : jamais « rien ».
    expect(only).toMatchObject({ id: 'bon', name: 'Sans nom', recipe: { outfit: 'ajustee', height: 1 }, created: 0, updated: 0 });
    expect(cleanCharacterName('é'.repeat(80))).toHaveLength(24);
  });

  it('retrouve les derniers gestes quand Forge a été fermé avant qu’Android les écrive', async () => {
    const store = memoryLocal();
    const copy = memoryStore<CharactersCopy>();
    const ines = { id: 'a1', name: 'Inès', recipe: BASE, created: 1, updated: 1 };
    saveCharacters([ines], store, copy);
    const written = new Map(store.items);
    saveCharacters([{ ...ines, recipe: { ...BASE, height: 0.9 } }], store, copy);
    // Rien de perdu : rien à reprendre.
    expect(await recoverCharacters(store, copy)).toBe(false);
    // Le disque n'a reçu que le premier rangement ; la base a tout.
    store.items.clear();
    written.forEach((v, k) => store.items.set(k, v));
    expect(await recoverCharacters(store, copy)).toBe(true);
    expect(loadCharacters(store)[0]!.recipe.height).toBe(0.9);
    expect(await recoverCharacters(store, copy)).toBe(false);
    // Même une heure qui recule ne fait pas passer l'ancien pour le plus récent.
    store.setItem(CHARACTERS_AT_KEY, String(Date.now() + 1e9));
    saveCharacters([], store, copy);
    expect((await copy.get('list'))!.at).toBeGreaterThan(Date.now() + 1e8);
    // Une base abîmée ou refusée ne change rien.
    await copy.put('list', { at: 'x' } as never);
    expect(await recoverCharacters(store, copy)).toBe(false);
    expect(await recoverCharacters(store, { ...copy, get: () => Promise.reject(new Error('refusé')) })).toBe(false);
    expect(loadCharacters(store)).toEqual([]);
  });

  it('attend l’éditeur de scène, une seule fois', () => {
    const store = memoryLocal();
    const ines = addCharacter('Inès', BASE, store)!;
    expect(takeCharacter(store)).toBeNull();
    queueCharacter(ines.id, store);
    expect(takeCharacter(store)?.id).toBe(ines.id);
    expect(takeCharacter(store)).toBeNull();
    queueCharacter('supprimé', store);
    expect(takeCharacter(store)).toBeNull();
    expect(store.items.has(CHARACTER_PLACE_KEY)).toBe(false);
  });

  it('relit avec prudence la version gardée dans un jeu', () => {
    const stamp = stampOf({ id: 'a1', recipe: BASE }, [0.5, 1.63, 0.3]);
    expect(checkStamp(JSON.parse(JSON.stringify(stamp)))).toEqual(stamp);
    expect(stamp.print).toBe(printOf(BASE));
    for (const bad of [null, 3, {}, { ...stamp, id: 'A/..' }, { ...stamp, print: 'x'.repeat(41) }, { ...stamp, extent: [1, 2] }, { ...stamp, extent: [1, 0, 1] }, { ...stamp, extent: [1, '2', 1] }]) expect(checkStamp(bad)).toBeNull();
  });
});

describe('régler son personnage', () => {
  it('tire une partie du visage vers l’extérieur ou vers le haut, des deux côtés pareil', () => {
    const right = pulled(BASE, 'joues', 1, 55, 0);
    expect(right.fine).toEqual({ 'cheek-volume': 0.5 });
    expect(pulled(BASE, 'joues', -1, -55, 0).fine).toEqual(right.fine);
    // Vers le bas : le menton s'allonge. Un doigt qui tremble ne change rien.
    expect(pulled(BASE, 'menton', 1, 2, 110).fine).toEqual({ 'chin-height': 1 });
    expect(pulled(BASE, 'nez', 1, 3, -3).fine).toEqual({});
    // Jamais au-delà des réglages, et toujours depuis le départ du geste.
    expect(pulled({ ...BASE, fine: { 'nose-scale-horiz': 0.8 } }, 'nez', 1, 999, 0).fine).toEqual({ 'nose-scale-horiz': 1 });
    expect(pulled(BASE, 'toString', 1, 50, 50)).toBe(BASE);
    expect(FACE_ZONES.filter((z) => canPull(z.id)).every((z) => z.pull)).toBe(true);
    expect([canPull(null), canPull('constructor'), canPull('visage')]).toEqual([false, false, false]);
  });

  it('dit chaque réglage en mots', () => {
    const wide = { less: 'étroit', more: 'large', both: true };
    expect([-1, -0.3, 0.1, 0.4, 1].map((v) => wordOf(wide, v))).toEqual(['étroit', 'plutôt étroit', 'au milieu', 'plutôt large', 'large']);
    expect([0, 0.5, 1].map((v) => wordOf({ ...wide, both: false }, v))).toEqual(['étroit', 'au milieu', 'large']);
    expect([0, 0.35].map((v) => wordOf({ less: '', more: '', both: false }, v))).toEqual(['pas du tout', '35 %']);
    expect(metres(1.634)).toBe('1,63 m');
  });

  it('un doigt modèle, un doigt à côté tourne, deux doigts zooment et annulent le modelage', () => {
    const on = new Map<string, (e: unknown) => void>();
    const target = { addEventListener: (k: string, f: (e: unknown) => void) => on.set(k, f), removeEventListener: (k: string) => on.delete(k), getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 100 }) } as unknown as HTMLElement;
    const said: unknown[] = [];
    let caught = true;
    const stop = attachFaceGestures(
      { orbit: (x, y) => (said.push(['tourne', x, y]), true), zoom: (f) => (said.push([f < 1 ? 'approche' : 'recule']), true) },
      target,
      { start: (x, y) => (said.push(['pose', x, y]), caught), pull: (x, y) => said.push(['tire', x, y]), end: (undo) => said.push(['fin', undo]) },
    );
    const at = (kind: string, id: number, x: number, y: number) => on.get(kind)!({ pointerId: id, clientX: x, clientY: y, button: 0 });
    at('pointerdown', 1, 150, 25);
    at('pointermove', 1, 160, 20);
    at('pointermove', 1, 170, 25);
    at('pointerup', 1, 170, 25);
    expect(said.splice(0)).toEqual([['pose', 0.5, 0.5], ['tire', 10, -5], ['tire', 20, 0], ['fin', false]]);
    at('pointerdown', 1, 100, 50);
    at('pointerdown', 2, 120, 50);
    at('pointermove', 2, 160, 50);
    at('pointerup', 2, 160, 50);
    at('pointerup', 1, 100, 50);
    expect(said.splice(0)).toEqual([['pose', 0, 0], ['fin', true], ['approche']]);
    caught = false;
    at('pointerdown', 3, 10, 10);
    at('pointermove', 3, 15, 12);
    at('pointercancel', 3, 15, 12);
    expect(said.splice(0)).toEqual([['pose', -0.9, 0.8], ['tourne', 5, 2]]);
    // Le clic droit n'attrape rien.
    on.get('pointerdown')!({ pointerId: 4, clientX: 0, clientY: 0, button: 2 });
    expect(said).toEqual([]);
    stop();
    expect(on.size).toBe(0);
  });
});

describe('un personnage et les jeux où il est', () => {
  const stamp = (print: string, tall: number): CharacterStamp => ({ id: 'ines', print, extent: [0.5, tall, 0.25] });
  const file = (n: number): AssetFile => ({ name: 'Inès.glb', bytes: new Uint8Array(12).fill(n) });
  const person = (id: number, asset: string, extra: Partial<EditorObject> = {}): EditorObject => ({ id, name: 'Inès', kind: 'asset', asset, position: [1000, 0, 0], yaw: 30, size: [500, 1600, 250], color: '#e07a5f', ...extra });
  async function shelves() {
    const local = memoryLocal();
    const [levels, models] = [new LevelShelf(memoryStore<string>(), local), new ModelShelf(memoryStore<KeptModel>(), local)];
    const [old, keyOld] = [file(1), contentKey(file(1).bytes)];
    await models.keep({ key: keyOld, files: [old], character: stamp('v1', 1.6) });
    await models.keep({ key: 'chaise', files: [{ name: 'chaise.glb', bytes: new Uint8Array(3) }] });
    const book = addLevel(await levels.book('jeu'));
    await levels.saveBook('jeu', book);
    const second = book.levels[1]!.id;
    await levels.saveScene('jeu', 'main', { objects: [person(1, keyOld), person(2, keyOld, { size: [1000, 3200, 500] }), person(3, 'chaise')] });
    await levels.saveScene('jeu', second, { objects: [person(1, keyOld)] });
    await levels.saveScene('ailleurs', 'main', { objects: [person(1, keyOld)] });
    return { local, levels, models, keyOld, second };
  }

  it('retrouve où il est, et si sa version y est à jour', async () => {
    const { levels, models, second } = await shelves();
    const uses = await gamesWith('ines', 'v1', ['vide', 'jeu'], levels, models);
    expect(uses).toEqual([{ project: 'jeu', levels: ['main', second], count: 3, stale: false }]);
    expect((await gamesWith('ines', 'v2', ['jeu'], levels, models))[0]!.stale).toBe(true);
    expect(await gamesWith('omar', 'v1', ['jeu'], levels, models)).toEqual([]);
  });

  it('se met à jour dans ce jeu, à la même place et dans les mêmes proportions ; les autres jeux gardent le leur', async () => {
    const { levels, models, keyOld, second } = await shelves();
    const [use] = await gamesWith('ines', 'v2', ['jeu'], levels, models);
    expect(await updateInGame(use!, file(2), stamp('v2', 1.8), levels, models)).toBe(3);
    const key = contentKey(file(2).bytes);
    const { objects } = await levels.scene('jeu', 'main');
    expect(objects[0]).toMatchObject({ asset: key, position: [1000, 0, 0], yaw: 30, size: [500, 1800, 250] });
    // Celui qui avait été agrandi le reste.
    expect(objects[1]!.size).toEqual([1000, 3600, 500]);
    expect(objects[2]!.asset).toBe('chaise');
    expect((await levels.scene('jeu', second)).objects[0]!.asset).toBe(key);
    expect((await levels.scene('ailleurs', 'main')).objects[0]!.asset).toBe(keyOld);
    expect((await gamesWith('ines', 'v2', ['jeu', 'ailleurs'], levels, models)).map((u) => u.stale)).toEqual([false, true]);
    // L'ancienne version sert encore ailleurs : gardée. Une fois remplacée partout, elle rend sa place, seule.
    expect(models.has(keyOld)).toBe(true);
    const [last] = await gamesWith('ines', 'v2', ['ailleurs'], levels, models);
    await updateInGame(last!, file(2), stamp('v2', 1.8), levels, models);
    expect(models.list().map((e) => e.key).sort()).toEqual(['chaise', key].sort());
  });

  it('ne change aucun niveau si la nouvelle version n’a pas pu être gardée', async () => {
    const { local, levels, models, keyOld } = await shelves();
    const [use] = await gamesWith('ines', 'v2', ['jeu'], levels, models);
    const list = JSON.parse(local.items.get(MODELS_INDEX_KEY)!);
    local.items.set(MODELS_INDEX_KEY, JSON.stringify([...list, { key: 'gros', name: 'gros.glb', bytes: 256 * 1024 * 1024 }]));
    await expect(updateInGame(use!, file(2), stamp('v2', 1.8), levels, models)).rejects.toThrow('plus de place');
    expect((await levels.scene('jeu', 'main')).objects[0]!.asset).toBe(keyOld);
  });

  it('reste dans les tailles permises', () => {
    const { minSizeMm, maxSizeMm } = EDITOR_LIMITS;
    const grown = renewed(person(1, 'a', { size: [minSizeMm, maxSizeMm, 200] }), stamp('v1', 1.6), { ...stamp('v2', 1.8), extent: [0.4, 1.8, 0.25] }, 'b');
    expect(grown.size).toEqual([minSizeMm, maxSizeMm, 200]);
  });
});

describe('le personnage montré pendant qu’on le crée', () => {
  let library: Library;
  beforeAll(async () => {
    const raw = gunzipSync(await readFile(new URL('../../../boreal/characters/core/data/corps.bin', import.meta.url)));
    library = readLibrary(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
  });

  /** Un moteur de papier : il note ce qu'on lui donne. */
  function setup() {
    const said: string[] = [];
    let shown = -1;
    let refuse = false;
    let next = 0;
    const engine = {
      loadAsset: (f: AssetFile) => (said.push(`charge ${f.name}`), ++next),
      showAsset: (id: number, o?: { real?: boolean }) => (said.push(`montre ${o?.real}`), (shown = id), true),
      releaseAsset: (id: number) => void said.push(`oublie ${id}`),
      stats: () => ({ shownAsset: shown }),
      assetInfo: () => ({ status: 'ready', extent: [0.5, 1.7, 0.3] }),
      reshapeAsset: (bytes: Uint8Array) => {
        if (refuse) throw new AssetLoadError('other-model', 'non');
        said.push(`remodèle ${bytes.length > 0}`);
      },
      aimAsset: () => ({ from: [0, 1.5, 3], toward: [0, 0, -1] }),
    } as unknown as StageEngine;
    const asked: string[][] = [];
    const stage = new CharacterStage(
      engine,
      library,
      async (keys) => {
        const list = [...keys];
        asked.push(list);
        return new Map<string, Look>(list.map((key) => [key, { color: { key, type: 'image/jpeg', bytes: new Uint8Array(4) } }]));
      },
      async () => undefined,
    );
    const show = (recipe: Recipe, sliding = false) => stage.show({ recipe, name: 'Inès', sliding });
    return { stage, said, asked, show, refuse: (v: boolean) => (refuse = v) };
  }

  it('un curseur ne le recharge jamais, une tenue ne relit que ses images', async () => {
    const { stage, said, asked, show } = setup();
    await show(BASE);
    expect(said).toEqual(['charge Inès.glb', 'montre true']);
    for (const height of [0.6, 0.7]) await show({ ...BASE, height }, true);
    await show({ ...BASE, height: 0.7 });
    expect(stage.counts).toEqual({ full: 1, light: 3 });
    expect(asked).toHaveLength(1);
    expect(stage.height).toBeGreaterThan(1.6);
    await show({ ...BASE, height: 0.7, outfit: 'female_sportsuit01', topWear: 'female_sportsuit01', bottomWear: 'female_sportsuit01' });
    expect(stage.counts).toEqual({ full: 1, light: 4 });
    expect(asked[1]!.every((k) => k.includes('female_sportsuit01'))).toBe(true);
    // Un chapeau de plus : un morceau de plus, il est rechargé.
    await show({ ...BASE, hat: 'fedora01' });
    expect(stage.counts.full).toBe(2);
    stage.close();
    expect(said.at(-1)).toMatch(/^oublie/);
  });

  it('une peau qui change est ébauchée tant que le curseur glisse, puis finie', async () => {
    const { stage, asked, show } = setup();
    await show(BASE);
    // Un curseur qui ne touche pas sa peau ne la relit pas, même ébauchée.
    await show({ ...BASE, weight: 0.7 }, true);
    expect(asked).toHaveLength(1);
    for (const freckles of [0.2, 0.4]) await show({ ...BASE, freckles }, true);
    await show({ ...BASE, freckles: 0.4 });
    // Son corps et sa bouche ont la même image : une seule est faite.
    const skins = asked.slice(1).map((keys) => [...new Set(keys)]);
    expect(skins.map((keys) => keys.length)).toEqual([1, 1, 1]);
    expect(skins.map(([key]) => key!.startsWith('ébauche '))).toEqual([true, true, false]);
    expect(new Set(skins.flat()).size).toBe(3);
    expect(stage.counts).toEqual({ full: 1, light: 4 });
  });

  it('se recharge en entier quand le moteur ne le reconnaît plus, sans s’arrêter', async () => {
    const { stage, show, refuse } = setup();
    await show(BASE);
    refuse(true);
    await show({ ...BASE, height: 0.8 });
    expect(stage.counts).toEqual({ full: 2, light: 0 });
  });

  it('de plusieurs demandes rapprochées, montre la dernière', async () => {
    const { stage, show } = setup();
    await Promise.all([show(BASE), show({ ...BASE, height: 0.1 }), show({ ...BASE, height: 1 })]);
    expect(stage.counts).toEqual({ full: 1, light: 1 });
    expect(stage.height).toBeGreaterThan(1.75);
  });

  it('dit quelle partie du visage est touchée, et le mesure', async () => {
    const { stage, show } = setup();
    expect(stage.touch(0, 0)).toBeNull();
    await show(BASE);
    // À hauteur de sa bouche ou de son nez : une partie que l'on peut tirer.
    expect(canPull(stage.touch(0, 0))).toBe(true);
    expect(await stage.measure({ name: 'Inès.glb', bytes: new Uint8Array(4) })).toEqual([0.5, 1.7, 0.3]);
  });
});
