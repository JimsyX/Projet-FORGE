import type { Page } from '@playwright/test';

/** Un navigateur sans WebGPU (comme la WebView d'Android) : le moteur passe en WebGL2. */
export const withoutWebgpu = (page: Page) => page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined, configurable: true }));

/** Le pont que le lecteur Android de Forge ajoute à la page (MainActivity.java), imité ici. */
export async function androidBridge(page: Page, embedded: boolean, edges = '0.0 0.0 0.0 0.0') {
  await page.addInitScript(({ hasGame, first }) => {
    const w = window as unknown as Record<string, unknown>;
    w.__edges = first;
    // Android donne le pont à tous les cadres, et ce mot de passe à la page seulement.
    if (window === window.top) w.forgeBridgeKey = 'clé de la page';
    w.ForgeAndroid = {
      hasEmbeddedGame: () => hasGame,
      edges: () => w.__edges,
      saveImage: (base64: string, name: string, key: string) => {
        if (key !== 'clé de la page') return 'La photo est refusée.';
        w.__savedPhoto = { base64, name };
        return 'Photo rangée dans Images/BoréalFX.';
      },
    };
  }, { hasGame: embedded, first: edges });
}

/** L'appareil cache d'autres bords (tourné, plié) : « haut droite bas gauche », comme MainActivity le dit. */
export const androidEdges = (page: Page, edges: string) =>
  page.evaluate((now) => {
    const w = window as unknown as { __edges: string; forgeEdges?: () => void };
    w.__edges = now;
    w.forgeEdges?.();
  }, edges);

/** Le bouton « retour » d'Android, comme MainActivity l'envoie à la page. */
export const androidBack = (page: Page) => page.evaluate(() => (window as unknown as { forgeBack?: () => boolean }).forgeBack?.() ?? false);

/** Ce qui se trouve devant le jeu en plein écran, et prendrait le doigt à sa place : rien, si tout va bien. */
export const inFrontOfGame = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const view = document.querySelector('.player-view')!;
    const found = new Set<string>();
    for (let x = 5; x < innerWidth; x += 20)
      for (let y = 5; y < innerHeight; y += 20) {
        const top = document.elementFromPoint(x, y);
        if (!view.contains(top)) found.add(`${top?.tagName ?? 'rien'} en ${x},${y}`);
      }
    return [...found].slice(0, 5);
  });
