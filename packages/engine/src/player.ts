/**
 * Le lecteur universel (14g) : il lance un jeu `.forgejeu` dans un canvas, et c'est le même dans
 * Forge (« ▶ Jouer ») et dans Boreal. Même jeu, même taille d'écran : même image, au pixel près.
 *
 * Une scène sans règle se visite : glisser tourne autour, pincer (ou la molette) rapproche. Une
 * scène avec des règles (14i) se joue : le héros suit le clavier ou la croix à l'écran, la caméra le
 * suit, un toucher sur un objet peut déclencher une règle, et l'écran de jeu montre les compteurs,
 * les textes et la fin de partie. Ses sons (14j) s'entendent du côté de l'objet qui les joue, et son
 * style graphique (14k-2) est celui choisi dans Forge.
 */
import { EditorGestures, type EditorObject, type GestureTarget, type NdcPoint, type PointerInput } from './editor.ts';
import type { Game } from './game.ts';
import { followPage, startEngine, type EditorApi, type EngineHandle, type PlayApi, type StartOptions } from './index.ts';
import { GameAudio, type GameAudioOptions } from './audio.ts';
import { applyLook, type SceneLook } from './look.ts';
import { hasPlay, playSoundKeys, type PlayState } from './play.ts';
import { attachPlayOverlay } from './play-ui.ts';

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
  /** Les modèles (en boîte grise) et les sons (muets) que cet appareil n'a pas pu lire. */
  failed: string[];
}

export interface PlayerOptions extends StartOptions {
  /** La scène à lancer (celle de départ du jeu sinon). */
  scene?: string;
  /** Au-delà, les modèles encore en route sont comptés comme refusés. */
  timeoutMs?: number;
  /** Attente entre deux regards sur les modèles (pour les essais). */
  wait?: (ms: number) => Promise<void>;
  /** Pendant une partie (14i) : appelé chaque fois que les compteurs, le texte ou la fin changent. */
  onPlayState?: (state: PlayState) => void;
  /** Le son de la partie (14j, pour les essais). */
  audio?: GameAudioOptions;
}

export interface Player {
  readonly engine: EngineHandle;
  readonly game: Game;
  /** Tous les modèles sont prêts (ou refusés) : l'image est complète. */
  readonly ready: Promise<PlayerReport>;
  /** La scène se joue avec des règles (14i), au lieu de se visiter. */
  readonly playing: boolean;
  /** Le style graphique de la scène (14k-2), s'il y en a un. */
  readonly look: SceneLook | null;
  /** Le son de la partie (14j), si ses règles jouent des sons. */
  readonly audio: GameAudio | null;
  /** Arrête le jeu et libère le moteur. Sans effet la deuxième fois. */
  stop(): void;
}

/**
 * Écoute les gestes du canvas : la caméra seulement, et pendant une partie, les touchers sur les
 * objets. Renvoie de quoi arrêter d'écouter.
 */
export function attachPlayerGestures(engine: EngineHandle, canvas: HTMLCanvasElement, playing = false): () => void {
  const gestures = new EditorGestures(
    playing ? playGestures(engine.editor, engine.play) : viewOnly(engine.editor),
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
  let unplay: () => void = () => undefined;
  const setup = hasPlay(scene.play) ? scene.play : undefined;
  const playing = setup !== undefined;
  // Les sons que les règles de cette scène jouent (14j) : décodés par le moteur, puis rendus à la page.
  const wanted = new Set(playSoundKeys(setup));
  const audio = wanted.size > 0 ? new GameAudio(options.audio) : null;
  const sounds: { id: number; name: string; key: string }[] = [];
  try {
    engine.setScene('editeur');
    applyLook(engine, scene.look);
    engine.setRecipes(scene.matters ?? []);
    for (const asset of game.assets) {
      const [main, ...extra] = asset.files;
      if (!main) continue;
      if (asset.kind === 'sound' && wanted.has(asset.key)) {
        try {
          sounds.push({ id: engine.loadAsset(main, extra), name: main.name, key: asset.key });
        } catch {
          // Trop lourd ou illisible pour cet appareil : ce son reste muet.
          failed.push(main.name);
        }
        continue;
      }
      if (asset.kind !== 'model') continue;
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
    // Les règles : la partie commence une fois la vue cadrée (« vers la droite » suit la caméra).
    if (setup) {
      engine.play.start(setup);
      unplay = attachPlayOverlay(canvas.parentElement ?? canvas, engine, setup, { onState: options.onPlayState, ...(audio ? { audio } : {}) });
    }
    const unfollow = followPage(engine, canvas);
    const ungesture = attachPlayerGestures(engine, canvas, playing);
    detach = () => {
      unfollow();
      ungesture();
      unplay();
    };
  } catch (e) {
    unplay();
    audio?.close();
    engine.stop();
    throw e;
  }
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const timeoutMs = options.timeoutMs ?? 30_000;
  const models = waitForModels(engine, loaded, timeoutMs, wait);
  // Chaque son prêt passe à la page, puis le moteur l'oublie (il ne sert plus qu'à Web Audio).
  const heard = waitForModels(engine, sounds, timeoutMs, wait).then((report) => {
    const silent = new Set(report.failed);
    for (const s of sounds) {
      const samples = silent.has(s.name) ? null : engine.assetSound(s.id);
      if (samples) audio?.add(s.key, samples);
      else silent.add(s.name);
      engine.releaseAsset(s.id);
    }
    return sounds.filter((s) => silent.has(s.name)).map((s) => s.name);
  });
  const ready = Promise.all([models, heard]).then(([report, silent]) => ({ ready: report.ready, failed: [...failed, ...report.failed, ...silent] }));
  let stopped = false;
  return {
    engine,
    game,
    ready,
    playing,
    look: scene.look ?? null,
    audio,
    stop() {
      if (stopped) return;
      stopped = true;
      detach();
      audio?.close();
      engine.stop();
    },
  };
}
