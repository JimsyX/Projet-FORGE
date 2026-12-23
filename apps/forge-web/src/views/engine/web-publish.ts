/**
 * Un jeu de Forge → une page web (14l-1). Forge a déjà tout : la page modèle (le lecteur, rangée dans
 * son interface) et le moteur graphique. Rien n'est demandé à Internet, et rien n'y est envoyé.
 */
import { makeWebPage, readGame, WebPageError, webPageSaveId } from '@eco/engine';
import { engineBytes } from '../../engine.ts';
import { iconFromCover } from './game-export.ts';

/** La page modèle : `pnpm --filter @eco/boreal build:web-page` (fait par la construction de Forge). */
async function webPageModel(): Promise<string> {
  const response = await fetch(`${import.meta.env.BASE_URL}lecteur/lecteur-web.txt`);
  if (!response.ok) throw new WebPageError('Le lecteur web n’est pas rangé dans cette version de Forge.');
  return response.text();
}

/** La page web du jeu `bytes` (un `.forgejeu`, relu et vérifié comme le ferait Boreal). */
export async function webPageOf(bytes: Uint8Array, projectId: string): Promise<Uint8Array> {
  const { name, cover } = readGame(bytes);
  const [model, engine, icon] = await Promise.all([webPageModel(), engineBytes(), cover && iconFromCover(cover)]);
  return makeWebPage(model, { name, saveId: webPageSaveId(projectId), engine, game: bytes, ...(icon ? { icon } : {}) });
}
