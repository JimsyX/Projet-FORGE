import { attachFill, ENGINE_MESSAGES, EngineError, GAME_PRIVACY, lookLabel, PlayError, playerHelp, playSummary, startPlayer, type ControlNote, type EngineModule, type Game, type Player, type PlayerLevel, type PlayerReport, type ScreenFill } from '@eco/engine';
import { useEffect, useRef, useState } from 'react';
import { android, logForAndroid, toBase64 } from './android.ts';
import { engineBuilt, loadEngine, mobileDevice as mobile } from './engine.ts';
import type { GameSave } from './saves.ts';

/** La taille des photos du jeu (16:9 ; la même que dans Forge). */
const PHOTO = { width: 960, height: 540 } as const;

/** Ici, le jeu est une application Windows ou Linux (14l-2, apps/player-desktop) : rien ne montre où va une photo. */
const inDesktopReader = typeof location !== 'undefined' && (location.protocol === 'jeu:' || location.hostname === 'jeu.localhost');

type Stage = { kind: 'starting' } | { kind: 'playing'; report?: PlayerReport } | { kind: 'failed'; error: EngineError | PlayError };

/** Les pixels d'une photo du moteur → un fichier PNG. */
async function toPng(photo: { width: number; height: number; data: Uint8Array }): Promise<Blob | null> {
  const canvas = document.createElement('canvas');
  canvas.width = photo.width;
  canvas.height = photo.height;
  canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(photo.data), photo.width, photo.height), 0, 0);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

/** Ce que la pause et la manette disent au journal d'Android (14n-3). */
function controlLine(note: ControlNote): string {
  if (note.kind === 'resume') return 'reprise';
  if (note.kind === 'gamepad') return note.name === null ? 'manette débranchée' : `manette : ${note.name}`;
  return { asked: 'pause', page: 'pause (page en arrière-plan)', gamepad: 'pause (manette débranchée)' }[note.why];
}

/**
 * Le jeu, lancé par le lecteur universel de l'écosystème (le même que « ▶ Jouer » dans Forge) : même
 * jeu, même écran, même image. Une scène sans règle se visite (glisser pour tourner, pincer ou
 * molette pour s'approcher) ; avec des règles (14i), elle se joue. Un jeu à plusieurs niveaux (14n-1)
 * passe de l'un à l'autre sans quitter cet écran.
 *
 * La pause (14n-3) s'ouvre avec Échap, P, ⏸ ou le bouton Start d'une manette.
 *
 * `save` : où garder la partie et les records (14n-2) ; absent, le jeu n'a rien à garder.
 *
 * `onClose` absent : le jeu est seul, dans son application (14h, 14l-2) ou sa page web (14l-1) ; il
 * prend toute la place, sans retour à la ludothèque, et dit dans la pause ce qu'il fait des données.
 *
 * `load` : le moteur, s'il ne vient pas d'un fichier à côté de la page.
 */
