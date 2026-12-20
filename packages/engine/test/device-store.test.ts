import { describe, expect, it } from 'vitest';
import { deviceStore, memoryStore } from '../src/device-store.ts';

/**
 * Un faux IndexedDB, réduit à ce que l'armoire utilise, où le test décide quand une écriture est
 * enregistrée (« complete ») ou annulée (comme quand la page se recharge trop tôt).
 */
function fakeIdb() {
  const data = new Map<string, unknown>();
  const pending: { commit: () => void; abort: () => void }[] = [];
  const later = (run: () => void) => setTimeout(run, 0);
  const req = <R>(result: () => R, done?: () => void) => {
    const r = { result: undefined as R | undefined, error: null, onsuccess: null as null | (() => void), onerror: null };
    later(() => {
      r.result = result();
      r.onsuccess?.();
      done?.();
    });
    return r;
  };
  const db = {
    objectStoreNames: { contains: () => true },
    transaction: (_store: string, mode: string) => {
      const staged = new Map<string, unknown>();
      // Comme un vrai navigateur : une transaction ne se termine qu'après toutes ses demandes, même
      // si le test l'enregistre tôt (sur une machine chargée, la demande peut passer après).
      let open = 0;
      let finish: (() => void) | undefined;
      const track = <R>(result: () => R) => {
        open++;
        return req(result, () => {
          if (--open === 0 && finish) {
            const run = finish;
            finish = undefined;
            run();
          }
        });
      };
      const tx = {
        error: null as DOMException | null,
        oncomplete: null as null | (() => void),
        onerror: null,
        onabort: null as null | (() => void),
        objectStore: () => ({
          get: (key: string) => track(() => data.get(key)),
          getAllKeys: () => track(() => [...data.keys()]),
          put: (value: unknown, key: string) => track(() => void staged.set(key, value)),
          delete: (key: string) => track(() => void staged.set(key, undefined)),
        }),
      };
      if (mode === 'readwrite')
        pending.push({
          commit: () => {
            const apply = () => {
              for (const [k, v] of staged) v === undefined ? data.delete(k) : data.set(k, v);
              tx.oncomplete?.();
            };
            if (open === 0) apply();
            else finish = apply;
          },
          abort: () => {
            tx.error = new DOMException('Transaction annulée', 'AbortError');
            tx.onabort?.();
          },
        });
      return tx;
    },
  };
  const idb = {
    open: () => {
      const r = { result: db, onsuccess: null as null | (() => void), onerror: null, onupgradeneeded: null as null | (() => void) };
      later(() => {
        r.onupgradeneeded?.();
        r.onsuccess?.();
      });
      return r;
    },
  };
  return { idb: idb as unknown as IDBFactory, data, pending };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
const state = (p: Promise<unknown>) => {
  let s = 'en cours';
  p.then(() => (s = 'fini'), () => (s = 'refusé'));
  return () => s;
};

describe('armoire sur l’appareil (14g)', () => {
  it('une écriture n’est terminée qu’une fois enregistrée par le navigateur', async () => {
    const fake = fakeIdb();
    const store = deviceStore<Uint8Array>('essai', fake.idb);
    expect(store.persistent).toBe(true);
    const put = store.put('jeu', new Uint8Array([1, 2, 3]));
    const now = state(put);
    await tick();
    // La demande a réussi, mais rien n'est encore enregistré : l'armoire attend.
    expect(fake.pending).toHaveLength(1);
    expect(now()).toBe('en cours');
    fake.pending[0]!.commit();
    await put;
    expect(await store.get('jeu')).toEqual(new Uint8Array([1, 2, 3]));
    expect(await store.keys()).toEqual(['jeu']);

    const removal = store.delete('jeu');
    await tick();
    fake.pending[1]!.commit();
    await removal;
    expect(await store.get('jeu')).toBeUndefined();
  });

  it('une écriture annulée (page rechargée trop tôt) est signalée, et rien n’est gardé', async () => {
    const fake = fakeIdb();
    const store = deviceStore<string>('essai', fake.idb);
    const put = store.put('jeu', 'contenu');
    await tick();
    fake.pending[0]!.abort();
    await expect(put).rejects.toThrow('Transaction annulée');
    expect(await store.get('jeu')).toBeUndefined();
  });

  it('sans IndexedDB : une armoire en mémoire, qui le dit', async () => {
    const store = deviceStore<string>('essai', undefined);
    expect(store.persistent).toBe(false);
    await store.put('b', '2');
    await store.put('a', '1');
    expect(await store.keys()).toEqual(['a', 'b']);
    const mem = memoryStore<number>();
    await mem.put('x', 1);
    await mem.delete('x');
    expect(await mem.get('x')).toBeUndefined();
  });
});
