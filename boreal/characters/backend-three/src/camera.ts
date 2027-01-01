import type { CameraPreset } from '@eco/characters-contract';

export type Vec3 = readonly [number, number, number];
export interface CameraPose {
  position: Vec3;
  target: Vec3;
  fov: number;
}

interface Framing {
  /** Hauteur du centre visé, et demi-hauteur à cadrer, en fraction de la taille du personnage. */
  centerY: number;
  half: number;
  /** 0 : de face (le personnage regarde +Z) ; 90 : de son côté gauche ; 180 : de dos. */
  azimuth: number;
  elevation: number;
}

const FRAMINGS: Record<CameraPreset, Framing> = {
  orbit: { centerY: 0.5, half: 0.58, azimuth: 35, elevation: 8 },
  follow: { centerY: 0.55, half: 0.5, azimuth: 180, elevation: 12 },
  full: { centerY: 0.5, half: 0.58, azimuth: 0, elevation: 0 },
  front: { centerY: 0.5, half: 0.58, azimuth: 0, elevation: 0 },
  side: { centerY: 0.5, half: 0.58, azimuth: 90, elevation: 0 },
  torso: { centerY: 0.68, half: 0.2, azimuth: 0, elevation: 0 },
  arms: { centerY: 0.66, half: 0.3, azimuth: 40, elevation: 0 },
  legs: { centerY: 0.26, half: 0.28, azimuth: 0, elevation: 0 },
};
export const CAMERA_PRESETS = Object.keys(FRAMINGS) as CameraPreset[];

/** Où poser la caméra pour un personnage debout, pieds à l'origine, de taille `height` (mètres). */
export function cameraFor(preset: CameraPreset, height: number, fov = 35): CameraPose {
  const f = FRAMINGS[preset];
  const target: Vec3 = [0, f.centerY * height, 0];
  const distance = ((f.half * height) / Math.tan((fov * Math.PI) / 360)) * 1.1;
  const az = (f.azimuth * Math.PI) / 180;
  const el = (f.elevation * Math.PI) / 180;
  const round = (n: number) => Math.round(n * 1e6) / 1e6;
  return {
    position: [round(Math.sin(az) * Math.cos(el) * distance), round(target[1] + Math.sin(el) * distance), round(Math.cos(az) * Math.cos(el) * distance)],
    target,
    fov,
  };
}
