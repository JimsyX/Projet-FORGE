/**
 * @eco/desktop-app — faire une application pour ordinateur à partir d'une page web (14l-2).
 *
 * En clair : Forge a en lui deux petits programmes déjà construits, un pour Windows et un pour Linux
 * (`apps/player-desktop`). Ce paquet y range une page, son nom, sa version et son icône. Ce n'est que
 * de l'écriture d'octets : ni compilateur, ni outil, ni Internet, donc aussi depuis un téléphone.
 *
 * Un jeu web (15-2) y entre avec son cadre fermé : le lecteur donne alors trois fichiers à sa fenêtre, pas un.
 *
 * Forge Core : un programme donné à d'autres personnes sort d'ici. Forge ne peut pas modifier ce code.
 */
export { DesktopAppError } from './bytes.ts';
export { makeLinuxApp, type LinuxParts } from './linux.ts';
export { WINDOW_ICON, type Picture, type WebGameParts } from './pack.ts';
export { makeWindowsApp, type WindowsParts } from './windows.ts';
