import { GameFileError, memoryStore, readGame, type EditorObject } from '@eco/engine';
import { describe, expect, it } from 'vitest';
import { exportGame, gameFromScene, importGame, MAIN_SCENE } from '../src/views/engine/game-export.ts';
import { MODELS_INDEX_KEY, MODELS_MAX_BYTES, ModelShelf, type KeptModel } from '../src/views/engine/models.ts';
import { loadWithSource, sourceOf } from '../src/views/engine/sources.ts';

/** Un localStorage en mémoire. */
function memoryIndex() {
  const store = new Map<string, string>();
  return { store, getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
}

const GLB = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0]);
const chair: KeptModel = { key: '00ab-8', files: [{ name: 'Chaise.glb', bytes: GLB }], plan: { format: 'forge-plan', family: 'chaise' } };
const cube = (id: number, extra: Partial<EditorObject> = {}): EditorObject => ({ id, name: `Objet ${id}`, kind: 'cube', position: [0, 0, 0], yaw: 0, size: [500, 500, 500], color: '#e07a5f', ...extra });

describe('modèles gardés sur l’appareil (14g)', () => {
  it('garde un modèle une fois, le rend tel quel, et compte la place prise', async () => {
    const shelf = new ModelShelf(memoryStore<KeptModel>(), memoryIndex());
    expect(shelf.usage()).toEqual({ count: 0, bytes: 0 });
    expect(await shelf.keep(chair)).toBe('kept');
    expect(await shelf.keep(chair)).toBe('already');
    expect(await shelf.get(chair.key)).toEqual(chair);
    expect(await shelf.get('inconnu')).toBeUndefined();
    expect(shelf.usage()).toEqual({ count: 1, bytes: GLB.length });
    expect(shelf.list()).toEqual([{ key: chair.key, name: 'Chaise.glb', bytes: GLB.length }]);
  });

  it('dit quand la place est pleine, sans rien retirer pour en faire', async () => {
    const index = memoryIndex();
    index.store.set(MODELS_INDEX_KEY, JSON.stringify([{ key: 'gros', name: 'gros.glb', bytes: MODELS_MAX_BYTES - 4 }]));
    const shelf = new ModelShelf(memoryStore<KeptModel>(), index);
    expect(await shelf.keep(chair)).toBe('full');
    expect(shelf.list().map((e) => e.key)).toEqual(['gros']);
  });

  it('dit quand le stockage refuse, et se remet d’une fiche abîmée', async () => {
    const refusing = { ...memoryStore<KeptModel>(), put: () => Promise.reject(new Error('quota')) };
    const index = memoryIndex();
    const shelf = new ModelShelf(refusing, index);
    expect(await shelf.keep(chair)).toBe('failed');
    expect(shelf.usage().count).toBe(0);
    index.store.set(MODELS_INDEX_KEY, '{abîmé');
    expect(shelf.list()).toEqual([]);
    // La fiche dit « gardé », mais l'armoire a été vidée (données du site effacées) : il est regardé.
    const store = memoryStore<KeptModel>();
    const ghost = new ModelShelf(store, index);
    index.store.set(MODELS_INDEX_KEY, JSON.stringify([{ key: chair.key, name: 'Chaise.glb', bytes: 8 }]));
    expect(await ghost.keep(chair)).toBe('kept');
    expect(await store.get(chair.key)).toBeDefined();
  });

  it('ne retire que les modèles qu’aucune scène n’utilise, et seulement sur demande', async () => {
    const store = memoryStore<KeptModel>();
    const shelf = new ModelShelf(store, memoryIndex());
    const tree: KeptModel = { key: 'ff-3', files: [{ name: 'arbre.glb', bytes: new Uint8Array(3) }] };
    await shelf.keep(chair);
    await shelf.keep(tree);
    expect(await shelf.tidy(new Set([chair.key]))).toBe(1);
    expect(shelf.list().map((e) => e.key)).toEqual([chair.key]);
    expect(await store.get(tree.key)).toBeUndefined();
    expect(await shelf.get(chair.key)).toEqual(chair);
    // Un retrait refusé laisse le modèle noté (il sera retiré la prochaine fois).
    const stuck = new ModelShelf({ ...store, delete: () => Promise.reject(new Error('non')) }, memoryIndex());
    await stuck.keep(tree);
    expect(await stuck.tidy(new Set())).toBe(0);
    expect(stuck.usage().count).toBe(1);
  });
});

describe('jeu .forgejeu fait d’une scène (14g)', () => {
  const objects = [cube(1), cube(2, { kind: 'asset', asset: chair.key, name: 'Chaise' })];

  it('prend les modèles gardés, et se relit à l’identique', async () => {
    const shelf = new ModelShelf(memoryStore<KeptModel>(), memoryIndex());
    await shelf.keep(chair);
    const bytes = await exportGame({ name: 'BoréalFX', version: '0.1.0', objects }, shelf);
    expect(await exportGame({ name: 'BoréalFX', version: '0.1.0', objects }, shelf)).toEqual(bytes);
    const game = readGame(bytes);
    expect(game).toMatchObject({ name: 'BoréalFX', version: '0.1.0', madeWith: 'Forge', entry: MAIN_SCENE.id });
    expect(game.scenes[0]?.objects).toEqual(objects);
    expect(game.assets).toEqual([{ key: chair.key, kind: 'model', files: chair.files, plan: chair.plan }]);

    // Rouvert sur un autre appareil : la scène revient, et ses modèles y sont gardés.
    const other = new ModelShelf(memoryStore<KeptModel>(), memoryIndex());
    const opened = await importGame(bytes, other);
    expect(opened).toMatchObject({ objects, kept: 1, refused: 0 });
    expect(await other.get(chair.key)).toEqual(chair);
  });

  it('n’est pas fait s’il manque un modèle, et dit lequel', async () => {
    const shelf = new ModelShelf(memoryStore<KeptModel>(), memoryIndex());
    const error = await gameFromScene({ name: 'Jeu', version: '1.0.0', objects }, shelf).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GameFileError);
    expect((error as GameFileError).code).toBe('incomplete');
    expect((error as GameFileError).message).toContain('« Chaise »');
    // Une scène sans modèle n'en a pas besoin.
    await expect(gameFromScene({ name: 'Jeu', version: '1.0.0', objects: [cube(1)] }, shelf)).resolves.toMatchObject({ assets: [] });
  });

  it('refuse un fichier qui n’est pas un jeu', async () => {
    const shelf = new ModelShelf(memoryStore<KeptModel>(), memoryIndex());
    await expect(importGame(new TextEncoder().encode('pas un jeu'), shelf)).rejects.toBeInstanceOf(GameFileError);
    expect(shelf.usage().count).toBe(0);
  });
});

describe('origine des ressources chargées (14g)', () => {
  it('retient les fichiers de chaque ressource, moteur par moteur', () => {
    let next = 0;
    const loads: [string, string[]][] = [];
    const engine = { loadAsset: (main: { name: string }, extra: { name: string }[] = []) => (loads.push([main.name, extra.map((f) => f.name)]), ++next) };
    const other = { loadAsset: () => 99 };
    const files = [
      { name: 'arbre.gltf', bytes: new Uint8Array(2) },
      { name: 'arbre.bin', bytes: new Uint8Array(4) },
    ];
    const id = loadWithSource(engine as never, { files });
    expect(loads).toEqual([['arbre.gltf', ['arbre.bin']]]);
    expect(sourceOf(engine as never, id)).toEqual({ files });
    expect(sourceOf(other as never, id)).toBeUndefined();
    expect(() => loadWithSource(engine as never, { files: [] })).toThrow();
  });
});
