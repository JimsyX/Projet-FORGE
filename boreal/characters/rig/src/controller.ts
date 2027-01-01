import { solveLeg, type LegSolution } from './ik.ts';
import { holdFraction, isPlanted, strideOf, newGait, stepGait, type GaitState } from './gait.ts';
import { add, clamp, lerp, type V3 } from './vec.ts';

export interface LegSpec {
  /** Position de la hanche par rapport au bassin (repère du personnage : x à droite, y en haut, z devant). */
  hipOffset: V3;
  thigh: number;
  shin: number;
  footHeight: number;
}
export interface Skeleton {
  left: LegSpec;
  right: LegSpec;
}
/** Hauteur du sol sous un point (x, z), en mètres. */
export type Ground = (x: number, z: number) => number;

export interface RigFrame {
  pelvis: V3;
  legs: { left: LegSolution; right: LegSolution };
  planted: { left: boolean; right: boolean };
  gait: GaitState;
}

interface Foot {
  anchor: V3 | undefined;
  wasPlanted: boolean;
}

/**
 * Contrôleur temps réel léger : avance la foulée, cloue chaque pied au sol tant qu'il porte,
 * ajuste la hauteur du bassin au terrain, puis résout l'IK des jambes. Aucune allocation lourde.
 */
export class RigController {
  readonly #feet: { left: Foot; right: Foot } = { left: { anchor: undefined, wasPlanted: false }, right: { anchor: undefined, wasPlanted: false } };
  #gait = newGait();
  #pelvisY: number | undefined;

  constructor(private readonly skeleton: Skeleton, private readonly ground: Ground) {}

  /** `root` : position horizontale du personnage (y ignoré) ; `forward` : direction unitaire (x, z) ; `speed` en m/s. */
  step(dt: number, root: V3, forward: readonly [number, number], speed: number): RigFrame {
    const { left, right } = this.skeleton;
    const legLength = left.thigh + left.shin;
    this.#gait = stepGait(this.#gait, dt, speed, legLength);
    const g = this.#gait;
    const side = [forward[1], -forward[0]] as const;

    const offsets = { left: 0, right: 0.5 };
    const hipXZ = (spec: LegSpec): readonly [number, number] => [root[0] + side[0] * spec.hipOffset[0], root[2] + side[1] * spec.hipOffset[0]];
    const reachOf = (spec: LegSpec) => (spec.thigh + spec.shin) * 0.98;
    const groundAt = (x: number, z: number, spec: LegSpec) => this.ground(x, z) + spec.footHeight;
    const hold = holdFraction(g.run);
    // Le pied se pose devant le bassin de la moitié de ce qu'il parcourra en portant : il finit aussi loin derrière.
    const swingTo = strideOf(legLength, g.run) * hold * Math.min(1, speed / 0.5);

    // Cible de chaque pied : cloué s'il porte, sinon en vol vers sa prochaine pose.
    const targets = {} as { left: V3; right: V3 };
    const planted = { left: false, right: false };
    for (const key of ['left', 'right'] as const) {
      const spec = key === 'left' ? left : right;
      const foot = this.#feet[key];
      const [hx, hz] = hipXZ(spec);
      const free = (swing: number): V3 => [hx + forward[0] * swing, groundAt(hx + forward[0] * swing, hz + forward[1] * swing, spec), hz + forward[1] * swing];
      const stance = speed > 0.02 ? isPlanted(g.phase, offsets[key], g.run) : true;
      if (stance && (!foot.wasPlanted || !foot.anchor)) foot.anchor = free(swingTo);
      if (stance && foot.anchor) targets[key] = foot.anchor;
      else {
        const t = clamp((((g.phase - offsets[key]) % 1 + 1) % 1 - hold) / (1 - hold), 0, 1);
        const lift = Math.sin(t * Math.PI) * 0.08 * legLength * (0.6 + g.run);
        targets[key] = add(lerp(foot.anchor ?? free(0), free(swingTo), t), [0, lift, 0]);
      }
      foot.wasPlanted = stance;
      planted[key] = stance;
    }

    // Bassin : suit le sol, puis on le baisse au besoin pour que chaque jambe atteigne son pied.
    const [lx, lz] = hipXZ(left);
    const groundY = (this.ground(lx, lz) + this.ground(root[0] + forward[0] * 0.2, root[2] + forward[1] * 0.2)) / 2;
    const bob = Math.sin(g.phase * Math.PI * 4) * 0.012 * (0.4 + g.run);
    const desired = groundY + left.footHeight + Math.min(reachOf(left), reachOf(right)) - left.hipOffset[1] + bob;
    const smooth = this.#pelvisY === undefined ? desired : this.#pelvisY + (desired - this.#pelvisY) * Math.min(1, dt * 12);
    const headroom = (key: 'left' | 'right', spec: LegSpec): number => {
      const [hx, hz] = hipXZ(spec);
      const flat = Math.hypot(targets[key][0] - hx, targets[key][2] - hz);
      return targets[key][1] + Math.sqrt(Math.max(0, reachOf(spec) ** 2 - flat ** 2)) - spec.hipOffset[1];
    };
    const ceiling = Math.min(headroom('left', left), headroom('right', right));
    const pelvisY = Math.min(smooth, ceiling);
    this.#pelvisY = pelvisY;

    const pole: V3 = [forward[0], 0, forward[1]];
    const hipOf = (spec: LegSpec): V3 => [hipXZ(spec)[0], pelvisY + spec.hipOffset[1], hipXZ(spec)[1]];
    const out = {
      left: solveLeg(hipOf(left), targets.left, left.thigh, left.shin, pole),
      right: solveLeg(hipOf(right), targets.right, right.thigh, right.shin, pole),
    };
    return { pelvis: [root[0], pelvisY, root[2]], legs: out, planted, gait: g };
  }

  /** Où le pied est cloué en ce moment (tests et débogage). */
  anchor(key: 'left' | 'right'): V3 | undefined {
    return this.#feet[key].anchor;
  }
}
