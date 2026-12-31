/**
 * Quand une page de Forge ne peut pas se charger. Après une mise à jour, une page ouverte depuis longtemps demande des
 * fichiers qui ont changé de nom : ce n'est pas une panne de l'appareil, il suffit de recharger.
 */
const CHUNK = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i;
const KEY = 'forge.reload-after-update';
/** Un seul rechargement par minute : si le fichier manque vraiment, on le dit au lieu de boucler. */
const WINDOW_MS = 60_000;

export const isChunkError = (error: unknown): boolean => CHUNK.test(error instanceof Error ? `${error.name} ${error.message}` : String(error));

/** Recharge la page, une fois seulement dans la minute ; `false` : déjà fait, ou impossible de s'en souvenir (pas de boucle). */
export function reloadOnce(store: Pick<Storage, 'getItem' | 'setItem'>, now: number, reload: () => void): boolean {
  try {
    const last = Number(store.getItem(KEY));
    if (last > 0 && now - last < WINDOW_MS) return false;
    store.setItem(KEY, String(now));
  } catch {
    return false;
  }
  reload();
  return true;
}

/** Les fichiers d'une page absents juste après une mise à jour : la page se recharge d'elle-même, une fois. */
export function watchUpdates(): void {
  window.addEventListener('vite:preloadError', (event) => {
    if (reloadOnce(sessionStorage, Date.now(), () => location.reload())) event.preventDefault();
  });
}
