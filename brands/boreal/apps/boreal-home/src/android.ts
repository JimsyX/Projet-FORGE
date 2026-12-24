import { bytesToBase64 } from '@eco/engine';

/**
 * Boreal dans une application Android (14h) : la même page, servie depuis l'APK par le lecteur
 * Android de Forge (apps/player-android). Celui-ci ajoute un petit pont, `window.ForgeAndroid`,
 * et peut contenir un seul jeu, `jeu.forgejeu`, rangé à côté de cette page :
 * - Boreal pour Android : pas de jeu rangé, la ludothèque habituelle ;
 * - un jeu publié par Forge (« 📦 Publier en APK ») : le jeu se lance tout de suite, en plein écran.
 *
 * Le pont ne fait que trois choses (voir MainActivity.java) ; rien d'autre de l'appareil n'est ouvert.
 */
export interface ForgeAndroidBridge {
  /** Un jeu est rangé dans l'application (`jeu.forgejeu`). */
  hasEmbeddedGame(): boolean;
  /** Range une photo PNG (en base64) dans les images de l'appareil ; rend une phrase pour l'utilisateur. */
  saveImage(base64: string, name: string, key: string): string;
  /**
   * Ce que l'appareil cache sur les bords du jeu (la caméra, une barre) : « haut droite bas gauche », en
   * pixels de la page (14o-2). Absent d'un lecteur plus ancien, qui plaçait la page à côté.
   */
  edges?(): string;
}

declare global {
  interface Window {
    ForgeAndroid?: ForgeAndroidBridge;
    /** Donné par le lecteur Android à cette seule page : le pont ne range une photo qu'avec lui (15-1). */
    forgeBridgeKey?: string;
    /** Appelé par le bouton « retour » d'Android : `true` si la page l'a traité (sinon l'application se ferme). */
    forgeBack?: () => boolean;
    /** Ferme le jeu web ouvert (15-1), après lui avoir laissé garder sa partie ; `true` s'il y en a un. */
    forgeLeaveWebGame?: () => boolean;
    /** Appelé par le lecteur Android quand les bords du jeu changent (l'appareil se tourne, se plie). */
    forgeEdges?: () => void;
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

/** Une image → base64 (une photo fait quelques centaines de ko). */
export const toBase64 = async (blob: Blob): Promise<string> => bytesToBase64(new Uint8Array(await blob.arrayBuffer()));

/**
 * Une ligne pour le journal d'Android (logcat, étiquette `ForgeLecteur`) : la vérification sur
 * émulateur attend « forge-lecteur: prêt (…) ». Rien de personnel n'y est écrit.
 */
export function logForAndroid(text: string): void {
  if (android) console.info(`forge-lecteur: ${text}`);
}

const EDGES = ['top', 'right', 'bottom', 'left'] as const;

/** Lit les bords donnés par le lecteur Android ; ce qui n'est pas une distance compte pour rien. */
export function parseEdges(text: string | undefined): [number, number, number, number] {
  const values = (text ?? '').split(' ').map(Number);
  return EDGES.map((_, i) => (Number.isFinite(values[i]) && values[i]! > 0 ? values[i]! : 0)) as [number, number, number, number];
}

/**
 * Écrit les bords cachés dans la page (`--edge-top`, `--edge-left`…) et les garde à jour : le jeu va jusque
 * sous la caméra, et la feuille de style en écarte ses boutons.
 */
export function followEdges(root: HTMLElement = document.documentElement): () => void {
  let known = '';
  const read = () => {
    const edges = parseEdges(android?.edges?.());
    if (edges.join(' ') === known) return;
    known = edges.join(' ');
    EDGES.forEach((side, i) => root.style.setProperty(`--edge-${side}`, `${edges[i]}px`));
    logForAndroid(`bords : ${known}`);
  };
  window.forgeEdges = read;
  read();
  return () => void (window.forgeEdges = undefined);
}
