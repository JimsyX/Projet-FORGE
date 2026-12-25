import type { KeptBase } from './box/protocol.ts';
import { PACKED_APP, unpackWebApp } from './pack.ts';
import type { KeepPlace, Kept } from './play.ts';
import { fillScreen } from './screen.ts';

/**
 * Un jeu web publié par Forge (15-2), seul dans son application Android, Windows ou Linux.
 *
 * En clair : l'application donne trois fichiers à cette page, et rien d'autre : elle-même, la boîte, et le jeu
 * (`jeu.forgeweb`). La partie du joueur est rangée ici, dans les données de l'application : une nouvelle
 * version du jeu la retrouve.
 *
 * Tout est écrit dans cette brique (Core) : c'est un programme que l'auteur donne à d'autres personnes.
 */
const DATABASE = 'eco-jeu-web';
const DRAWER = 'partie';
const ONLY = 'seule';
/** Les bases du jeu (`indexedDB`), chacune à côté de sa partie. */
const BASES = 'base/';

/** L'armoire de l'application : une seule partie. */
function gameSave(): KeepPlace {
  const ask = async <T>(mode: IDBTransactionMode, what: (drawer: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const opening = indexedDB.open(DATABASE, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(DRAWER);
    const db = await new Promise<IDBDatabase>((done, fail) => {
      opening.onsuccess = () => done(opening.result);
      opening.onerror = () => fail(opening.error);
    });
    try {
      return await new Promise<T>((done, fail) => {
        const work = db.transaction(DRAWER, mode);
        const asked = what(work.objectStore(DRAWER));
        // Fini, donc écrit : un appareil plein ne le dit qu'à ce moment-là.
        work.oncomplete = () => done(asked.result);
        work.onabort = work.onerror = () => fail(work.error ?? asked.error);
      });
    } finally {
      db.close();
    }
  };
  return {
    read: () => ask<Kept | undefined>('readonly', (drawer) => drawer.get(ONLY)),
    write: async (kept) => void (await ask('readwrite', (drawer) => drawer.put(kept, ONLY))),
    readBases: () => ask<KeptBase[]>('readonly', (drawer) => drawer.getAll(IDBKeyRange.bound(BASES, `${BASES}\uffff`))),
    writeBase: async (name, base) => {
      if (base) await ask('readwrite', (drawer) => drawer.put(base, BASES + name));
      else await ask('readwrite', (drawer) => drawer.delete(BASES + name));
    },
  };
}

void fillScreen(document, {
  audience: 'player',
  load: async () => {
    const answer = await fetch(`./${PACKED_APP}`);
    if (!answer.ok) throw new Error('Il n’y a pas de jeu ici.');
    return { app: await unpackWebApp(await answer.blob()), keep: gameSave() };
  },
});
