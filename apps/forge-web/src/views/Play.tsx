import { MemoryStorage, SaveShelf } from '@eco/core';
import {
  attachFill,
  checkProgress,
  ENGINE_MESSAGES,
  EngineError,
  GameFileError,
  keepsSave,
  loadLocalSceneData,
  lookLabel,
  PlayError,
  playerHelp,
  playSummary,
  readGame,
  startPlayer,
  type GameFlow,
  type GameRecord,
  type GameScene,
  type Player,
  type PlayerLevel,
  type PlayerReport,
  type ScreenFill,
} from '@eco/engine';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Badge } from '../components/ui.tsx';
import { engineBuilt, loadEngine, mobileDevice as mobile } from '../engine.ts';
import { forge, useAsync } from '../forge.ts';
import { isMobileApp, saveBytes } from '../platform.ts';
import { href } from '../router.ts';
import { coverFromPhoto, exportLevels, levelProblem, rulesToFix } from './engine/game-export.ts';
import { levelShelf, MAIN_SCENE } from './engine/levels.ts';
import { listingShelf, LISTING_PHOTOS, LISTING_SHAPES } from './engine/listing.ts';
import { momentImages } from './engine/listing-images.ts';
import { modelShelf } from './engine/models.ts';
import { webGameOf } from './webgame/about.ts';
import { ShapeButtons, SHAPES, shaped, type ScreenShape } from './webgame/shapes.tsx';

/** Un jeu apporté tout fait (15-1) s'ouvre dans sa boîte, sans le moteur de Forge. */
const WebPlay = lazy(() => import('./webgame/WebPlay.tsx'));

/** La taille des photos du jeu (16:9, quelle que soit la forme d'écran essayée). */
const PHOTO = { width: 960, height: 540 } as const;

type Stage =
  | { kind: 'preparing' }
  | { kind: 'playing'; report?: PlayerReport }
  | { kind: 'blocked'; text: string; fix?: { href: string; label: string } }
  | { kind: 'failed'; error: EngineError | PlayError };

/** ▶ Jouer : le jeu fait dans Forge, ou le jeu web du projet. */
export default function Play({ project, level }: { project?: string; level?: string }) {
  const { data } = useAsync(async () => ({ web: project ? webGameOf(await forge.core().projects.get(project)) !== undefined : false }), [project]);
  if (!data) return <p className="empty">Chargement…</p>;
  if (!data.web || !project) return <EnginePlay project={project} level={level} />;
  return (
    <Suspense fallback={<p className="empty">Chargement…</p>}>
      <WebPlay project={project} />
    </Suspense>
  );
}

/**
 * ▶ Jouer (14g) : la scène devient un jeu `.forgejeu`, relu puis lancé par le lecteur universel,
 * exactement comme la ludothèque le lancera. Sans règle, jouer veut dire visiter la scène (tourner autour,
 * s'approcher) ; avec des règles (14i), c'est une partie : héros, compteurs, « Gagné ! ».
 * `project` : le jeu de ce projet (la scène du Laboratoire sinon), avec tous ses niveaux (14n-1) ;
 * `level` : commencer à ce niveau. On essaie alors un niveau sans attendre que les autres soient prêts :
 * ceux qui ne le sont pas sont laissés de côté, et la page le dit.
 *
 * 14n-2 : ici, on essaie. Le record se montre comme dans le jeu, mais rien n'est gardé : la page fermée,
 * tout repart du début (la ludothèque et l'application du jeu, eux, gardent la partie et le record).
 */
