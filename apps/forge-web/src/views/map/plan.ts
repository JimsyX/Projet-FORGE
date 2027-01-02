/**
 * Le plan dessiné au doigt : de l'écran aux cases, et des cases à l'écran. Aucun mur n'est calculé ici, sauf pour
 * savoir lequel on touche : deux cases voisines différentes ont un mur entre elles (la même règle que le moteur).
 */
import { MAP_BLOCK, MAP_EMPTY, MAP_SIDE, type MapEdge, type MapPlan } from '@eco/engine';

/** La fenêtre sur le plan : le coin nord-ouest et le côté montré, en cases. */
export interface MapWindow {
  x: number;
  z: number;
  span: number;
}
export interface PlanPoint {
  x: number;
  z: number;
}

export const SPANS = [12, 20, 32, 64] as const;
export const START_WINDOW: MapWindow = { x: 22, z: 22, span: 20 };
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** La fenêtre reste dans le plan. */
export const within = ({ x, z, span }: MapWindow): MapWindow => ({ span, x: clamp(x, 0, MAP_SIDE - span), z: clamp(z, 0, MAP_SIDE - span) });

/** Un point de l'écran (en parts du dessin, de 0 à 1) → un point du plan, en cases. */
export const toPlan = (w: MapWindow, u: number, v: number): PlanPoint => ({ x: w.x + u * w.span, z: w.z + v * w.span });

/** La case sous ce point ; hors du plan, la plus proche. */
export const cellAt = ({ x, z }: PlanPoint): [number, number] => [clamp(Math.floor(x), 0, MAP_SIDE - 1), clamp(Math.floor(z), 0, MAP_SIDE - 1)];

/** Plus près ou plus loin, autour du même milieu. */
export function zoomed(w: MapWindow, by: -1 | 1): MapWindow {
  const at = SPANS.findIndex((s) => s >= w.span);
  const span = SPANS[clamp((at < 0 ? SPANS.length - 1 : at) + by, 0, SPANS.length - 1)]!;
  return within({ span, x: Math.round(w.x + (w.span - span) / 2), z: Math.round(w.z + (w.span - span) / 2) });
}

/** La plus petite fenêtre qui montre toute la carte, avec une case d'air autour. */
export function around(bounds: MapPlan['bounds'] | undefined): MapWindow {
  if (!bounds) return START_WINDOW;
  const [x0, z0, x1, z1] = bounds;
  const need = Math.max(x1 - x0, z1 - z0) + 3;
  const span = SPANS.find((s) => s >= need) ?? MAP_SIDE;
  return within({ span, x: Math.round((x0 + x1 + 1 - span) / 2), z: Math.round((z0 + z1 + 1 - span) / 2) });
}

/** Ce que contient une case ; vide hors du plan. */
export const valueAt = (cells: Uint8Array, x: number, z: number): number => (x < 0 || z < 0 || x >= MAP_SIDE || z >= MAP_SIDE ? MAP_EMPTY : cells[z * MAP_SIDE + x]!);

/** Les deux cases de part et d'autre d'un bord. */
export const besides = ({ upright, x, z }: MapEdge): [[number, number], [number, number]] => (upright ? [[x - 1, z], [x, z]] : [[x, z - 1], [x, z]]);

/** Un mur où une porte peut s'ouvrir : deux cases différentes, dont aucune n'est un bloc plein. */
export function isWall(cells: Uint8Array, edge: MapEdge): boolean {
  const [a, b] = besides(edge).map(([x, z]) => valueAt(cells, x, z)) as [number, number];
  return a !== b && a !== MAP_BLOCK && b !== MAP_BLOCK;
}

/** Jusqu'où le doigt peut manquer un mur, en cases. */
const REACH = 0.75;

/** Le mur le plus proche du doigt ; `null` s'il n'y en a pas à portée. */
export function wallNear(cells: Uint8Array, { x, z }: PlanPoint): MapEdge | null {
  const [cx, cz] = [Math.floor(x), Math.floor(z)];
  let best: MapEdge | null = null;
  let nearest = REACH;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 2; dx++) {
      for (const upright of [true, false]) {
        // Le même tour pour les deux sens : les bords couchés sont les bords debout, axes échangés.
        const edge: MapEdge = upright ? { upright, x: cx + dx, z: cz + dz } : { upright, x: cx + dz, z: cz + dx };
        if (edge.x < 0 || edge.z < 0 || edge.x > MAP_SIDE || edge.z > MAP_SIDE) continue;
        const across = upright ? Math.abs(x - edge.x) : Math.abs(z - edge.z);
        const along = upright ? Math.max(edge.z - z, z - edge.z - 1, 0) : Math.max(edge.x - x, x - edge.x - 1, 0);
        const distance = Math.hypot(across, along);
        if (distance < nearest && isWall(cells, edge)) [best, nearest] = [edge, distance];
      }
    }
  }
  return best;
}

