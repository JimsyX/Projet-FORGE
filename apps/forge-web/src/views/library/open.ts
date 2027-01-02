import type { GameLibrary, LibraryGame } from '@eco/ludotheque/library.ts';
import { playerFiles, type PlayerKind } from '@eco/web-app';
import { loadDesktop } from '../../platform.ts';
import { windowPads, windowPlayers } from './shelf.ts';

/** Range le lecteur de ce jeu là où sa fenêtre le prendra. Une seule fois par version de Forge. */
async function lendPlayer(kind: PlayerKind): Promise<void> {
  const store = windowPlayers();
  const by = __FORGE_COMMIT__ ?? '';
  if (by && (await store.get(kind).catch(() => undefined))?.by === by) return;
  const files = await playerFiles(kind, new URL(document.baseURI));
  await store.put(kind, { by, files: Object.fromEntries(await Promise.all(Object.entries(files).map(async ([name, blob]) => [name, new Uint8Array(await blob.arrayBuffer())] as const))) });
}

/**
 * Forge installé : le jeu s'ouvre dans sa fenêtre à lui, sans aucun accès à Forge (15-1e). Elle ne peut rien
 * demander : on range d'avance, sur l'appareil, le lecteur et les touches qu'il lui faut.
 */
export async function openInWindow(library: GameLibrary, game: LibraryGame): Promise<void> {
  const pads = windowPads();
  const before = await pads.get(game.id).catch(() => undefined);
  const { app, pad } = await library.loadWebGame(game.id);
  const shown = before?.touched ? before.shown : pad.shown;
  if (shown !== pad.shown) await library.setPad(game.id, { ...pad, shown });
  await pads.put(game.id, { keys: pad.chosen ?? pad.keys, use: pad.use, ...(shown !== undefined && { shown }) });
  if (app.player) await lendPlayer(app.player.kind);
  await (await loadDesktop()).openWebGame(game.id, app.name);
}
