/**
 * Le lecteur universel (14g) : il lance un jeu `.forgejeu` dans un canvas, et c'est le même dans
 * Forge (« ▶ Jouer ») et dans Boreal. Même jeu, même taille d'écran : même image, au pixel près.
 * L'écran peut avoir toutes les formes (14o) : le jeu le remplit, sans couper ce qu'on voit au départ.
 *
 * Une scène sans règle se visite : glisser tourne autour, pincer (ou la molette) rapproche. Une
 * scène avec des règles (14i) se joue : le héros suit le clavier ou la croix à l'écran, la caméra le
 * suit, un toucher sur un objet peut déclencher une règle, et l'écran de jeu montre les compteurs,
 * les textes et la fin de partie. Ses sons (14j) s'entendent du côté de l'objet qui les joue, et son
 * style graphique (14k-2) est celui choisi dans Forge.
 *
 * 14n-1 : un jeu à plusieurs niveaux passe de l'un à l'autre dans le même moteur, sans le relancer.
 * Chaque niveau a ses objets, ses règles, son style ; seuls ses modèles et ses sons sont en mémoire.
 *
 * 14n-2 : avec une sauvegarde (`save`), un jeu déjà commencé propose de continuer, et son record est tenu
 * à jour. Sans elle, chaque partie est un essai : rien n'est gardé.
 *
 * 14n-3 : la manette et la pause valent pour tout ce que le lecteur montre (une partie avec ou sans
 * héros, une visite, un jeu à niveaux). En pause, le temps, l'image et le son attendent ensemble.
 */
import { EditorGestures, type EditorObject, type GestureTarget, type NdcPoint, type PointerInput } from './editor.ts';
import type { Game } from './game.ts';
import { GameRun, type LevelChoice } from './flow.ts';
import { EngineError, followPage, startEngine, type EditorApi, type EngineHandle, type EnginePhoto, type PlayApi, type StartOptions } from './index.ts';
import { GameAudio, type GameAudioOptions } from './audio.ts';
import { applyLook, type SceneLook } from './look.ts';
import { mapExtent, type MapPlan } from './map.ts';
import { attachControls, type PauseReason } from './controls.ts';
import { gamepadHelp, isModel, playerHelp, playSoundKeys, shownAround, usesLuck, type PlaySetup, type PlayState } from './play.ts';
import { attachLevelMenu, attachOpening, attachPause, attachPauseButton, attachPlayOverlay, type GameWait, type LevelControls, type LevelMenu, type PlayOverlay, type QuitChoice } from './play-ui.ts';
import { recordLabel, recordLine, type PlayerSave, type RecordEntry } from './record.ts';
import { openPanel } from './screen-kit.ts';

/** Le cadre où toute la scène doit tenir au départ (1 = le bord de l'image). */
export const FRAME_MARGIN = 0.9;
/**
 * L'écran de référence du cadrage (16:9, en pixels CSS) : la vue de départ ne dépend pas de la taille
 * de l'écran, et c'est la même dans Forge et dans Boreal.
 */
export const FRAME_VIEW = { width: 320, height: 180 } as const;
/**
 * La largeur que le lecteur garde sur les écrans plus étroits que 16:9 (14o), en forme d'écran (largeur /
 * hauteur) : au moins un carré autour du héros, au plus tout ce que montre un écran 16:9.
 */
export const KEPT_WIDTH = { min: 1, max: FRAME_VIEW.width / FRAME_VIEW.height } as const;
/** Un pas de zoom du cadrage (comme quelques crans de molette). */
const FRAME_STEP = 1.15;
const FRAME_MAX_STEPS = 24;

/** Les gestes du lecteur : la caméra seulement (rien ne se choisit, rien ne bouge). */
export function viewOnly(camera: Pick<GestureTarget, 'orbit' | 'zoom'>): GestureTarget {
  return {
    pick: () => null,
    select: () => undefined,
    begin: () => false,
    drag: () => undefined,
    resizeBy: () => undefined,
    end: () => undefined,
    cancel: () => undefined,
    orbit: (dx, dy) => camera.orbit(dx, dy),
    zoom: (factor) => camera.zoom(factor),
    selection: () => null,
  };
}

