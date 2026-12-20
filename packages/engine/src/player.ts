/**
 * Le lecteur universel (14g) : il lance un jeu `.forgejeu` dans un canvas, et c'est le même dans
 * Forge (« ▶ Jouer ») et dans Boreal. Même jeu, même taille d'écran : même image, au pixel près.
 *
 * En 14g, jouer veut dire visiter la scène : glisser tourne autour, pincer (ou la molette)
 * rapproche. Rien ne se choisit ni ne se déplace. Les règles du jeu viendront en 14i.
 */
import { EditorGestures, type EditorObject, type GestureTarget, type PointerInput } from './editor.ts';
import type { Game } from './game.ts';
import { followPage, startEngine, type EditorApi, type EngineHandle, type StartOptions } from './index.ts';

/** Le cadre où toute la scène doit tenir au départ (1 = le bord de l'image). */
export const FRAME_MARGIN = 0.9;
/**
 * L'écran de référence du cadrage (16:9, en pixels CSS) : la vue de départ ne dépend pas de la taille
 * de l'écran, et c'est la même dans Forge et dans Boreal.
 */
export const FRAME_VIEW = { width: 320, height: 180 } as const;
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
export function frameScene(camera: Pick<EditorApi, 'project' | 'zoom'>, objects: readonly EditorObject[], margin = FRAME_MARGIN): number {
  const points = sceneCorners(objects);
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

export interface PlayerReport {
  /** Les modèles du jeu prêts à l'image. */
  ready: number;
  /** Les modèles que cet appareil n'a pas pu lire (ils restent en boîte grise). */
  failed: string[];
}

export interface PlayerOptions extends StartOptions {
  /** La scène à lancer (celle de départ du jeu sinon). */
  scene?: string;
  /** Au-delà, les modèles encore en route sont comptés comme refusés. */
  timeoutMs?: number;
  /** Attente entre deux regards sur les modèles (pour les essais). */
  wait?: (ms: number) => Promise<void>;
}

export interface Player {
  readonly engine: EngineHandle;
  readonly game: Game;
  /** Tous les modèles sont prêts (ou refusés) : l'image est complète. */
  readonly ready: Promise<PlayerReport>;
  /** Arrête le jeu et libère le moteur. Sans effet la deuxième fois. */
  stop(): void;
}

/** Écoute les gestes du canvas : la caméra seulement. Renvoie de quoi arrêter d'écouter. */
export function attachPlayerGestures(engine: EngineHandle, canvas: HTMLCanvasElement): () => void {
  const gestures = new EditorGestures(
    viewOnly(engine.editor),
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

/** Attend que chaque modèle soit prêt ou refusé (ou que le temps soit passé). */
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
 * WebGL2 en secours), les modèles du jeu sont chargés, la scène est posée et cadrée, et seuls les
 * gestes de caméra répondent. Lève une `EngineError` si le moteur ne peut pas démarrer.
 */
export async function startPlayer(canvas: HTMLCanvasElement, game: Game, options: PlayerOptions): Promise<Player> {
  const scene = game.scenes.find((s) => s.id === (options.scene ?? game.entry));
  if (!scene) throw new Error(`scène inconnue : ${options.scene ?? game.entry}`);
  const engine = await startEngine(canvas, options);
  const failed: string[] = [];
  const loaded: { id: number; name: string }[] = [];
  let detach: () => void = () => undefined;
  try {
    engine.setScene('editeur');
    for (const asset of game.assets) {
      const [main, ...extra] = asset.files;
      if (asset.kind !== 'model' || !main) continue;
      try {
        loaded.push({ id: engine.loadAsset(main, extra), name: main.name });
      } catch {
        // Trop lourd ou illisible pour cet appareil : l'objet reste en boîte grise.
        failed.push(main.name);
      }
    }
    engine.editor.load(scene.objects);
    engine.editor.select(null);
    engine.resize(FRAME_VIEW.width, FRAME_VIEW.height);
    frameScene(engine.editor, scene.objects);
    engine.resize(canvas.clientWidth, canvas.clientHeight);
    const unfollow = followPage(engine, canvas);
    const ungesture = attachPlayerGestures(engine, canvas);
    detach = () => {
      unfollow();
      ungesture();
    };
  } catch (e) {
    engine.stop();
    throw e;
  }
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const ready = waitForModels(engine, loaded, options.timeoutMs ?? 30_000, wait).then((report) => ({ ready: report.ready, failed: [...failed, ...report.failed] }));
  let stopped = false;
  return {
    engine,
    game,
    ready,
    stop() {
      if (stopped) return;
      stopped = true;
      detach();
      engine.stop();
    },
  };
}
