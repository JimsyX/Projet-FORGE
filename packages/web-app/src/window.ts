import type { KeepPlace, WebAppPlayer } from './play.ts';
import { fillScreen } from './screen.ts';
import type { WebAppShelf } from './shelf.ts';

/** Le nom du projet dans l'adresse de la page (`jeu.html?projet=…`). */
export const PROJECT_PARAM = 'projet';

/**
 * Une fenêtre qui ne montre qu'un projet web (15-1e), pour une application installée.
 *
 * En clair : dans Forge installé, le système donne aux cadres de la fenêtre de Forge un accès à Forge. Le jeu
 * s'ouvre donc dans une fenêtre à part, qui n'a droit à rien. Cette page y remplace la page de Forge : elle
 * prend le jeu dans l'armoire de l'appareil, l'ouvre dans sa boîte, et range sa progression au même endroit.
 * Personne ne lui parle : elle ne reçoit que le numéro du projet, dans son adresse.
 */
export function playInWindow(shelf: WebAppShelf, doc: Document = document): Promise<WebAppPlayer | undefined> {
  const id = new URLSearchParams(doc.defaultView!.location.search).get(PROJECT_PARAM) ?? '';
  return fillScreen(doc, {
    audience: 'author',
    load: async () => {
      const app = await shelf.get(id).catch(() => undefined);
      if (!app) throw new Error('Les fichiers de ce jeu ne sont pas sur cet appareil : donne son .zip depuis la page du projet, dans Forge.');
      // Le projet peut être supprimé dans Forge pendant que sa fenêtre est ouverte : il ne garde alors plus rien.
      const place = shelf.keep(id);
      const still = async () => (await shelf.ids()).includes(id);
      const keep: KeepPlace = {
        ...place,
        write: async (kept) => void ((await still()) && (await place.write(kept))),
        writeBase: async (name, base) => void ((await still()) && (await place.writeBase(name, base))),
      };
      return { app, keep };
    },
  });
}
