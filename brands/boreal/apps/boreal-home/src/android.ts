/**
 * Boreal dans une application Android (14h) : la même page, servie depuis l'APK par le lecteur
 * Android de Forge (apps/player-android). Celui-ci ajoute un petit pont, `window.ForgeAndroid`,
 * et peut contenir un seul jeu, `jeu.forgejeu`, rangé à côté de cette page :
 * - Boreal pour Android : pas de jeu rangé, la ludothèque habituelle ;
 * - un jeu publié par Forge (« 📦 Publier en APK ») : le jeu se lance tout de suite, en plein écran.
 *
 * Le pont ne fait que deux choses (voir MainActivity.java) ; rien d'autre de l'appareil n'est ouvert.
 */
export interface ForgeAndroidBridge {
  /** Un jeu est rangé dans l'application (`jeu.forgejeu`). */
  hasEmbeddedGame(): boolean;
  /** Range une photo PNG (en base64) dans les images de l'appareil ; rend une phrase pour l'utilisateur. */
  saveImage(base64: string, name: string): string;
}

declare global {
  interface Window {
    ForgeAndroid?: ForgeAndroidBridge;
    /** Appelé par le bouton « retour » d'Android : `true` si la page l'a traité (sinon l'application se ferme). */
    forgeBack?: () => boolean;
  }
}

export const android: ForgeAndroidBridge | undefined = typeof window === 'undefined' ? undefined : window.ForgeAndroid;

/** L'application contient un seul jeu, à lancer tout de suite. */
export const singleGame = (() => {
  try {
    return android?.hasEmbeddedGame() === true;
  } catch {
    return false;
  }
})();

/** Le jeu rangé dans l'application, servi à côté de cette page (64 Mo au plus, comme tout jeu). */
export async function embeddedGameBytes(): Promise<Uint8Array> {
  const response = await fetch('./jeu.forgejeu');
  if (!response.ok) throw new Error('le jeu n’est pas dans l’application');
  return new Uint8Array(await response.arrayBuffer());
}

/** Une image → base64, par morceaux (une photo fait quelques centaines de ko). */
export async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/**
 * Une ligne pour le journal d'Android (logcat, étiquette `ForgeLecteur`) : la vérification sur
 * émulateur attend « forge-lecteur: prêt (…) ». Rien de personnel n'y est écrit.
 */
export function logForAndroid(text: string): void {
  if (android) console.info(`forge-lecteur: ${text}`);
}
