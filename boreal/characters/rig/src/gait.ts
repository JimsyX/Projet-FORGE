import { smoothstep } from './vec.ts';

/** Part de la foulée où un pied porte (repris de engine-scene/footing.rs). */
const WALK_HOLDS = 0.63;
const RUN_HOLDS = 0.36;

export interface GaitState {
  /** 0 = marche, 1 = course, lissé. */
  run: number;
  /** Phase de la foulée, de 0 à 1. */
  phase: number;
  /** Vitesse lissée (m/s). */
  speed: number;
}

export const newGait = (): GaitState => ({ run: 0, phase: 0, speed: 0 });

/** Longueur d'un pas (m) : la foulée s'allonge avec la course. */
export const strideOf = (legLength: number, run: number): number => legLength * (0.55 + 0.45 * run);

/** Fait avancer la foulée : la transition marche/course suit la vitesse sans à-coup. */
export function stepGait(g: GaitState, dt: number, wantedSpeed: number, legLength: number): GaitState {
  // Accélération bornée : la vitesse (donc marche → course) change sans à-coup.
  const speed = g.speed + Math.max(-4 * dt, Math.min(3 * dt, wantedSpeed - g.speed));
  const run = smoothstep(1.6, 3, speed);
  const stride = strideOf(legLength, run);
  const cycles = speed > 0.02 ? (speed / (2 * stride)) * dt : 0;
  return { speed, run, phase: (g.phase + cycles) % 1 };
}

/** La part de la foulée où un pied porte, en fonction de la marche/course. */
export const holdFraction = (run: number): number => WALK_HOLDS + (RUN_HOLDS - WALK_HOLDS) * run;

/** Un pied est-il au sol à cette phase ? `offset` : 0 pour un pied, 0.5 pour l'autre. */
export function isPlanted(phase: number, offset: number, run: number): boolean {
  return (((phase - offset) % 1) + 1) % 1 < holdFraction(run);
}
