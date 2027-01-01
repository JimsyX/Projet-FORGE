import type { CharacterManifest, QualityProfileName } from './manifest.ts';

export type CameraPreset = 'orbit' | 'follow' | 'full' | 'front' | 'side' | 'torso' | 'arms' | 'legs';

export interface RenderStats {
  fps: number;
  cpuMs: number;
  /** `null` quand le navigateur ne mesure pas le GPU. */
  gpuMs: number | null;
}

/** Ce que tout moteur de rendu de BoréalFX (Three.js ou Rust/wgpu) offre à Forge. */
export interface CharacterRenderer {
  readonly backend: 'three' | 'wgpu';
  load(manifest: CharacterManifest, baseUrl: string): Promise<void>;
  setProfile(profile: QualityProfileName): void;
  setCamera(preset: CameraPreset): void;
  stats(): RenderStats;
  dispose(): void;
}

export type RendererFactory = (canvas: HTMLCanvasElement) => Promise<CharacterRenderer>;
