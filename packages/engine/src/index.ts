/**
 * @eco/engine — chargeur du moteur graphique de l'écosystème (phases 14a à 14e, ADR-111 à 122).
 *
 * Le moteur est écrit en Rust (engine/) et compilé en WebAssembly. Ce paquet ne dessine rien
 * lui-même : il charge le module, démarre le moteur dans un `<canvas>`, fait tourner la boucle
 * d'images (requestAnimationFrame), suit la taille du canvas et met en pause quand la page est
 * cachée. Il est utilisé par BoréalFX et, plus tard, par le lecteur Boreal.
 *
 * Il ne dépend pas de Vite : l'application fournit `load` (voir apps/forge-web/src/engine.ts).
 */
import { isEffectId, type EffectId } from './look.ts';
import { mapFromBytes, mapToBytes, type MapApi, type MapData, type MapOp, type MapPlan } from './map.ts';
import type { Matter } from './matter.ts';
import { checkRecipes, RecipeError, type Recipe } from './recipe.ts';
import { toEditorError, type EditorObject, type EditorShape, type EditorState, type GestureTarget, type NdcPoint } from './editor.ts';
import { strongestCard } from './device.ts';
import { toPlayError, type PlayAngle, type PlayMood, type PlaySetup, type PlaySounds, type PlayState, type SoundSamples } from './play.ts';

/** Identifiants partagés avec engine-core (GraphicsApi::id). */
export type GraphicsApiId = 'webgpu' | 'webgl2' | 'vulkan' | 'metal' | 'dx12' | 'opengl' | 'autre';
/** Profils de rendu de Forge (packages/forge-domain/src/modules/render.ts). */
export type QualityProfile = 'rt-quality' | 'rt-low';

export interface EngineInfo {
  version: string;
  api: GraphicsApiId;
  adapter: string;
  /** Aucune carte graphique : le processeur dessine tout. */
  software: boolean;
  /** Carte rangée dans le processeur (PC sans carte dédiée) : réglages allégés. */
  integrated: boolean;
  mobile: boolean;
  /** Calculs sur GPU possibles (WebGPU ou natif) : nécessaires aux fonctions avancées. */
  compute: boolean;
  quality: QualityProfile;
  msaa: number;
  maxTexture: number;
  format: string;
  /** Nombre d'objets au-delà duquel la scène refuse d'en créer. */
  maxEntities: number;
  /** Limites des fichiers importés, selon la qualité de l'appareil. */
  assetLimits: AssetLimits;
}

/** Limites des fichiers importés (engine-assets : Limits). */
export interface AssetLimits {
  maxFileBytes: number;
  maxImageSide: number;
  maxVertices: number;
  maxSoundSeconds: number;
  /** Mémoire réservée aux ressources décodées. */
  budgetBytes: number;
}

export interface EngineStats {
  fps: number;
  frameMs: number;
  frames: number;
  /** Images vraiment dessinées : une image qui n'a pas changé ne l'est pas (14m). */
  drawn?: number;
  /** Rien ne bouge : le moteur attend le prochain ordre. */
  resting?: boolean;
  /** Finesse de l'image pendant le mouvement, de 0,5 à 1 : elle baisse si l'appareil peine. */
  sharpness?: number;
  skipped: number;
  errors: number;
  /** La carte graphique a été perdue (pilote redémarré, veille…) : il faut redémarrer le moteur. */
  lost: boolean;
  width: number;
  height: number;
  /** Objets dans la scène (entités de l'ECS). */
  entities: number;
  /** Temps de mise à jour de la scène par image (ECS), en millisecondes, lissé. */
  updateMs: number;
  /** Pas de jeu exécutés depuis le démarrage (60 par seconde). */
  steps: number;
  /** Pas abandonnés parce que l'appareil était en retard. */
  droppedSteps: number;
  /** Scène d'essai affichée. */
  scene: SceneId;
  /** Effet d'image et son intensité (0 à 1). */
  effect: EffectId;
  intensity: number;
  /** Appels de dessin de la dernière image (3D). */
  drawCalls: number;
  /** Objets du document de l'éditeur de scène (14e). */
  editorObjects?: number;
  /** Fichiers importés en attente ou en cours de décodage. */
  assetsPending: number;
  /** Mémoire des ressources décodées. */
  assetsBytes: number;
  /** Temps de décodage par image, en millisecondes, lissé (au plus quelques millisecondes). */
  assetMs: number;
  /** Formes et images envoyées à la carte graphique, et leur mémoire. */
  gpuMeshes: number;
  gpuTextures: number;
  gpuBytes: number;
  /** Ressource montrée dans la scène « ressources » (0 : aucune). */
  shownAsset: number;
  /** Ressource qui sera montrée dès qu'elle sera prête (0 : aucune). */
  wantedAsset: number;
  /** Pourquoi la dernière ressource demandée n'a pas pu être montrée. */
  showError?: AssetProblem;
}

/** Les scènes d'essai du Laboratoire (engine-scene : demo::Demo). */
export type SceneId = 'cubes' | 'objets' | 'plan' | 'matieres' | 'ressources' | 'editeur';
export const SCENES: readonly { id: SceneId; label: string; hint: string }[] = [
  { id: 'cubes', label: 'Cubes', hint: 'De 1 à 10 000 cubes qui tournent.' },
  { id: 'objets', label: 'Objets 3D', hint: 'Formes, matériaux et lampes. Glisser pour tourner, molette ou pincement pour zoomer.' },
  { id: 'plan', label: 'Plan 2D', hint: 'Sprites, calques, transparence et texte.' },
  { id: 'matieres', label: 'Matières', hint: 'Eau, lave, hologramme et métal : ils bougent tout seuls. Glisser pour tourner autour.' },
  { id: 'ressources', label: 'Ressources', hint: 'Importer un modèle 3D (glTF, GLB), une image (PNG, JPEG) ou un son (WAV, Ogg).' },
  { id: 'editeur', label: 'Éditeur', hint: 'Construire une scène : ajouter, choisir, déplacer, tourner, agrandir, annuler.' },
];
export const isSceneId = (id: string): id is SceneId => SCENES.some((s) => s.id === id);

/** Rotation de la caméra en orbite pour un glissement d'un pixel CSS, en radians. */
export const ORBIT_RADIANS_PER_PIXEL = 0.008;

/** Facteur de zoom pour un cran de molette (deltaY > 0 : on s'éloigne). */
export function wheelZoomFactor(deltaY: number): number {
  if (!Number.isFinite(deltaY)) return 1;
  return Math.exp(Math.max(-500, Math.min(500, deltaY)) * 0.0015);
}

