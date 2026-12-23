/**
 * Stockage persistant, indépendant de la plateforme.
 * Les données sont versionnées : chaque changement de format est une migration,
 * ce qui permet de mettre à jour un module ou un projet sans perdre les données.
 */

export interface StorageAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  keys(prefix?: string): Promise<string[]>;
}

/** Stockage en mémoire : tests, serveur, ou mode privé. */
export class MemoryStorage implements StorageAdapter {
  private readonly data = new Map<string, string>();

  async get(key: string) {
    return this.data.get(key) ?? null;
  }
  async set(key: string, value: string) {
    this.data.set(key, value);
  }
  async delete(key: string) {
    this.data.delete(key);
  }
  async keys(prefix = '') {
    return [...this.data.keys()].filter((k) => k.startsWith(prefix));
  }
}

interface WebStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
}

/** Adaptateur pour localStorage / sessionStorage du navigateur. */
export class WebStorage implements StorageAdapter {
  constructor(private readonly store: WebStorageLike) {}

  async get(key: string) {
    return this.store.getItem(key);
  }
  async set(key: string, value: string) {
    this.store.setItem(key, value);
  }
  async delete(key: string) {
    this.store.removeItem(key);
  }
  async keys(prefix = '') {
    const out: string[] = [];
    for (let i = 0; i < this.store.length; i++) {
      const k = this.store.key(i);
      if (k !== null && k.startsWith(prefix)) out.push(k);
    }
    return out;
  }
}

/** Choisit le meilleur stockage disponible (localStorage, sinon mémoire). */
export function defaultStorage(): StorageAdapter {
  try {
    const ls = (globalThis as { localStorage?: WebStorageLike }).localStorage;
    if (ls) {
      const probe = '__eco_probe__';
      ls.setItem(probe, '1');
      ls.removeItem(probe);
      return new WebStorage(ls);
    }
  } catch {
    // Stockage refusé (navigation privée, quotas) : repli en mémoire.
  }
  return new MemoryStorage();
}

/** Isole les clés d'un module : « forge.core:projects » ne touche jamais « hope:… ». */
export function namespaced(adapter: StorageAdapter, ns: string): StorageAdapter {
  const p = `${ns}:`;
  return {
    get: (k) => adapter.get(p + k),
    set: (k, v) => adapter.set(p + k, v),
    delete: (k) => adapter.delete(p + k),
    keys: async (prefix = '') => (await adapter.keys(p + prefix)).map((k) => k.slice(p.length)),
  };
}

export type Migration = (data: unknown) => unknown;

export interface VersionedStoreOptions<T> {
  /** Version actuelle du format de données (entier croissant). */
  version: number;
  defaults: () => T;
  /** migrations[n] transforme des données de la version n-1 vers la version n. */
  migrations?: Record<number, Migration>;
}

interface Envelope {
  v: number;
  d: unknown;
}

/**
 * Valeur persistée avec numéro de format et migrations automatiques.
 * Les écritures sont regroupées (une seule écriture par micro-tâche) pour rester performant.
 */
export class VersionedStore<T> {
  private value: T | undefined;
  private pending: Promise<void> | null = null;

  constructor(
    private readonly adapter: StorageAdapter,
    private readonly key: string,
    private readonly options: VersionedStoreOptions<T>,
  ) {}

  async load(): Promise<T> {
    if (this.value !== undefined) return this.value;
    const raw = await this.adapter.get(this.key);
    if (raw === null) {
      this.value = this.options.defaults();
      return this.value;
    }
    let env: Envelope;
    try {
      const parsed = JSON.parse(raw) as unknown;
      env =
        parsed && typeof parsed === 'object' && 'v' in parsed && 'd' in parsed
          ? (parsed as Envelope)
          : { v: 0, d: parsed }; // données anciennes, non versionnées
    } catch {
      this.value = this.options.defaults();
      return this.value;
    }
    let data = env.d;
    let migrated = false;
    for (let n = env.v + 1; n <= this.options.version; n++) {
      const m = this.options.migrations?.[n];
      if (m) {
        data = m(data);
        migrated = true;
      }
    }
    this.value = data as T;
    if (migrated || env.v !== this.options.version) await this.flush();
    return this.value;
  }

  /** Valeur en mémoire (après load). */
  peek(): T | undefined {
    return this.value;
  }

  async set(value: T): Promise<void> {
    this.value = value;
    return this.schedule();
  }

  async update(fn: (current: T) => T): Promise<T> {
    const next = fn(await this.load());
    await this.set(next);
    return next;
  }

  async reset(): Promise<void> {
    this.value = this.options.defaults();
    // Une écriture déjà prévue passerait après l'effacement, et remettrait la clé.
    await this.pending;
    await this.adapter.delete(this.key);
  }

  private schedule(): Promise<void> {
    if (!this.pending) {
      this.pending = Promise.resolve().then(async () => {
        this.pending = null;
        await this.flush();
      });
    }
    return this.pending;
  }

  private async flush(): Promise<void> {
    const env: Envelope = { v: this.options.version, d: this.value };
    await this.adapter.set(this.key, JSON.stringify(env));
  }
}
