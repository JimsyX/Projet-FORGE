/**
 * Ce qui se pose l'un sur l'autre, sur le corps réel : l'équipement sur la veste, les cheveux sur le vêtement ou sous un
 * casque (14q-3c-3, ADR-165). Calculé à chaque changement de forme : tout doit rester rapide au téléphone.
 */
import type { Library, Piece } from './library.ts';

/** Une surface lisse, même là où l'image est coupée. `triangles` : des numéros de points. */
export function normalsOf(points: Float32Array, triangles: ArrayLike<number>): Float32Array {
  const out = new Float32Array(points.length);
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = [triangles[i]! * 3, triangles[i + 1]! * 3, triangles[i + 2]! * 3];
    const ux = points[b]! - points[a]!, uy = points[b + 1]! - points[a + 1]!, uz = points[b + 2]! - points[a + 2]!;
    const vx = points[c]! - points[a]!, vy = points[c + 1]! - points[a + 1]!, vz = points[c + 2]! - points[a + 2]!;
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const o of [a, b, c]) {
      out[o]! += x;
      out[o + 1]! += y;
      out[o + 2]! += z;
    }
  }
  for (let i = 0; i < out.length; i += 3) {
    const k = 1 / (Math.hypot(out[i]!, out[i + 1]!, out[i + 2]!) || 1);
    out[i]! *= k;
    out[i + 1]! *= k;
    out[i + 2]! *= k;
  }
  return out;
}

/** Les os d'un bras ou d'une jambe : une manche ne porte pas l'équipement, une guêtre n'est pas posée sur la veste. */
const ARM = /^(upperarm|lowerarm|wrist|metacarpal|finger)/;
const LEG = /^(lowerleg|foot)/;

/** Jusqu'où la veste peut dépasser, et l'écart laissé au-dessus d'elle (décimètres). */
const [MOST, MARGIN] = [0.7, 0.05];
/** Le milieu du corps, vu de dessus. */
const AXIS = 0.12;
/** Où un triangle est vérifié : son milieu, ses bords, ses coins. */
const SPOTS = [[1 / 3, 1 / 3], [0.5, 0], [0, 0.5], [0.5, 0.5], [0, 0], [1, 0], [0, 1]] as const;

/** Ce qui ne dépend pas du corps : quels points forment la veste, les sangles et les objets durs. Trois points par triangle. */
interface Layout {
  jacket: Uint16Array;
  legs: Uint16Array;
  /** Bretelles et ceinturon : une toile qui se déforme. */
  bands: { points: Uint16Array; triangles: Uint16Array }[];
  /** Cartouchières, gourde, boucle : déplacées d'un bloc. */
  blocks: Uint16Array[];
  /** Tout l'équipement posé sur la veste. */
  all: Uint16Array;
}
const layouts = new WeakMap<Piece, Layout>();

function layoutOf(library: Library, { faces, vertices, joints, weights, refs, shares, split, gear }: Piece): Layout {
  const held = (names: RegExp) => {
    const yes = library.bones.map((b) => names.test(b.name));
    return (v: number) => [0, 1, 2, 3].reduce((sum, k) => sum + (yes[joints[v * 4 + k]!] ? weights[v * 4 + k]! : 0), 0) > 150;
  };
  const [arm, leg] = [held(ARM), held(LEG)];
  const triangles = (from: number, to: number) => Array.from({ length: to - from }, (_, t) => [0, 1, 2].map((k) => vertices[faces[(from + t) * 3 + k]!]!));
  const worn = triangles(gear, faces.length / 3).filter((t) => !t.some(leg));
  // Ce qui est attaché exactement au même endroit de la peau est un objet dur.
  const place = (v: number) => [0, 1, 2].map((k) => `${refs[v * 3 + k]} ${shares[v * 3 + k]}`).join();
  const places = new Map<string, Set<number>>();
  for (const v of new Set(worn.flat())) places.set(place(v), (places.get(place(v)) ?? new Set()).add(v));
  const hard = [...places.values()].filter((set) => set.size > 5);
  const stiff = new Set(hard.flatMap((set) => [...set]));
  let soft = worn.filter((t) => !t.some((v) => stiff.has(v)));
  const bands: Layout['bands'] = [];
  while (soft.length) {
    const points = new Set(soft[0]);
    for (let size = 0; size < points.size; ) {
      size = points.size;
      for (const t of soft) if (t.some((v) => points.has(v))) t.forEach((v) => points.add(v));
    }
    bands.push({ points: Uint16Array.from(points), triangles: Uint16Array.from(soft.filter((t) => points.has(t[0]!)).flat()) });
    soft = soft.filter((t) => !points.has(t[0]!));
  }
  return {
    jacket: Uint16Array.from(triangles(0, split).filter((t) => !t.every(arm)).flat()),
    legs: Uint16Array.from(new Set(triangles(split, gear).flat())),
    bands,
    blocks: hard.map((set) => Uint16Array.from(set)),
    all: Uint16Array.from(worn.flat()),
  };
}