/** Facteur de zoom d'un pincement : les doigts s'écartent → on se rapproche. */
export function pinchZoomFactor(previousDistance: number, distance: number): number {
  if (!(previousDistance > 0) || !(distance > 0)) return 1;
  return Math.max(0.5, Math.min(2, previousDistance / distance));
}

/** Les tailles de scène proposées dans le Laboratoire (engine-scene : demo::COUNTS). */
export const ENTITY_COUNTS = [1, 100, 1000, 10000] as const;

/**
 * Budget d'une image à 60 images par seconde (16,7 ms) : la mise à jour de la scène doit en
 * laisser la plus grande part au dessin. Au-delà de ce seuil, l'interface le signale.
 */
export const UPDATE_BUDGET_MS = 4;

/** Les sortes de ressources (engine-assets : AssetKind). */
/** Ce que l'on regarde de près sur un personnage : son visage, une main, un pied. */
export type NearPart = 'face' | 'hand' | 'foot';
export type AssetKind = 'image' | 'model' | 'sound';
export const ASSET_KIND_LABELS: Record<AssetKind, string> = { image: 'Image', model: 'Modèle 3D', sound: 'Son' };
/** Où en est une ressource (engine-assets : Status). */
export type AssetStatusId = 'queued' | 'loading' | 'ready' | 'failed';
export const ASSET_STATUS_LABELS: Record<AssetStatusId, string> = {
  queued: 'En attente',
  loading: 'Chargement',
  ready: 'Prête',
  failed: 'Refusée',
};

/** Une erreur de ressource : un code stable (engine-assets : AssetError::code) et une phrase. */
export interface AssetProblem {
  code: string;
  message: string;
}

/** Le squelette d'un personnage (14q). */
export interface AssetRig {
  /** Un corps humain : Forge sait le faire marcher et faire ses gestes, même si son fichier n'a aucun mouvement. */
  human: boolean;
  /** Son fichier sait le faire marcher ou courir. */
  walks: boolean;
  bones: number;
  /** Les mouvements de son fichier. */
  clips: { name: string; seconds: number }[];
}

/** Ce que le moteur sait d'une ressource importée. */
export interface AssetInfo {
  id: number;
  name: string;
  kind: AssetKind;
  format: string;
  status: AssetStatusId;
  /** De 0 à 1. */
  progress: number;
  /** Mémoire occupée une fois prête. */
  bytes: number;
  /** Empreinte du contenu (celle que les objets de la scène désignent) ; la même d'une visite à l'autre. */
  key: string;
  error?: AssetProblem;
  // Image
  width?: number;
  height?: number;
  // Modèle
  parts?: number;
  vertices?: number;
  triangles?: number;
  images?: number;
  /** Des morceaux bougent (14p-4) : jambes, ailes, roues… ; {@link EngineHandle.moveAsset} les montre. */
  lively?: boolean;
  /** Largeur, hauteur et profondeur dans l'unité du fichier (des mètres) ; un personnage, debout, bras baissés. */
  extent?: [number, number, number];
  /** Son squelette (14q), s'il en a un que Forge sait faire bouger. */
  rig?: AssetRig;
  /** Il a un visage (14q-2) dont Forge reconnaît les expressions ; {@link EngineHandle.faceAsset} les montre. */
  face?: boolean;
  /** Il a un squelette, mais Forge ne sait pas le faire bouger : pourquoi (en clair). */
  stiff?: string;
  // Son
  seconds?: number;
  channels?: number;
  sampleRate?: number;
}

/** Le nom du fichier du modèle d'exemple (une maison en briques). */
export const SAMPLE_MODEL_NAME = 'maison.glb';

/** Un fichier à importer. */
export interface AssetFile {
  name: string;
  bytes: Uint8Array;
}

/** Les fichiers proposés par le sélecteur de fichiers. */
export const ASSET_ACCEPT = '.glb,.gltf,.bin,.png,.jpg,.jpeg,.wav,.ogg';

const MODEL_EXT = /\.(glb|gltf)$/i;
const MAIN_EXT = /\.(glb|gltf|png|jpe?g|wav|ogg)$/i;

/**
 * Parmi les fichiers choisis, le fichier principal (un modèle d'abord) et ceux qui
 * l'accompagnent (données `.bin` et textures d'un `.gltf`). `null` si aucun n'est utilisable.
 */
export function splitImport<T extends { name: string }>(files: readonly T[]): { main: T; extra: T[] } | null {
  const main = files.find((f) => MODEL_EXT.test(f.name)) ?? files.find((f) => MAIN_EXT.test(f.name));
  if (!main) return null;
  const extra = /\.gltf$/i.test(main.name) ? files.filter((f) => f !== main) : [];
  return { main, extra };
}

/** Une taille en octets, lisible (« 1,5 Mo »). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  const units = ['o', 'Ko', 'Mo', 'Go'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const text = unit === 0 ? String(Math.round(value)) : value.toFixed(value < 10 ? 1 : 0).replace('.', ',');
  return `${text} ${units[unit]}`;
}

/** Un import refusé tout de suite (trop lourd, format inconnu…) : ce n'est pas une panne. */
export class AssetLoadError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AssetLoadError';
  }
}

/** Le moteur renvoie « code: phrase ». */
export function toAssetLoadError(error: unknown): AssetLoadError {
  const text = error instanceof Error ? error.message : String(error);
  const match = /^([a-z-]+): (.*)$/s.exec(text);
  return match ? new AssetLoadError(match[1]!, match[2]!) : new AssetLoadError('failed', text);
}

