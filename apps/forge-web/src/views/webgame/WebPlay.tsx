import { attachFill, type ScreenFill } from '@eco/engine';
import type { Project } from '@eco/forge';
import { openWebApp, problem, remarks, type WebApp, type WebAppState } from '@eco/web-app';
import { useEffect, useRef, useState } from 'react';
import { Badge } from '../../components/ui.tsx';
import { forge, useAsync } from '../../forge.ts';
import { isDesktop } from '../../platform.ts';
import { href } from '../../router.ts';
import { ShapeButtons, SHAPES, shaped, type ScreenShape } from './shapes.tsx';
import { webGames } from './shelf.ts';

/**
 * ▶ Jouer un jeu web (15-1), dans sa boîte fermée : la même que dans Boreal. Ici, il garde sa progression.
 *
 * Dans Forge installé (ordinateur, Android), la boîte n'est pas utilisée : le système y donnerait au jeu un
 * accès au pont de Forge. Il lui faut une fenêtre à part (15-1e) ; d'ici là, la page le dit.
 */
export default function WebPlay({ project }: { project: string }) {
  const { data } = useAsync(async () => ({ project: await forge.core().projects.get(project), app: isDesktop ? undefined : await webGames().get(project) }), [project]);
  const back = href({ name: 'projet', id: project });
  if (!data) return <p className="empty">Chargement…</p>;
  if (data.project && data.app) return <Box project={data.project} app={data.app} back={back} />;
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
        <p>
          {isDesktop
            ? 'Dans Forge installé, ce jeu aura sa propre fenêtre, séparée de Forge : c’est l’étape suivante. En attendant, joue-y dans Boreal (ajoute le même .zip), ou dans Forge ouvert dans ton navigateur.'
            : 'Les fichiers de ce jeu ne sont pas sur cet appareil : donne son .zip depuis la page du projet.'}
        </p>
        <a className="btn" href={back}>
          Ouvrir le projet
        </a>
      </div>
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
    const screen = attachFill(view.current, { onChange: setFilled });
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
          <p className="lead">Un jeu web, dans sa boîte fermée. Boreal le lancera exactement comme ici.</p>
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
