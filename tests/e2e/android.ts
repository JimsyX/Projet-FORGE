import type { Page } from '@playwright/test';

/** Un navigateur sans WebGPU (comme la WebView d'Android) : le moteur passe en WebGL2. */
export const withoutWebgpu = (page: Page) => page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined, configurable: true }));

/** Le pont que le lecteur Android de Forge ajoute à la page (MainActivity.java), imité ici. */
export async function androidBridge(page: Page, embedded: boolean) {
  await page.addInitScript((hasGame) => {
    const w = window as unknown as Record<string, unknown>;
    w.ForgeAndroid = {
      hasEmbeddedGame: () => hasGame,
      saveImage: (base64: string, name: string) => {
        w.__savedPhoto = { base64, name };
        return 'Photo rangée dans Images/Boreal.';
      },
    };
  }, embedded);
}

/** Le bouton « retour » d'Android, comme MainActivity l'envoie à la page. */
export const androidBack = (page: Page) => page.evaluate(() => (window as unknown as { forgeBack?: () => boolean }).forgeBack?.() ?? false);