/** Le moteur tel que wasm-bindgen l'expose (packages/engine/pkg/engine_web.d.ts). */
export interface RawEngine {
  /** Vrai si le moteur peut se reposer jusqu'au prochain ordre. */
  frame(nowMs: number): boolean;
  /** La boucle reprend après une pause : l'image est redessinée. */
  wake(): void;
  resize(cssWidth: number, cssHeight: number, pixelRatio: number): void;
  info(): EngineInfo;
  stats(): EngineStats;
  capture(width: number, height: number): Promise<Uint8Array>;
  setEntityCount(count: number): number;
  setScene(id: string): number;
  orbit(dYaw: number, dPitch: number): boolean;
  zoom(factor: number): boolean;
  aim(x: number, y: number, z: number): boolean;
  keepWidth(aspect: number): boolean;
  lookFrom(angle: string): boolean;
  showWidth(metres: number): boolean;
  slide(dx: number, dy: number): boolean;
  setEffect(id: string, intensity: number): void;
  setRecipes(recipes: readonly Recipe[]): void;
  editorPick(x: number, y: number): number;
  editorSelect(id: number): boolean;
  editorBegin(id: number, tool: string, x: number, y: number): boolean;
  editorDrag(x: number, y: number): boolean;
  editorResizeBy(factor: number): boolean;
  editorEnd(): boolean;
  editorCancel(): boolean;
  editorAdd(kind: string): number;
  editorAddAsset(asset: number, realSize: boolean): number;
  editorUpdate(object: EditorObject): void;
  editorRemove(id: number): void;
  editorDuplicate(id: number): number;
  editorUndo(): boolean;
  editorRedo(): boolean;
  editorSetSnap(on: boolean): void;
  editorState(): Omit<EditorState, 'map'> & { map: Uint8Array | null };
  editorLoad(objects: EditorObject[], map?: Uint8Array): number;
  editorToggle(id: number): boolean;
  editorBind(on: boolean): boolean;
  editorRemoveChosen(): boolean;
  editorDuplicateChosen(): boolean;
  mapDraw(op: MapOp, more: boolean): boolean;
  mapCancel(): boolean;
  mapStarter(id?: string): boolean;
  mapLowWalls(low: boolean): void;
  mapPlan(): MapPlan | null;
  editorProject(x: number, y: number, z: number): Float32Array | undefined;
  playStart(setup: PlaySetup, luck?: number): void;
  playStop(): void;
  playRestart(): void;
  playInput(dx: number, dy: number): void;
  playButton(): void;
  playTap(x: number, y: number): number;
  playState(): PlayState | null;
  playSounds(): PlaySounds | null;
  loadAsset(name: string, bytes: Uint8Array, fileNames: string[], files: Uint8Array[]): number;
  loadSampleAsset(): number;
  sampleModelBytes(): Uint8Array;
  assetInfo(id: number): AssetInfo | null;
  assetSound(id: number): SoundSamples | null;
  assetList(): AssetInfo[];
  showAsset(id: number, real: boolean): boolean;
  moveAsset(clip?: string): boolean;
  faceAsset(mood: string, text: string): boolean;
  closeAsset(part: string): void;
  portraitAsset(side: number): Promise<Uint8Array>;
  reshapeAsset(bytes: Uint8Array): void;
  aimAsset(x: number, y: number): Float32Array;
  assetMoving(): boolean;
  releaseAsset(id: number): void;
  free(): void;
}

/** Une photo de la scène : pixels RGBA (sRGB), ligne par ligne. */
export interface EnginePhoto {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface EngineModule {
  startEngine(canvas: HTMLCanvasElement, forceWebgl2: boolean, mobile: boolean, card?: string): Promise<RawEngine>;
  webgpuSelfTest(width: number, height: number, effect?: string, matter?: Matter, recipes?: readonly Recipe[]): Promise<Uint8Array>;
  engineVersion(): string;
}

export type EngineErrorCode = 'not-built' | 'load-failed' | 'no-gpu' | 'no-device' | 'no-photo' | 'crashed';

export const ENGINE_MESSAGES: Record<EngineErrorCode, string> = {
  'not-built': 'Le moteur n’est pas compilé dans cette version de Forge (« pnpm engine:build »).',
  'load-failed': 'Le moteur n’a pas pu être chargé.',
  'no-gpu': 'Cet appareil ne permet pas de dessiner en 3D (ni WebGPU, ni WebGL2).',
  'no-device': 'La carte graphique a refusé de démarrer.',
  'no-photo': 'La carte graphique n’a pas pu dessiner cette image.',
  crashed: 'Le moteur s’est arrêté à cause d’une erreur.',
};

export class EngineError extends Error {
  constructor(
    readonly code: EngineErrorCode,
    detail?: string,
  ) {
    super(detail ? `${ENGINE_MESSAGES[code]} (${detail})` : ENGINE_MESSAGES[code]);
    this.name = 'EngineError';
  }
}

/** Le moteur renvoie « code: phrase » ; tout autre échec est un arrêt inattendu. */
export function toEngineError(error: unknown, fallback: EngineErrorCode = 'crashed'): EngineError {
  if (error instanceof EngineError) return error;
  const text = error instanceof Error ? error.message : String(error);
  const match = /^(no-gpu|no-device|crashed): (.*)$/s.exec(text);
  return match ? new EngineError(match[1] as EngineErrorCode, match[2]) : new EngineError(fallback, text);
}

export interface GraphicsSupport {
  webgpu: boolean;
  webgl2: boolean;
}

interface ProbeEnv {
  navigator?: { gpu?: { requestAdapter(): Promise<unknown> } };
  createCanvas?: () => { getContext(kind: string): unknown } | null;
}

/** Ce que l'appareil permet, sans démarrer le moteur (affiché avant le démarrage). */
export async function probeGraphics(env: ProbeEnv = globalThis as unknown as ProbeEnv): Promise<GraphicsSupport> {
  let webgpu = false;
  try {
    webgpu = Boolean(await env.navigator?.gpu?.requestAdapter());
  } catch {
    webgpu = false;
  }
  let webgl2 = false;
  try {
    const make = env.createCanvas ?? (() => (typeof document === 'undefined' ? null : document.createElement('canvas')));
    webgl2 = Boolean(make()?.getContext('webgl2'));
  } catch {
    webgl2 = false;
  }
  return { webgpu, webgl2 };
}

export interface Scheduler {
  request(callback: (nowMs: number) => void): number;
  cancel(id: number): void;
  /** Rappelle dans `ms` millisecondes ; renvoie de quoi l'annuler. Absent : pas de repos. */
  later?(callback: () => void, ms: number): () => void;
}

/** Au repos, le moteur ne jette plus qu'un coup d'œil de temps en temps (au lieu de 60 par seconde). */
export const REST_MS = 250;

/** Ce qui lit le moteur sans rien y changer : tout autre appel réveille la boucle au repos. */
const READS: ReadonlySet<PropertyKey> = new Set<keyof RawEngine>([
  'info', 'stats', 'capture', 'editorPick', 'editorState', 'editorProject', 'mapPlan', 'playState', 'playSounds',
  'sampleModelBytes', 'assetInfo', 'assetSound', 'assetList', 'assetMoving', 'free',
]);

/**
 * Le programme du moteur s'est-il arrêté net au milieu d'un calcul ? Un refus, lui, est une phrase (« code: phrase »)
 * et le moteur continue. Après un arrêt net, tout appel échoue (« recursive use of an object ») : rien ne sert d'insister.
 */
export const isBreakdown = (e: unknown): boolean =>
  (typeof WebAssembly !== 'undefined' && e instanceof WebAssembly.RuntimeError) || e instanceof RangeError || (e instanceof Error && e.message.startsWith('recursive use of an object'));

/** Le même moteur, qui appelle `wake` à chaque ordre, et `broken` s'il s'arrête net, quel que soit l'appel. */
const waking = (engine: RawEngine, wake: () => void, broken: (e: unknown) => void): RawEngine =>
  new Proxy(engine, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        if (!READS.has(name)) wake();
        try {
          return value.apply(target, args) as unknown;
        } catch (e) {
          if (isBreakdown(e)) broken(e);
          throw e;
        }
      };
    },
  });