/** Des triangles prêts à être traversés : un coin, deux côtés, puis la boule qui les contient, qui écarte presque tous les essais. */
const SIZE = 13;
function surfaceOf(at: Float32Array, triangles: ArrayLike<number>): Float32Array {
  const out = new Float32Array((triangles.length / 3) * SIZE);
  for (let t = 0, o = 0; t < triangles.length; t += 3, o += SIZE) {
    const [a, b, c] = [triangles[t]! * 3, triangles[t + 1]! * 3, triangles[t + 2]! * 3];
    let [p, q, r] = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const [i, j, l] = [at[a + k]!, at[b + k]!, at[c + k]!];
      const middle = (i + j + l) / 3;
      out[o + k] = i;
      out[o + 3 + k] = j - i;
      out[o + 6 + k] = l - i;
      out[o + 9 + k] = middle;
      p += (i - middle) ** 2;
      q += (j - middle) ** 2;
      r += (l - middle) ** 2;
    }
    out[o + 12] = Math.sqrt(Math.max(p, q, r));
  }
  return out;
}

/** Jusqu'où cette surface dépasse de ce point, dans cette direction (0 : elle n'est pas devant lui). */
function above(s: Float32Array, end: number, x: number, y: number, z: number, dx: number, dy: number, dz: number): number {
  let most = 0;
  for (let o = 0; o < end; o += SIZE) {
    const mx = s[o + 9]! - x, my = s[o + 10]! - y, mz = s[o + 11]! - z;
    const reach = s[o + 12]! + MOST;
    if (mx * mx + my * my + mz * mz > reach * reach) continue;
    const ex = s[o + 3]!, ey = s[o + 4]!, ez = s[o + 5]!, fx = s[o + 6]!, fy = s[o + 7]!, fz = s[o + 8]!;
    const hx = dy * fz - dz * fy, hy = dz * fx - dx * fz, hz = dx * fy - dy * fx;
    const det = ex * hx + ey * hy + ez * hz;
    if (Math.abs(det) < 1e-9) continue;
    const sx = x - s[o]!, sy = y - s[o + 1]!, sz = z - s[o + 2]!;
    const u = (sx * hx + sy * hy + sz * hz) / det;
    if (u < 0 || u > 1) continue;
    const qx = sy * ez - sz * ey, qy = sz * ex - sx * ez, qz = sx * ey - sy * ex;
    const v = (dx * qx + dy * qy + dz * qz) / det;
    if (v < 0 || u + v > 1) continue;
    const far = (fx * qx + fy * qy + fz * qz) / det;
    if (far > most && far < MOST) most = far;
  }
  return most;
}

/**
 * Pose l'équipement d'une tenue (bretelles, ceinturon, puis ce qui y est accroché) sur la veste de ce corps-ci : une
 * poche, un dos musclé ou un ventre rond la gonflent, et elle l'avalerait. Le pantalon, lui, reste dessous.
 */
