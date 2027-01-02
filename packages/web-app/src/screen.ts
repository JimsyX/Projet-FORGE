import type { Pad } from './keys.ts';
import { openWebApp, type KeepPlace, type WebAppPlayer, type WebAppState } from './play.ts';
import type { PlayerSource } from './players.ts';
import { problem, remarks } from './remarks.ts';
import type { WebApp } from './web-app.ts';

/**
 * Une page qui ne montre qu'un projet web, sur toute sa surface. Deux s'en servent :
 * - la fenêtre à part d'un jeu dans Forge installé (window.ts) ;
 * - un jeu publié, seul dans son application (alone.ts).
 */
declare global {
  interface Window {
    /** Appelée par l'application juste avant de fermer la page : le jeu garde sa partie. */
    ecoFermer?: () => void;
  }
}

/** Une remarque couvre le bas du jeu : elle s'en va toute seule. */
const REMARK_MS = 10_000;

/** Les touches à l'écran d'un jeu (B4), sur un appareil qui se touche. L'application a déjà écarté la page des bords. */
export interface ScreenPad extends Omit<Pad, 'edges'> {
  /** Le joueur les a montrées ou cachées : à garder avec le jeu. */
  onShown(shown: boolean): void;
  /** Où les choisir : dit au joueur qui le demande depuis le jeu. */
  where: string;
}

export interface ScreenOptions {
  /** Le projet et sa progression ; une erreur est montrée telle quelle. */
  load(): Promise<{ app: WebApp; keep: KeepPlace; pad?: ScreenPad; players?: PlayerSource }>;
  /**
   * `author` : celui qui essaie son jeu, à qui tout est dit. `player` : quelqu'un qui joue, à qui l'on ne dit
   * que ce qui le touche (le jeu ne s'ouvre pas, sa partie n'est pas gardée).
   */
  audience: 'author' | 'player';
}

export async function fillScreen(doc: Document, { load, audience }: ScreenOptions): Promise<WebAppPlayer | undefined> {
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
  const log = (text: string) => console.info(`forge-lecteur: ${text}`);

  tell('Le jeu se prépare…', true);
  let closing = false;
  let player: WebAppPlayer | undefined;
  win.ecoFermer = () => {
    if (closing) return;
    closing = true;
    void (player?.stop() ?? Promise.resolve()).finally(() => (doc.documentElement.dataset.ferme = 'oui'));
  };

  let loaded: Awaited<ReturnType<ScreenOptions['load']>>;
  try {
    loaded = await load();
  } catch (e) {
    tell(e instanceof Error ? e.message : String(e), true);
    log('échec (lecture du jeu web)');
    return undefined;
  }
  if (closing) return undefined;
  doc.title = loaded.app.name;

  let state: WebAppState | undefined;
  let keepFailed = false;
  let read = '';
  let away: ReturnType<typeof setTimeout> | undefined;
  const dismiss = () => {
    if (state?.stage !== 'open') return;
    read = say.textContent ?? '';
    show();
    player?.frame.focus({ preventScroll: true });
  };
  const show = () => {
    if (!state || state.stage === 'opening') return;
    const failed = state.stage === 'failed';
    const all = audience === 'author' || failed;
    const text = [all ? problem(state) : undefined, ...remarks(all ? state : { missing: [], refused: [] }, keepFailed)].filter(Boolean).join('\n');
    // Refermé, le message ne revient que s'il a changé.
    tell(failed || text !== read ? text : '', failed);
    clearTimeout(away);
    // Une progression qui ne se garde pas reste dite jusqu'à ce que le joueur l'ait vue.
    if (!say.hidden && !failed && !keepFailed) away = setTimeout(dismiss, REMARK_MS);
  };
  say.addEventListener('click', dismiss);
  let said = '';
  const { pad, players } = loaded;
  let shown = pad?.shown ?? false;
  const keys = () => pad && { keys: pad.keys, tab: pad.tab, shown, edges: [0, 0, 0, 0] as const };
  player = openWebApp(view, loaded.app, {
    keep: loaded.keep,
    ...(players && { players }),
    ...(pad && { pad: keys()! }),
    onPadWish: (wish) => {
      if (!pad) return;
      if (wish === 'choose') return tell(pad.where);
      shown = !shown;
      player?.setPad(keys()!);
      pad.onShown(shown);
    },
    onState: (now) => {
      state = now;
      const line = now.stage === 'open' ? 'jeu web prêt' : now.stage === 'failed' ? 'échec (jeu web)' : '';
      if (line && line !== said) log((said = line));
      show();
    },
    onKeepFailed: () => {
      keepFailed = true;
      show();
    },
  });
  return player;
}
