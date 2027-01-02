import { readWebApp } from '@eco/web-app';
import { openWebGame } from '../../desktop.ts';
import { libraryWebGames } from '../library/shelf.ts';
import { webGames } from './shelf.ts';

/**
 * Le test de fumée de Forge installé (15-1e) : un jeu web d'essai (packages/web-app/test/app) s'ouvre dans sa
 * vraie fenêtre, essaie chaque technologie et le pont de Forge, puis laisse la place à un autre, et revient.
 * La fenêtre ne peut rien dire à Forge : son bilan se lit dans ce que le jeu a gardé. Rend « ready », ou la raison.
 */
const WAIT_MS = 25_000;

export async function tryWebGame(zip: Uint8Array): Promise<string> {
  const projects = webGames();
  const library = libraryWebGames();
  const app = await readWebApp(new Blob([zip as BlobPart]));
  const play = async (shelf: typeof projects, id: string, turn: number) => {
    await openWebGame(id, app.name);
    for (const until = Date.now() + WAIT_MS; Date.now() < until; await new Promise((done) => setTimeout(done, 200))) {
      const kept = await shelf.keep(id).read();
      if (kept?.ouvertures === String(turn) && kept.bilan) return kept.bilan === 'tous réussis' ? undefined : kept.bilan;
    }
    return `rien de gardé à l’ouverture n° ${turn} : ${JSON.stringify(await shelf.keep(id).read())}`;
  };
  try {
    localStorage.removeItem('essai-pont');
    for (const id of ['essai-a', 'essai-b']) await projects.put(id, app);
    await library.put('game_essai', app);
    // « a » revient avec ce qu'il avait gardé : sa fenêtre a eu le temps de le ranger avant de céder la place.
    for (const [id, turn] of [['essai-a', 1], ['essai-b', 1], ['essai-a', 2]] as const) {
      const trouble = await play(projects, id, turn);
      if (trouble) return `${id} : ${trouble}`;
    }
    // La même fenêtre ouvre aussi un jeu de la ludothèque, rangé ailleurs.
    const trouble = await play(library, 'game_essai', 1);
    if (trouble) return `ludothèque : ${trouble}`;
    const bridge = localStorage.getItem('essai-pont') ?? 'pas de réponse';
    return bridge.startsWith('fermé') ? 'ready' : `pont : ${bridge}`;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  } finally {
    for (const id of ['essai-a', 'essai-b']) await projects.remove(id);
    await library.remove('game_essai');
  }
}
