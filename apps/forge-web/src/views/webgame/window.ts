import { playInWindow } from '@eco/web-app';
import { webGames } from './shelf.ts';

/**
 * Le programme de `jeu.html` : la fenêtre à part d'un jeu web, dans Forge installé (15-1e). Il est rangé dans
 * un fichier à lui (vite.config.ts), sans le reste de Forge, et la fenêtre n'a droit à aucune commande.
 */
void playInWindow(webGames());
