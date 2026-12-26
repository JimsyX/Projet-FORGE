import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeBases } from '../src/box/bases.ts';
import type { BoxNote, KeptBase } from '../src/box/protocol.ts';
import { BASES_LIMIT, weigh } from '../src/box/weight.ts';

/** Une boîte neuve : sa base, et ce qu'elle a dit à l'application. */
async function box(kept: KeptBase[] = []) {
  const said: BoxNote[] = [];
  // Comme un vrai port : ce qui part est une copie.
  const bases = makeBases((note) => said.push(structuredClone(note)));
  await bases.restore(kept);
  const indexedDB = bases.globals.indexedDB as IDBFactory;
  const open = (name: string, version: number, upgrade: (db: IDBDatabase, event: IDBVersionChangeEvent) => void = () => undefined) =>
    new Promise<IDBDatabase>((done, fail) => {
      const asked = indexedDB.open(name, version);
      asked.onupgradeneeded = (e) => upgrade(asked.result, e);
      asked.onsuccess = () => done(asked.result);
      asked.onerror = () => fail(asked.error);
    });
  /** Ce que l'application garderait à cet instant. */
  const held = () => {
    const all = new Map(kept.map((b) => [b.name, b]));
    for (const note of said) if (note.kind === 'base') note.base ? all.set(note.name, note.base) : all.delete(note.name);
    return [...all.values()];
  };
  return { bases, said, indexedDB, open, held };
}
const finished = (tx: IDBTransaction | null) => new Promise<void>((done, fail) => ((tx!.oncomplete = () => done()), (tx!.onabort = () => fail(tx!.error))));
const result = <T>(asked: IDBRequest<T>) => new Promise<T>((done, fail) => ((asked.onsuccess = () => done(asked.result)), (asked.onerror = () => fail(asked.error))));

/** Les clés rangées dans « fichiers ». */
const rows = (base: KeptBase | undefined) => base!.stores.find((s) => s.name === 'fichiers')!.records.map(([key]) => key);

