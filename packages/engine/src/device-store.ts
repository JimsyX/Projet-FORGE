/**
 * Une petite armoire sur l'appareil pour des contenus binaires (14g) : les fichiers des modèles
 * placés dans une scène (Forge), les jeux ajoutés à la ludothèque (Boreal).
 *
 * Elle utilise IndexedDB, la base du navigateur faite pour les gros contenus (localStorage n'accepte
 * que du texte, et quelques Mo seulement). Rien n'est envoyé ailleurs, rien n'est synchronisé. Chaque
 * marque a sa propre base : Boreal ne lit pas celle de Forge.
 */

export interface DeviceStore<T> {
  get(key: string): Promise<T | undefined>;
  put(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

/** Une armoire en mémoire (tests, ou appareil sans IndexedDB : rien n'est gardé après fermeture). */
export function memoryStore<T>(): DeviceStore<T> {
  const items = new Map<string, T>();
  return {
    get: async (key) => items.get(key),
    put: async (key, value) => void items.set(key, value),
    delete: async (key) => void items.delete(key),
    keys: async () => [...items.keys()].sort(),
  };
}

const request = <R>(req: IDBRequest<R>) =>
  new Promise<R>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB'));
  });

/**
 * L'armoire IndexedDB `dbName` (une seule table). Sans IndexedDB (navigateur très ancien, mode
 * restreint), elle se replie sur la mémoire : l'appelant le sait par `persistent`.
 */
export function deviceStore<T>(dbName: string, idb: IDBFactory | undefined = globalThis.indexedDB): DeviceStore<T> & { persistent: boolean } {
  if (!idb) return { ...memoryStore<T>(), persistent: false };
  let opened: Promise<IDBDatabase> | null = null;
  const db = () =>
    (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = idb.open(dbName, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('items')) req.result.createObjectStore('items');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        opened = null;
        reject(req.error ?? new Error('IndexedDB'));
      };
    }));
  const table = async (mode: IDBTransactionMode) => (await db()).transaction('items', mode).objectStore('items');
  return {
    persistent: true,
    get: async (key) => (await request((await table('readonly')).get(key))) as T | undefined,
    put: async (key, value) => void (await request((await table('readwrite')).put(value, key))),
    delete: async (key) => void (await request((await table('readwrite')).delete(key))),
    keys: async () => ((await request((await table('readonly')).getAllKeys())) as IDBValidKey[]).filter((k): k is string => typeof k === 'string').sort(),
  };
}
