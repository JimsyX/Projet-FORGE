import type { RigFrame } from './controller.ts';
import { clamp, len, type V3 } from './vec.ts';

/** Groupes musculaires des jambes suivis par l'estimateur. */
export const MUSCLES = ['glutes', 'quadriceps', 'hamstrings', 'calves'] as const;
export type Muscle = (typeof MUSCLES)[number];
export type Side = 'left' | 'right';

export interface EffortOptions {
  /** Masse du personnage (kg). */
  mass: number;
  /** Lissage de l'effort (0 = figé, 1 = instantané). */
  smoothing?: number;
  /** Gonflement maximal d'un muscle en pleine contraction (part de son volume). */
  bulge?: number;
}

export interface EffortFrame {
  /** Effort de 0 à 1 par côté et par groupe, lissé. */
  effort: Record<Side, Record<Muscle, number>>;
  /** Poids de correctifs de volume (morphs musculaires précalculés) de 0 à `bulge`, prêts à appliquer. */
  volume: Record<Side, Record<Muscle, number>>;
}

const G = 9.81;
const zero = (): Record<Muscle, number> => ({ glutes: 0, quadriceps: 0, hamstrings: 0, calves: 0 });

/** Couple (N·m) d'une force `f` appliquée au pied `foot` sur l'articulation `joint` : |r × F|, dans le plan de la marche. */
function torque(joint: V3, foot: V3, f: V3): number {
  const rx = foot[0] - joint[0];
  const ry = foot[1] - joint[1];
  const rz = foot[2] - joint[2];
  const cx = ry * f[2] - rz * f[1];
  const cy = rz * f[0] - rx * f[2];
  const cz = rx * f[1] - ry * f[0];
  return Math.hypot(cx, cy, cz);
}

/**
 * Estimateur d'effort musculaire optionnel : dynamique inverse simplifiée (quasi statique).
 * Le poids et l'accélération du bassin passent par les pieds au sol ; le couple à la hanche,
 * au genou et à la cheville dit quel groupe travaille. Aucune allocation par image : le budget
 * visé est de 0,2 ms par image.
 */
export class EffortEstimator {
  readonly #smoothing: number;
  readonly #bulge: number;
  readonly #frame: EffortFrame = { effort: { left: zero(), right: zero() }, volume: { left: zero(), right: zero() } };
  #lastPelvis: V3 | undefined;
  #lastVelocity: V3 = [0, 0, 0];

  constructor(private readonly options: EffortOptions) {
    this.#smoothing = options.smoothing ?? 0.25;
    this.#bulge = options.bulge ?? 0.12;
  }

  step(dt: number, rig: RigFrame, hips: { left: V3; right: V3 }): EffortFrame {
    const { mass } = this.options;
    const p = rig.pelvis;
    const v: V3 = this.#lastPelvis && dt > 0 ? [(p[0] - this.#lastPelvis[0]) / dt, (p[1] - this.#lastPelvis[1]) / dt, (p[2] - this.#lastPelvis[2]) / dt] : [0, 0, 0];
    const a: V3 = dt > 0 ? [(v[0] - this.#lastVelocity[0]) / dt, (v[1] - this.#lastVelocity[1]) / dt, (v[2] - this.#lastVelocity[2]) / dt] : [0, 0, 0];
    this.#lastPelvis = p;
    this.#lastVelocity = v;
    // Force que le sol doit donner au corps : poids + masse × accélération (bornée : les à-coups de l'IK ne sont pas des muscles).
    const fy = mass * (G + clamp(a[1], -2 * G, 2 * G));
    const fx = mass * clamp(a[0], -2 * G, 2 * G);
    const fz = mass * clamp(a[2], -2 * G, 2 * G);
    const carrying = (rig.planted.left ? 1 : 0) + (rig.planted.right ? 1 : 0);

    const legLength = len([hips.left[0] - rig.legs.left.foot[0], hips.left[1] - rig.legs.left.foot[1], hips.left[2] - rig.legs.left.foot[2]]);
    // Couple de référence : tout le poids au bout de la jambe, à un quart de sa longueur de bras de levier.
    const reference = mass * G * legLength * 0.25;
    const load = carrying === 0 ? 0 : 1 / carrying;
    const f: V3 = [fx * load, fy * load, fz * load];

    for (const side of ['left', 'right'] as const) {
      const leg = rig.legs[side];
      const out = this.#frame.effort[side];
      const vol = this.#frame.volume[side];
      const on = rig.planted[side];
      const hipT = on ? torque(hips[side], leg.foot, f) : 0;
      const kneeT = on ? torque(leg.knee, leg.foot, f) : 0;
      const ankleT = on ? Math.abs(f[1]) * Math.hypot(leg.foot[0] - leg.knee[0], leg.foot[2] - leg.knee[2]) * 0.5 + Math.abs(f[2]) * 0.05 : 0;
      // La hanche pousse en arrière (fessiers, ischios), le genou en avant (quadriceps), la cheville sur la pointe (mollets).
      const target: Record<Muscle, number> = {
        glutes: hipT / reference,
        hamstrings: hipT / reference * 0.6,
        quadriceps: kneeT / reference,
        calves: ankleT / reference,
      };
      for (const m of MUSCLES) {
        out[m] += (clamp(target[m], 0, 1) - out[m]) * this.#smoothing;
        vol[m] = out[m] * this.#bulge;
      }
    }
    return this.#frame;
  }
}

/** Ce que montre l'affichage « Muscles/Os » : éteint par défaut, aucune donnée tant qu'il l'est. */
export class MuscleOverlay {
  enabled = false;
  read(frame: EffortFrame): EffortFrame | null {
    return this.enabled ? frame : null;
  }
}
