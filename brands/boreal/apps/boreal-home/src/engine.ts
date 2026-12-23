import { EngineError, type EngineModule } from '@eco/engine';

/**
 * Le moteur graphique de l'écosystème (le même que Forge), chargé seulement quand un jeu se lance.
 * Le module WebAssembly vient de « pnpm engine:build » (packages/engine/pkg/) ; s'il est absent,
 * la ludothèque marche quand même et le lecteur l'explique.
 */
interface WasmBindgenModule extends EngineModule {
  default: (from?: { module_or_path: Uint8Array }) => Promise<unknown>;
}

const found = import.meta.glob<WasmBindgenModule>('../../../../../packages/engine/pkg/engine_web.js');
export const engineBuilt = Object.keys(found).length > 0;

let ready: Promise<EngineModule> | undefined;

/** `bytes` : le moteur lui-même, s'il n'est pas un fichier à côté de la page (jeu en page web, 14l-1). */
export function loadEngine(bytes?: () => Promise<Uint8Array>): Promise<EngineModule> {
  const importer = Object.values(found)[0];
  if (!importer) return Promise.reject(new EngineError('not-built'));
  ready ??= importer().then(async (m) => {
    await m.default(bytes && { module_or_path: await bytes() });
    return m;
  });
  ready.catch(() => (ready = undefined));
  return ready;
}

/** Téléphone ou tablette : le moteur choisit la qualité légère. */
export const mobileDevice = typeof navigator !== 'undefined' && /Android|iPhone|iPad/i.test(navigator.userAgent);
