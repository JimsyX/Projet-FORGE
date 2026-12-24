import { openWebApp, type KeepPlace, type WebAppPlayer, type WebAppState } from './play.ts';
import { problem, remarks } from './remarks.ts';
import type { WebAppShelf } from './shelf.ts';

/**
 * Une fenêtre qui ne montre qu'un projet web (15-1e), pour une application installée.
 *
 * En clair : dans Forge installé, le système donne aux cadres de la fenêtre de Forge un accès à Forge. Le jeu
 * s'ouvre donc dans une fenêtre à part, qui n'a droit à rien. Cette page y remplace la page de Forge : elle
 * prend le jeu dans l'armoire de l'appareil, l'ouvre dans sa boîte, et range sa progression au même endroit.
 * Personne ne lui parle : elle ne reçoit que le numéro du projet, dans son adresse.
 */
declare global {
  interface Window {
    /** Appelée par l'application juste avant de fermer la fenêtre : le jeu garde sa partie. */
    ecoFermer?: () => void;
  }
}

/** Le nom du projet dans l'adresse de la page (`jeu.html?projet=…`). */
export const PROJECT_PARAM = 'projet';

/** Une remarque couvre le bas du jeu : elle s'en va toute seule. */
const REMARK_MS = 10_000;

export async function playInWindow(shelf: WebAppShelf, doc: Document = document): Promise<WebAppPlayer | undefined> {
  const win = doc.defaultView!;
  const say = doc.createElement('p');
  say.className = 'dit';
  say.setAttribute('role', 'status');
  const view = doc.createElement('main');
  doc.body.append(view, say);
  const tell = (text: string | undefined, alone = false) => {
    say.textContent = text ?? '';
    say.hidden = !text;
    say.classList.toggle('seul', alone);
  };

  tell('Le jeu se prépare…', true);
  const id = new URLSearchParams(win.location.search).get(PROJECT_PARAM) ?? '';
  let closing = false;
  let player: WebAppPlayer | undefined;
  win.ecoFermer = () => {
    if (closing) return;
    closing = true;
    void (player?.stop() ?? Promise.resolve()).finally(() => (doc.documentElement.dataset.ferme = 'oui'));
  };

  const app = await shelf.get(id).catch(() => undefined);
  if (!app) {
    tell('Les fichiers de ce jeu ne sont pas sur cet appareil : donne son .zip depuis la page du projet, dans Forge.', true);
    return undefined;
  }
  if (closing) return undefined;
  doc.title = app.name;

  // Le projet peut être supprimé dans Forge pendant que sa fenêtre est ouverte : il ne garde alors plus rien.
  const place = shelf.keep(id);
  const keep: KeepPlace = { read: () => place.read(), write: async (kept) => void ((await shelf.ids()).includes(id) && (await place.write(kept))) };

  let state: WebAppState | undefined;
  let keepFailed = false;
  let read = '';
  let away: ReturnType<typeof setTimeout> | undefined;
  const dismiss = () => {
    if (state?.stage !== 'open') return;
    read = say.textContent ?? '';
    show();
  };
  const show = () => {
    if (!state || state.stage === 'opening') return;
    const failed = state.stage === 'failed';
    const text = [problem(state), ...remarks(state, keepFailed)].filter(Boolean).join('\n');
    // Refermé, le message ne revient que s'il a changé.
    tell(failed || text !== read ? text : '', failed);
    clearTimeout(away);
    // Une progression qui ne se garde pas reste dite jusqu'à ce que le joueur l'ait vue.
    if (!say.hidden && !failed && !keepFailed) away = setTimeout(dismiss, REMARK_MS);
  };
  say.addEventListener('click', dismiss);
  let ready = false;
  player = openWebApp(view, app, {
    keep,
    onState: (now) => {
      state = now;
      if (now.stage === 'open' && !ready) {
        ready = true;
        console.info('forge-lecteur: jeu web prêt');
      }
      show();
    },
    onKeepFailed: () => {
      keepFailed = true;
      show();
    },
  });
  return player;
}
