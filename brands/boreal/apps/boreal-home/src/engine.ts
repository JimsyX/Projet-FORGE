import { EngineError, type EngineModule } from '@eco/engine';

/**
 * Le moteur graphique de l'écosystème (le même que Forge), chargé seulement quand un jeu se lance.
 * Le module WebAssembly vient de « pnpm engine:build » (packages/engine/pkg/) ; s'il est absent,
 * la ludothèque marche quand même et le lecteur l'explique.
 */
interface WasmBindgenModule extends EngineModule {
  default: () => Promise<unknown>;
}

const found = import.meta.glob<WasmBindgenModule>('../../../../../packages/engine/pkg/engine_web.js');
export const engineBuilt = Object.keys(found).length > 0;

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

/** Téléphone ou tablette : le moteur choisit la qualité légère. */
export const mobileDevice = typeof navigator !== 'undefined' && /Android|iPhone|iPad/i.test(navigator.userAgent);