/** Une case de cette carte où poser un héros : au plus près du milieu de sa première pièce. */
export function startCell(plan: Pick<MapPlan, 'cells'>): [number, number] | null {
  const own: [number, number][] = [];
  for (let z = 0; z < MAP_SIDE; z++) for (let x = 0; x < MAP_SIDE; x++) if (plan.cells[z * MAP_SIDE + x] === 1) own.push([x, z]);
  if (!own.length) return null;
  const middle = (axis: 0 | 1) => own.reduce((sum, c) => sum + c[axis], 0) / own.length;
  const [mx, mz] = [middle(0), middle(1)];
  return own.reduce((a, b) => (Math.hypot(b[0] - mx, b[1] - mz) < Math.hypot(a[0] - mx, a[1] - mz) ? b : a));
}

/** Le milieu d'une case dans la scène, en millimètres. */
export const cellMiddle = ([x, z]: readonly [number, number]): [number, number, number] => [(x - MAP_SIDE / 2) * 1000 + 500, 0, (z - MAP_SIDE / 2) * 1000 + 500];

const INK = '#f4f1ff';
const OPENING_INK = { door: '#ffb35c', window: '#7fd6ff', gap: '#7c7598' } as const;

/** Dessine le plan. `side` : le côté du dessin, en points de l'écran ; `chosen` : la pièce choisie. */
export function paintPlan(ctx: CanvasRenderingContext2D, side: number, w: MapWindow, plan: MapPlan | null, chosen: number | null): void {
  const px = side / w.span;
  const at = (x: number, z: number) => [(x - w.x) * px, (z - w.z) * px] as const;
  ctx.fillStyle = '#151221';
  ctx.fillRect(0, 0, side, side);
  const x1 = Math.min(MAP_SIDE, Math.ceil(w.x + w.span));
  const z1 = Math.min(MAP_SIDE, Math.ceil(w.z + w.span));
  const [x0, z0] = [Math.max(0, Math.floor(w.x)), Math.max(0, Math.floor(w.z))];
  if (plan) {
    for (let z = z0; z < z1; z++) {
      for (let x = x0; x < x1; x++) {
        const v = valueAt(plan.cells, x, z);
        if (v === MAP_EMPTY) continue;
        const [sx, sz] = at(x, z);
        ctx.fillStyle = v === MAP_BLOCK ? '#8d86a8' : (plan.rooms[v - 1]?.floor ?? '#888888');
        ctx.fillRect(sx, sz, px + 0.5, px + 0.5);
        if (v === chosen) {
          ctx.fillStyle = 'rgb(255 255 255 / 0.28)';
          ctx.fillRect(sx, sz, px + 0.5, px + 0.5);
        }
      }
    }
  }
  const line = (x: number, z: number, upright: boolean, from = 0, to = 1) => {
    const [sx, sz] = at(x, z);
    ctx.moveTo(sx + (upright ? 0 : from * px), sz + (upright ? from * px : 0));
    ctx.lineTo(sx + (upright ? 0 : to * px), sz + (upright ? to * px : 0));
  };
  // Le quadrillage, et le milieu de la scène.
  for (const middle of [false, true]) {
    ctx.beginPath();
    ctx.strokeStyle = middle ? 'rgb(255 255 255 / 0.35)' : 'rgb(255 255 255 / 0.09)';
    ctx.lineWidth = 1;
    for (let i = x0; i <= x1; i++) if ((i === MAP_SIDE / 2) === middle) for (let z = z0; z < z1; z++) line(i, z, true);
    for (let i = z0; i <= z1; i++) if ((i === MAP_SIDE / 2) === middle) for (let x = x0; x < x1; x++) line(x, i, false);
    ctx.stroke();
  }
  if (!plan) return;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(2, px * 0.2);
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      for (const upright of [true, false]) if (isWall(plan.cells, { upright, x, z })) line(x, z, upright);
    }
  }
  ctx.stroke();
  for (const o of plan.openings) {
    ctx.beginPath();
    ctx.strokeStyle = OPENING_INK[o.opening];
    ctx.lineWidth = Math.max(3, px * (o.opening === 'gap' ? 0.24 : 0.32));
    if (o.opening === 'gap') ctx.setLineDash([px * 0.12, px * 0.12]);
    line(o.x, o.z, o.upright);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}
