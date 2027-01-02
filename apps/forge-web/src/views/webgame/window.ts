import { playInWindow, projectInWindow } from '@eco/web-app';
import { isLibraryGame, libraryWebGames, playersFromShelf, screenPad } from '../library/shelf.ts';
import { webGames } from './shelf.ts';

/**
 * Le programme de `jeu.html` : la fenêtre à part d'un jeu web, dans Forge installé (15-1e). Il est rangé dans
 * un fichier à lui (vite.config.ts), sans le reste de Forge, et la fenêtre n'a droit à aucune commande.
 *
 * Un projet de Forge, ou un jeu de la ludothèque : celui-ci peut avoir des touches à l'écran, et un lecteur
 * (Flash, LÖVE, Scratch).
 */
if (isLibraryGame(projectInWindow())) {
  void playInWindow(libraryWebGames(), async (id, app) => {
    const pad = await screenPad(id);
    return { ...(pad && { pad }), ...(app.player && { players: playersFromShelf }) };
  });
} else void playInWindow(webGames());
