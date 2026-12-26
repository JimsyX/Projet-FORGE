import { attachFill, type ScreenFill } from '@eco/engine';
import { openWebApp, problem, remarks, type KeepPlace, type WebApp, type WebAppPlayer, type WebAppState } from '@eco/web-app';
import { useCallback, useEffect, useRef, useState } from 'react';
import { android, logForAndroid } from './android.ts';

/** Les lecteurs libres qui font marcher les jeux qui ne sont pas des pages (B2, B3). */
const PLAYERS = { flash: 'Flash n’existe plus : c’est Ruffle, un lecteur libre, qui fait revivre ce jeu.', love: 'C’est love.js, un lecteur libre, qui fait marcher ce jeu LÖVE.', scratch: 'C’est TurboWarp, un lecteur libre, qui fait marcher ce projet Scratch ; il n’est ni fait ni approuvé par Scratch. Beaucoup de projets Scratch ne gardent pas la partie : ils repartent du début.' };

/** Un jeu web à ouvrir (15-1), et où il garde sa progression. */
export interface WebGame {
  app: WebApp;
  keep: KeepPlace;
  version: string;
}

/**
 * Un jeu web, dans sa boîte fermée (voir `@eco/web-app`) : il a son écran, ses sons et ses commandes, sans
 * accès à Internet, à la ludothèque ni aux autres jeux. Sa pause et ses menus sont les siens.
 */
export function WebGamePlayer({ app, keep, version, onClose }: WebGame & { onClose: () => void }) {
  const view = useRef<HTMLDivElement>(null);
  const player = useRef<WebAppPlayer>(undefined);
  const whole = useRef<ScreenFill>(undefined);
  const [state, setState] = useState<WebAppState>({ stage: 'opening', missing: [], refused: [] });
  const [filled, setFilled] = useState(false);
  const [keepFailed, setKeepFailed] = useState(false);

  useEffect(() => {
    if (!view.current) return;
    let said = '';
    const opened = openWebApp(view.current, app, {
      keep,
      onKeepFailed: () => setKeepFailed(true),
      onState: (now) => {
        setState(now);
        const line = now.stage === 'open' ? 'jeu web prêt' : now.stage === 'failed' ? 'échec (jeu web)' : '';
        if (line && line !== said) logForAndroid((said = line));
      },
    });
    player.current = opened;
    // Dans l'application Android, tout l'écran tout de suite ; « retour » ferme le jeu.
    const screen = attachFill(view.current, {
      inPage: Boolean(android),
      onChange: (now) => {
        setFilled(now);
        // Le bouton touché ne garde pas le clavier.
        opened.frame.focus({ preventScroll: true });
      },
    });
    whole.current = screen;
    if (android) screen.toggle();
    return () => {
      screen.detach();
      void opened.stop();
    };
  }, [app, keep]);

  const leave = useCallback(async () => {
    whole.current?.leave();
    // Le jeu garde sa partie avant de partir ; sa carte la montre alors.
    await player.current?.stop();
    logForAndroid('jeu web fermé');
    onClose();
  }, [onClose]);
  useEffect(() => {
    window.forgeLeaveWebGame = () => {
      void leave();
      return true;
    };
    return () => void (window.forgeLeaveWebGame = undefined);
  }, [leave]);

  const failed = state.stage === 'failed';
  // Un problème s'écrit sous le jeu : on rend la page pour qu'il se lise.
  useEffect(() => {
    if (failed) whole.current?.leave();
  }, [failed]);
  const trouble = problem(state);
  const notes = remarks(state, keepFailed);
  return (
    <section className="playing" aria-labelledby="playing-title">
      <div className="playing-head">
        <button className="btn ghost" onClick={() => void leave()}>
          ← Ludothèque
        </button>
        <h2 id="playing-title">
          ▶ {app.name} <span className="version">v{version}</span>
        </h2>
      </div>
      <div ref={view} className="player-view web" data-testid="web-player" data-web-state={state.stage}>
        {state.stage === 'opening' && <p className="player-wait">Le jeu se prépare…</p>}
        {filled && !android && !document.fullscreenElement && (
          <div className="player-tools">
            <button className="btn small" onClick={() => whole.current?.leave()} aria-label="Quitter le plein écran">
              ⛶
            </button>
          </div>
        )}
      </div>
      {trouble && (
        <div className={failed ? 'notice error' : 'notice'} role="alert" data-testid="web-error">
          <span>{trouble}</span>
        </div>
      )}
      <div className="actions">
        <button className="btn" onClick={() => whole.current?.toggle()} data-testid="player-fill">
          ⛶ Plein écran
        </button>
      </div>
      <p className="muted">Ce jeu vient d’ailleurs : il tourne dans une boîte fermée, sans Internet ni accès à tes autres jeux. Il garde lui-même ta progression, sur cet appareil.</p>
      {app.player && (
        <p className="muted">
          {PLAYERS[app.player.kind]}
          {matchMedia('(hover: none)').matches && ' Il a été fait pour l’ordinateur : s’il ne répond pas au doigt, branche un clavier ou une manette.'}
        </p>
      )}
      {notes.map((n) => (
        <p key={n} className="muted" data-testid="web-remark">
          ⚠ {n}
        </p>
      ))}
    </section>
  );
}