export function layGear(library: Library, outfit: Piece, at: Float32Array): void {
  if (outfit.gear * 3 >= outfit.faces.length) return;
  let layout = layouts.get(outfit);
  if (!layout) layouts.set(outfit, (layout = layoutOf(library, outfit)));
  const { jacket, legs, bands, blocks, all } = layout;
  const under = surfaceOf(at, jacket);
  let hem = Infinity;
  for (const v of jacket) hem = Math.min(hem, at[v * 3 + 1]!);

  for (const v of legs) {
    const [x, y, z] = [at[v * 3]!, at[v * 3 + 1]!, at[v * 3 + 2]! - AXIS];
    if (y < hem) continue;
    const r = Math.hypot(x, z) || 1;
    const out = above(under, under.length, x, y, z + AXIS, -x / r, 0, -z / r);
    if (!out) continue;
    at[v * 3]! -= (x / r) * (out + MARGIN);
    at[v * 3 + 2]! -= (z / r) * (out + MARGIN);
  }

  const near = new Float32Array(under.length);
  const one = new Float32Array(SIZE);
  /** De combien la veste dépasse de ce triangle : vue de lui, puis de ses propres pointes. `way` : une direction par coin. */
  const lift = (s: Float32Array, way: Float32Array): number => {
    one.set(s);
    const [cx, cy, cz, room] = [one[9]!, one[10]!, one[11]!, one[12]! + MOST];
    // Seulement la veste d'à côté.
    let end = 0;
    for (let o = 0; o < under.length; o += SIZE) {
      const x = under[o + 9]! - cx, y = under[o + 10]! - cy, z = under[o + 11]! - cz, reach = under[o + 12]! + room;
      if (x * x + y * y + z * z > reach * reach) continue;
      for (let k = 0; k < SIZE; k++) near[end + k] = under[o + k]!;
      end += SIZE;
    }
    let most = 0;
    const toward = (u: number, v: number, k: number) => way[k]! * (1 - u - v) + way[3 + k]! * u + way[6 + k]! * v;
    for (const [u, v] of SPOTS) {
      const [x, y, z] = [one[0]! + one[3]! * u + one[6]! * v, one[1]! + one[4]! * u + one[7]! * v, one[2]! + one[5]! * u + one[8]! * v];
      most = Math.max(most, above(near, end, x, y, z, toward(u, v, 0), toward(u, v, 1), toward(u, v, 2)));
    }
    const [dx, dy, dz] = [-toward(1 / 3, 1 / 3, 0), -toward(1 / 3, 1 / 3, 1), -toward(1 / 3, 1 / 3, 2)];
    // Chaque triangle voisin apporte ses trois pointes.
    for (let o = 0; o < end; o += SIZE) {
      for (let p = 0; p < 9; p += 3) most = Math.max(most, above(one, SIZE, near[o]! + (p && near[o + p]!), near[o + 1]! + (p && near[o + p + 1]!), near[o + 2]! + (p && near[o + p + 2]!), dx, dy, dz));
    }
    return most && most + MARGIN;
  };

  const way = new Float32Array(9);
  for (const { points, triangles } of bands) {
    const normals = normalsOf(at, triangles);
    const own = surfaceOf(at, triangles);
    let [low, high] = [Infinity, -Infinity];
    for (const v of points) [low, high] = [Math.min(low, at[v * 3 + 1]!), Math.max(high, at[v * 3 + 1]!)];
    if (high - low < 1.2) {
      // Le ceinturon, le seul à tenir en si peu de hauteur, s'écarte tout autour.
      const turns = 32;
      const angle = (v: number) => Math.atan2(at[v * 3]!, at[v * 3 + 2]! - AXIS);
      const turn = (v: number) => ((Math.round((angle(v) / (2 * Math.PI)) * turns) % turns) + turns) % turns;
      const wide = new Float32Array(turns);
      for (let t = 0; t < triangles.length; t += 3) {
        const o = (t / 3) * SIZE;
        const [x, z] = [own[o + 9]!, own[o + 11]! - AXIS];
        const r = Math.hypot(x, z) || 1;
        const corners = triangles.subarray(t, t + 3);
        // Ses bords repliés ne comptent pas.
        if (corners.reduce((sum, v) => sum + normals[v * 3]! * x + normals[v * 3 + 2]! * z, 0) < 1.8 * r) continue;
        for (let k = 0; k < 9; k += 3) [way[k], way[k + 1], way[k + 2]] = [x / r, 0, z / r];
        const up = lift(own.subarray(o, o + SIZE), way);
        for (const v of corners) wide[turn(v)] = Math.max(wide[turn(v)]!, up);
      }
      // Une sangle tendue ne fait pas de creux.
      for (let step = 0; step < 6; step++) for (let k = 0; k < turns; k++) wide[k] = Math.max(wide[k]!, (wide[(k + 1) % turns]! + wide[(k + turns - 1) % turns]!) / 2);
      for (const v of points) {
        const [a, up] = [angle(v), wide[turn(v)]!];
        at[v * 3]! += Math.sin(a) * up;
        at[v * 3 + 2]! += Math.cos(a) * up;
      }
      continue;
    }
    // Une bretelle : chaque point suit sa propre surface, sans marche entre deux points.
    const need = new Map<number, number>();
    for (let t = 0; t < triangles.length; t += 3) {
      for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) way[c * 3 + k] = normals[triangles[t + c]! * 3 + k]!;
      const up = lift(own.subarray((t / 3) * SIZE, (t / 3 + 1) * SIZE), way);
      for (const v of triangles.subarray(t, t + 3)) need.set(v, Math.max(need.get(v) ?? 0, up));
    }
    const eased = new Map(need);
    for (let t = 0; t < triangles.length; t += 3) {
      const corners = triangles.subarray(t, t + 3);
      const most = corners.reduce((sum, v) => Math.max(sum, need.get(v)!), 0) / 2;
      for (const v of corners) eased.set(v, Math.max(eased.get(v)!, most));
    }
    for (const [v, up] of eased) for (let k = 0; k < 3; k++) at[v * 3 + k]! += normals[v * 3 + k]! * up;
  }

  // Les objets durs, par-dessus la veste et le ceinturon.
  const below = [under, ...bands.map((b) => surfaceOf(at, b.triangles))];
  const normals = normalsOf(at, all);
  for (const block of blocks) {
    let [x, z] = [0, -AXIS];
    for (const v of block) [x, z] = [x + at[v * 3]! / block.length, z + at[v * 3 + 2]! / block.length];
    const r = Math.hypot(x, z) || 1;
    const [dx, dz] = [x / r, z / r];
    let most = 0;
    for (const v of block) {
      // Seulement sa face de devant.
      if (normals[v * 3]! * dx + normals[v * 3 + 2]! * dz < 0.4) continue;
      for (const s of below) most = Math.max(most, above(s, s.length, at[v * 3]!, at[v * 3 + 1]!, at[v * 3 + 2]!, dx, 0, dz));
    }
    if (!most) continue;
    for (const v of block) {
      at[v * 3]! += dx * (most + MARGIN);
      at[v * 3 + 2]! += dz * (most + MARGIN);
    }
  }
}

