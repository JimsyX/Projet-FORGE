/**
 * Un jeu publié par Forge en page web (14l-1) : le même lecteur que dans Boreal et dans une
 * application Android, mais tout est dans la page. Le moteur et le jeu y sont rangés comme des
 * données (voir `makeWebPage` dans `@eco/engine`) ; rien n'est demandé au réseau.
 */
import { deviceStore, unpackBytes, WebPageError } from '@eco/engine';
import { loadEngine } from '@eco/ludotheque/engine.ts';
import { gameSaves, SINGLE_GAME_SAVE } from '@eco/ludotheque/saves.ts';
import type { SingleGameSource } from '@eco/ludotheque/SingleGame.tsx';

/** Les données de la page (voir web-page.html). */
const data = (id: string): HTMLElement => {
  const found = document.getElementById(id);
  if (!found) throw new WebPageError('Cette page est incomplète : télécharge-la de nouveau.');
  return found;
};

const packed = async (id: string) => unpackBytes(data(id).textContent ?? '');

export const webPageGame: SingleGameSource = {
  game: () => packed('forge-jeu'),
  engine: () => loadEngine(() => packed('forge-moteur')),
  // Une base par jeu : ouverts par un double clic, tous les jeux partagent le même espace du navigateur.
  save: async () => gameSaves(deviceStore<string>(`forge-jeu-${data('forge-jeu').dataset.sauvegarde}`)).open(SINGLE_GAME_SAVE),
};