const schema = (db: IDBDatabase) => {
  const parties = db.createObjectStore('parties', { keyPath: 'id', autoIncrement: true });
  parties.createIndex('niveau', 'niveau');
  parties.createIndex('mots', 'mots', { multiEntry: true });
  db.createObjectStore('fichiers').createIndex('date', 'date', { unique: true });
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('les bases de données d’un projet', () => {
  it('se retrouvent telles quelles à l’ouverture suivante', async () => {
    const first = await box();
    const db = await first.open('jeu', 3, schema);
    const tx = db.transaction(['parties', 'fichiers'], 'readwrite');
    const parties = tx.objectStore('parties');
    parties.add({ niveau: 2, mots: ['a', 'b'], quand: new Date(5), carte: new Map([['x', new Set([1])]]) });
    parties.add({ niveau: 7, mots: [] });
    parties.delete(2);
    tx.objectStore('fichiers').put({ date: 1, contents: new Uint8Array([1, 2, 3]) }, '/save/a');
    tx.objectStore('fichiers').put({ date: 2, contents: new Blob(['oui']) }, ['/save', 2]);
    await finished(tx);
    await first.bases.settle();

    const again = await box(first.held());
    expect(await again.indexedDB.databases()).toEqual([{ name: 'jeu', version: 3 }]);
    const upgrade = vi.fn();
    const back = await again.open('jeu', 3, upgrade);
    expect(upgrade).not.toHaveBeenCalled();
    expect([...back.objectStoreNames]).toEqual(['fichiers', 'parties']);
    const read = back.transaction(['parties', 'fichiers'], 'readwrite');
    const [store, files] = [read.objectStore('parties'), read.objectStore('fichiers')];
    expect([store.keyPath, store.autoIncrement, files.keyPath, [...store.indexNames], store.index('mots').multiEntry, files.index('date').unique]).toEqual(['id', true, null, ['mots', 'niveau'], true, true]);
    expect(await result(store.index('mots').getAll('b'))).toEqual([{ id: 1, niveau: 2, mots: ['a', 'b'], quand: new Date(5), carte: new Map([['x', new Set([1])]]) }]);
    expect(await result(files.get('/save/a'))).toEqual({ date: 1, contents: new Uint8Array([1, 2, 3]) });
    expect(await ((await result(files.get(['/save', 2]))) as { contents: Blob }).contents.text()).toBe('oui');
    // La partie n° 2 a existé : son numéro ne resservira pas.
    expect(await result(store.add({ niveau: 1, mots: [] }))).toBe(3);
    await expect(again.open('jeu', 2)).rejects.toMatchObject({ name: 'VersionError' });
  });

  it('regroupe les écritures rapprochées, et ne garde ni les lectures ni ce qui est annulé', async () => {
    const { open, said, bases } = await box();
    const db = await open('jeu', 1, schema);
    for (let i = 0; i < 20; i++) db.transaction('fichiers', 'readwrite').objectStore('fichiers').put({ date: i }, i);
    await finished(db.transaction('fichiers', 'readwrite'));
    await vi.waitFor(() => expect(said).toHaveLength(1));
    expect(rows((said[0] as { base: KeptBase }).base)).toHaveLength(20);
    await result(db.transaction('fichiers').objectStore('fichiers').get(1));
    await new Promise((done) => setTimeout(done, 150));
    expect(said).toHaveLength(1);
    const tx = db.transaction('fichiers', 'readwrite');
    tx.objectStore('fichiers').put({ date: 100 }, 'jamais');
    tx.abort();
    await finished(tx).catch(() => undefined);
    await bases.settle();
    expect(said.map((n) => rows((n as { base: KeptBase }).base).length)).toEqual([20, 20]);
  });

  it('attend, à la fermeture, l’écriture commencée au dernier moment', async () => {
    const { open, bases, held } = await box();
    const db = await open('jeu', 1, schema);
    const store = db.transaction('fichiers', 'readwrite').objectStore('fichiers');
    store.put({ date: 1 }, 'un').onsuccess = () => (store.put({ date: 2 }, 'deux').onsuccess = () => store.put({ date: 3 }, 'trois'));
    await bases.settle();
    expect(rows(held()[0])).toEqual(['deux', 'trois', 'un']);
  });

  it('attend aussi un jeu qui relit ce qu’il a gardé avant d’écrire, même dans un navigateur lent', async () => {
    // Comme LÖVE ou Unity (la réserve d'Emscripten) à la fermeture, dans WebKit : chaque étape prend son temps.
    const { bases, indexedDB, held } = await box();
    vi.stubGlobal('setImmediate', (step: () => void) => setTimeout(step, 20));
    const asked = indexedDB.open('jeu', 1);
    asked.onupgradeneeded = () => schema(asked.result);
    asked.onsuccess = () => {
      const db = asked.result;
      db.transaction('fichiers').objectStore('fichiers').index('date').openKeyCursor().onsuccess = () => {
        db.transaction('fichiers', 'readwrite').objectStore('fichiers').put({ date: 1 }, '/save/a');
      };
    };
    await bases.settle();
    expect(rows(held()[0])).toEqual(['/save/a']);
  });

  it('retire la copie d’une base supprimée ou vidée, et ne dit rien d’une base qui n’a jamais servi', async () => {
    const first = await box();
    await first.open('essai', 1);
    await first.open('vide', 1, schema);
    for (const name of ['jeu', 'autre']) await finished((await first.open(name, 1, schema)).transaction('fichiers', 'readwrite').objectStore('fichiers').put({ date: 1 }, 1).transaction);
    await first.bases.settle();
    expect(first.held().map((b) => b.name)).toEqual(['jeu', 'autre']);
    expect(first.said).toHaveLength(2);

    const again = await box(first.held());
    await result(again.indexedDB.deleteDatabase('jeu'));
    await finished((await again.open('autre', 1)).transaction('fichiers', 'readwrite').objectStore('fichiers').clear().transaction);
    await again.bases.settle();
    expect(again.held()).toEqual([]);
  });

  it('refuse ce qui dépasse, comme un navigateur, sans perdre le reste', async () => {
    const { open, bases, held } = await box();
    const db = await open('jeu', 1, schema);
    const put = (size: number, key: string) => finished(db.transaction('fichiers', 'readwrite').objectStore('fichiers').put({ contents: new Uint8Array(size) }, key).transaction);
    await put(BASES_LIMIT / 2, 'a');
    // La même place, écrite plusieurs fois, ne compte qu'une fois.
    await put(BASES_LIMIT / 2, 'a');
    await put(BASES_LIMIT / 4, 'b');
    await expect(put(BASES_LIMIT / 2, 'c')).rejects.toMatchObject({ name: 'QuotaExceededError' });
    await put(100, 'd');
    await bases.settle();
    expect(rows(held()[0])).toEqual(['a', 'b', 'd']);
    expect(weigh(held())).toBeLessThan(BASES_LIMIT);
  });

  it('ne remplace jamais une base gardée qu’il n’a pas su relire, et le dit', async () => {
    const broken: KeptBase = { name: 'jeu', version: 1, stores: [{ name: 's', keyPath: 'id', autoIncrement: false, next: 0, indexes: [], records: [[1, 'pas un objet']] }] };
    broken.stores.push({ ...broken.stores[0]! });
    const { open, bases, said, held } = await box([broken]);
    expect(said).toEqual([{ kind: 'error', text: expect.stringContaining('« jeu » n’a pas pu être relu') as string }]);
    await finished((await open('jeu', 1, schema)).transaction('fichiers', 'readwrite').objectStore('fichiers').put({ date: 1 }, 1).transaction);
    await bases.settle();
    expect(held()).toEqual([broken]);
  });

  it('laisse passer la réserve de Unity sans la garder', async () => {
    const { open, bases, said } = await box();
    await finished((await open('UnityCache', 1, schema)).transaction('fichiers', 'readwrite').objectStore('fichiers').put({ date: 1 }, 1).transaction);
    await bases.settle();
    expect(said).toEqual([]);
  });
});