/** Les cheveux longs et les barbes tombent sur le vêtement, même épais : aucune mèche ne reste prise dedans. */
export function drapeHair(hair: Piece, at: Float32Array, outfit: Piece, cloth: Float32Array): void {
  let [low, top] = [Infinity, -Infinity];
  for (const v of hair.vertices) low = Math.min(low, at[v * 3 + 1]!);
  for (const v of outfit.vertices) top = Math.max(top, cloth[v * 3 + 1]!);
  if (low > top) return;
  // Le tissu vu de face, en petites cases : son point le plus en avant et le plus en arrière dans chacune.
  const [cell, wide] = [0.2, 24];
  const tall = Math.ceil((top - low) / cell) + 1;
  const [front, back] = [new Float32Array(wide * tall).fill(-Infinity), new Float32Array(wide * tall).fill(Infinity)];
  const column = (x: number) => Math.floor(x / cell) + wide / 2;
  const row = (y: number) => Math.floor((top - y) / cell);
  const { faces, vertices } = outfit;
  for (let t = 0; t < faces.length; t += 3) {
    const [a, b, c] = [vertices[faces[t]!]! * 3, vertices[faces[t + 1]!]! * 3, vertices[faces[t + 2]!]! * 3];
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = [cloth[a]!, cloth[a + 1]!, cloth[a + 2]!, cloth[b]!, cloth[b + 1]!, cloth[b + 2]!, cloth[c]!, cloth[c + 1]!, cloth[c + 2]!];
    if (Math.max(ay, by, cy) < low - cell || Math.min(Math.abs(ax), Math.abs(bx), Math.abs(cx)) > (wide / 2) * cell) continue;
    const size = Math.max(Math.abs(ax - bx), Math.abs(bx - cx), Math.abs(cx - ax), Math.abs(ay - by), Math.abs(by - cy), Math.abs(cy - ay));
    const steps = Math.min(12, Math.ceil(size / cell));
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= steps - i; j++) {
        const [u, v] = [i / (steps || 1), j / (steps || 1)];
        const w = 1 - u - v;
        const [p, q, z] = [column(ax * w + bx * u + cx * v), row(ay * w + by * u + cy * v), az * w + bz * u + cz * v];
        if (p < 0 || p >= wide || q < 0 || q >= tall) continue;
        const k = q * wide + p;
        if (z > front[k]!) front[k] = z;
        if (z < back[k]!) back[k] = z;
      }
    }
  }
  // Une case déborde sur ses voisines : une mèche n'a que quelques points, le tissu ne doit pas passer entre eux.
  const spread = (from: Float32Array, p: number, q: number, best: (a: number, b: number) => number) => {
    let out = from[q * wide + p]!;
    for (let j = Math.max(0, q - 1); j <= Math.min(tall - 1, q + 1); j++) for (let i = Math.max(0, p - 1); i <= Math.min(wide - 1, p + 1); i++) out = best(out, from[j * wide + i]!);
    return out;
  };
  // De plus en plus serrées près du tissu, mais toujours dans le même ordre.
  const [near, free] = [0.05, 0.2];
  const settle = (d: number) => (d > free ? d : near + (free - near) * Math.exp((d - free) / (free - near)));
  for (const v of new Set(hair.vertices)) {
    const o = v * 3;
    const [p, q] = [column(at[o]!), row(at[o + 1]!)];
    if (p < 0 || p >= wide || q < 0 || q >= tall) continue;
    const [f, b] = [spread(front, p, q, Math.max), spread(back, p, q, Math.min)];
    if (f < b) continue;
    if (hair.kind === 'beards' || at[o + 2]! > f - 0.15) at[o + 2] = f + settle(at[o + 2]! - f);
    else at[o + 2] = b - settle(b - at[o + 2]!);
  }
}