function EnginePlay({ project, level: start }: { project?: string; level?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const player = useRef<Player>(undefined);
  const [stage, setStage] = useState<Stage>({ kind: 'preparing' });
  const [title, setTitle] = useState(project ? '' : 'Ma scène');
  const [forceWebgl2, setForceWebgl2] = useState(false);
  const [note, setNote] = useState<string>();
  const [keeping, setKeeping] = useState(false);
  const [shape, setShape] = useState<ScreenShape>(SHAPES[0]);
  const [filled, setFilled] = useState(false);
  const fill = useRef<ScreenFill>(undefined);
  const [level, setLevel] = useState<PlayerLevel>();
  const [left, setLeft] = useState<string>();
  /** Ce que le jeu garde ailleurs, et pas ici (14n-2). */
  const [kept, setKept] = useState<string>();
  const [summary, setSummary] = useState<string>();
  // « Modifier la scène » ouvre le niveau où l'on est (14n-1).
  const here = level && level.count > 1 ? level.id : start;
  const sceneHref = project ? href({ name: 'moteur', scene: 'editeur', project, ...(here ? { level: here } : {}) }) : href({ name: 'moteur', scene: 'editeur' });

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
      const fixScene = (text: string, id?: string) => {
        const to = project ? href({ name: 'moteur', scene: 'editeur', project, ...(id ? { level: id } : {}) }) : sceneHref;
        if (!cancelled) setStage({ kind: 'blocked', text, fix: { href: to, label: 'Ouvrir la scène' } });
      };
      let levels: GameScene[];
      let flow: GameFlow | undefined;
      let record: GameRecord | undefined;
      try {
        if (project) ({ levels, flow, record } = await levelShelf().levels(project));
        else levels = [{ ...MAIN_SCENE, ...loadLocalSceneData() }];
      } catch (e) {
        return fixScene(`Une scène gardée n’a pas pu être relue : ${e instanceof Error ? e.message : String(e)}`);
      }
      const several = levels.length > 1;
      const wanted = levels.some((l) => l.id === start) ? start : undefined;
      const faults = levels.flatMap((l) => (levelProblem(l) ? [{ id: l.id, name: l.name, why: levelProblem(l)! }] : []));
      const stops = wanted ? faults.filter((f) => f.id === wanted) : faults;
      if (stops.length) {
        const [first] = stops;
        if (!several) return fixScene(levels[0]!.objects.length === 0 && !levels[0]!.map ? 'La scène est vide : place d’abord des objets, puis reviens jouer.' : `Les règles du jeu sont à reprendre avant de jouer : ${rulesToFix(levels[0]!)}`);
        return fixScene(`${stops.length === 1 ? 'Un niveau n’est pas prêt' : `${stops.length} niveaux ne sont pas prêts`} : ${stops.map((f) => `« ${f.name} », ${f.why}`).join('. ')}.`, first!.id);
      }
      const ready = levels.filter((l) => !faults.some((f) => f.id === l.id));
      if (!cancelled) setLeft(faults.length ? faults.map((f) => `« ${f.name} » (${f.why})`).join(', ') : undefined);
      let game;
      try {
        // Le même chemin que la ludothèque : le fichier .forgejeu est écrit, puis relu et vérifié.
        game = readGame(await exportLevels({ name, version, levels: ready, ...(flow ? { flow } : {}), ...(record ? { record } : {}) }, modelShelf()));
      } catch (e) {
        return fixScene(e instanceof GameFileError ? e.message : String(e), wanted);
      }
      if (cancelled || !canvas.current) return;
      setKept(!keepsSave(game) ? undefined : !game.record ? 'la partie est gardée' : game.scenes.length > 1 ? 'la partie et le record sont gardés' : 'le record est gardé');
      const save = keepsSave(game) ? await new SaveShelf(new MemoryStorage(), checkProgress).open('essai') : undefined;
      if (cancelled) return;
      let started: Player;
      /** Un niveau suivant (14n-1) ; le premier est annoncé plus bas, une fois le moteur démarré. */
      const onLevel = async (next: PlayerLevel) => {
        if (cancelled) return;
        setLevel(next);
        if (!player.current) return;
        setSummary(undefined);
        setStage({ kind: 'playing' });
        const report = await next.ready;
        if (!cancelled && player.current?.level === next && !player.current.engine.stopped) setStage({ kind: 'playing', report });
      };
      try {
        started = await startPlayer(canvas.current, game, {
          load: loadEngine,
          mobile,
          forceWebgl2,
          ...(wanted ? { scene: wanted } : {}),
          ...(save ? { save } : {}),
          onLevel: (next) => void onLevel(next),
          quit: { label: '← Retour à la scène', go: () => void (window.location.hash = sceneHref) },
          onError: (error) => !cancelled && setStage({ kind: 'failed', error }),
          onPlayState: (state) => !cancelled && setSummary(playSummary(state)),
        });
      } catch (e) {
        if (!cancelled) setStage({ kind: 'failed', error: e instanceof EngineError || e instanceof PlayError ? e : new EngineError('crashed', String(e)) });
        return;
      }
      if (cancelled) return started.stop();
      player.current = started;
      // En panne dès le premier instant : c'est déjà dit (`onError`).
      if (started.engine.stopped) return;
      setStage({ kind: 'playing' });
      const first = started.level;
      const report = await first.ready;
      if (!cancelled && started.level === first && !started.engine.stopped) setStage({ kind: 'playing', report });
    };
    void run();
    return () => {
      cancelled = true;
      player.current?.stop();
      player.current = undefined;
    };
    // Relancé seulement pour un autre projet ou un autre départ, ou pour réessayer en WebGL2.
  }, [project, start, forceWebgl2]);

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

  /**
   * « 📸 Garder pour la fiche » (14l-3b) : l'instant reste sur l'appareil, avec la fiche du projet. Un seul
   * toucher le prend dans toutes les formes d'écran que les magasins demandent (14o-3).
   */
  const keepPhoto = async () => {
    const playing = player.current;
    if (!playing || !project) return;
    const shelf = listingShelf();
    setKeeping(true);
    try {
      // Déjà pleine : inutile de faire travailler la carte graphique.
      const room = (await shelf.count(project)) < LISTING_PHOTOS.max;
      const count = room ? await shelf.addMoment(project, await momentImages(await playing.photos(LISTING_SHAPES))) : null;
      setNote(count === null ? `La fiche a déjà ${LISTING_PHOTOS.max} photos : retires-en une dans 🚀 Publier, « 📁 Fiche ».` : `Photo gardée pour la fiche, dans ${LISTING_SHAPES.length} formes d’écran (${count} sur ${LISTING_PHOTOS.max}). Tu la retrouves dans 🚀 Publier, « 📁 Fiche ».`);
    } catch (e) {
      setNote(`La photo n’a pas pu être gardée : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setKeeping(false);
    }
  };

  const shown = stage.kind !== 'blocked';
  useEffect(() => {
    if (!shown || !view.current) return;
    const screen = attachFill(view.current, { inPage: isMobileApp, onChange: setFilled });
    fill.current = screen;
    return () => screen.detach();
  }, [shown]);
  // L'erreur s'écrit sous le jeu : on rend la page pour qu'elle se lise.
  const failed = stage.kind === 'failed';
  useEffect(() => {
    if (failed) fill.current?.leave();
  }, [failed]);
  const report = stage.kind === 'playing' ? stage.report : undefined;
  const rules = level?.play;
  const look = level?.look;
  return (
    <div className="page player-page">
      <header className="page-head">
        <div>
          <a className="muted" href={sceneHref}>
            ← Retour à la scène
          </a>
          <h1>▶ {title || 'Jeu'}</h1>
          <p className="lead" data-testid="player-help">
            {playerHelp(rules)} C’est le même lecteur que dans la ludothèque BoréalFX : ton jeu s’y lancera exactement comme ici.
          </p>
        </div>
        <Badge tone="info">
          {level && level.count > 1 ? `niveau ${level.index + 1} sur ${level.count} · ` : ''}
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
            {...shaped(shape)}
            data-testid="player"
            data-player-state={stage.kind === 'playing' ? (report ? 'ready' : 'loading') : stage.kind}
            data-player-models={report?.ready ?? ''}
            data-player-api={player.current?.engine.info.api ?? ''}
            data-play-summary={summary ?? ''}
            data-player-style={look?.style ?? ''}
            data-player-level={level?.id ?? ''}
          >
            {/* Un canvas neuf pour réessayer en WebGL2 (un canvas ne change pas de type de dessin). */}
            <canvas key={String(forceWebgl2)} ref={canvas} className="player-canvas" aria-label="Le jeu" />
            {stage.kind !== 'playing' || !report ? (
              <p className="player-wait" aria-live="polite">
                {stage.kind === 'failed' ? '' : 'Le jeu se prépare…'}
              </p>
            ) : null}
            {filled && (
              <div className="player-tools">
                {/* Sans garder le clavier : Espace reste le bouton d'action du jeu. */}
                <button className="btn btn-small" onClick={(e) => (e.currentTarget.blur(), fill.current?.toggle())} data-testid="player-full" aria-label="Quitter le plein écran">
                  ⛶
                </button>
              </div>
            )}
          </div>
          <ShapeButtons shape={shape} onShape={setShape} />
          {stage.kind === 'failed' && (
            <div className="alert alert-danger" role="alert" data-testid="player-error">
              <p>{stage.error instanceof PlayError ? `Les règles de ce jeu sont refusées : ${stage.error.message}` : stage.error.code === 'crashed' ? stage.error.message : (ENGINE_MESSAGES[stage.error.code] ?? stage.error.message)}</p>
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
          {left && (
            <p className="status-warn" role="status" data-testid="player-left">
              ⚠ Laissés de côté pour cet essai, parce qu’ils ne sont pas prêts : {left}.
            </p>
          )}
          {kept && (
            <p className="muted" data-testid="player-trial">
              <small>Ici, c’est un essai : rien n’est gardé. Dans la ludothèque BoréalFX et dans l’application de ton jeu, {kept} sur l’appareil du joueur.</small>
            </p>
          )}
          <div className="row">
            <button className="btn" onClick={() => void photo()} disabled={!report} data-testid="player-photo">
              📷 Photo
            </button>
            {project && (
              <button className="btn" onClick={() => void keepPhoto()} disabled={!report || keeping} data-testid="player-keep-photo">
                {keeping ? '📸 Un instant…' : '📸 Garder pour la fiche'}
              </button>
            )}
            <button className="btn" onClick={() => fill.current?.toggle()} data-testid="player-fill">
              ⛶ Plein écran
            </button>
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
