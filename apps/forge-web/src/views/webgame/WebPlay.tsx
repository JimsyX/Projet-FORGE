import { attachFill, type ScreenFill } from '@eco/engine';
import type { Project } from '@eco/forge';
import { openWebApp, problem, remarks, type WebApp, type WebAppState } from '@eco/web-app';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge } from '../../components/ui.tsx';
import { forge, useAsync } from '../../forge.ts';
import { isDesktop, isMobileApp, loadDesktop } from '../../platform.ts';
import { href } from '../../router.ts';
import { ShapeButtons, SHAPES, shaped, type ScreenShape } from './shapes.tsx';
import { webGames } from './shelf.ts';

/**
 * ▶ Jouer un jeu web (15-1), dans sa boîte fermée : la même que dans la ludothèque. Ici, il garde sa progression.
 *
 * Dans Forge installé (ordinateur, Android), le système donnerait au jeu un accès au pont de Forge : la boîte
 * s'ouvre alors dans une fenêtre à part, qui n'a droit à rien (15-1e, window.ts).
 */
export default function WebPlay({ project }: { project: string }) {
  const { data } = useAsync(async () => ({ project: await forge.core().projects.get(project), app: await webGames().get(project) }), [project]);
  const back = href({ name: 'projet', id: project });
  if (!data) return <p className="empty">Chargement…</p>;
  if (data.project && data.app) return isDesktop ? <OwnWindow project={data.project} back={back} /> : <Box project={data.project} app={data.app} back={back} />;
  return (
    <div className="page player-page">
      <header className="page-head">
        <div>
          <a className="muted" href={back}>
            ← Retour au projet
          </a>
          <h1>▶ {data.project?.name ?? 'Jeu'}</h1>
        </div>
      </header>
      <div className="alert" role="alert" data-testid="player-blocked">
        <p>Les fichiers de ce jeu ne sont pas sur cet appareil : donne son fichier depuis la page du projet.</p>
        <a className="btn" href={back}>
          Ouvrir le projet
        </a>
      </div>
    </div>
  );
}

/** Forge installé : le jeu s'ouvre à côté de Forge, tout de suite, puis autant de fois qu'on veut. */
function OwnWindow({ project, back }: { project: Project; back: string }) {
  const [state, setState] = useState<'opening' | 'open' | { trouble: string }>('opening');
  const { id, name } = project;
  const open = useCallback(async () => {
    setState('opening');
    try {
      await (await loadDesktop()).openWebGame(id, name);
      setState('open');
    } catch (e) {
      setState({ trouble: e instanceof Error ? e.message : String(e) });
    }
  }, [id, name]);
  // Une seule fois par visite : « ▶ Jouer » vient d'être choisi.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void open();
  }, [open]);
  return (
    <div className="page player-page">
      <header className="page-head">
        <div>
          <a className="muted" href={back}>
            ← Retour au projet
          </a>
          <h1>▶ {name}</h1>
          <p className="lead">{isMobileApp ? 'Le jeu prend tout l’écran. « Retour » le ferme, et ramène ici.' : 'Le jeu s’ouvre dans sa propre fenêtre, à côté de Forge.'}</p>
        </div>
        <Badge tone="info">jeu web · v{project.version}</Badge>
      </header>
      {typeof state === 'object' && (
        <div className="alert alert-danger" role="alert" data-testid="web-error">
          <p>Le jeu ne s’est pas ouvert : {state.trouble}</p>
        </div>
      )}
      <div className="row">
        <button className="btn btn-primary" onClick={() => void open()} disabled={state === 'opening'} data-testid="web-window">
          {state === 'opening' ? 'Le jeu s’ouvre…' : isMobileApp ? '▶ Jouer encore' : '▶ Ouvrir ou montrer la fenêtre du jeu'}
        </button>
      </div>
      <p className="muted">
        <small>Cette fenêtre n’a aucun accès à Forge, à tes autres projets ni à tes clés. Le jeu garde lui-même ta progression, sur cet appareil.</small>
      </p>
    </div>
  );
}

function Box({ project, app, back }: { project: Project; app: WebApp; back: string }) {
  const view = useRef<HTMLDivElement>(null);
  const fill = useRef<ScreenFill>(undefined);
  const [state, setState] = useState<WebAppState>({ stage: 'opening', missing: [], refused: [] });
  const [filled, setFilled] = useState(false);
  const [keepFailed, setKeepFailed] = useState(false);
  const [shape, setShape] = useState<ScreenShape>(SHAPES[0]);

  useEffect(() => {
    if (!view.current) return;
    const player = openWebApp(view.current, app, { keep: webGames().keep(project.id), onState: setState, onKeepFailed: () => setKeepFailed(true) });
    const screen = attachFill(view.current, {
      onChange: (now) => {
        setFilled(now);
        // Le bouton touché ne garde pas le clavier.
        player.frame.focus({ preventScroll: true });
      },
    });
    fill.current = screen;
    return () => {
      screen.detach();
      void player.stop();
    };
    // Le projet peut changer de nom pendant la partie : elle continue.
  }, [project.id, app]);
  const failed = state.stage === 'failed';
  useEffect(() => {
    if (failed) fill.current?.leave();
  }, [failed]);

  const trouble = problem(state);
  return (
    <div className="page player-page">
      <header className="page-head">
        <div>
          <a className="muted" href={back}>
            ← Retour au projet
          </a>
          <h1>▶ {project.name}</h1>
          <p className="lead">Un jeu web, dans sa boîte fermée. La ludothèque BoréalFX le lancera exactement comme ici.</p>
        </div>
        <Badge tone="info">jeu web · v{project.version}</Badge>
      </header>
      <div ref={view} className="player-view web" {...shaped(shape)} data-testid="web-player" data-web-state={state.stage}>
        {state.stage === 'opening' && (
          <p className="player-wait" aria-live="polite">
            Le jeu se prépare…
          </p>
        )}
        {filled && !document.fullscreenElement && (
          <div className="player-tools">
            <button className="btn btn-small" onClick={() => fill.current?.leave()} aria-label="Quitter le plein écran">
              ⛶
            </button>
          </div>
        )}
      </div>
      <ShapeButtons shape={shape} onShape={setShape} />
      {trouble && (
        <div className={failed ? 'alert alert-danger' : 'alert alert-warn'} role="alert" data-testid="web-error">
          <p>{trouble}</p>
        </div>
      )}
      {remarks(state, keepFailed).map((text) => (
        <p key={text} className="status-warn" data-testid="web-remark">
          ⚠ {text}
        </p>
      ))}
      <div className="row">
        <button className="btn" onClick={() => fill.current?.toggle()} data-testid="player-fill">
          ⛶ Plein écran
        </button>
      </div>
      <p className="muted">
        <small>Le jeu garde lui-même ta progression, sur cet appareil.</small>
      </p>
    </div>
  );
}
