import { describe, expect, it } from 'vitest';
import { makeStorage } from '../src/box/keep.ts';
import { readWebApp, WebAppShelf, type Drawer, type Kept, type KeptBase, type StoredApp, type WebApp } from '../src/index.ts';
import { packZip } from './zip.ts';

describe('le localStorage d’un projet', () => {
  it('se comporte comme celui du navigateur', () => {
    const said: unknown[] = [];
    const store = makeStorage([['a', '1']], (key, value) => said.push([key, value]));
    store.setItem('b', 2 as unknown as string);
    store.c = 'trois';
    expect([store.length, store.getItem('a'), store.b, store['c'], store.getItem('rien'), store.rien, store.key(0), store.key(9)]).toEqual([3, '1', '2', 'trois', null, undefined, 'a', null]);
    expect(Object.keys(store)).toEqual(['a', 'b', 'c']);
    expect(['a' in store, 'z' in store, JSON.stringify(store)]).toEqual([true, false, '{"a":"1","b":"2","c":"trois"}']);
    delete store.c;
    store.removeItem('b');
    store.setItem('a', '1');
    store.clear();
    store.clear();
    expect(said).toEqual([['b', '2'], ['c', 'trois'], ['c', null], ['b', null], [null, null]]);
  });
  it('n’écrase pas ses propres gestes, et refuse ce qui déborde', () => {
    const store = makeStorage([]);
    store.setItem('getItem', 'x');
    expect(typeof store.getItem).toBe('function');
    expect(store.getItem('getItem')).toBe('x');
    expect(() => store.setItem('gros', 'x'.repeat(6 * 1024 * 1024))).toThrow(expect.objectContaining({ name: 'QuotaExceededError' }) as Error);
    store.setItem('gros', 'x'.repeat(4 * 1024 * 1024));
    store.setItem('gros', 'y'.repeat(4 * 1024 * 1024));
    expect(store.getItem('gros')![0]).toBe('y');
  });
});

/** Une armoire en mémoire. */
function memoryStore<T>(): Drawer<T> {
  const items = new Map<string, T>();
  return { get: async (k) => items.get(k), put: async (k, v) => void items.set(k, v), delete: async (k) => void items.delete(k), keys: async () => [...items.keys()].sort() };
}

describe('ranger un projet web', () => {
  it('garde le projet et sa progression à part, et retire les deux ensemble', async () => {
    const apps = memoryStore<WebApp>();
    const saves = memoryStore<Kept>();
    const shelf = new WebAppShelf(apps, saves);
    const app = await readWebApp(new Blob([packZip({ 'index.html': '<title>Jeu</title>' }) as BlobPart]));
    await shelf.put('p1', app);
    await shelf.keep('p1').write({ niveau: '3' });
    await shelf.keep('p2').write({ niveau: '1' });
    expect((await shelf.get('p1'))!.name).toBe('Jeu');
    expect(await shelf.keep('p1').read()).toEqual({ niveau: '3' });
    await shelf.remove('p1');
    expect([await shelf.get('p1'), await shelf.keep('p1').read(), await shelf.keep('p2').read()]).toEqual([undefined, undefined, { niveau: '1' }]);
    // Ne plus rien garder, c'est ne plus rien ranger.
    await shelf.keep('p2').write({});
    expect(await saves.keys()).toEqual([]);
  });
  it('garde ses bases de données à côté, les efface et les remet avec le reste', async () => {
    const saves = memoryStore<Kept | KeptBase>();
    const shelf = new WebAppShelf(memoryStore<WebApp>(), saves);
    const base = (name: string): KeptBase => ({ name, version: 1, stores: [{ name: 's', keyPath: null, autoIncrement: false, next: 0, indexes: [], records: [['k', name]] }] });
    expect(await shelf.hasSaved('p1')).toBe(false);
    const place = shelf.keep('p1');
    await place.writeBase('parties', base('parties'));
    await place.writeBase('réglages/son', base('réglages/son'));
    await shelf.keep('p10').writeBase('parties', base('autre jeu'));
    expect(await shelf.hasSaved('p1')).toBe(true);
    expect((await place.readBases()).map((b) => b.name).sort()).toEqual(['parties', 'réglages/son']);
    await place.write({ niveau: '3' });
    const before = await shelf.saved('p1');
    await shelf.erase('p1');
    expect([await shelf.hasSaved('p1'), await place.read(), await place.readBases()]).toEqual([false, undefined, []]);
    await shelf.restore('p1', before);
    expect(await shelf.saved('p1')).toEqual(before);
    await place.writeBase('parties', undefined);
    expect((await place.readBases()).map((b) => b.name)).toEqual(['réglages/son']);
    await shelf.remove('p1');
    expect((await shelf.keep('p10').readBases())[0]!.stores[0]!.records).toEqual([['k', 'autre jeu']]);
  });
  it('range les octets là où les « Blob » sont refusés (Safari en navigation privée), et rend le même projet', async () => {
    const apps = memoryStore<StoredApp>();
    const picky: Drawer<StoredApp> = { ...apps, put: async (k, v) => (v.files.some((f) => 'blob' in f) ? Promise.reject(new Error('Blob refusé')) : apps.put(k, v)) };
    const shelf = new WebAppShelf(picky, memoryStore<Kept>());
    const app = await readWebApp(new Blob([packZip({ 'index.html': '<title>Jeu</title>', 'a.css': 'p{}' }) as BlobPart]));
    await shelf.put('p1', app);
    const back = (await shelf.get('p1'))!;
    expect({ ...back, files: [] }).toEqual({ ...app, files: [] });
    expect(await Promise.all(back.files.map(async (f) => [f.path, f.type, f.blob.type, await f.blob.text()]))).toEqual(await Promise.all(app.files.map(async (f) => [f.path, f.type, f.blob.type, await f.blob.text()])));
    // Un appareil vraiment plein refuse les deux, et le dit.
    await expect(new WebAppShelf({ ...apps, put: () => Promise.reject(new Error('plein')) }, memoryStore<Kept>()).put('p2', app)).rejects.toThrow('plein');
  });
});
