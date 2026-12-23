/**
 * Les sauvegardes gardées sur l'appareil (14n-2).
 *
 * En clair : pour chaque chose qu'on utilise (un jeu, un exercice, un parcours), **où l'on en est** et
 * **ses meilleurs résultats**. Ce fichier ne sait pas ce qu'il garde : il n'y a rien d'un jeu ici.
 * L'appelant dit comment vérifier sa progression, et choisit le stockage (localStorage, IndexedDB,
 * mémoire). Rien n'est envoyé ailleurs.
 *
 * Une sauvegarde se lit une fois, puis répond tout de suite ; l'écriture se fait derrière. Une
 * sauvegarde abîmée n'empêche jamais de commencer : ce qui est illisible est laissé de côté, le reste
 * sert. Et rien n'est écrit tant qu'il n'y a rien à garder.
 */
import { VersionedStore, type StorageAdapter } from './storage.ts';

/** Le meilleur est le plus grand (un score) ou le plus petit (un temps, un nombre d'essais). */
export type BestGoal = 'high' | 'low';

export interface Best {
  /** Ce qui est compté : « Score », « Temps »… */
  name: string;
  goal: BestGoal;
  value: number;
  /** Où, s'il y en a plusieurs : le nom d'un niveau, d'un exercice… */
  place?: string;
}

/** Le contenu d'une sauvegarde. */
export interface Saved<P> {
  progress?: P;
  bests: Record<string, Best>;
}

/** Au plus tant de meilleurs résultats dans une sauvegarde. */
export const MAX_BESTS = 64;
const MAX_NAME = 80;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isName = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && [...v].length <= MAX_NAME;

/** Une copie propre d'un meilleur résultat relu ; `null` s'il est abîmé. */
function readBest(value: unknown): Best | null {
  if (!isObject(value)) return null;
  const { name, goal, value: score, place } = value;
  if (!isName(name) || (goal !== 'high' && goal !== 'low') || typeof score !== 'number' || !Number.isFinite(score)) return null;
  return { name, goal, value: score, ...(isName(place) ? { place } : {}) };
}

/** `value` fait-il mieux que `best` ? À égalité, non. */
export const beats = (value: number, best: Pick<Best, 'goal' | 'value'>): boolean => (best.goal === 'high' ? value > best.value : value < best.value);

/** La sauvegarde d'une seule chose. */
export class SaveSlot<P> {
  #saved: Saved<P> = { bests: {} };
  readonly #store: VersionedStore<Saved<P>>;
  readonly #failed: (error: unknown) => void;

  private constructor(store: VersionedStore<Saved<P>>, failed: (error: unknown) => void) {
    this.#store = store;
    this.#failed = failed;
  }

  /** Relit la sauvegarde `id` ; vide si elle n'existe pas, ou si l'appareil refuse. */
  static async open<P>(adapter: StorageAdapter, id: string, check: (value: unknown) => P | null, failed: (error: unknown) => void): Promise<SaveSlot<P>> {
    const slot = new SaveSlot<P>(new VersionedStore<Saved<P>>(adapter, id, { version: 1, defaults: () => ({ bests: {} }) }), failed);
    try {
      const raw = (await slot.#store.load()) as unknown;
      if (!isObject(raw)) return slot;
      const progress = raw.progress === undefined ? null : check(raw.progress);
      const bests = isObject(raw.bests) ? Object.entries(raw.bests).slice(0, MAX_BESTS) : [];
      slot.#saved = { ...(progress !== null ? { progress } : {}), bests: Object.fromEntries(bests.flatMap(([key, value]) => (readBest(value) ? [[key, readBest(value)!]] : []))) };
    } catch (e) {
      failed(e);
    }
    return slot;
  }

  /** Où l'on en est ; `null` : au début. */
  get progress(): P | null {
    return this.#saved.progress ?? null;
  }

  /** Il n'y a rien à reprendre ni à effacer. */
  get empty(): boolean {
    return this.#saved.progress === undefined && Object.keys(this.#saved.bests).length === 0;
  }

  /** Le meilleur résultat rangé sous cette clé. */
  best(key: string): Best | null {
    return Object.keys(this.#saved.bests).includes(key) ? this.#saved.bests[key]! : null;
  }

  /** Tous les meilleurs résultats, dans l'ordre où ils sont arrivés. */
  bests(): Best[] {
    return Object.values(this.#saved.bests);
  }

  /** Garde où l'on en est. `false` : l'appareil a refusé (la valeur sert quand même jusqu'à la fermeture). */
  keep(progress: P): Promise<boolean> {
    if (JSON.stringify(progress) === JSON.stringify(this.#saved.progress)) return Promise.resolve(true);
    return this.#write({ ...this.#saved, progress });
  }

  /**
   * Propose un résultat : gardé s'il est le premier, ou s'il fait mieux. Un ancien résultat qui ne
   * compte plus la même chose (autre nom, autre sens) laisse sa place. `true` : c'est le meilleur.
   */
  offer(key: string, result: Best): boolean {
    const now = this.best(key);
    if (now && now.name === result.name && now.goal === result.goal && !beats(result.value, now)) return false;
    if (!now && Object.keys(this.#saved.bests).length >= MAX_BESTS) return false;
    void this.#write({ ...this.#saved, bests: { ...this.#saved.bests, [key]: result } });
    return true;
  }

  /** Son contenu du moment (jamais modifié ensuite), pour pouvoir annuler un effacement ({@link restore}). */
  copy(): Readonly<Saved<P>> {
    return this.#saved;
  }

  restore(saved: Saved<P>): Promise<boolean> {
    return this.#write(saved);
  }

  /** Efface tout, sur l'appareil aussi. */
  async erase(): Promise<boolean> {
    this.#saved = { bests: {} };
    return this.#tell(this.#store.reset());
  }

  #write(saved: Saved<P>): Promise<boolean> {
    this.#saved = saved;
    return this.#tell(this.#store.set(saved));
  }

  #tell(writing: Promise<void>): Promise<boolean> {
    return writing.then(
      () => true,
      (e: unknown) => {
        this.#failed(e);
        return false;
      },
    );
  }
}

/** Toutes les sauvegardes d'une application : une par chose, chacune à part (une abîmée ne gâche pas les autres). */
export class SaveShelf<P> {
  readonly #open = new Map<string, Promise<SaveSlot<P>>>();

  /**
   * `check` vérifie une progression relue (`null` : illisible, on repart du début). `failed` est appelé
   * si l'appareil refuse de lire ou d'écrire.
   */
  constructor(
    private readonly adapter: StorageAdapter,
    private readonly check: (value: unknown) => P | null,
    private readonly failed: (error: unknown) => void = () => undefined,
  ) {}

  /** La sauvegarde `id` : la même pour tous ceux qui la demandent. */
  open(id: string): Promise<SaveSlot<P>> {
    let slot = this.#open.get(id);
    if (!slot) this.#open.set(id, (slot = SaveSlot.open(this.adapter, id, this.check, this.failed)));
    return slot;
  }
}
