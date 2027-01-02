import { deviceStore } from '@eco/engine';
import type { GamePad } from '@eco/ludotheque/library.ts';
import { onlyTouch, touchable, WebAppShelf, type Kept, type PlayerKind, type ScreenPad, type WebApp } from '@eco/web-app';

/**
 * Où l'onglet Ludothèque de Forge range ses jeux : des bases à lui, à part des projets de Forge et de l'application
 * BoréalFX. Ce fichier sert aussi à la fenêtre à part d'un jeu (webgame/window.ts) : il reste petit.
 */
const base = (name = '') => `eco-forge-ludotheque${name}`;
export const GAMES_DB = base();
export const SAVES_DB = base('-parties');

let web: WebAppShelf | undefined;
export const libraryWebGames = (): WebAppShelf => (web ??= new WebAppShelf(deviceStore<WebApp>(base('-web')), deviceStore<Kept>(base('-web-parties'))));

/** Les jeux de la ludothèque commencent par ceci ; les projets de Forge, jamais. */
export const isLibraryGame = (id: string) => id.startsWith('game_');

// ---- Ce que Forge confie à la fenêtre à part, qui ne peut rien lui demander

/** Les touches à l'écran d'un jeu ; `shown` absent : selon l'appareil. */
export interface WindowPad extends Pick<ScreenPad, 'keys'> {
  use: GamePad['use'];
  shown?: boolean;
  /** Le joueur les a montrées ou cachées depuis le jeu : Forge le reprend à son retour. */
  touched?: boolean;
}
export const windowPads = () => deviceStore<WindowPad>(base('-touches'));
/** Les lecteurs Flash, LÖVE et Scratch, chacun une seule fois, avec la version de Forge qui l'a rangé. */
export const windowPlayers = () => deviceStore<{ by: string; files: Record<string, Uint8Array> }>(base('-lecteurs'));

export async function screenPad(id: string): Promise<ScreenPad | undefined> {
  const store = windowPads();
  const pad = await store.get(id).catch(() => undefined);
  if (!pad || !touchable()) return undefined;
  return {
    keys: pad.keys,
    tab: pad.use !== 'none',
    shown: pad.shown ?? (pad.use === 'needed' && onlyTouch()),
    where: 'Les touches de ce jeu se choisissent dans la ludothèque de Forge, avec le bouton « Touches ».',
    onShown: (shown) => void store.put(id, { ...pad, shown, touched: true }).catch(() => undefined),
  };
}

export const playersFromShelf = async (kind: PlayerKind, name: string): Promise<Blob> => {
  const bytes = (await windowPlayers().get(kind))?.files[name];
  if (!bytes) throw new Error('Son lecteur n’est pas prêt : ferme cette fenêtre, puis touche encore « ▶ Jouer ».');
  return new Blob([bytes as BlobPart], { type: name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript' });
};