export interface StartOptions {
  /** Charge le module WebAssembly déjà initialisé. */
  load: () => Promise<EngineModule>;
  /** WebGL2 même si WebGPU est disponible (essai, appareils capricieux). */
  forceWebgl2?: boolean;
  /** Téléphone ou tablette : qualité légère. */
  mobile?: boolean;
  scheduler?: Scheduler;
  /** Appelé quand le moteur s'arrête sur une erreur. */
  onError?: (error: EngineError) => void;
  /** Densité de l'écran (devicePixelRatio). */
  pixelRatio?: () => number;
}

/** D'où l'on regarde une scène (14p-3) : de biais, de côté, de dessus. */
export type ViewAngle = 'slant' | PlayAngle;

export interface EngineHandle {
  readonly info: EngineInfo;
  readonly running: boolean;
  readonly stopped: boolean;
  stats(): EngineStats;
  pause(): void;
  resume(): void;
  /** Photo de la scène telle qu'elle est maintenant (miniatures, lecteur Boreal, tests). */
  capture(width: number, height: number): Promise<EnginePhoto>;
  /** Nouvelle taille du canvas, en pixels CSS. */
  resize(cssWidth: number, cssHeight: number): void;
  /** Remplace la scène d'essai par `count` cubes ; renvoie le nombre réellement créé. */
  setEntityCount(count: number): number;
  /** Change de scène d'essai ; renvoie le nombre d'objets créés (0 si refusé). */
  setScene(id: SceneId): number;
  /** Tourne la caméra en orbite d'un glissement en pixels CSS ; `false` si la scène n'en a pas. */
  orbit(dxPixels: number, dyPixels: number): boolean;
  /** Zoom de la caméra en orbite (`factor` < 1 : plus près) ; `false` si la scène n'en a pas. */
  zoom(factor: number): boolean;
  /** La caméra en orbite regarde ce point (en mètres), sans tourner ni s'approcher (14p-2) ; `setScene` l'oublie. */
  aim(x: number, y: number, z: number): boolean;
  /**
   * Garde visible, sur un écran plus étroit, toute la largeur que montre un écran de forme `aspect`
   * (largeur / hauteur, 14o) : l'image s'ouvre en haut et en bas au lieu de perdre ses côtés. Un écran
   * aussi large ou plus large n'y change rien. 0 : rien à garder (et `setScene` l'oublie).
   */
  keepWidth(aspect: number): boolean;
  /**
   * D'où l'on regarde la scène (14p-3) : de biais, de côté ou de dessus. La caméra vise le même point et
   * montre la même largeur ; de côté, les gestes de l'éditeur vont à droite, à gauche, en haut et en bas.
   * `setScene` revient de biais ; sans effet pendant une partie, qui a son propre angle.
   */
  lookFrom(angle: ViewAngle): boolean;
  /** D'où l'on regarde la scène : le dernier {@link EngineHandle.lookFrom}. */
  readonly view: ViewAngle;
  /** S'approche ou recule pour voir `metres` de large autour du point visé, sur un écran 16:9 (14p-3). */
  showWidth(metres: number): boolean;
  /** Fait glisser la vue sans la tourner (14p-3) ; `dx`, `dy` : le chemin du doigt en pixels CSS. */
  slide(dxPixels: number, dyPixels: number): boolean;
  /** Effet d'image et intensité (0 à 1). */
  setEffect(id: EffectId, intensity: number): void;
  /**
   * Les matières faites soi-même de la scène (14k-3b), à la place des précédentes. Lève une
   * {@link RecipeError} si l'une d'elles est refusée : rien ne change alors.
   */
  setRecipes(recipes: readonly Recipe[]): void;
  /**
   * Importe un fichier (et, pour un `.gltf`, ceux qui l'accompagnent). Il est décodé par petites
   * étapes à chaque image. Renvoie son numéro ; lève {@link AssetLoadError} s'il est refusé tout
   * de suite (trop lourd, format inconnu).
   */
  loadAsset(file: AssetFile, extra?: readonly AssetFile[]): number;
  /** Importe le modèle d'exemple (une maison en briques fabriquée par le moteur). */
  loadSampleAsset(): number;
  /** Le fichier du modèle d'exemple (le même que {@link EngineHandle.loadSampleAsset} charge). */
  sampleModel(): AssetFile;
  assetInfo(id: number): AssetInfo | null;
  /** Les échantillons d'un son prêt, décodé par le moteur (14j) ; `null` s'il ne l'est pas. */
  assetSound(id: number): SoundSamples | null;
  /** Les ressources importées, dans l'ordre d'arrivée. */
  assets(): AssetInfo[];
  /**
   * Montre la ressource dans la scène « ressources » : `true` tout de suite, `false` dès qu'elle
   * sera prête. Lève {@link AssetLoadError} si elle ne peut pas être montrée (refusée, son). `real` (14q-3b,
   * « Mes personnages ») : à sa vraie taille, et il prend la place du précédent sans que la vue ni le mouvement
   * changent.
   */
  showAsset(id: number, options?: { real?: boolean }): boolean;
  /**
   * Donne tout de suite une nouvelle forme au modèle montré (14q-3b) : le même personnage dans un fichier `.glb`,
   * avec d'autres mesures ou d'autres couleurs. Un morceau qui n'a pas d'image dans ce fichier garde la sienne ; la
   * vue et le mouvement ne changent pas.
   * Lève {@link AssetLoadError} si ce n'est pas le même modèle : il faut alors le recharger en entier.
   */
  reshapeAsset(bytes: Uint8Array): void;
  /** S'approche de cette partie du modèle montré (14q-3b) ; `null` : reprend la vue d'avant. */
  closeAsset(part: NearPart | null): void;
  /** Une petite photo carrée de son visage, de face (14q-3b), sans déranger la vue. */
  portraitAsset(side: number): Promise<EnginePhoto>;
  /**
   * Ce que désigne ce point de l'écran (de -1 à 1, Y vers le haut) sur le modèle montré (14q-3b) : une demi-droite
   * dans l'unité et les axes de son fichier. `null` s'il n'y a pas de modèle.
   */
  aimAsset(x: number, y: number): { from: [number, number, number]; toward: [number, number, number] } | null;
  /**
   * Fait bouger le modèle montré (14p-4, « Voir bouger ») : il marche sur place, saute, salue, puis s'arrête
   * tout seul. `clip` (14q) : le nom d'un mouvement de son fichier, à montrer plutôt que cette démonstration.
   * `false` si rien ne bouge en lui.
   */
  moveAsset(clip?: string): boolean;
  /**
   * Montre le visage du modèle affiché (14q-2) : cette expression un moment, ou il dit cette phrase, puis il
   * s'arrête tout seul. `false` s'il n'a pas de visage.
   */
  faceAsset(show: { mood?: PlayMood; text?: string }): boolean;
  /** Le modèle montré est-il en train de bouger ? */
  readonly assetMoving: boolean;
  /** Oublie une ressource (et la retire de la scène). */
  releaseAsset(id: number): void;
  /** L'éditeur de scène (scène « editeur »). Les ordres refusés lèvent {@link EditorError}. */
  readonly editor: EditorApi;
  /** Le mode jeu (14i) : la scène de l'éditeur prend vie d'après ses règles. */
  readonly play: PlayApi;
  /** Arrête la boucle et libère la mémoire du moteur. Sans effet la deuxième fois. */
  stop(): void;
}

