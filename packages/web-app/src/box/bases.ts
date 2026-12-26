/**
 * Les bases de données du projet (`indexedDB`). Beaucoup de jeux y rangent leur partie : ceux de Unity, de
 * Godot, de Construct, de LÖVE… Un cadre isolé n'en a pas.
 *
 * En clair : une base en mémoire prend sa place (`fake-indexeddb`), et se comporte comme celle du navigateur.
 * Après chaque écriture réussie, une copie de la base part vers l'application, qui la garde pour ce projet
 * seulement. À l'ouverture suivante, la base est remise en place avant que le projet démarre.
 *
 * Cette bibliothèque ne prévient pas quand elle écrit : on regarde dans ses rouages (les noms qui commencent
 * par « _ »). Sa version est donc fixée dans package.json, et test/bases.test.ts la surveille.
 */
import * as library from 'fake-indexeddb';
import type { BoxNote, KeptBase } from './protocol.ts';
import { BASES_LIMIT, weigh } from './weight.ts';

interface RawStore {
  name: string;
  keyPath: string | string[] | null;
  autoIncrement: boolean;
  keyGenerator: { num: number } | null;
  records: { values(): Iterable<{ key: IDBValidKey; value: unknown }> };
  rawIndexes: Map<string, { name: string; keyPath: string | string[]; unique: boolean; multiEntry: boolean }>;
  rawDatabase: RawBase;
  storeRecord(record: { key: IDBValidKey; value: unknown }): void;
}
interface RawBase {
  name: string;
  version: number;
  rawObjectStores: Map<string, RawStore>;
}
type RawTransaction = IDBTransaction & { _requests: { operation: () => unknown }[] };
type RawConnection = { _rawDatabase: RawBase; _createTransaction(...args: unknown[]): RawTransaction };
type RawHandle = IDBObjectStore & { _rawObjectStore: RawStore; transaction: RawTransaction };

/** Qui suit cette base : prévenu de chaque lecture ou écriture qui commence, et de ce qu'elle ajoute. */
interface Follower {
  begun(transaction: IDBTransaction): void;
  added(weight: number): void;
}
const followers = new WeakMap<RawBase, Follower>();

{
  const connection = library.IDBDatabase.prototype as unknown as RawConnection;
  const create = connection._createTransaction;
  connection._createTransaction = function (...args) {
    const transaction = create.apply(this, args);
    followers.get(this._rawDatabase)?.begun(transaction);
    return transaction;
  };
  const handle = library.IDBObjectStore.prototype as RawHandle;
  for (const name of ['put', 'add'] as const) {
    const native = handle[name];
    handle[name] = function (this: RawHandle, ...args) {
      const request = native.apply(this, args);
      const weight = weigh(args[0]);
      // L'écriture a lieu plus tard ; trop lourde, elle échoue à ce moment-là, comme dans un navigateur.
      const asked = this.transaction._requests.at(-1)!;
      const { operation } = asked;
      asked.operation = () => {
        const key = operation();
        followers.get(this._rawObjectStore.rawDatabase)?.added(weight);
        return key;
      };
      return request;
    };
  }
}

/** Unity y range une copie de ses propres fichiers, pour ne pas les télécharger deux fois : ici, ils sont déjà là. */
const PASSING: ReadonlySet<string> = new Set(['UnityCache']);

/** Une copie part au plus tôt après ce temps… */
const SEND_MS = 50;
/** … et au plus tard après celui-ci, même si le projet écrit sans arrêt. */
const SEND_MAX_MS = 2000;
/** Copier ne prend pas plus d'un vingtième du temps. */
const REST = 20;
/** Le temps laissé, à la fermeture, à un projet qui se sert encore de ses bases. */
const SETTLE_MS = 800;

export interface Bases {
  /** Ce qu'il faut donner à la page : `indexedDB`, `IDBKeyRange`… */
  globals: Record<string, unknown>;
  /** Remet les bases gardées, avant que le projet démarre. */
  restore(kept: readonly KeptBase[]): Promise<void>;
  /** La page s'en va, ou passe derrière : ce qui n'est pas parti part tout de suite. */
  flush(): void;
  /** On ferme : attend que le projet ait fini avec ses bases, puis envoie tout. */
  settle(): Promise<void>;
}

