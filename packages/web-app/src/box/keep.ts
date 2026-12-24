import { KEEP_LIMIT } from './protocol.ts';

/**
 * Le `localStorage` du projet. Un cadre isolé n'en a pas : celui-ci dit chaque changement à l'application,
 * qui le garde pour ce projet seulement. Il se comporte comme le vrai (`localStorage.score = 3` marche aussi).
 */
export function makeStorage(kept: Iterable<[string, string]>, changed?: (key: string | null, value: string | null) => void): Storage {
  const data = new Map(kept);
  let size = 0;
  for (const [k, v] of data) size += k.length + v.length;
  const api = {
    getItem: (key: string) => data.get(String(key)) ?? null,
    setItem(key: string, value: string) {
      const k = String(key);
      const v = String(value);
      const before = data.has(k) ? k.length + data.get(k)!.length : 0;
      if (size - before + k.length + v.length > KEEP_LIMIT) throw new DOMException('Plus de place pour ce projet.', 'QuotaExceededError');
      if (data.get(k) === v) return;
      size += k.length + v.length - before;
      data.set(k, v);
      changed?.(k, v);
    },
    removeItem(key: string) {
      const k = String(key);
      if (!data.has(k)) return;
      size -= k.length + data.get(k)!.length;
      data.delete(k);
      changed?.(k, null);
    },
    clear() {
      if (!data.size) return;
      data.clear();
      size = 0;
      changed?.(null, null);
    },
    key: (index: number) => [...data.keys()][index] ?? null,
  };
  const prototype = typeof Storage === 'undefined' ? Object.prototype : (Storage.prototype as object);
  const own = (key: string | symbol): key is string => typeof key === 'string' && data.has(key) && !(key in api) && key !== 'length';
  return new Proxy(Object.create(prototype) as Storage, {
    get(target, key) {
      if (key === 'length') return data.size;
      if (typeof key === 'string' && key in api) return api[key as keyof typeof api];
      return own(key) ? data.get(key) : typeof key === 'symbol' || key === 'constructor' || key === 'toString' ? Reflect.get(target, key) : undefined;
    },
    set(_target, key, value) {
      if (typeof key === 'string') api.setItem(key, value as string);
      return true;
    },
    deleteProperty(_target, key) {
      if (typeof key === 'string') api.removeItem(key);
      return true;
    },
    has: (_target, key) => key === 'length' || key in api || own(key),
    ownKeys: () => [...data.keys()],
    getOwnPropertyDescriptor: (_target, key) => (own(key) ? { value: data.get(key), writable: true, enumerable: true, configurable: true } : undefined),
  });
}
