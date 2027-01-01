import { add, clamp, dot, len, norm, scale, sub, type V3 } from './vec.ts';

export interface LegSolution {
  knee: V3;
  foot: V3;
  /** La cible était trop loin : la jambe est tendue et le pied n'y arrive pas tout à fait. */
  stretched: boolean;
}

/**
 * IK à deux os (cuisse + tibia) : trouve le genou pour que le pied atteigne `target`.
 * `pole` indique vers où le genou plie (devant le personnage).
 */
export function solveLeg(hip: V3, target: V3, thigh: number, shin: number, pole: V3): LegSolution {
  const toTarget = sub(target, hip);
  const wanted = len(toTarget);
  const reach = thigh + shin;
  const min = Math.abs(thigh - shin) + 1e-4;
  const d = clamp(wanted, min, reach - 1e-4);
  const dir = wanted > 1e-9 ? scale(toTarget, 1 / wanted) : ([0, -1, 0] as V3);
  const foot = add(hip, scale(dir, d));
  // Position du genou : à `a` le long de l'axe hanche-pied, à `h` de côté, du côté du pôle.
  const a = (thigh * thigh - shin * shin + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, thigh * thigh - a * a));
  const side = norm(sub(pole, scale(dir, dot(pole, dir))));
  return { knee: add(add(hip, scale(dir, a)), scale(side, h)), foot, stretched: wanted > reach };
}