/** Les ordres de l'éditeur de scène ; les points de l'écran sont normalisés (de -1 à 1, Y vers le haut). */
export interface EditorApi extends GestureTarget {
  state(): EditorState;
  /** Ajoute une forme de base au milieu de la vue ; renvoie son numéro. */
  add(shape: EditorShape): number;
  /**
   * Ajoute un modèle importé (prêt) au milieu de la vue : à 1,6 m pour sa plus grande mesure,
   * ou à sa vraie taille avec `realSize` (les mètres du fichier, comme un objet de la Conception 3D).
   */
  addAsset(asset: number, options?: AddAssetOptions): number;
  update(object: EditorObject): void;
  remove(id: number): void;
  duplicate(id: number): number;
  /** Ajoute un objet (et tout son ensemble) à ceux déjà choisis, ou l'en retire. */
  toggle(id: number): boolean;
  /** Lie les objets choisis en un ensemble, qui bougera d'un bloc (`true`), ou les sépare. */
  bind(on: boolean): boolean;
  /** Retire, ou copie, tous les objets choisis : une seule étape à annuler. */
  removeChosen(): boolean;
  duplicateChosen(): boolean;
  /** La carte de la scène : pièces, murs, portes et fenêtres. */
  readonly map: MapApi;
  undo(): boolean;
  redo(): boolean;
  setSnap(on: boolean): void;
  /** Remplace tout le document (fichier ouvert, scène retrouvée), avec sa carte ; renvoie le nombre d'objets. */
  load(objects: readonly EditorObject[], map?: MapData): number;
  /** Où un point de la scène (en mètres) apparaît à l'écran (`null` s'il est derrière la caméra). */
  project(x: number, y: number, z: number): NdcPoint | null;
}

/** Le mode jeu (14i). Les points de l'écran sont normalisés (de -1 à 1, Y vers le haut). */
export interface PlayApi {
  /**
   * Lance une partie de la scène de l'éditeur. Des règles refusées lèvent une {@link PlayError}.
   * `luck` : le nombre (entier, 0 à 2³² - 1) d'où part le hasard (14p-2) ; le même donne la même partie.
   */
  start(setup: PlaySetup, luck?: number): void;
  /** Arrête la partie : la scène et la caméra reviennent telles qu'avant. */
  stop(): void;
  /** La partie repart du début. */
  restart(): void;
  /** La manette : `dx` (-1 à gauche, 1 à droite), `dy` (1 vers le haut de l'écran). */
  input(dx: number, dy: number): void;
  /** Le bouton d'action. */
  button(): void;
  /** Le joueur touche l'écran ici : l'objet touché (`null` : aucun). */
  tap(p: NdcPoint): number | null;
  /** L'état de la partie à afficher, `null` hors partie. */
  state(): PlayState | null;
  /** Les sons joués depuis le dernier appel, la musique et la place de la caméra (14j). */
  sounds(): PlaySounds | null;
}

export interface AddAssetOptions {
  /** Garder les vraies dimensions du modèle au lieu de le ramener à 1,6 m. */
  realSize?: boolean;
}

const EMPTY_EDITOR: EditorState = { objects: [], selection: null, chosen: [], map: null, canUndo: false, canRedo: false, snap: true, revision: 0, gesture: false, missing: [] };

const browserScheduler = (): Scheduler => ({
  request: (cb) => requestAnimationFrame(cb),
  cancel: (id) => cancelAnimationFrame(id),
  later: (cb, ms) => {
    const timer = setTimeout(cb, ms);
    return () => clearTimeout(timer);
  },
});

/**
 * La carte graphique a-t-elle refusé un dessin depuis la dernière question ? WebGL2 ne prévient pas : il
 * laisse l'image vide et garde l'erreur pour qui la demande (WebGPU, lui, prévient tout seul).
 */
function drawingRefused(gl: WebGL2RenderingContext | null): boolean {
  let refused = false;
  // Une erreur à la fois, une par sorte au plus : la boucle est bornée.
  for (let i = 0; gl && i < 8; i++) {
    const error = gl.getError();
    if (error === gl.NO_ERROR) break;
    refused ||= error === gl.INVALID_FRAMEBUFFER_OPERATION || error === gl.OUT_OF_MEMORY;
  }
  return refused;
}

