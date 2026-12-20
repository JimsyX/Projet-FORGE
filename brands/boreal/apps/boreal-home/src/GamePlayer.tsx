import { ENGINE_MESSAGES, EngineError, startPlayer, type Game, type Player, type PlayerReport } from '@eco/engine';
import { useEffect, useRef, useState } from 'react';
import { engineBuilt, loadEngine, mobileDevice as mobile } from './engine.ts';

/** La taille des photos du jeu (16:9, comme la vue ; la même que dans Forge). */
const PHOTO = { width: 960, height: 540 } as const;

type Stage = { kind: 'starting' } | { kind: 'playing'; report?: PlayerReport } | { kind: 'failed'; error: EngineError };

/** Les pixels d'une photo du moteur → un fichier PNG. */
async function toPng(photo: { width: number; height: number; data: Uint8Array }): Promise<Blob | null> {
  const canvas = document.createElement('canvas');
  canvas.width = photo.width;
  canvas.height = photo.height;
  canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(photo.data), photo.width, photo.height), 0, 0);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

/**
 * Le jeu, lancé par le lecteur universel de l'écosystème (le même que « ▶ Jouer » dans Forge) : même
 * jeu, même écran, même image. En 14g, on visite la scène (glisser pour tourner, pincer ou molette
 * pour s'approcher) ; les règles du jeu viendront avec Forge 14i.
 */
export function GamePlayer({ game, onClose }: { game: Game; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const player = useRef<Player>(undefined);
  const [stage, setStage] = useState<Stage>({ kind: 'starting' });
  const [forceWebgl2, setForceWebgl2] = useState(false);
  const [note, setNote] = useState<string>();

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!engineBuilt) return setStage({ kind: 'failed', error: new EngineError('not-built') });
      if (!canvas.current) return;
      let started: Player;
      try {
        started = await startPlayer(canvas.current, game, { load: loadEngine, mobile, forceWebgl2, onError: (error) => !cancelled && setStage({ kind: 'failed', error }) });
      } catch (e) {
        if (!cancelled) setStage({ kind: 'failed', error: e instanceof EngineError ? e : new EngineError('crashed', String(e)) });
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
  }, [game, forceWebgl2]);

  // Échap revient à la ludothèque (hors plein écran, où Échap en sort d'abord).
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !document.fullscreenElement && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);

  const photo = async () => {
    const engine = player.current?.engine;
    if (!engine) return;
    try {
      const png = await toPng(await engine.capture(PHOTO.width, PHOTO.height));
      if (!png) throw new Error('image impossible à faire ici');
      const url = URL.createObjectURL(png);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${game.name} - photo.png`.replace(/[\\/:*?"<>|]+/g, ' ');
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNote('Photo enregistrée.');
    } catch (e) {
      setNote(`La photo n’a pas pu être prise : ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const report = stage.kind === 'playing' ? stage.report : undefined;
  return (
    <section className="playing" aria-labelledby="playing-title">
      <div className="playing-head">
        <button className="btn ghost" onClick={onClose}>
          ← Ludothèque
        </button>
        <h2 id="playing-title">
          ▶ {game.name} <span className="version">v{game.version}</span>
        </h2>
      </div>
      <div
        ref={view}
        className="player-view"
        data-testid="player"
        data-player-state={stage.kind === 'playing' ? (report ? 'ready' : 'loading') : stage.kind}
        data-player-models={report?.ready ?? ''}
        data-player-api={player.current?.engine.info.api ?? ''}
      >
        {/* Un canvas neuf pour réessayer en WebGL2 (un canvas ne change pas de type de dessin). */}
        <canvas key={String(forceWebgl2)} ref={canvas} className="player-canvas" aria-label="Le jeu" />
        {(stage.kind === 'starting' || (stage.kind === 'playing' && !report)) && <p className="player-wait">Le jeu se prépare…</p>}
      </div>
      {stage.kind === 'failed' && (
        <div className="notice error" role="alert" data-testid="player-error">
          <span>{ENGINE_MESSAGES[stage.error.code] ?? stage.error.message}</span>
          {!forceWebgl2 && stage.error.code !== 'not-built' && (
            <button
              className="btn small"
              onClick={() => {
                setStage({ kind: 'starting' });
                setForceWebgl2(true);
              }}
            >
              Réessayer en WebGL2
            </button>
          )}
        </div>
      )}
      {report && report.failed.length > 0 && (
        <p className="muted" role="status" data-testid="player-missing">
          ⚠ {report.failed.length === 1 ? 'Un modèle n’a pas pu être lu' : `${report.failed.length} modèles n’ont pas pu être lus`} sur cet appareil ({report.failed.join(', ')}) : il apparaît en boîte grise.
        </p>
      )}
      <p className="muted">Glisse pour tourner autour, pince (ou la molette) pour t’approcher. Les règles du jeu arriveront avec Forge (étape 14i).</p>
      <div className="actions">
        <button className="btn" onClick={() => void photo()} disabled={!report} data-testid="player-photo">
          📷 Photo
        </button>
        {document.fullscreenEnabled && (
          <button className="btn" onClick={() => void view.current?.requestFullscreen?.().catch(() => undefined)}>
            ⛶ Plein écran
          </button>
        )}
      </div>
      {note && (
        <p className="muted" role="status">
          {note}
        </p>
      )}
    </section>
  );
}
