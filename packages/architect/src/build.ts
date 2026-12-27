/**
 * Construire un objet : le plan (cotes + matières) passe dans les formules de sa famille, et on
 * obtient la liste des pièces — forme, centre, taille, rotation et matière — en centimètres.
 * Le même plan donne toujours exactement les mêmes pièces.
 */

import { evaluate, FormulaError } from './formula.ts';
import type { Library, PartMove, ShapeId } from './library.ts';
import { materialById } from './materials.ts';
import { checkPlan, type Plan } from './plan.ts';

export type Vec3 = [number, number, number];

/** Un objet ne dépasse jamais ce nombre de pièces. */
export const MAX_PARTS = 400;

export interface BuiltMaterial {
  /** `matière:couleur` : deux parties pareilles partagent la même matière dans le fichier. */
  key: string;
  material: string;
  label: string;
  color: string;
  metallic: number;
  roughness: number;
  alpha: number;
  glow: boolean;
}

export interface BuiltPart {
  name: string;
  role: string;
  shape: ShapeId;
  /** Centre, en cm. */
  at: Vec3;
  /** Taille avant rotation, en cm. */
  size: Vec3;
  /** Degrés autour de X, Y et Z, appliqués Y, puis X, puis Z. */
  rotate: Vec3;
  /** Indice dans `materials`. */
  material: number;
  /** Comment elle bouge (14p-4). */
  move?: PartMove;
}

export interface Model {
  plan: Plan;
  name: string;
  parts: BuiltPart[];
  materials: BuiltMaterial[];
  bounds: { min: Vec3; max: Vec3 };
  /** Largeur (X), hauteur (Y), profondeur (Z), en cm. */
  size: Vec3;
}

export class BuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BuildError';
  }
}

const round = (v: number) => {
  const r = Math.round(v * 1e4) / 1e4;
  return Object.is(r, -0) ? 0 : r;
};

/** Construit les pièces d'un plan. */
export function build(raw: Plan, library: Library): Model {
  const plan = checkPlan(raw, library);
  const family = library.family(plan.family)!;
  const env: Record<string, number> = { ...plan.params };
  const where = (name: string, run: () => number) => {
    try {
      return run();
    } catch (e) {
      if (e instanceof FormulaError) throw new BuildError(`« ${name} » : ${e.message} (${e.source})`);
      throw e;
    }
  };
  for (const l of family.lets) env[l.id] = where(l.id, () => evaluate(l.formula, env));

  const materials: BuiltMaterial[] = [];
  const materialOf = new Map<string, number>();
  const roleMaterial = (role: string) => {
    const choice = plan.materials[role]!;
    const key = `${choice.material}:${choice.color}`;
    let index = materialOf.get(key);
    if (index === undefined) {
      const m = materialById(choice.material)!;
      index = materials.length;
      materials.push({ key, material: m.id, label: m.label, color: choice.color, metallic: m.metallic, roughness: m.roughness, alpha: m.alpha ?? 1, glow: m.glow === true });
      materialOf.set(key, index);
    }
    return index;
  };

  const parts: BuiltPart[] = [];
  const push = (p: BuiltPart) => {
    if (parts.length >= MAX_PARTS) throw new BuildError(`plus de ${MAX_PARTS} pièces : réduis les nombres de cet objet`);
    parts.push(p);
  };
  for (const part of family.parts) {
    const { def } = part;
    if (part.when && where(def.name, () => evaluate(part.when!, env)) <= 0) continue;
    const copies = part.repeat ? Math.max(0, Math.min(50, Math.round(where(def.name, () => evaluate(part.repeat!, env))))) : 1;
    for (let i = 0; i < copies; i++) {
      const local = part.repeat ? { ...env, i } : env;
      const at = part.at.map((f) => where(def.name, () => evaluate(f, local))) as Vec3;
      const size = part.size.map((f) => where(def.name, () => evaluate(f, local))) as Vec3;
      const rotate = (part.rotate ? part.rotate.map((f) => where(def.name, () => evaluate(f, local))) : [0, 0, 0]) as Vec3;
      // Une pièce sans épaisseur n'existe pas (par exemple une fenêtre d'étage quand il n'y en a qu'un).
      if (size.some((s) => !(s > 0.01))) continue;
      const material = roleMaterial(def.role);
      const base = { name: def.name, role: def.role, shape: def.shape, material, ...(def.move ? { move: def.move } : {}) };
      const add = (sx: number, sz: number) => {
        // Symétrie : la position change de côté ; une rotation autour de l'axe retourné garde
        // son sens, les deux autres changent de signe.
        const r: Vec3 = [rotate[0] * sz, rotate[1] * sx * sz, rotate[2] * sx];
        push({ ...base, at: [round(at[0] * sx), round(at[1]), round(at[2] * sz)], size: size.map(round) as Vec3, rotate: r.map(round) as Vec3 });
      };
      add(1, 1);
      if (def.mirror === 'x' || def.mirror === 'xz') add(-1, 1);
      if (def.mirror === 'z' || def.mirror === 'xz') add(1, -1);
      if (def.mirror === 'xz') add(-1, -1);
    }
  }
  if (parts.length === 0) throw new BuildError('cet objet n’a aucune pièce avec ces réglages');

  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) {
    const m = rotation(p.rotate);
    for (let axis = 0; axis < 3; axis++) {
      // Demi-étendue d'une boîte tournée le long d'un axe.
      const half = (Math.abs(m[axis]![0]!) * p.size[0] + Math.abs(m[axis]![1]!) * p.size[1] + Math.abs(m[axis]![2]!) * p.size[2]) / 2;
      min[axis] = Math.min(min[axis]!, p.at[axis]! - half);
      max[axis] = Math.max(max[axis]!, p.at[axis]! + half);
    }
  }
  const bounds = { min: min.map(round) as Vec3, max: max.map(round) as Vec3 };
  return { plan, name: plan.name, parts, materials, bounds, size: [0, 1, 2].map((k) => round(bounds.max[k]! - bounds.min[k]!)) as Vec3 };
}

/** La matrice (lignes) de la rotation Y, puis X, puis Z (axes de la pièce) : R = Ry · Rx · Rz. */
export function rotation([x, y, z]: Vec3): number[][] {
  const r = Math.PI / 180;
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(x * r), Math.sin(x * r), Math.cos(y * r), Math.sin(y * r), Math.cos(z * r), Math.sin(z * r)];
  const ry = [
    [cy, 0, sy],
    [0, 1, 0],
    [-sy, 0, cy],
  ];
  const rx = [
    [1, 0, 0],
    [0, cx, -sx],
    [0, sx, cx],
  ];
  const rz = [
    [cz, -sz, 0],
    [sz, cz, 0],
    [0, 0, 1],
  ];
  return mul(mul(ry, rx), rz);
}

function mul(a: number[][], b: number[][]): number[][] {
  return a.map((row) => [0, 1, 2].map((j) => row[0]! * b[0]![j]! + row[1]! * b[1]![j]! + row[2]! * b[2]![j]!));
}

/** « 44 × 44 × 85 cm » (largeur × profondeur × hauteur). */
export function describeSize(size: Vec3): string {
  const f = (v: number) => (v >= 100 ? String(Math.round(v)) : String(Math.round(v * 10) / 10).replace('.', ','));
  return `${f(size[0])} × ${f(size[2])} × ${f(size[1])} cm`;
}