/** Démarre le moteur dans `canvas` et lance la boucle d'images. */
export async function startEngine(canvas: HTMLCanvasElement, options: StartOptions): Promise<EngineHandle> {
  let module: EngineModule;
  try {
    module = await options.load();
  } catch (e) {
    throw toEngineError(e, 'load-failed');
  }
  let engine: RawEngine;
  const card = options.forceWebgl2 ? undefined : await strongestCard();
  try {
    engine = await module.startEngine(canvas, options.forceWebgl2 ?? false, options.mobile ?? false, card);
  } catch (e) {
    throw toEngineError(e, 'no-gpu');
  }
  const scheduler = options.scheduler ?? browserScheduler();
  const ratio = options.pixelRatio ?? (() => (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1));
  let frameId: number | null = null;
  /** Au repos : de quoi annuler le prochain coup d'œil. */
  let endRest: (() => void) | null = null;
  let paused = false;
  const next = () => {
    endRest = null;
    frameId = scheduler.request(tick);
  };
  const raw = waking(
    engine,
    () => {
      if (!endRest) return;
      endRest();
      next();
    },
    (e) => crash(e),
  );
  const info = raw.info();
  let stopped = false;
  let view: ViewAngle = 'slant';
  let lastStats: EngineStats = raw.stats();

  const tick = (now: number) => {
    frameId = null;
    if (stopped) return;
    let resting: boolean;
    try {
      resting = engine.frame(now);
    } catch (e) {
      crash(e);
      return;
    }
    // La page sait quand l'image est finie : plus rien ne bouge, et elle a toute sa finesse.
    if (canvas.dataset && canvas.dataset['resting'] !== String(resting)) canvas.dataset['resting'] = String(resting);
    if (resting && scheduler.later) endRest = scheduler.later(next, REST_MS);
    else next();
  };
  /** Une panne se dit une fois, avec sa première cause : celles d'après n'en sont que la suite. */
  let crashed = false;
  const crash = (e: unknown) => {
    if (crashed) return;
    crashed = true;
    handle.stop();
    options.onError?.(toEngineError(e));
  };

  /** Un ordre de l'éditeur : refusé → {@link EditorError} ; moteur arrêté → rien. */
  const order = <T>(fallback: T, run: () => T): T => {
    if (stopped) return fallback;
    try {
      return run();
    } catch (e) {
      throw toEditorError(e);
    }
  };
  const finite = (p: NdcPoint) => Number.isFinite(p.x) && Number.isFinite(p.y);
  const editor: EditorApi = {
    state: () => {
      if (stopped) return EMPTY_EDITOR;
      const { map, ...state } = raw.editorState();
      return { ...state, map: map && mapFromBytes(map) };
    },
    pick: (p) => {
      if (stopped || !finite(p)) return null;
      const id = raw.editorPick(p.x, p.y);
      return id >= 0 ? id : null;
    },
    select: (id) => void order(false, () => raw.editorSelect(id ?? -1)),
    selection: () => (stopped ? null : raw.editorState().selection),
    begin: (id, tool, p) => finite(p) && order(false, () => raw.editorBegin(id, tool, p.x, p.y)),
    drag: (p) => void (finite(p) && order(false, () => raw.editorDrag(p.x, p.y))),
    resizeBy: (factor) => void (factor > 0 && Number.isFinite(factor) && order(false, () => raw.editorResizeBy(factor))),
    end: () => void order(false, () => raw.editorEnd()),
    cancel: () => void order(false, () => raw.editorCancel()),
    orbit: (dx, dy) => void handle.orbit(dx, dy),
    zoom: (factor) => void handle.zoom(factor),
    add: (shape) => order(-1, () => raw.editorAdd(shape)),
    addAsset: (asset, options) => order(-1, () => raw.editorAddAsset(asset, options?.realSize === true)),
    update: (object) => order(undefined, () => raw.editorUpdate(object)),
    remove: (id) => order(undefined, () => raw.editorRemove(id)),
    duplicate: (id) => order(-1, () => raw.editorDuplicate(id)),
    undo: () => order(false, () => raw.editorUndo()),
    redo: () => order(false, () => raw.editorRedo()),
    setSnap: (on) => order(undefined, () => raw.editorSetSnap(on)),
    load: (objects, map) => order(0, () => raw.editorLoad([...objects], map === undefined ? undefined : mapToBytes(map))),
    toggle: (id) => order(false, () => raw.editorToggle(id)),
    bind: (on) => order(false, () => raw.editorBind(on)),
    removeChosen: () => order(false, () => raw.editorRemoveChosen()),
    duplicateChosen: () => order(false, () => raw.editorDuplicateChosen()),
    map: {
      draw: (op, more = false) => order(false, () => raw.mapDraw(op, more)),
      cancel: () => void order(false, () => raw.mapCancel()),
      starter: (id) => order(false, () => raw.mapStarter(id ?? undefined)),
      lowWalls: (low) => order(undefined, () => raw.mapLowWalls(low)),
      plan: () => (stopped ? null : raw.mapPlan()),
    },
    project: (x, y, z) => {
      if (stopped) return null;
      const p = raw.editorProject(x, y, z);
      return p && p.length === 2 ? { x: p[0]!, y: p[1]! } : null;
    },
  };

  const unit = (v: number) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, Math.round(v))) : 0);
  const play: PlayApi = {
    start: (setup, luck) => {
      if (stopped) return;
      try {
        raw.playStart(setup, luck);
      } catch (e) {
        throw toPlayError(e);
      }
    },
    stop: () => void (stopped || raw.playStop()),
    restart: () => void (stopped || raw.playRestart()),
    input: (dx, dy) => void (stopped || raw.playInput(unit(dx), unit(dy))),
    button: () => void (stopped || raw.playButton()),
    tap: (p) => {
      if (stopped || !finite(p)) return null;
      const id = raw.playTap(p.x, p.y);
      return id >= 0 ? id : null;
    },
    state: () => (stopped ? null : raw.playState()),
    sounds: () => (stopped ? null : raw.playSounds()),
  };

  /** Une photo du moteur. Deux essais, chacun avec sa zone de dessin neuve : refusée, elle serait noire ; on ne la rend pas. */
  const photograph = async (width: number, height: number, take: () => Promise<Uint8Array>): Promise<EnginePhoto> => {
    if (stopped) throw new EngineError('crashed', 'moteur arrêté');
    const gl = info.api === 'webgl2' ? canvas.getContext('webgl2') : null;
    for (let attempt = 0; attempt < 2; attempt++) {
      drawingRefused(gl);
      let data: Uint8Array;
      try {
        data = await take();
      } catch (e) {
        throw toEngineError(e);
      }
      if (!drawingRefused(gl)) return { width, height, data };
      // Le jeu a été fermé pendant la photo.
      if (stopped) break;
    }
    throw new EngineError('no-photo');
  };

  const handle: EngineHandle = {
    info,
    editor,
    play,
    get running() {
      return frameId !== null || endRest !== null;
    },
    get stopped() {
      return stopped;
    },
    get view() {
      return view;
    },
    stats() {
      if (!stopped) lastStats = raw.stats();
      return lastStats;
    },
    pause() {
      paused = true;
      if (frameId !== null) scheduler.cancel(frameId);
      frameId = null;
      endRest?.();
      endRest = null;
    },
    resume() {
      if (stopped || handle.running) return;
      paused = false;
      raw.wake();
      next();
    },
    capture(width, height) {
      const [w, h] = [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))];
      return photograph(w, h, () => raw.capture(w, h));
    },
    resize(cssWidth, cssHeight) {
      if (stopped) return;
      try {
        raw.resize(cssWidth, cssHeight, ratio());
        // En pause, un canvas qui change de taille serait vide : on redessine l'instant où l'on est, sans avancer le temps.
        if (paused) {
          raw.wake();
          engine.frame(0);
        }
      } catch (e) {
        crash(e);
      }
    },
    setEntityCount(count) {
      if (stopped) return 0;
      const wanted = Number.isFinite(count) ? Math.min(info.maxEntities ?? count, Math.max(1, Math.round(count))) : 1;
      try {
        return raw.setEntityCount(wanted);
      } catch (e) {
        crash(e);
        return 0;
      }
    },
    setScene(id) {
      if (stopped || !isSceneId(id)) return 0;
      try {
        view = 'slant';
        return raw.setScene(id);
      } catch (e) {
        crash(e);
        return 0;
      }
    },
    orbit(dx, dy) {
      if (stopped || !Number.isFinite(dx) || !Number.isFinite(dy)) return false;
      try {
        // Glisser vers la droite fait tourner la scène vers la droite (la caméra part à gauche).
        return raw.orbit(-dx * ORBIT_RADIANS_PER_PIXEL, dy * ORBIT_RADIANS_PER_PIXEL);
      } catch (e) {
        crash(e);
        return false;
      }
    },
    zoom(factor) {
      if (stopped || !(factor > 0) || !Number.isFinite(factor)) return false;
      try {
        return raw.zoom(factor);
      } catch (e) {
        crash(e);
        return false;
      }
    },
    aim(x, y, z) {
      if (stopped || ![x, y, z].every(Number.isFinite)) return false;
      try {
        return raw.aim(x, y, z);
      } catch (e) {
        crash(e);
        return false;
      }
    },
    keepWidth(aspect) {
      if (stopped || !(aspect >= 0) || !Number.isFinite(aspect)) return false;
      try {
        return raw.keepWidth(aspect);
      } catch (e) {
        crash(e);
        return false;
      }
    },
    lookFrom(angle) {
      if (stopped) return false;
      try {
        if (!raw.lookFrom(angle)) return false;
        view = angle;
        return true;
      } catch (e) {
        crash(e);
        return false;
      }
    },
    showWidth(metres) {
      if (stopped || !(metres > 0) || !Number.isFinite(metres)) return false;
      try {
        return raw.showWidth(metres);
      } catch (e) {
        crash(e);
        return false;
      }
    },
    slide(dx, dy) {
      const { clientWidth, clientHeight } = canvas;
      if (stopped || !Number.isFinite(dx) || !Number.isFinite(dy) || !(clientWidth > 0) || !(clientHeight > 0)) return false;
      try {
        return raw.slide((2 * dx) / clientWidth, (-2 * dy) / clientHeight);
      } catch (e) {
        crash(e);
        return false;
      }
    },
    setEffect(id, intensity) {
      if (stopped || !isEffectId(id)) return;
      const amount = Number.isFinite(intensity) ? Math.min(1, Math.max(0, intensity)) : 0;
      try {
        raw.setEffect(id, amount);
      } catch (e) {
        crash(e);
      }
    },
    setRecipes(recipes) {
      if (stopped) return;
      const checked = checkRecipes(recipes);
      try {
        raw.setRecipes(checked);
      } catch (e) {
        // Le moteur a dit non (« recipe-too-heavy: … ») : rien n'a changé. Autrement, c'est une panne.
        const refused = /^recipe-[a-z-]+: (.*)$/s.exec(e instanceof Error ? e.message : String(e));
        if (refused) throw new RecipeError(refused[1]!);
        crash(e);
      }
    },
    loadAsset(file, extra = []) {
      if (stopped) throw new AssetLoadError('stopped', 'moteur arrêté');
      try {
        return raw.loadAsset(
          file.name,
          file.bytes,
          extra.map((f) => f.name),
          extra.map((f) => f.bytes),
        );
      } catch (e) {
        throw toAssetLoadError(e);
      }
    },
    loadSampleAsset() {
      if (stopped) throw new AssetLoadError('stopped', 'moteur arrêté');
      try {
        return raw.loadSampleAsset();
      } catch (e) {
        throw toAssetLoadError(e);
      }
    },
    sampleModel() {
      return { name: SAMPLE_MODEL_NAME, bytes: raw.sampleModelBytes() };
    },
    assetSound(id) {
      return stopped ? null : raw.assetSound(id);
    },
    assetInfo(id) {
      return stopped ? null : raw.assetInfo(id);
    },
    assets() {
      return stopped ? [] : raw.assetList();
    },
    showAsset(id, { real = false } = {}) {
      if (stopped) throw new AssetLoadError('stopped', 'moteur arrêté');
      try {
        return raw.showAsset(id, real);
      } catch (e) {
        throw toAssetLoadError(e);
      }
    },
    reshapeAsset(bytes) {
      if (stopped) throw new AssetLoadError('stopped', 'moteur arrêté');
      try {
        raw.reshapeAsset(bytes);
      } catch (e) {
        throw toAssetLoadError(e);
      }
    },
    closeAsset(part) {
      if (!stopped) raw.closeAsset(part ?? '');
    },
    portraitAsset(side) {
      return photograph(side, side, () => raw.portraitAsset(side));
    },
    aimAsset(x, y) {
      const [a, b, c, d, e, f] = stopped ? [] : raw.aimAsset(x, y);
      return f === undefined ? null : { from: [a!, b!, c!], toward: [d!, e!, f] };
    },
    moveAsset(clip) {
      return !stopped && raw.moveAsset(clip);
    },
    faceAsset({ mood, text = '' }) {
      return !stopped && raw.faceAsset(mood ?? '', text);
    },
    get assetMoving() {
      return !stopped && raw.assetMoving();
    },
    releaseAsset(id) {
      if (!stopped) raw.releaseAsset(id);
    },
    stop() {
      if (stopped) return;
      handle.pause();
      stopped = true;
      try {
        lastStats = engine.stats();
        engine.free();
      } catch {
        // Un moteur en panne refuse aussi de s'arrêter. Il ne tourne plus : c'est tout ce qu'on lui demande.
      }
    },
  };
  handle.resize(canvas.clientWidth, canvas.clientHeight);
  handle.resume();
  return handle;
}

