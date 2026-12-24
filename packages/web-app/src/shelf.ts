import type { KeepPlace, Kept } from './play.ts';
import type { WebApp, WebFile } from './web-app.ts';

/** Une armoire de l'appareil, telle que l'application la fournit (`deviceStore` du moteur convient). */
export interface Drawer<T> {
  get(key: string): Promise<T | undefined>;
  put(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

/** Un projet tel qu'il est rangé : ses fichiers sont des `Blob`, ou leurs octets là où l'armoire refuse les `Blob`. */
export type StoredApp = Omit<WebApp, 'files'> & { files: (WebFile | (Omit<WebFile, 'blob'> & { bytes: ArrayBuffer }))[] };

/**
 * Où une application range ses projets web et ce qu'ils gardent. Chaque application a ses propres bases :
 * Boreal ne lit pas celles de Forge. Rien n'est envoyé, rien n'est synchronisé.
 */
export class WebAppShelf {
  constructor(
    private readonly apps: Drawer<StoredApp>,
    private readonly saves: Drawer<Kept>,
  ) {}

  async put(id: string, app: WebApp): Promise<void> {
    try {
      await this.apps.put(id, app);
    } catch {
      // Safari, en navigation privée, ne range pas les `Blob`. (Un appareil plein refusera aussi ceci, et le dira.)
      await this.apps.put(id, { ...app, files: await Promise.all(app.files.map(async ({ blob, ...file }) => ({ ...file, bytes: await blob.arrayBuffer() }))) });
    }
  }

  async get(id: string): Promise<WebApp | undefined> {
    const app = await this.apps.get(id);
    if (app?.format !== 1) return undefined;
    return { ...app, files: app.files.map((file) => ('blob' in file ? file : { path: file.path, type: file.type, blob: new Blob([file.bytes], { type: file.type }) })) };
  }

  ids(): Promise<string[]> {
    return this.apps.keys();
  }

  /** La progression de ce projet, à donner à `openWebApp`. */
  keep(id: string): KeepPlace {
    return {
      read: () => this.saves.get(id),
      write: (kept) => (Object.keys(kept).length ? this.saves.put(id, kept) : this.saves.delete(id)),
    };
  }

  /** Retire le projet et sa progression. */
  async remove(id: string): Promise<void> {
    await this.apps.delete(id);
    await this.saves.delete(id);
  }
}
