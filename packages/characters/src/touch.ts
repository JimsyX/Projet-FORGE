/**
 * Quelle partie du visage touche-t-on ? Pour la modeler en tirant dessus. Chaque réglage fin déplace une région du
 * visage : la partie touchée est celle dont les réglages y agissent le plus.
 */
import type { Body } from './body.ts';
import type { Library } from './library.ts';

/** Une demi-droite, dans l'unité et les axes du personnage (mètres, pieds à zéro, face à +Z). */
export interface Ray {
  from: readonly [number, number, number];
  toward: readonly [number, number, number];
}

/** Ces réglages changent tout le corps ou toute la tête : on ne peut pas les désigner du doigt. */
const WIDE = new Set(['visage', 'buste', 'hanches', 'jambes']);
/** De même pour celui qui déplace plus de points que cela (la longueur du cou soulève toute la tête). */
const MANY = 1000;
/** En dessous de cette part du plus grand déplacement, on ne touche aucune partie précise. */
const LEAST_SHARE = 0.15;

const regions = new WeakMap<Library, { names: string[]; of: Uint8Array }>();

/** Pour chaque point du corps, la partie dont il fait partie (0 : aucune). */
function regionsOf(library: Library): { names: string[]; of: Uint8Array } {
  const known = regions.get(library);
  if (known) return known;
  const names = [''];
  const of = new Uint8Array(library.count);
  const best = new Float32Array(library.count).fill(LEAST_SHARE);
  for (const slider of library.sliders) {
    if (WIDE.has(slider.zone)) continue;
    let zone = names.indexOf(slider.zone);
    if (zone < 0) zone = names.push(slider.zone) - 1;
    for (const target of [library.targets.get(`+${slider.id}`), library.targets.get(`-${slider.id}`)]) {
      if (!target?.points || target.points.length > MANY) continue;
      target.points.forEach((point, q) => {
        const share = Math.hypot(target.values[q * 3]!, target.values[q * 3 + 1]!, target.values[q * 3 + 2]!) / 127;
        if (share > best[point]!) {
          best[point] = share;
          of[point] = zone;
        }
      });
    }
  }
  const found = { names, of };
  regions.set(library, found);
  return found;
}

/** La partie du visage que cette demi-droite touche en premier (« nez », « joues »…) ; `null` : aucune. */
export function faceTouch(library: Library, body: Body, { from, toward }: Ray): string | null {
  const { names, of } = regionsOf(library);
  let near = Infinity;
  let zone = 0;
  for (const part of body.parts) {
    if (part.kind !== 'body' && part.kind !== 'eyes') continue;
    const { positions: p, indices } = part;
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [indices[t]! * 3, indices[t + 1]! * 3, indices[t + 2]! * 3];
      // Möller et Trumbore : le point du triangle que la demi-droite traverse.
      const [e1, e2] = [[p[b]! - p[a]!, p[b + 1]! - p[a + 1]!, p[b + 2]! - p[a + 2]!], [p[c]! - p[a]!, p[c + 1]! - p[a + 1]!, p[c + 2]! - p[a + 2]!]] as const;
      const h = cross(toward, e2);
      const det = dot(e1, h);
      if (Math.abs(det) < 1e-12) continue;
      const s = [from[0] - p[a]!, from[1] - p[a + 1]!, from[2] - p[a + 2]!] as const;
      const u = dot(s, h) / det;
      if (u < 0 || u > 1) continue;
      const q = cross(s, e1);
      const v = dot(toward, q) / det;
      if (v < 0 || u + v > 1) continue;
      const far = dot(e2, q) / det;
      if (far <= 0 || far >= near) continue;
      near = far;
      // Le coin le plus proche du point touché.
      const corner = 1 - u - v >= Math.max(u, v) ? a : u >= v ? b : c;
      zone = part.kind === 'eyes' ? names.indexOf('yeux') : of[part.origins[corner / 3]!]!;
    }
  }
  return zone > 0 ? names[zone]! : null;
}

type V3 = readonly [number, number, number] | readonly number[];
const cross = (a: V3, b: V3) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!] as const;
const dot = (a: V3, b: V3) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