/**
 * Les cheveux rentrent sous un casque. Son bord descend sur la nuque : on suit son tour, et une mèche qui passe dessous
 * est repliée à l'intérieur plutôt que coupée, sinon la peau se voit entre les deux. Rend les triangles à garder.
 */
export function tuckHair(hair: Piece, at: Float32Array, helmet: Piece, shell: Float32Array): Uint16Array {
  let [x, z] = [0, 0];
  for (const v of helmet.vertices) {
    x += shell[v * 3]! / helmet.vertices.length;
    z += shell[v * 3 + 2]! / helmet.vertices.length;
  }
  const turns = 24;
  const angle = (px: number, pz: number) => ((Math.atan2(px - x, pz - z) / (2 * Math.PI) + 1) % 1) * turns;
  const [height, radius] = [new Float32Array(turns).fill(Infinity), new Float32Array(turns)];
  for (const v of helmet.vertices) {
    const [px, py, pz] = [shell[v * 3]!, shell[v * 3 + 1]!, shell[v * 3 + 2]!];
    const k = Math.round(angle(px, pz)) % turns;
    if (py < height[k]!) [height[k], radius[k]] = [py, Math.hypot(px - x, pz - z)];
  }
  const around = (from: Float32Array, where: number) => {
    const [k, part] = [Math.floor(where) % turns, where % 1];
    return from[k]! * (1 - part) + from[(k + 1) % turns]! * part;
  };
  const above = new Set<number>();
  for (const v of new Set(hair.vertices)) {
    const o = v * 3;
    const [dx, dz] = [at[o]! - x, at[o + 2]! - z];
    const where = angle(at[o]!, at[o + 2]!);
    const over = at[o + 1]! - around(height, where);
    if (!(over > -0.4)) continue;
    if (over > 0) above.add(v);
    // Le crâne s'élargit vers le bas : une mèche repliée s'écarte d'autant, sinon elle rentrerait dans la peau.
    const folded = Math.max(0, over - 0.12);
    at[o + 1]! -= folded;
    const inside = around(radius, where) * (0.9 + Math.max(0, -over) * 0.6);
    const out = Math.hypot(dx, dz) || 1;
    const pull = Math.min(out + folded * 0.45, Math.max(inside, 0)) / out;
    at[o] = x + dx * pull;
    at[o + 2] = z + dz * pull;
  }
  // Une touffe est petite : au-dessus du bord, elle ne sert à rien.
  return keep(hair.faces, (t) => [0, 1, 2].filter((k) => above.has(hair.vertices[hair.faces[t + k]!]!)).length < (hair.light ? 1 : 3));
}

/** Les triangles voulus. `first` : la place de leur premier coin. */
export function keep(faces: Uint16Array, wanted: (first: number) => boolean): Uint16Array {
  const out: number[] = [];
  for (let t = 0; t < faces.length; t += 3) if (wanted(t)) out.push(faces[t]!, faces[t + 1]!, faces[t + 2]!);
  return Uint16Array.from(out);
}
