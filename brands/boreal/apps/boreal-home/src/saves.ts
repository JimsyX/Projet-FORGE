import { SaveShelf, type SaveSlot, type StorageAdapter } from '@eco/core';
import { checkProgress, deviceStore, type DeviceStore, type RunProgress } from '@eco/engine';

/**
 * Les parties et les records de Boreal (14n-2) : la sauvegarde commune du cœur (`SaveShelf`), rangée
 * dans une base à part, `eco-boreal-saves`. Un jeu seul dans son application Android a la sienne,
 * comme toute application : supprimer l'application l'efface.
 *
 * C'est IndexedDB, et pas localStorage : la WebView d'Android n'écrit localStorage sur le disque que
 * quelques secondes plus tard, et un jeu fermé d'un coup perdrait le niveau qu'on vient de gagner.
 */
export const SAVES_DB = 'eco-boreal-saves';

export type GameSave = SaveSlot<RunProgress>;

/** Le nom de la sauvegarde d'un jeu seul dans son application : le même si le jeu change de nom. */
export const SINGLE_GAME_SAVE = 'jeu';

/** Une armoire de l'appareil, vue comme un stockage du cœur. */
export const storageOn = (store: DeviceStore<string>): StorageAdapter => ({
  get: async (key) => (await store.get(key)) ?? null,
  set: (key, value) => store.put(key, value),
  delete: (key) => store.delete(key),
  keys: async (prefix = '') => (await store.keys()).filter((k) => k.startsWith(prefix)),
});

/** Appelé si l'appareil refuse de lire ou de garder une partie. */
const failed = (e: unknown) => console.warn('Partie pas gardée sur cet appareil :', e);

export const gameSaves = (store: DeviceStore<string> = deviceStore<string>(SAVES_DB)) => new SaveShelf<RunProgress>(storageOn(store), checkProgress, failed);