/** Les gestes d'une partie : un toucher sans glisser touche l'objet visé ; glisser et pincer, la caméra. */
export function playGestures(camera: Pick<GestureTarget, 'orbit' | 'zoom'>, play: Pick<PlayApi, 'tap'>): GestureTarget {
  let down: NdcPoint | null = null;
  return {
    ...viewOnly(camera),
    pick: (p) => {
      down = p;
      return null;
    },
    select: () => {
      if (down) play.tap(down);
      down = null;
    },
  };
}

/** Les coins de la boîte de chaque objet, en mètres (la position est le milieu de sa base). */
export function sceneCorners(objects: readonly EditorObject[]): [number, number, number][] {
  const points: [number, number, number][] = [];
  for (const o of objects) {
    const [x, y, z] = o.position.map((mm) => mm / 1000) as [number, number, number];
    const [w, h, d] = o.size.map((mm) => mm / 1000) as [number, number, number];
    // Quelle que soit sa rotation, l'objet tient dans ce rayon autour de son axe.
    const r = Math.hypot(w, d) / 2;
    for (const dx of [-r, r]) for (const dz of [-r, r]) for (const dy of [0, h]) points.push([x + dx, y + dy, z + dz]);
  }
  return points;
}

/**
 * Cadre la scène : la caméra recule jusqu'à ce que tout tienne dans l'image, puis s'approche tant
 * que tout y tient encore. Toujours les mêmes pas : même scène et même écran, même vue. Renvoie le
 * nombre de pas faits.
 */
export function frameScene(camera: Pick<EditorApi, 'project' | 'zoom'>, objects: readonly EditorObject[], margin = FRAME_MARGIN, corners = sceneCorners): number {
  const points = corners(objects);
  if (points.length === 0) return 0;
  const fits = () =>
    points.every(([x, y, z]) => {
      const p = camera.project(x, y, z);
      return p !== null && Math.abs(p.x) <= margin && Math.abs(p.y) <= margin;
    });
  let steps = 0;
  while (steps < FRAME_MAX_STEPS && !fits()) {
    camera.zoom(FRAME_STEP);
    steps++;
  }
  if (steps > 0) return steps;
  while (steps < FRAME_MAX_STEPS) {
    camera.zoom(1 / FRAME_STEP);
    steps++;
    if (!fits()) {
      camera.zoom(FRAME_STEP);
      break;
    }
  }
  return steps;
}

/** La place qu'occupe une carte, comme une boîte : elle compte dans le cadrage autant qu'un objet. */
export function mapBox(plan: Pick<MapPlan, 'bounds' | 'height' | 'side'>): EditorObject {
  const { min, max } = mapExtent(plan);
  const mm = (v: number) => Math.round(v * 1000);
  return { id: 0, name: 'Carte', kind: 'cube', position: [mm((min[0] + max[0]) / 2), 0, mm((min[2] + max[2]) / 2)], yaw: 0, size: [mm(max[0] - min[0]), mm(max[1]), mm(max[2] - min[2])], color: '#888888' };
}

/** Dans l'éditeur : la caméra montre toute la carte (rien s'il n'y en a pas). */
export function applyMapFrame(engine: Pick<EngineHandle, 'aim' | 'editor'>): void {
  const plan = engine.editor.map.plan();
  if (!plan) return;
  const box = [mapBox(plan)];
  const [x, , z] = sceneMiddle(box);
  engine.aim(x, 0, z);
  frameScene(engine.editor, box, FRAME_MARGIN, (all) => all.flatMap(boxCorners));
}

/** Le milieu de tout ce qu'on voit au départ, en mètres : ce que regarde une caméra fixe (14p-2). */
export function sceneMiddle(objects: readonly EditorObject[]): [number, number, number] {
  const points = objects.flatMap(boxCorners);
  const middle = (axis: 0 | 1 | 2) => {
    const at = points.map((p) => p[axis]);
    return at.length ? (Math.min(...at) + Math.max(...at)) / 2 : 0;
  };
  return [middle(0), middle(1), middle(2)];
}

