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
 * Attend que l'écriture soit **enregistrée** par le navigateur (« complete »). Avant ce moment, elle
 * n'est qu'en cours : si la page se recharge ou se ferme, le navigateur l'annule. Une réponse plus tôt
 * ferait croire qu'un jeu ou un modèle est gardé alors qu'il peut disparaître.
 */
const committed = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = (e) => reject((e.target as IDBRequest | null)?.error ?? tx.error ?? new Error('IndexedDB'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB : écriture annulée'));
  });

/** La base du navigateur ; absente si la page n'y a pas droit (la demander suffit parfois à être refusé). */
const deviceDatabase = (): IDBFactory | undefined => {
  try {
    return globalThis.indexedDB;
  } catch {
    return undefined;
  }
};

/**
 * L'armoire IndexedDB `dbName` (une seule table). Sans IndexedDB (navigateur très ancien, mode
 * restreint), elle se replie sur la mémoire : l'appelant le sait par `persistent`.
 */
export function deviceStore<T>(dbName: string, idb: IDBFactory | undefined = deviceDatabase()): DeviceStore<T> & { persistent: boolean } {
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
  const read = async () => (await db()).transaction('items', 'readonly').objectStore('items');
  /** Une écriture : terminée seulement quand la transaction est enregistrée (voir `committed`). */
  const write = async (change: (items: IDBObjectStore) => unknown) => {
    const tx = (await db()).transaction('items', 'readwrite');
    const done = committed(tx);
    change(tx.objectStore('items'));
    // Enregistrer sans attendre que la page soit libre (elle peut être en train de dessiner, ou se fermer).
    tx.commit?.();
    await done;
  };
  return {
    persistent: true,
    get: async (key) => (await request((await read()).get(key))) as T | undefined,
    put: (key, value) => write((items) => items.put(value, key)),
    delete: (key) => write((items) => items.delete(key)),
    keys: async () => ((await request((await read()).getAllKeys())) as IDBValidKey[]).filter((k): k is string => typeof k === 'string').sort(),
  };
}
