import {
  ENGINE_MESSAGES,
  EngineError,
  GameFileError,
  hasPlay,
  loadLocalSceneData,
  lookLabel,
  PlayError,
  playerHelp,
  playProblems,
  playSummary,
  projectSceneKey,
  readGame,
  SCENE_STORAGE_KEY,
  startPlayer,
  type Player,
  type PlayerReport,
  type PlaySetup,
  type SceneLook,
} from '@eco/engine';
import { useEffect, useRef, useState } from 'react';
import { Badge } from '../components/ui.tsx';
import { engineBuilt, loadEngine, mobileDevice as mobile } from '../engine.ts';
import { forge } from '../forge.ts';
import { saveBytes } from '../platform.ts';
import { href } from '../router.ts';
import { coverFromPhoto, exportGame } from './engine/game-export.ts';
import { modelShelf } from './engine/models.ts';

/** La taille des photos du jeu (16:9, comme la vue). */
const PHOTO = { width: 960, height: 540 } as const;

type Stage =
  | { kind: 'preparing' }
  | { kind: 'playing'; report?: PlayerReport }
  | { kind: 'blocked'; text: string; fix?: { href: string; label: string } }
  | { kind: 'failed'; error: EngineError | PlayError };

/**
 * ▶ Jouer (14g) : la scène devient un jeu `.forgejeu`, relu puis lancé par le lecteur universel,
 * exactement comme Boreal le lancera. Sans règle, jouer veut dire visiter la scène (tourner autour,
 * s'approcher) ; avec des règles (14i), c'est une partie : héros, compteurs, « Gagné ! ».
 * `project` : la scène de ce projet (celle du Laboratoire sinon).
 */
