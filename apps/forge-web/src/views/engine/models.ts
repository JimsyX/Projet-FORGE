/**
 * Les modèles gardés sur l'appareil (14g) : quand un modèle est placé dans une scène, ses fichiers
 * d'origine sont rangés ici, sous la clé de contenu que la scène désigne. À la réouverture, il revient
 * tout seul (avant 14g, il restait en boîte grise jusqu'à ce qu'on réimporte le fichier), et il peut
 * être mis dans un jeu `.forgejeu`.
 *
 * 14j : les sons du jeu y sont gardés de la même façon (`kind: 'sound'`), sous leur clé de contenu.
 * Ils forment la bibliothèque de sons de l'appareil : un son importé une fois sert à tous les jeux.
 *
 * Les fichiers vont dans IndexedDB (`forge-engine-models`) ; une petite fiche (clé, nom, taille) est
 * tenue dans localStorage pour connaître la place prise sans tout relire. Rien n'est envoyé ailleurs,
 * et rien n'est retiré sans que tu le demandes (« Retirer ceux qui ne servent plus »).
 */
import { deviceStore, type DeviceStore, type GameFile } from '@eco/engine';
import { checkStamp, type CharacterStamp } from '../characters/shelf.ts';
import { levelShelf } from './levels.ts';

export const MODELS_DB = 'forge-engine-models';
export const MODELS_INDEX_KEY = 'forge.engine.models.v1';
/** Place réservée aux modèles gardés (au-delà, Forge le dit au lieu de remplir l'appareil). */
export const MODELS_MAX_BYTES = 256 * 1024 * 1024;

export interface KeptModel {
  key: string;
  /** Un son (14j) ; sans rien, un modèle. */
  kind?: 'sound';
  /** Le fichier principal en premier (un `.gltf` vient avec ses fichiers). */
  files: GameFile[];
  /** Le plan d'un objet de la Conception 3D. */
  plan?: unknown;
  /** Un personnage de « Mes personnages » (14q-3b) : lequel, et dans quelle version. */
  character?: CharacterStamp;
}

export interface IndexEntry {
  key: string;
  name: string;
  bytes: number;
  kind?: 'sound';
  character?: CharacterStamp;
}

type Index = Pick<Storage, 'getItem' | 'setItem'> | undefined;

export type KeepResult = 'kept' | 'already' | 'full' | 'failed';

const sizeOf = (m: KeptModel) => m.files.reduce((n, f) => n + f.bytes.length, 0);

export class ModelShelf {
  constructor(
    private readonly store: DeviceStore<KeptModel> = deviceStore<KeptModel>(MODELS_DB),
    private readonly index: Index = globalThis.localStorage,
  ) {}

  list(): IndexEntry[] {
    try {
      const raw = JSON.parse(this.index?.getItem(MODELS_INDEX_KEY) ?? '[]') as unknown;
      return Array.isArray(raw) ? raw.filter((e): e is IndexEntry => typeof e?.key === 'string' && typeof e?.bytes === 'number' && typeof e?.name === 'string' && (e.kind === undefined || e.kind === 'sound') && (e.character === undefined || checkStamp(e.character) !== null)) : [];
    } catch {
      return [];
    }
  }

  private save(list: IndexEntry[]): void {
    try {
      this.index?.setItem(MODELS_INDEX_KEY, JSON.stringify(list));
    } catch {
      // La fiche est un simple résumé : l'armoire reste la référence.
    }
  }

  /** Les sons gardés (14j), rangés par nom. */
  sounds(): IndexEntry[] {
    return this.list()
      .filter((e) => e.kind === 'sound')
      .sort((a, b) => a.name.localeCompare(b.name, 'fr') || a.key.localeCompare(b.key));
  }

  usage(): { count: number; bytes: number } {
    const list = this.list();
    return { count: list.length, bytes: list.reduce((n, e) => n + e.bytes, 0) };
  }

  has(key: string): boolean {
    return this.list().some((e) => e.key === key);
  }

  /** Garde un modèle ; `full` si la place réservée serait dépassée (rien n'est retiré pour faire de la place). */
  async keep(model: KeptModel): Promise<KeepResult> {
    if (this.has(model.key) && (await this.get(model.key))) return 'already';
    const bytes = sizeOf(model);
    if (this.usage().bytes + bytes > MODELS_MAX_BYTES) return 'full';
    try {
      await this.store.put(model.key, { key: model.key, ...(model.kind ? { kind: model.kind } : {}), files: model.files.map((f) => ({ name: f.name, bytes: f.bytes })), ...(model.plan !== undefined ? { plan: model.plan } : {}), ...(model.character ? { character: model.character } : {}) });
    } catch {
      return 'failed';
    }
    this.save([...this.list().filter((e) => e.key !== model.key), { key: model.key, name: model.files[0]?.name ?? model.key, bytes, ...(model.kind ? { kind: model.kind } : {}), ...(model.character ? { character: model.character } : {}) }]);
    return 'kept';
  }

  async get(key: string): Promise<KeptModel | undefined> {
    try {
      const m = await this.store.get(key);
      return m && Array.isArray(m.files) && m.files.length > 0 ? m : undefined;
    } catch {
      return undefined;
    }
  }

  /** Retire les modèles et les sons qu'aucune scène gardée (niveaux des projets, Laboratoire) ne désigne ; renvoie combien. */
  async tidy(known?: ReadonlySet<string>): Promise<number> {
    const used = known ?? (await levelShelf().modelKeys());
    const unused = this.list().filter((e) => !used.has(e.key));
    const removed = new Set<string>();
    for (const e of unused) {
      try {
        await this.store.delete(e.key);
        removed.add(e.key);
      } catch {
        // Tant pis : il reste noté, et sera retiré la prochaine fois.
      }
    }
    this.save(this.list().filter((e) => !removed.has(e.key)));
    return removed.size;
  }
}

let shelf: ModelShelf | null = null;
/** L'armoire des modèles de cet appareil. */
export const modelShelf = () => (shelf ??= new ModelShelf());