export function GamePlayer({ game, save, load = loadEngine, onClose }: { game: Game; save?: GameSave; load?: () => Promise<EngineModule>; onClose?: () => void }) {
  const single = !onClose;
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const player = useRef<Player>(undefined);
  const [stage, setStage] = useState<Stage>({ kind: 'starting' });
  const [forceWebgl2, setForceWebgl2] = useState(false);
  const [note, setNote] = useState<string>();
  const [level, setLevel] = useState<PlayerLevel>();
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    let cancelled = false;
    const fail = (error: EngineError | PlayError) => {
      setStage({ kind: 'failed', error });
      logForAndroid(`échec (${error.code})`);
    };
    const run = async () => {
      if (!engineBuilt) return setStage({ kind: 'failed', error: new EngineError('not-built') });
      if (!canvas.current) return;
      let started: Player;
      /** Un niveau suivant (14n-1) : le premier est annoncé plus bas, une fois le moteur démarré. */
      const onLevel = async (next: PlayerLevel) => {
        if (cancelled) return;
        setLevel(next);
        if (!player.current) return;
        setStage({ kind: 'playing' });
        const report = await next.ready;
        if (cancelled || player.current?.level !== next || player.current.engine.stopped) return;
        setStage({ kind: 'playing', report });
        logForAndroid(`niveau ${next.index + 1}/${next.count} (${next.name}), ${report.ready} modèle(s), ${report.failed.length} illisible(s)`);
      };
      try {
        started = await startPlayer(canvas.current, game, {
          load,
          mobile,
          forceWebgl2,
          ...(save ? { save } : {}),
          onError: (error) => !cancelled && fail(error),
          onPlayState: (state) => logForAndroid(playSummary(state)),
          onLevel: (next) => void onLevel(next),
          ...(single ? { privacy: GAME_PRIVACY } : { quit: { label: '← Ludothèque', go: () => close.current?.() } }),
          onControl: (note) => logForAndroid(controlLine(note)),
          onSave: (note) => logForAndroid(note.kind === 'offer' ? `à reprendre : ${note.where}` : `record : ${note.text.replaceAll('🏆 ', '')}`),
        });
      } catch (e) {
        if (!cancelled) fail(e instanceof EngineError || e instanceof PlayError ? e : new EngineError('crashed', String(e)));
        return;
      }
      if (cancelled) return started.stop();
      player.current = started;
      // En panne dès le premier instant : c'est déjà dit (`onError`).
      if (started.engine.stopped) return;
      setStage({ kind: 'playing' });
      const first = started.level;
      const report = await first.ready;
      if (cancelled || started.level !== first || started.engine.stopped) return;
      setStage({ kind: 'playing', report });
      logForAndroid(`prêt (${started.engine.info.api}), ${report.ready} modèle(s), ${report.failed.length} illisible(s)${started.look ? `, style ${lookLabel(started.look)}` : ''}`);
    };
    void run();
    return () => {
      cancelled = true;
      player.current?.stop();
      player.current = undefined;
    };
  }, [game, save, load, single, forceWebgl2]);

  // Échap revient à la ludothèque (hors plein écran, où Échap en sort d'abord). Pendant le jeu, le lecteur
  // la prend d'abord pour la pause (14n-3) : ici, c'est avant qu'il commence, à la fin ou après un échec.
  useEffect(() => {
    if (!onClose) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !document.fullscreenElement && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);

  // Seul dans une page web (14l-1) : le jeu peut prendre tout l'écran. Dans son application, il l'a déjà.
  const canFill = single && !android && document.fullscreenEnabled;
  const [filled, setFilled] = useState(false);
  useEffect(() => {
    if (!canFill) return;
    const changed = () => setFilled(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, [canFill]);
  const fill = () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined);

  // Dans la ludothèque (14o) : tout l'écran sur demande. Dans l'application Android, tout de suite : un
  // téléphone n'a pas de place à perdre, et ⛶ rend la page.
  const whole = useRef<ScreenFill>(undefined);
  useEffect(() => {
    if (single || !view.current) return;
    const screen = attachFill(view.current, { inPage: Boolean(android), onChange: setFilled });
    whole.current = screen;
    if (android) screen.toggle();
    return () => screen.detach();
  }, [single]);

  // Seul, le jeu occupe tout l'écran : une phrase ne reste pas posée dessus.
  useEffect(() => {
    if (!single || !note) return;
    const wait = setTimeout(() => setNote(undefined), 5000);
    return () => clearTimeout(wait);
  }, [single, note]);

  const photo = async () => {
    const engine = player.current?.engine;
    if (!engine) return;
    try {
      const png = await toPng(await engine.capture(PHOTO.width, PHOTO.height));
      if (!png) throw new Error('image impossible à faire ici');
      const name = `${game.name} - photo.png`.replace(/[\\/:*?"<>|]+/g, ' ');
      // Dans l'application Android, la photo va dans les images de l'appareil (Images/BoréalFX).
      if (android) return setNote(android.saveImage(await toBase64(png), name, window.forgeBridgeKey ?? ''));
      const url = URL.createObjectURL(png);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNote(inDesktopReader ? 'Photo enregistrée dans tes téléchargements.' : 'Photo enregistrée.');
    } catch (e) {
      setNote(`La photo n’a pas pu être prise : ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const report = stage.kind === 'playing' ? stage.report : undefined;
  // Un problème s'écrit sous le jeu : on rend la page pour qu'il se lise.
  const trouble = stage.kind === 'failed' || (Boolean(android) && Boolean(report?.failed.length));
  useEffect(() => {
    if (trouble) whole.current?.leave();
  }, [trouble]);
  const failed = stage.kind === 'failed' && (
    <div className="notice error" role="alert" data-testid="player-error">
      <span>{stage.error instanceof PlayError ? `Les règles de ce jeu sont refusées. ${stage.error.message}` : stage.error.code === 'crashed' ? stage.error.message : (ENGINE_MESSAGES[stage.error.code] ?? stage.error.message)}</span>
      {stage.error instanceof EngineError && !forceWebgl2 && stage.error.code !== 'not-built' && (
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
  );
  const missing = report && report.failed.length > 0 && (
    <p className="muted" role="status" data-testid="player-missing">
      ⚠ {report.failed.length === 1 ? 'Un modèle n’a pas pu être lu' : `${report.failed.length} modèles n’ont pas pu être lus`} sur cet appareil ({report.failed.join(', ')}) : il apparaît en boîte grise.
    </p>
  );
  const fullButton = (onClick: () => void) => (
    <button className="btn small" onClick={(e) => (e.currentTarget.blur(), onClick())} data-testid="player-full" aria-label={filled ? 'Quitter le plein écran' : 'Mettre en plein écran'}>
      ⛶
    </button>
  );
  const screen = (
    <div
      ref={view}
      className="player-view"
      data-testid="player"
      data-player-state={stage.kind === 'playing' ? (report ? 'ready' : 'loading') : stage.kind}
      data-player-models={report?.ready ?? ''}
      data-player-api={player.current?.engine.info.api ?? ''}
      data-player-style={level?.look?.style ?? ''}
      data-player-level={level?.id ?? ''}
    >
      {/* Un canvas neuf pour réessayer en WebGL2 (un canvas ne change pas de type de dessin). */}
      <canvas key={String(forceWebgl2)} ref={canvas} className="player-canvas" aria-label="Le jeu" />
      {(stage.kind === 'starting' || (stage.kind === 'playing' && !report)) && <p className="player-wait">Le jeu se prépare…</p>}
      {single && (
        <div className="player-tools">
          {canFill && fullButton(fill)}
          {/* Sans garder le clavier : Espace reste le bouton d'action du jeu. */}
          <button className="btn small" onClick={(e) => (e.currentTarget.blur(), void photo())} disabled={!report} data-testid="player-photo" aria-label="Prendre une photo du jeu">
            📷
          </button>
        </div>
      )}
      {!single && filled && <div className="player-tools">{fullButton(() => whole.current?.toggle())}</div>}
    </div>
  );

  // Seul dans son application ou sa page : le jeu remplit l'écran, quelle que soit sa forme (14o).
  if (single) {
    return (
      <section className="playing single" aria-label={`${game.name} ${game.version}`}>
        {screen}
        {(failed || missing || note) && (
          <div className="single-notes">
            {failed}
            {missing}
            {note && (
              <p className="muted" role="status">
                {note}
              </p>
            )}
          </div>
        )}
      </section>
    );
  }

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
      {screen}
      {failed}
      {missing}
      <p className="muted" data-testid="player-help">
        {playerHelp(level?.play)}
      </p>
      <div className="actions">
        <button className="btn" onClick={() => void photo()} disabled={!report} data-testid="player-photo">
          📷 Photo
        </button>
        <button className="btn" onClick={() => whole.current?.toggle()} data-testid="player-fill">
          ⛶ Plein écran
        </button>
      </div>
      {note && (
        <p className="muted" role="status">
          {note}
        </p>
      )}
    </section>
  );
}