/** Les coins de la boîte d'un objet tourné comme il l'est, en mètres (le même sens que le moteur). */
function boxCorners(o: EditorObject): [number, number, number][] {
  const [x, y, z] = o.position.map((mm) => mm / 1000) as [number, number, number];
  const [w, h, d] = o.size.map((mm) => mm / 1000) as [number, number, number];
  const [sin, cos] = [Math.sin((o.yaw * Math.PI) / 180), Math.cos((o.yaw * Math.PI) / 180)];
  const points: [number, number, number][] = [];
  for (const dx of [-w / 2, w / 2]) for (const dz of [-d / 2, d / 2]) for (const dy of [0, h]) points.push([x + dx * cos + dz * sin, y + dy, z - dx * sin + dz * cos]);
  return points;
}

/**
 * La largeur dont la scène a besoin une fois cadrée (14o) : la forme d'écran la plus étroite où tous ses
 * objets se voient encore au départ, avec un peu d'air. L'image du moteur doit être celle de
 * {@link FRAME_VIEW}. Elle ne dépend que de la scène : le même jeu garde la même largeur partout.
 */
export function neededWidth(camera: Pick<EditorApi, 'project'>, objects: readonly EditorObject[], margin = FRAME_MARGIN): number {
  let side = 0;
  for (const [x, y, z] of objects.flatMap(boxCorners)) {
    const p = camera.project(x, y, z);
    if (!p) return KEPT_WIDTH.max;
    side = Math.max(side, Math.abs(p.x));
  }
  return Math.min(KEPT_WIDTH.max, Math.max(KEPT_WIDTH.min, (side / margin) * KEPT_WIDTH.max));
}

export interface PlayerReport {
  /** Les modèles du jeu prêts à l'image. */
  ready: number;
  /** Les modèles (en boîte grise) et les sons (muets) que cet appareil n'a pas pu lire. */
  failed: string[];
}

export interface PlayerOptions extends StartOptions {
  /** Le niveau où commencer (la scène de départ du jeu sinon) ; ceux d'avant sont alors ouverts. */
  scene?: string;
  /** À l'entrée de chaque niveau (14n-1), le premier compris. */
  onLevel?: (level: PlayerLevel) => void;
  /** Au-delà, les modèles encore en route sont comptés comme refusés. */
  timeoutMs?: number;
  /** Attente entre deux regards sur les modèles (pour les essais). */
  wait?: (ms: number) => Promise<void>;
  /** Pendant une partie (14i) : appelé chaque fois que les compteurs, le texte ou la fin changent. */
  onPlayState?: (state: PlayState) => void;
  /** D'où part le hasard de chaque partie (14p-2, pour les essais) : un entier de 0 à 2³² - 1 ; sinon, tiré par l'appareil. */
  luck?: () => number;
  /** Le son de la partie (14j, pour les essais). */
  audio?: GameAudioOptions;
  /** Où garder la partie et les records (14n-2). Commencer à un niveau choisi (`scene`) ne reprend rien. */
  save?: PlayerSave;
  /** « Continuer ? » est proposé, ou une fin de partie a son mot sur le record (pour le journal de la page). */
  onSave?: (note: { kind: 'offer'; where: string } | { kind: 'record'; text: string }) => void;
  /** Le jeu se met en pause ou reprend, une manette arrive ou s'en va (14n-3, pour le journal de la page). */
  onControl?: (note: ControlNote) => void;
  /** L'écran de pause propose de quitter le jeu, si la page sait où revenir (14n-3). */
  quit?: QuitChoice;
  /** Un jeu publié seul le dit dans l'écran de pause (14l-3b) ; une visite reçoit alors le bouton ⏸. */
  privacy?: string;
}

export type ControlNote = { kind: 'pause'; why: PauseReason } | { kind: 'resume' } | { kind: 'gamepad'; name: string | null };

