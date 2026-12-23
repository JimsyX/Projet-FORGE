import { EngineError, pinchZoomFactor, wheelZoomFactor, type EngineHandle, type EngineModule } from '@eco/engine';
import { isMobileApp } from './platform.ts';

/**
 * Chargement du moteur graphique (phase 14a). Le module WebAssembly est produit par
 * « pnpm engine:build » dans packages/engine/pkg/ ; s'il est absent (clone sans Rust),
 * Forge démarre quand même et le Laboratoire moteur explique comment le compiler.
 * Le fichier .wasm n'est téléchargé qu'à l'ouverture du Laboratoire (chargement à la demande).
 */
interface WasmBindgenModule extends EngineModule {
  default: () => Promise<unknown>;
}

const found = import.meta.glob<WasmBindgenModule>('../../../packages/engine/pkg/engine_web.js');
export const engineBuilt = Object.keys(found).length > 0;

/** L'adresse du fichier WebAssembly du moteur : le même que charge le module ci-dessus. */
const wasm = import.meta.glob<string>('../../../packages/engine/pkg/engine_web_bg.wasm', { query: '?url', import: 'default', eager: true });

/** Le moteur lui-même, pour le mettre dans un jeu publié en page web (14l-1). */
export async function engineBytes(): Promise<Uint8Array> {
  const [url] = Object.values(wasm);
  if (!url) throw new EngineError('not-built');
  const response = await fetch(url);
  if (!response.ok) throw new EngineError('load-failed');
  return new Uint8Array(await response.arrayBuffer());
}

let ready: Promise<EngineModule> | undefined;

export function loadEngine(): Promise<EngineModule> {
  const importer = Object.values(found)[0];
  if (!importer) return Promise.reject(new EngineError('not-built'));
  ready ??= importer().then(async (m) => {
    await m.default();
    return m;
  });
  ready.catch(() => (ready = undefined));
  return ready;
}

/** Le moteur se charge-t-il ici ? « ready », ou la raison (test de fumée de l'application). */
export const engineState = (): Promise<string> =>
  loadEngine().then(
    () => 'ready',
    (e: unknown) => (e instanceof EngineError ? e.code : String(e)),
  );

/** Téléphone ou tablette : le moteur choisit la qualité légère. */
export const mobileDevice = isMobileApp || (typeof navigator !== 'undefined' && /Android|iPhone|iPad/i.test(navigator.userAgent));

/**
 * Caméra en orbite au doigt et à la souris (Laboratoire moteur, Conception 3D) : un doigt (ou la
 * souris) tourne, deux doigts pincent pour zoomer, la molette zoome. `active` dit si les gestes
 * sont pour la caméra (dans l'éditeur de scène, ils sont pour l'éditeur). Renvoie la fonction
 * qui retire ce suivi.
 */
export function attachOrbit(engine: Pick<EngineHandle, 'orbit' | 'zoom'>, target: HTMLElement, active: () => boolean = () => true): () => void {
  const pointers = new Map<number, { x: number; y: number }>();
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const down = (e: PointerEvent) => {
    if (!active()) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    target.setPointerCapture?.(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    const last = pointers.get(e.pointerId);
    if (!last) return;
    const before = spread();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) engine.orbit(e.clientX - last.x, e.clientY - last.y);
    else if (pointers.size === 2) engine.zoom(pinchZoomFactor(before, spread()));
  };
  const up = (e: PointerEvent) => void pointers.delete(e.pointerId);
  const wheel = (e: WheelEvent) => {
    if (!active()) return;
    if (engine.zoom(wheelZoomFactor(e.deltaY))) e.preventDefault();
  };
  target.addEventListener('pointerdown', down);
  target.addEventListener('pointermove', move);
  target.addEventListener('pointerup', up);
  target.addEventListener('pointercancel', up);
  target.addEventListener('wheel', wheel, { passive: false });
  return () => {
    target.removeEventListener('pointerdown', down);
    target.removeEventListener('pointermove', move);
    target.removeEventListener('pointerup', up);
    target.removeEventListener('pointercancel', up);
    target.removeEventListener('wheel', wheel);
  };
}
