import type { CharacterManifest, ProfileSettings, QualityProfileName, RendererChoice } from './manifest.ts';
import type { RendererFactory } from './renderer.ts';

export interface DeviceHints {
  hasGpu: boolean;
  lowEnd: boolean;
}

/** `auto` : Three.js sans GPU ou sur appareil modeste, Rust/wgpu quand un GPU est là. */
export function chooseBackend(choice: RendererChoice, device: DeviceHints): 'three' | 'wgpu' {
  if (choice !== 'auto') return choice;
  return device.hasGpu && !device.lowEnd ? 'wgpu' : 'three';
}

/** Le profil réellement appliqué : un appareil modeste ne dépasse jamais `mobile-low`. */
export function effectiveProfile(manifest: CharacterManifest, device: DeviceHints): { name: QualityProfileName; settings: ProfileSettings } {
  const name = device.lowEnd ? 'mobile-low' : manifest.profile;
  return { name, settings: manifest.profiles[name] };
}

/** Le GLB du niveau demandé, ou du niveau le plus proche disponible. */
export function pickLod(manifest: CharacterManifest, wanted: number): string {
  const lods = [...manifest.gltf.lods].sort((a, b) => Math.abs(a.level - wanted) - Math.abs(b.level - wanted) || b.level - a.level);
  return lods[0]!.path;
}

/** Les fournisseurs de rendu : chacun est un `import()` dynamique, jamais un import statique. */
export type BackendLoaders = Partial<Record<'three' | 'wgpu', () => Promise<RendererFactory>>>;

export async function loadRenderer(choice: RendererChoice, device: DeviceHints, loaders: BackendLoaders, canvas: HTMLCanvasElement) {
  const wanted = chooseBackend(choice, device);
  const other = wanted === 'three' ? 'wgpu' : 'three';
  const load = loaders[wanted] ?? (choice === 'auto' ? loaders[other] : undefined);
  if (!load) throw new Error(`BoréalFX : moteur « ${wanted} » indisponible dans cette application`);
  return (await load())(canvas);
}