/** Un nombre au hasard, donné par l'appareil : deux parties ne se ressemblent pas (14p-2). */
const deviceLuck = () => crypto.getRandomValues(new Uint32Array(1))[0]!;

const PAUSE_WHY: Record<PauseReason, string | undefined> = {
  asked: undefined,
  page: undefined,
  gamepad: 'La manette n’est plus branchée.',
};

/** Ce jeu a quelque chose à garder d'une fois sur l'autre : plusieurs niveaux, ou un record (14n-2). */
export const keepsSave = (game: Pick<Game, 'scenes' | 'record'>): boolean => game.scenes.length > 1 || game.record !== undefined;

/** Un niveau en cours (14n-1). Un jeu simple n'en a qu'un. */
export interface PlayerLevel {
  id: string;
  name: string;
  /** Sa place, à partir de 0. */
  index: number;
  /** Combien le jeu en a. */
  count: number;
  /** Ses règles, avec les compteurs venus du niveau d'avant ; `undefined` : une scène à visiter. */
  play?: PlaySetup;
  look: SceneLook | null;
  /** Ses modèles et ses sons sont prêts (ou refusés) : l'image est complète. */
  ready: Promise<PlayerReport>;
}

export interface Player {
  readonly engine: EngineHandle;
  readonly game: Game;
  /** Le niveau en cours (14n-1). */
  readonly level: PlayerLevel;
  /** Tous les modèles du niveau en cours sont prêts (ou refusés) : l'image est complète. */
  readonly ready: Promise<PlayerReport>;
  /** Le niveau en cours se joue avec des règles (14i), au lieu de se visiter. */
  readonly playing: boolean;
  /** Le style graphique du niveau en cours (14k-2), s'il y en a un. */
  readonly look: SceneLook | null;
  /** Le son de la partie (14j), si les règles du jeu en jouent. */
  readonly audio: GameAudio | null;
  /** Les niveaux du jeu, et ceux qui sont ouverts. */
  levels(): LevelChoice[];
  /** Passe au niveau suivant ; `false` s'il n'est pas encore ouvert. */
  next(): boolean;
  /** Va à ce niveau ; `false` s'il n'est pas ouvert. */
  go(id: string): boolean;
  /** Reprend le jeu au départ, compteurs remis à zéro. */
  restartGame(): void;
  /**
   * Photos d'un même instant, une par taille (14o-3) : le jeu attend, image et son, le temps de les faire.
   * Refusé si le jeu change de niveau ou s'arrête entre-temps : on n'en rend jamais la moitié.
   */
  photos(sizes: readonly { width: number; height: number }[]): Promise<EnginePhoto[]>;
  /** Arrête le jeu et libère le moteur. Sans effet la deuxième fois. */
  stop(): void;
}

/**
 * Écoute les gestes du canvas : la caméra seulement, et pendant une partie, les touchers sur les
 * objets. Renvoie de quoi arrêter d'écouter.
 */
export function attachPlayerGestures(engine: EngineHandle, canvas: HTMLCanvasElement, playing: () => boolean = () => false): () => void {
  const gestures = new EditorGestures(
    playGestures(engine.editor, { tap: (p) => (playing() ? engine.play.tap(p) : null) }),
    () => ({ width: canvas.clientWidth, height: canvas.clientHeight }),
    () => 'move',
  );
  const input = (e: PointerEvent): PointerInput => {
    const box = canvas.getBoundingClientRect();
    return { id: e.pointerId, x: e.clientX - box.left, y: e.clientY - box.top, button: e.button };
  };
  const down = (e: PointerEvent) => {
    canvas.setPointerCapture?.(e.pointerId);
    gestures.down(input(e));
  };
  const move = (e: PointerEvent) => gestures.move(input(e));
  const up = (e: PointerEvent) => gestures.up(input(e));
  const cancel = (e: PointerEvent) => gestures.cancel(input(e));
  const wheel = (e: WheelEvent) => {
    if (gestures.wheel(e.deltaY, false)) e.preventDefault();
  };
  const menu = (e: Event) => e.preventDefault();
  const touchAction = canvas.style.touchAction;
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', cancel);
  canvas.addEventListener('wheel', wheel, { passive: false });
  canvas.addEventListener('contextmenu', menu);
  return () => {
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', cancel);
    canvas.removeEventListener('wheel', wheel);
    canvas.removeEventListener('contextmenu', menu);
    canvas.style.touchAction = touchAction;
  };
}