/**
 * Suit la page et le canvas : pause quand la page est cachée (batterie des téléphones),
 * nouvelle taille quand le canvas change. `waiting` : le jeu est en pause (14n-3), et le reste même si la
 * page revient. Renvoie la fonction qui arrête ce suivi.
 */
export function followPage(handle: EngineHandle, canvas: HTMLCanvasElement, waiting: () => boolean = () => false): () => void {
  const onVisibility = () => (document.hidden || waiting() ? handle.pause() : handle.resume());
  document.addEventListener('visibilitychange', onVisibility);
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => handle.resize(canvas.clientWidth, canvas.clientHeight));
  observer?.observe(canvas);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    observer?.disconnect();
  };
}

/** Couleur du fond de la scène d'essai, en sRGB (engine-render : BACKGROUND_SRGB). */
export const SCENE_BACKGROUND: readonly [number, number, number] = [15, 18, 28];

/** Couleur d'un pixel d'une photo. */
export function pixelAt(photo: EnginePhoto, x: number, y: number): [number, number, number] {
  const i = (Math.min(photo.height - 1, Math.max(0, y)) * photo.width + Math.min(photo.width - 1, Math.max(0, x))) * 4;
  return [photo.data[i] ?? 0, photo.data[i + 1] ?? 0, photo.data[i + 2] ?? 0];
}