export function makeBases(tell: (note: BoxNote) => void): Bases {
  // Le projet peut remplacer ceux de sa page (un jeu qui se met en pause, par exemple).
  const wait = globalThis.setTimeout.bind(globalThis);
  const forget = globalThis.clearTimeout.bind(globalThis);

  /** Les bases dont l'application a une copie, et celles qu'on n'a pas su relire : leur copie ne sera pas remplacée. */
  const stored = new Set<string>();
  const unread = new Set<string>();
  const changed = new Set<string>();
  let restoring = false;
  let writing = 0;
  /** Lectures et ouvertures comprises : beaucoup de jeux relisent ce qu'ils ont gardé avant d'écrire. */
  let busy = 0;
  /** Au moins ce que pèsent les bases ; recompté quand il dépasse. */
  let used = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let since = 0;
  let rest = SEND_MS;

  class Databases extends Map<string, RawBase> {
    override set(name: string, base: RawBase): this {
      if (!PASSING.has(name)) followers.set(base, { begun: (transaction) => begun(name, transaction), added });
      return super.set(name, base);
    }
    override delete(name: string): boolean {
      if (!PASSING.has(name)) touch(name);
      return super.delete(name);
    }
  }
  const databases = new Databases();
  const factory = Object.assign(new library.IDBFactory(), { _databases: databases });
  const { open } = factory;
  factory.open = (...args) => {
    const asked = open.apply(factory, args);
    busy++;
    for (const end of ['success', 'error']) asked.addEventListener(end, () => busy--);
    return asked;
  };

  const copy = (name: string): KeptBase | null => {
    const base = databases.get(name);
    const stores = [...(base?.rawObjectStores.values() ?? [])].map((s) => ({
      name: s.name,
      keyPath: s.keyPath,
      autoIncrement: s.autoIncrement,
      next: s.keyGenerator?.num ?? 0,
      indexes: [...s.rawIndexes.values()].map((i) => ({ name: i.name, keyPath: i.keyPath, unique: Boolean(i.unique), multiEntry: Boolean(i.multiEntry) })),
      records: Array.from(s.records.values(), ({ key, value }) => [key, value] as [IDBValidKey, unknown]),
    }));
    // Une base vide ne garde rien : le projet la refera en s'ouvrant.
    return base && stores.some((s) => s.records.length) ? { name, version: base.version, stores } : null;
  };

  function added(weight: number): void {
    if (restoring) return;
    used += weight;
    if (used <= BASES_LIMIT) return;
    used = [...databases.keys()].reduce((n, name) => n + (PASSING.has(name) ? 0 : weigh(copy(name))), 0);
    if (used > BASES_LIMIT) throw new DOMException('Plus de place pour ce projet.', 'QuotaExceededError');
  }

  function begun(name: string, transaction: IDBTransaction): void {
    if (restoring) return;
    const writes = transaction.mode !== 'readonly';
    busy++;
    if (writes) writing++;
    const ended = () => {
      busy--;
      if (!writes) return;
      writing--;
      touch(name);
    };
    transaction.addEventListener('complete', ended);
    transaction.addEventListener('abort', ended);
  }

  function touch(name: string): void {
    if (unread.has(name)) return;
    if (!changed.size) since = Date.now();
    changed.add(name);
    later();
  }

  function later(): void {
    timer ??= wait(() => {
      timer = undefined;
      // Une écriture est en cours : sa copie serait à moitié faite.
      if (writing && Date.now() - since < SEND_MAX_MS) later();
      else flush();
    }, rest);
  }

  function flush(): void {
    forget(timer);
    timer = undefined;
    const start = Date.now();
    for (const name of changed) {
      changed.delete(name);
      const base = copy(name);
      if (!base && !stored.has(name)) continue;
      try {
        tell({ kind: 'base', name, base });
        if (base) stored.add(name);
        else stored.delete(name);
      } catch (e) {
        tell({ kind: 'error', text: `« ${name} » ne peut pas être gardé : ${String((e as Error)?.message ?? e)}`.slice(0, 300) });
      }
    }
    rest = Math.min(SEND_MAX_MS, Math.max(SEND_MS, (Date.now() - start) * REST));
  }

  const put = (base: KeptBase) =>
    new Promise<void>((done, fail) => {
      const asked = factory.open(base.name, base.version);
      asked.onupgradeneeded = () => {
        for (const s of base.stores) {
          const store = asked.result.createObjectStore(s.name, { keyPath: s.keyPath, autoIncrement: s.autoIncrement });
          for (const i of s.indexes) store.createIndex(i.name, i.keyPath, { unique: i.unique, multiEntry: i.multiEntry });
          const raw = (store as RawHandle)._rawObjectStore;
          for (const [key, value] of s.records) raw.storeRecord({ key, value });
          if (raw.keyGenerator) raw.keyGenerator.num = s.next;
        }
      };
      asked.onsuccess = () => {
        asked.result.close();
        done();
      };
      asked.onerror = () => fail(asked.error);
    });

  const { indexedDB: _own, default: _same, forceCloseDatabase: _unused, ...types } = library;
  return {
    globals: { ...types, indexedDB: factory },
    flush,
    async restore(kept) {
      restoring = true;
      for (const base of kept) {
        stored.add(base.name);
        await put(base).catch((e: unknown) => {
          unread.add(base.name);
          tell({ kind: 'error', text: `Ce que le jeu avait gardé dans « ${base.name} » n’a pas pu être relu : ${String((e as Error)?.message ?? e)}`.slice(0, 300) });
        });
      }
      used = weigh(kept);
      restoring = false;
    },
    async settle() {
      if (!databases.size && !busy) return;
      const start = Date.now();
      do await new Promise((done) => wait(done, 5));
      while (busy && Date.now() - start < SETTLE_MS);
      flush();
    },
  };
}