export default function Play({ project }: { project?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const player = useRef<Player>(undefined);
  const [stage, setStage] = useState<Stage>({ kind: 'preparing' });
  const [title, setTitle] = useState(project ? '' : 'Ma scène');
  const [forceWebgl2, setForceWebgl2] = useState(false);
  const [note, setNote] = useState<string>();
  const [rules, setRules] = useState<PlaySetup>();
  const [look, setLook] = useState<SceneLook>();
  const [summary, setSummary] = useState<string>();
  const sceneHref = project ? href({ name: 'moteur', scene: 'editeur', project }) : href({ name: 'moteur', scene: 'editeur' });

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!engineBuilt) return setStage({ kind: 'failed', error: new EngineError('not-built') });
      let name = 'Ma scène';
      let version = '0.1.0';
      if (project) {
        const p = await forge.core().projects.get(project);
        if (!p) return setStage({ kind: 'blocked', text: 'Ce projet n’existe pas (ou plus) sur cet appareil.', fix: { href: href({ name: 'projets' }), label: 'Voir mes projets' } });
        ({ name, version } = p);
      }
      if (cancelled) return;
      setTitle(name);
      const { objects, play, look: chosen, matters } = loadLocalSceneData(undefined, project ? projectSceneKey(project) : SCENE_STORAGE_KEY);
      if (objects.length === 0) return setStage({ kind: 'blocked', text: 'La scène est vide : place d’abord des objets, puis reviens jouer.', fix: { href: sceneHref, label: 'Ouvrir la scène' } });
      const setup = hasPlay(play) ? play : undefined;
      const problems = setup ? playProblems(setup, objects) : [];
      if (problems.length) {
        const list = problems.slice(0, 3).map((p) => p.message).join(' ; ');
        return setStage({ kind: 'blocked', text: `Les règles du jeu sont à reprendre avant de jouer : ${list}${problems.length > 3 ? '…' : ''}`, fix: { href: sceneHref, label: 'Ouvrir la scène' } });
      }
      setRules(setup);
      setLook(chosen);
      let game;
      try {
        // Le même chemin que Boreal : le fichier .forgejeu est écrit, puis relu et vérifié.
        game = readGame(await exportGame({ name, version, objects, ...(setup ? { play: setup } : {}), ...(chosen ? { look: chosen } : {}), ...(matters ? { matters } : {}) }, modelShelf()));
      } catch (e) {
        return setStage({ kind: 'blocked', text: e instanceof GameFileError ? e.message : String(e), fix: { href: sceneHref, label: 'Ouvrir la scène' } });
      }
      if (cancelled || !canvas.current) return;
      let started: Player;
      try {
        started = await startPlayer(canvas.current, game, {
          load: loadEngine,
          mobile,
          forceWebgl2,
          onError: (error) => !cancelled && setStage({ kind: 'failed', error }),
          onPlayState: (state) => !cancelled && setSummary(playSummary(state)),
        });
      } catch (e) {
        if (!cancelled) setStage({ kind: 'failed', error: e instanceof EngineError || e instanceof PlayError ? e : new EngineError('crashed', String(e)) });
        return;
      }
      if (cancelled) return started.stop();
      player.current = started;
      setStage({ kind: 'playing' });
      const report = await started.ready;
      if (!cancelled) setStage({ kind: 'playing', report });
    };
    void run();
    return () => {
      cancelled = true;
      player.current?.stop();
      player.current = undefined;
    };
    // Relancé seulement pour un autre projet, ou pour réessayer en WebGL2.
  }, [project, forceWebgl2]);

  const photo = async () => {
    const engine = player.current?.engine;
    if (!engine) return;
    try {
      const png = await coverFromPhoto(await engine.capture(PHOTO.width, PHOTO.height));
      if (!png) throw new Error('image impossible à faire ici');
      const name = `${title || 'Jeu'} - photo.png`.replace(/[\\/:*?"<>|]+/g, ' ');
      if (await saveBytes(name, png, 'image/png')) setNote(`Photo enregistrée : ${name}`);
    } catch (e) {
      setNote(`La photo n’a pas pu être prise : ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const fullscreen = () => void view.current?.requestFullscreen?.().catch(() => undefined);
  const report = stage.kind === 'playing' ? stage.report : undefined;
  return (
    <div className="page player-page">
      <header className="page-head">
        <div>
          <a className="muted" href={sceneHref}>
            ← Retour à la scène
          </a>
          <h1>▶ {title || 'Jeu'}</h1>
          <p className="lead" data-testid="player-help">
            {playerHelp(rules)} C’est le lecteur de Boreal : ton jeu s’y lancera exactement comme ici.
          </p>
        </div>
        <Badge tone="info">
          {rules ? `jeu · ${rules.rules.length} règle(s)` : 'visite'}
          {look ? ` · ${lookLabel(look)}` : ''}
        </Badge>
      </header>

      {stage.kind === 'blocked' ? (
        <div className="alert" role="alert" data-testid="player-blocked">
          <p>{stage.text}</p>
          {stage.fix && (
            <a className="btn" href={stage.fix.href}>
              {stage.fix.label}
            </a>
          )}
        </div>
      ) : (
        <>
          <div
            ref={view}
            className="player-view"
            data-testid="player"
            data-player-state={stage.kind === 'playing' ? (report ? 'ready' : 'loading') : stage.kind}
            data-player-models={report?.ready ?? ''}
            data-player-api={player.current?.engine.info.api ?? ''}
            data-play-summary={summary ?? ''}
            data-player-style={player.current?.look?.style ?? ''}
          >
            {/* Un canvas neuf pour réessayer en WebGL2 (un canvas ne change pas de type de dessin). */}
            <canvas key={String(forceWebgl2)} ref={canvas} className="player-canvas" aria-label="Le jeu" />
            {stage.kind !== 'playing' || !report ? (
              <p className="player-wait" aria-live="polite">
                {stage.kind === 'failed' ? '' : 'Le jeu se prépare…'}
              </p>
            ) : null}
          </div>
          {stage.kind === 'failed' && (
            <div className="alert alert-danger" role="alert" data-testid="player-error">
              <p>{stage.error instanceof PlayError ? `Les règles de ce jeu sont refusées : ${stage.error.message}` : (ENGINE_MESSAGES[stage.error.code] ?? stage.error.message)}</p>
              {!forceWebgl2 && stage.error instanceof EngineError && stage.error.code !== 'not-built' && (
                <button
                  className="btn"
                  onClick={() => {
                    setStage({ kind: 'preparing' });
                    setForceWebgl2(true);
                  }}
                >
                  Réessayer en WebGL2
                </button>
              )}
            </div>
          )}
          {report && report.failed.length > 0 && (
            <p className="status-warn" role="status" data-testid="player-missing">
              ⚠ {report.failed.length === 1 ? 'Un modèle n’a pas pu être lu' : `${report.failed.length} modèles n’ont pas pu être lus`} sur cet appareil ({report.failed.join(', ')}) : il apparaît en boîte grise.
            </p>
          )}
          <div className="row">
            <button className="btn" onClick={() => void photo()} disabled={!report} data-testid="player-photo">
              📷 Photo
            </button>
            {typeof document !== 'undefined' && document.fullscreenEnabled && (
              <button className="btn" onClick={fullscreen}>
                ⛶ Plein écran
              </button>
            )}
            <a className="btn" href={sceneHref}>
              ✏️ Modifier la scène
            </a>
          </div>
          {note && (
            <p className="muted" role="status" data-testid="player-note">
              <small>{note}</small>
            </p>
          )}
        </>
      )}
    </div>
  );
}