/** Attend que chaque ressource (modèle ou son) soit prête ou refusée (ou que le temps soit passé). */
export async function waitForModels(engine: Pick<EngineHandle, 'assetInfo' | 'stopped'>, ids: readonly { id: number; name: string }[], timeoutMs: number, wait: (ms: number) => Promise<void>): Promise<PlayerReport> {
  const started = Date.now();
  for (;;) {
    const infos = ids.map(({ id, name }) => ({ name, info: engine.assetInfo(id) }));
    const pending = infos.filter(({ info }) => info !== null && info.status !== 'ready' && info.status !== 'failed');
    if (pending.length === 0 || engine.stopped || Date.now() - started > timeoutMs) {
      const ready = infos.filter(({ info }) => info?.status === 'ready').length;
      return { ready, failed: infos.filter(({ info }) => info?.status !== 'ready').map(({ name }) => name) };
    }
    await wait(50);
  }
}

/**
 * Lance un jeu (déjà lu et vérifié par `readGame`) dans ce canvas : le moteur démarre (WebGPU, ou
 * WebGL2 en secours), les modèles du premier niveau sont chargés, sa scène est posée et cadrée, et
 * seuls les gestes de caméra répondent. Lève une `EngineError` si le moteur ne peut pas démarrer.
 */
export async function startPlayer(canvas: HTMLCanvasElement, game: Game, options: PlayerOptions): Promise<Player> {
  const run = new GameRun(game, options.scene);
  const engine = await startEngine(canvas, options);
  const container = canvas.parentElement ?? canvas;
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const timeoutMs = options.timeoutMs ?? 30_000;
  const audio = game.scenes.some((s) => playSoundKeys(s.play).length > 0) ? new GameAudio(options.audio) : null;
  /** Les modèles chargés dans le moteur, par leur clé. */
  const models = new Map<string, { id: number; name: string }>();
  /** Le passage en cours : un chargement plus ancien ne fait plus rien. */
  let turn = 0;
  let stopped = false;
  let leave: () => void = () => undefined;
  let level!: PlayerLevel;
  /** Le moteur et le son attendent tant qu'un écran le demande (la pause, la liste des niveaux). */
  let holds = 0;
  const waiting: GameWait = {
    hold() {
      if (holds++ > 0) return;
      engine.pause();
      audio?.setWaiting(true);
    },
    release() {
      if (holds === 0 || --holds > 0 || stopped) return;
      audio?.setWaiting(false);
      if (!canvas.ownerDocument.hidden) engine.resume();
    },
  };
  /** Ce que la manette et le clavier trouvent dans le niveau en cours. */
  let overlay: PlayOverlay | null = null;
  let menu: LevelMenu | null = null;
  let pause: (why: PauseReason) => void = () => undefined;
  const { save } = options;
  /** Une partie gardée est reprise : son niveau attend la réponse du joueur (14n-2). */
  let resumed = options.scene === undefined && save?.progress && run.resume(save.progress) ? { done: save.progress.done === true } : null;
  /** Le record qui concerne ce niveau, tel qu'il est gardé. */
  const bestOf = (id?: string): RecordEntry | null => {
    const place = run.recordPlace(id);
    const best = place && save?.best(place.key);
    return best && best.name === game.record!.counter && best.goal === game.record!.best ? best : null;
  };
  const keep = (state: PlayState | null) => {
    const progress = save && run.progress(state);
    // « Recommencer » n'efface rien tout de suite : l'ancienne partie reste tant que la nouvelle n'a pas avancé.
    if (progress) save.keep(progress);
  };

  /** Charge un fichier du jeu dans le moteur ; `null` s'il est trop lourd ou illisible pour cet appareil. */
  const load = (key: string): { id: number; name: string } | { failed: string } | null => {
    const [main, ...extra] = game.assets.find((a) => a.key === key)?.files ?? [];
    if (!main) return null;
    try {
      return { id: engine.loadAsset(main, extra), name: main.name };
    } catch {
      return { failed: main.name };
    }
  };

  /** Entre dans le niveau en cours de `run`. */
  const enter = () => {
    const mine = ++turn;
    const current = () => mine === turn && !stopped;
    leave();
    leave = () => undefined;
    const scene = run.level;
    const setup = run.setup();
    const failed: string[] = [];
    // La scène repart de zéro : la partie d'avant s'arrête, et la caméra revient à sa place.
    engine.setScene('editeur');
    applyLook(engine, scene.look);
    engine.setRecipes(scene.matters ?? []);

    const used = new Set(scene.objects.flatMap((o) => (o.kind === 'asset' && o.asset ? [o.asset] : [])));
    const waited: { id: number; name: string }[] = [];
    for (const key of used) {
      const known = models.get(key);
      const asset = known ?? load(key);
      if (!asset) continue;
      // Trop lourd ou illisible pour cet appareil : l'objet reste en boîte grise.
      if ('failed' in asset) failed.push(asset.failed);
      else {
        models.set(key, asset);
        waited.push(asset);
      }
    }
    // Les sons que les règles de ce niveau jouent (14j) : décodés par le moteur, puis rendus à la page.
    const wanted = new Set(playSoundKeys(setup));
    audio?.keep(wanted);
    const sounds: { id: number; name: string; key: string }[] = [];
    for (const key of wanted) {
      if (audio?.has(key)) continue;
      const asset = load(key);
      if (!asset) continue;
      if ('failed' in asset) failed.push(asset.failed);
      else sounds.push({ ...asset, key });
    }

    engine.editor.load(scene.objects, scene.map);
    engine.editor.select(null);
    // Ce que ce niveau n'utilise pas ne prend plus de mémoire.
    for (const [key, asset] of models) {
      if (used.has(key)) continue;
      engine.releaseAsset(asset.id);
      models.delete(key);
    }
    if (setup?.angle) engine.lookFrom(setup.angle);
    /** La caméra suit le héros de près (14p-3) : elle montre cette largeur, sur tous les écrans. */
    const around = shownAround(setup);
    // Ce qu'on verra au départ : un modèle (14p-2) ne se montre pas, seules ses copies arriveront.
    const plan = scene.map === undefined ? null : engine.editor.map.plan();
    const seen = [...scene.objects.filter((o) => !isModel(setup, o)), ...(plan ? [mapBox(plan)] : [])];
    /** Sur un écran plus étroit, l'image s'ouvre en haut et en bas : aucun objet du départ n'est coupé. */
    const keepObjects = (frame?: () => void) => {
      engine.resize(FRAME_VIEW.width, FRAME_VIEW.height);
      frame?.();
      engine.keepWidth(neededWidth(engine.editor, seen));
      engine.resize(canvas.clientWidth, canvas.clientHeight);
    };
    if (around !== undefined) {
      engine.showWidth(around / 1000);
      engine.keepWidth(KEPT_WIDTH.max);
    } else if (setup?.view === 'scene') {
      // La caméra ne bougera pas : elle vise le milieu, et les objets sont mesurés comme ils sont posés.
      keepObjects(() => {
        engine.aim(...sceneMiddle(seen));
        frameScene(engine.editor, seen, FRAME_MARGIN, (all) => all.flatMap(boxCorners));
      });
    } else keepObjects(() => void frameScene(engine.editor, seen));

    const controls: LevelControls | undefined = run.several
      ? { list: () => run.levels().map((l) => ({ ...l, ...(run.recordPlace(l.id)?.place && bestOf(l.id) ? { best: bestOf(l.id)!.value.toLocaleString('fr-FR') } : {}) })), outcome: (state) => run.outcome(state), next: () => void move(() => run.next(engine.play.state())), go: (id) => void move(() => run.go(id, engine.play.state())), restartGame }
      : undefined;
    let closeOpening: () => void = () => undefined;
    let closePause: () => void = () => undefined;
    let closeCorner: () => void = () => undefined;
    leave = () => {
      closePause();
      closeCorner();
      closeOpening();
      overlay?.detach();
      menu?.detach();
      overlay = menu = null;
      engine.play.stop();
    };
    pause = (why) => {
      // Un écran attend déjà un choix (la fin, l'ouverture, les niveaux) : le jeu ne court pas.
      if (!current() || openPanel(container)) return;
      const then = (go: () => void) => () => {
        closePause();
        go();
      };
      const next = controls?.outcome(engine.play.state()).next;
      const reason = PAUSE_WHY[why];
      waiting.hold();
      const remove = attachPause(container, {
        ...(reason ? { why: reason } : {}),
        help: commands.withGamepad ? gamepadHelp(setup) : playerHelp(setup),
        onResume: then(() => undefined),
        ...(overlay ? { onRestart: then(() => engine.play.restart()) } : {}),
        ...(controls && menu ? { levels: { show: then(menu.show), ...(next ? { next: { name: next.name, go: then(controls.next) } } : {}) } } : {}),
        ...(audio && playSoundKeys(setup).length > 0 ? { sound: audio } : {}),
        ...(options.quit ? { quit: options.quit } : {}),
        ...(options.privacy ? { privacy: options.privacy } : {}),
      });
      closePause = () => {
        closePause = () => undefined;
        remove();
        waiting.release();
        options.onControl?.({ kind: 'resume' });
      };
      options.onControl?.({ kind: 'pause', why });
    };
    // Les règles : la partie commence une fois la vue cadrée (« vers la droite » suit la caméra).
    const begin = () => {
      if (!setup) {
        // Une visite : pas de partie, donc plus de musique.
        audio?.update(null);
        menu?.update(null);
        if (options.privacy) closeCorner = attachPauseButton(container, () => pause('asked'));
        return;
      }
      engine.play.start(setup, usesLuck(setup) ? (options.luck ?? deviceLuck)() : undefined);
      // La caméra vient d'aller sur le héros : ce qu'elle montre au départ se mesure de là.
      if (setup.hero && around === undefined) keepObjects();
      let ended = false;
      const onState = (state: PlayState) => {
        menu?.update(state);
        // Un niveau passé est gardé dès l'écran de fin : on peut fermer le jeu sans toucher « Suivant ».
        if (Boolean(state.ended) !== ended) keep(state);
        ended = Boolean(state.ended);
        options.onPlayState?.(state);
      };
      const record = (state: PlayState) => {
        const score = run.score(state);
        const before = bestOf();
        const kept = score !== null && save!.offer(score.key, score.entry);
        const line = recordLine(score?.entry ?? null, before, kept);
        if (line) options.onSave?.({ kind: 'record', text: line.text });
        return line;
      };
      overlay = attachPlayOverlay(container, engine, setup, { onState, onPause: () => pause('asked'), ...(audio ? { audio } : {}), ...(controls ? { levels: controls } : {}), ...(save && game.record ? { record, onErase: eraseAll } : {}) });
    };
    const arrive = () => {
      if (controls) menu = attachLevelMenu(container, waiting, controls);
      keep(null);
    };

    const placed = waitForModels(engine, waited, timeoutMs, wait);
    // Le temps ne court pas pendant qu'un niveau suivant charge ses modèles ; le premier commence tout de suite.
    const pending = mine > 1 && waited.some(({ id }) => engine.assetInfo(id)?.status !== 'ready');
    const asking = resumed;
    resumed = null;
    if (asking) {
      // La scène où l'on en était se voit derrière ; la partie commence avec la réponse.
      const where = `Niveau ${run.index + 1}/${game.scenes.length} : ${scene.name}`;
      const best = bestOf();
      const go = () => {
        closeOpening();
        guard(() => {
          arrive();
          begin();
        });
      };
      closeOpening = attachOpening(container, { where, counters: run.carried(), done: asking.done, ...(best ? { record: recordLabel(best) } : {}), onContinue: go, onRestart: restartGame, onErase: eraseAll });
      options.onSave?.({ kind: 'offer', where });
    } else {
      arrive();
      if (!pending) begin();
    }
    const started = pending ? placed.then(() => current() && guard(begin)) : undefined;
    // Chaque son prêt passe à la page, puis le moteur l'oublie (il ne sert plus qu'à Web Audio).
    const heard = waitForModels(engine, sounds, timeoutMs, wait).then((report) => {
      const silent = new Set(report.failed);
      for (const s of sounds) {
        const samples = silent.has(s.name) || !current() ? null : engine.assetSound(s.id);
        if (samples) audio?.add(s.key, samples);
        else silent.add(s.name);
        engine.releaseAsset(s.id);
      }
      return sounds.filter((s) => silent.has(s.name)).map((s) => s.name);
    });
    const ready = Promise.all([placed, heard, started]).then(([report, silent]) => ({ ready: report.ready, failed: [...failed, ...report.failed, ...silent] }));
    level = { id: scene.id, name: scene.name, index: run.index, count: game.scenes.length, ...(setup ? { play: setup } : {}), look: scene.look ?? null, ready };
    options.onLevel?.(level);
  };

  /** Un niveau que le moteur refuse en cours de jeu : le jeu s'arrête, et la page le dit. */
  const guard = (go: () => void) => {
    try {
      go();
    } catch (e) {
      stop();
      options.onError?.(e instanceof EngineError ? e : new EngineError('crashed', e instanceof Error ? e.message : String(e)));
    }
  };
  const move = (change: () => boolean): boolean => {
    if (stopped || !change()) return false;
    guard(enter);
    return true;
  };
  const restartGame = () => {
    run.restart();
    move(() => true);
  };

  const photos = async (sizes: readonly { width: number; height: number }[]) => {
    const at = level;
    waiting.hold();
    try {
      const all: EnginePhoto[] = [];
      // L'une après l'autre : une seule grande image à la fois dans la carte graphique d'un téléphone.
      for (const { width, height } of sizes) {
        all.push(await engine.capture(width, height));
        if (level !== at) throw new Error('le jeu a changé de niveau pendant la photo');
      }
      return all;
    } finally {
      waiting.release();
    }
  };

  const eraseAll = () => {
    save?.erase();
    restartGame();
  };

  const commands = attachControls(container, {
    overlay: () => overlay,
    button: () => engine.play.button(),
    tap: (at) => void engine.play.tap(at),
    orbit: (dx, dy) => engine.editor.orbit(dx, dy),
    zoom: (factor) => engine.editor.zoom(factor),
    next: () => void (level.play === undefined && move(() => run.next(null))),
    pause: (why) => pause(why),
    gesture: () => audio?.unlock(),
    gamepad: (name) => options.onControl?.({ kind: 'gamepad', name }),
  });
  let detach: () => void = () => undefined;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    commands.detach();
    detach();
    leave();
    audio?.close();
    engine.stop();
  };
  try {
    enter();
    // Une partie quittée des yeux (un appel, une autre application) attend sa pause : la reprendre se choisit.
    const doc = canvas.ownerDocument;
    const away = () => void (doc.hidden && overlay && overlay.endedAt === null && pause('page'));
    doc.addEventListener('visibilitychange', away);
    const unfollow = followPage(engine, canvas, () => holds > 0);
    const ungesture = attachPlayerGestures(engine, canvas, () => level.play !== undefined);
    detach = () => {
      doc.removeEventListener('visibilitychange', away);
      unfollow();
      ungesture();
    };
  } catch (e) {
    stop();
    throw e;
  }
  return {
    engine,
    game,
    audio,
    get level() {
      return level;
    },
    get ready() {
      return level.ready;
    },
    get playing() {
      return level.play !== undefined;
    },
    get look() {
      return level.look;
    },
    levels: () => run.levels(),
    next: () => move(() => run.next(engine.play.state())),
    go: (id) => move(() => run.go(id, engine.play.state())),
    restartGame,
    photos,
    stop,
  };
}
