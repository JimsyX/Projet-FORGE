import { attachFill, type ScreenFill } from '@eco/engine';
import { openWebApp, problem, remarks, type KeepPlace, type Pad, type PadWish, type WebApp, type WebAppPlayer, type WebAppState } from '@eco/web-app';
import { useCallback, useEffect, useRef, useState } from 'react';
import { android, logForAndroid } from './android.ts';
import { KeysSheet } from './KeysSheet.tsx';
import type { GamePad } from './library.ts';

/** Les lecteurs libres qui font marcher les jeux qui ne sont pas des pages (B2, B3). */
const PLAYERS = { flash: 'Flash n’existe plus : c’est Ruffle, un lecteur libre, qui fait revivre ce jeu.', love: 'C’est love.js, un lecteur libre, qui fait marcher ce jeu LÖVE.', scratch: 'C’est TurboWarp, un lecteur libre, qui fait marcher ce projet Scratch ; il n’est ni fait ni approuvé par Scratch. Beaucoup de projets Scratch ne gardent pas la partie : ils repartent du début.' };

/** Un jeu web à ouvrir (15-1), et où il garde sa progression. */
export interface WebGame {
  app: WebApp;
  keep: KeepPlace;
  version: string;
  /** Ses touches à l'écran (B4), et où garder ce que le joueur y change. */
  pad: GamePad;
  onPad: (pad: GamePad) => void;
}

/** Cet appareil se touche-t-il ? Et n'a-t-il que cela (un téléphone, une tablette) ? */
// Un écran qui accepte aussi un stylet : les navigateurs Android d'avant l'été 2023 ne parlent que du stylet
// (issues.chromium.org/40878325). Le nombre de doigts, lui, est juste ; et l'application Android est faite pour le doigt.
const touchable = () => navigator.maxTouchPoints > 0 || matchMedia('(any-pointer: coarse)').matches;
const onlyTouch = () => Boolean(android) || matchMedia('(pointer: coarse), (hover: none)').matches;

/** Ce que l'appareil cache sur les bords du jeu, mesuré : la feuille de style le sait, la boîte non. */
const edgesOf = (probe: Element): Pad['edges'] => {
  const { paddingTop, paddingRight, paddingBottom, paddingLeft } = getComputedStyle(probe);
  return [parseFloat(paddingTop), parseFloat(paddingRight), parseFloat(paddingBottom), parseFloat(paddingLeft)];
};

/**
 * Un jeu web, dans sa boîte fermée (voir `@eco/web-app`) : il a son écran, ses sons et ses commandes, sans
 * accès à Internet, à la ludothèque ni aux autres jeux. Sa pause et ses menus sont les siens.
 */
export function WebGamePlayer({ app, keep, version, pad: before, onPad, onClose }: WebGame & { onClose: () => void }) {
  const view = useRef<HTMLDivElement>(null);
  const player = useRef<WebAppPlayer>(undefined);
  const whole = useRef<ScreenFill>(undefined);
  const [state, setState] = useState<WebAppState>({ stage: 'opening', missing: [], refused: [] });
  const [filled, setFilled] = useState(false);
  const [keepFailed, setKeepFailed] = useState(false);

  const [game, setGame] = useState(before);
  const [choosing, setChoosing] = useState(false);
  const probe = useRef<HTMLElement>(null);
  const keys = game.chosen ?? game.keys;
  // Un jeu fait pour le clavier montre ses touches tout de suite, sur un appareil qui n'en a pas.
  const shown = touchable() && (game.shown ?? (game.use === 'needed' && onlyTouch()));
  const pad = useRef<Omit<Pad, 'edges'>>(undefined);
  pad.current = { keys, shown, tab: game.use !== 'none' };
  const change = useRef<(what: Partial<GamePad>) => void>(undefined);
  change.current = (what) => {
    const next = { ...game, ...what };
    setGame(next);
    onPad(next);
  };
  const wish = useRef<(wish: PadWish) => void>(undefined);
  wish.current = (now) => (now === 'choose' ? setChoosing(true) : change.current?.({ shown: !shown }));
  useEffect(() => {
    const send = () => probe.current && player.current?.setPad({ ...pad.current!, edges: edgesOf(probe.current) });
    send();
    // Tourné, l'appareil cache d'autres bords.
    const moved = ['resize', 'orientationchange'];
    for (const type of moved) window.addEventListener(type, send);
    return () => {
      for (const type of moved) window.removeEventListener(type, send);
    };
  }, [keys, shown, filled]);

  useEffect(() => {
    if (!view.current || !probe.current) return;
    let said = '';
    const opened = openWebApp(view.current, app, {
      keep,
      ...(touchable() && { pad: { ...pad.current!, edges: edgesOf(probe.current) } }),
      onPadWish: (now) => wish.current?.(now),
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
      // « Retour » ferme d'abord ce qui est devant le jeu.
      if (choosing) setChoosing(false);
      else void leave();
      return true;
    };
    return () => void (window.forgeLeaveWebGame = undefined);
  }, [leave, choosing]);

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
      <div ref={view} className={shown ? 'player-view web with-keys' : 'player-view web'} data-testid="web-player" data-web-state={state.stage}>
        <i ref={probe} className="player-edges" />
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
        {touchable() && (
          <>
            <button className="btn" aria-pressed={shown} onClick={() => wish.current?.('toggle')}>
              Touches à l’écran
            </button>
            {shown && (
              <button className="btn ghost" onClick={() => setChoosing(true)}>
                Choisir les touches
              </button>
            )}
          </>
        )}
      </div>
      {choosing && (
        <KeysSheet
          keys={keys}
          found={game.keys}
          onChange={(chosen) => change.current?.({ chosen: chosen === game.keys ? undefined : chosen })}
          onClose={() => {
            setChoosing(false);
            player.current?.frame.focus({ preventScroll: true });
          }}
        />
      )}
      <p className="muted">Ce jeu vient d’ailleurs : il tourne dans une boîte fermée, sans Internet ni accès à tes autres jeux. Il garde lui-même ta progression, sur cet appareil.</p>
      {app.player && (
        <p className="muted">
          {PLAYERS[app.player.kind]}
          {matchMedia('(hover: none)').matches && ' Il a été fait pour l’ordinateur : s’il ne répond pas au doigt, sers-toi des touches à l’écran, ou branche un clavier ou une manette.'}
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