/** Couleur du papier du style « crayonné », en sRGB (engine-render : style/image.wgsl). */
export const PAPER: readonly [number, number, number] = [240, 235, 224];

/** La photo montre-t-elle la scène d'essai : le fond (ou le papier du style) dans un coin, le cube au centre ? */
export function looksLikeTestScene(photo: EnginePhoto, effect: EffectId = 'aucun'): boolean {
  const near = (a: number[], b: readonly number[], tolerance: number) => a.every((v, i) => Math.abs(v - b[i]!) <= tolerance);
  if (photo.data.length < photo.width * photo.height * 4 || photo.width < 8 || photo.height < 8) return false;
  const back = effect === 'crayonne' ? PAPER : SCENE_BACKGROUND;
  // Un style nuance un peu le fond (grain du papier, couleurs plus vives).
  if (!near(pixelAt(photo, 2, 2), back, effect === 'aucun' ? 6 : 14)) return false;
  // Une matière peut être sombre par endroits (les veines d'énergie) : un point du cœur du cube suffit.
  const [cx, cy, step] = [photo.width >> 1, photo.height >> 1, Math.max(1, Math.round(photo.height / 20))];
  return [-1, 0, 1].some((dy) => [-1, 0, 1].some((dx) => !near(pixelAt(photo, cx + dx * step, cy + dy * step), back, 30)));
}

/**
 * Diagnostic WebGPU sans canvas : le moteur dessine la scène d'essai hors écran et la relit.
 * Le résultat dit si la carte graphique dessine juste avec WebGPU sur cet appareil, dans l'effet choisi.
 * `matter` : la matière vivante du cube dessiné (une surface simple par défaut), avec `recipes` si elle est
 * faite soi-même.
 */
export async function webgpuSelfTest(load: () => Promise<EngineModule>, width = 160, height = 100, effect: EffectId = 'aucun', matter?: Matter, recipes?: readonly Recipe[]): Promise<EnginePhoto & { ok: boolean }> {
  let module: EngineModule;
  try {
    module = await load();
  } catch (e) {
    throw toEngineError(e, 'load-failed');
  }
  try {
    const data = await module.webgpuSelfTest(width, height, effect, matter, recipes);
    const photo = { width, height, data };
    return { ...photo, ok: looksLikeTestScene(photo, effect) };
  } catch (e) {
    throw toEngineError(e, 'no-gpu');
  }
}

export const API_LABELS: Record<GraphicsApiId, string> = {
  webgpu: 'WebGPU',
  webgl2: 'WebGL2 (secours)',
  vulkan: 'Vulkan',
  metal: 'Metal',
  dx12: 'Direct3D 12',
  opengl: 'OpenGL',
  autre: 'Autre',
};

export const QUALITY_LABELS: Record<QualityProfile, string> = {
  'rt-quality': 'Standard',
  'rt-low': 'Légère',
};

export * from './content-key.ts';
export { cardName, drawnBy, strongestCard, type DrawnBy } from './device.ts';
export * from './editor.ts';
export * from './look.ts';
export * from './map.ts';
export * from './matter.ts';
export * from './recipe.ts';
// Le format v2 des jeux (14g) : un seul fichier .forgejeu, lu par le lecteur universel.
export * from './game.ts';
// Les jeux à plusieurs niveaux (14n-1) : ce qui ouvre le suivant, et les compteurs qui continuent.
export * from './flow.ts';
// La partie gardée et le record (14n-2).
export * from './record.ts';
export { sha256Hex } from './sha256.ts';
export { writeZip, ZipError, type ZipEntry } from './zip.ts';
export * from './device-store.ts';
// Un jeu entier dans une seule page web (14l-1).
export * from './web-page.ts';
// Le lecteur universel (14g) : le même dans Forge (« ▶ Jouer ») et dans Boreal.
export * from './player.ts';
export * from './play.ts';
export { ACTION_SIZE, attachLevelMenu, attachOpening, attachPause, attachPlayOverlay, counterText, GAME_PRIVACY, PAD_SIZE, type GameWait, type LevelControls, type LevelMenu, type OpeningOptions, type PauseOptions, type PlayOverlay, type PlayOverlayOptions, type QuitChoice } from './play-ui.ts';
// La manette et la pause (14n-3), les mêmes pour tous les types de jeu.
export { attachFill, type FillOptions, type ScreenFill } from './fill.ts';
export * from './gamepad.ts';
export { type PauseReason } from './controls.ts';
export * from './audio.ts';
