/**
 * La bibliothèque du créateur : le corps de référence, ce qui le change (cibles), les vêtements, les os. Un seul
 * fichier (`data/corps.bin`), fabriqué par `tools/library.py` à partir des données libres de MakeHuman (CC0).
 */

/** Une cible : un déplacement des points du corps. `dense` : tous les points ; sinon, seulement ceux qui bougent. */
export interface Target {
  dense: boolean;
  /** Le plus grand déplacement, en unités du corps (10 cm) ; `dense` : ce que vaut 16383. */
  most: number;
  values: Int16Array | Int8Array;
  points: Uint16Array | null;
}

export type PieceKind = 'outfits' | 'shoes' | 'hats' | 'hair' | 'beards' | 'eyebrows' | 'eyelashes' | 'eyes' | 'teeth';

export interface Piece {
  kind: PieceKind;
  id: string;
  rough: number;
  triangles: number;
  /** Une tenue : les triangles d'avant sont le haut, ceux d'après le bas. */
  split: number;
  /** Où commencent, dans les triangles d'une tenue, ceux de son équipement (ceinturon, guêtres). */
  gear: number;
  /** Ce qui l'agrandit avec le corps : pour chaque axe, deux points de la peau et leur écart de référence.
   * Vide : son épaisseur ne change pas. */
  scale: [number, number, number][];
  vertices: Uint16Array;
  uvs: Float32Array;
  faces: Uint16Array;
  refs: Uint16Array;
  shares: Float32Array;
  offsets: Float32Array;
  joints: Uint8Array;
  weights: Uint8Array;
  /** Les triangles et les points de la peau qu'il cache (un bit chacun). */
  hides: Uint8Array | null;
  under: Uint8Array | null;
  /** Masques peau/vêtement propres au haut et au bas d'une tenue. */
  hidesTop: Uint8Array | null;
  hidesBottom: Uint8Array | null;
  underTop: Uint8Array | null;
  underBottom: Uint8Array | null;
  /** Les dents : 255, elle suit la mâchoire ; 0, elle ne bouge pas. */
  jaw: Uint8Array | null;
  /** Un tissu tendu : 255, ses reliefs sont arrondis une fois posé ; 0, il suit la peau. */
  taut: Uint8Array | null;
  /** De quel côté chaque point prend la lumière, quand ce n'est pas celui de sa surface (des mèches). */
  light: Int8Array | null;
}

export interface Bone {
  name: string;
  parent: number;
  /** Il est au milieu de ces points de la peau. */
  at: number[];
}

/** Un réglage fin : « Nez › Largeur, étroit – large ». */
export interface Slider {
  id: string;
  zone: string;
  label: string;
  less: string;
  more: string;
  /** Il va dans les deux sens (-1 à 1) ; sinon de 0 à 1. */
  both: boolean;
}

export interface Library {
  count: number;
  base: Float32Array;
  targets: Map<string, Target>;
  sliders: Slider[];
  units: string[];
  bones: Bone[];
  body: { vertices: Uint16Array; uvs: Float32Array; faces: Uint16Array; joints: Uint8Array; weights: Uint8Array; nails: number; mouth: number };
  pieces: Map<string, Piece>;
}

type Numbers = Float32Array | Uint16Array | Int16Array | Uint8Array | Int8Array;

/**
 * Comment un tableau est rangé (`tools/pack.py`) : tel quel (`u1`, `i1`, `u2`) ; axe par axe (`B`, `C`) ; en écarts
 * au nombre précédent, axe par axe (`U`, `I` : entiers ; `F` : nombres à virgule ; `S` : trois parts qui font un) ;
 * des triangles, en écarts au prochain point neuf (`T`).
 */
type Way = 'u1' | 'i1' | 'u2' | 'B' | 'C' | 'U' | 'I' | 'F' | 'S' | 'T';

interface Sheet {
  format: number;
  units: string[];
  sliders: { k: string; z: string; l: string; a: string; b: string; lo: boolean }[];
  targets: [string, number, number][];
  /** Où commencent, dans les triangles de la peau, ceux des ongles, puis ceux de l'intérieur de la bouche. */
  nails: number;
  mouth: number;
  count: number;
  bones: { n: string; p: number; v: number[] }[];
  pieces: { k: PieceKind; id: string; r: number; tri: number; split: number; gear?: number; sc: [number, number, number][] }[];
  /** Façon, début, longueur, nombres par point, échelle. */
  arrays: Record<string, [way: Way, at: number, length: number, stride: number, scale: number]>;
}

/** Ouvre la bibliothèque, telle qu'elle est rangée dans Forge (compressée). */
export async function openLibrary(packed: Uint8Array<ArrayBuffer>): Promise<Library> {
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'));
  return readLibrary(await new Response(stream).arrayBuffer());
}

export function readLibrary(raw: ArrayBuffer): Library {
  const size = new DataView(raw).getUint32(0, true);
  const sheet = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, size))) as Sheet;
  if (sheet.format !== 2) throw new Error('Cette bibliothèque de personnages est d’une autre version de Forge.');
  const start = 4 + size;
  const find = (name: string): Numbers | null => {
    const entry = sheet.arrays[name];
    if (!entry) return null;
    const [way, at, length, stride, scale] = entry;
    return unpack(raw, start + at, way, length, stride, scale);
  };
  const take = <T extends Numbers>(name: string): T => {
    const found = find(name);
    if (!found) throw new Error(`Bibliothèque de personnages incomplète : ${name}.`);
    return found as T;
  };
  const targets = new Map<string, Target>();
  for (const [name, dense, most] of sheet.targets) {
    targets.set(name, dense ? { dense: true, most, values: take<Int16Array>(`t:${name}`), points: null } : { dense: false, most, values: take<Int8Array>(`t:${name}`), points: take<Uint16Array>(`i:${name}`) });
  }
  const pieces = new Map<string, Piece>();
  for (const p of sheet.pieces) {
    const name = `${p.k}:${p.id}`;
    pieces.set(name, {
      kind: p.k,
      id: p.id,
      rough: p.r,
      triangles: p.tri,
      split: p.split,
      gear: p.gear ?? p.tri,
      scale: p.sc,
      vertices: take(`${name}.v`),
      uvs: take(`${name}.uv`),
      faces: take(`${name}.f`),
      refs: take(`${name}.r`),
      shares: take(`${name}.w`),
      offsets: take(`${name}.o`),
      joints: take(`${name}.j`),
      weights: take(`${name}.k`),
      hides: find(`${name}.h`) as Uint8Array | null,
      under: find(`${name}.u`) as Uint8Array | null,
      hidesTop: find(`${name}.ht`) as Uint8Array | null,
      hidesBottom: find(`${name}.hb`) as Uint8Array | null,
      underTop: find(`${name}.ut`) as Uint8Array | null,
      underBottom: find(`${name}.ub`) as Uint8Array | null,
      jaw: find(`${name}.low`) as Uint8Array | null,
      taut: find(`${name}.t`) as Uint8Array | null,
      light: find(`${name}.n`) as Int8Array | null,
    });
  }
  return {
    count: sheet.count,
    base: take('base'),
    targets,
    sliders: sheet.sliders.map((s) => ({ id: s.k, zone: s.z, label: s.l, less: s.a, more: s.b, both: s.lo })),
    units: sheet.units,
    bones: sheet.bones.map((b) => ({ name: b.n, parent: b.p, at: b.v })),
    body: { vertices: take('body.v'), uvs: take('body.uv'), faces: take('body.f'), joints: take('bj'), weights: take('bw'), nails: sheet.nails, mouth: sheet.mouth },
    pieces,
  };
}

/** Remet un tableau comme avant son rangement. */
function unpack(raw: ArrayBuffer, at: number, way: Way, length: number, stride: number, scale: number): Numbers {
  switch (way) {
    case 'u1': return new Uint8Array(raw, at, length);
    case 'i1': return new Int8Array(raw, at, length);
    case 'u2': return new Uint16Array(raw, at, length);
    case 'B': return byPoint(new Uint8Array(raw, at, length), new Uint8Array(length), stride);
    case 'C': return byPoint(new Int8Array(raw, at, length), new Int8Array(length), stride);
    case 'U': return follow(raw, at, new Uint16Array(length), stride);
    case 'I': return follow(raw, at, new Int16Array(length), stride);
    case 'T': return triangles(raw, at, length);
    case 'F': {
      // Des coordonnées d'image vont jusqu'à 65535 ; le reste a un signe.
      const whole = follow(raw, at, scale === 1 / 65535 ? new Uint16Array(length) : new Int16Array(length), stride);
      return Float32Array.from(whole, (v) => v * scale);
    }
    case 'S': {
      const count = length / 3;
      const two = follow(raw, at, new Int16Array(count * 2), 2);
      const out = new Float32Array(length);
      for (let i = 0; i < count; i++) {
        const [u, v] = [two[i * 2]! * scale, two[i * 2 + 1]! * scale];
        out.set([u, v, 1 - u - v], i * 3);
      }
      return out;
    }
  }
}

function byPoint<T extends Uint8Array | Int8Array>(from: T, out: T, stride: number): T {
  const count = from.length / stride;
  for (let k = 0, p = 0; k < stride; k++) for (let i = 0; i < count; i++) out[i * stride + k] = from[p++]!;
  return out;
}

/** Des écarts au nombre précédent, axe par axe : octets faibles, puis octets forts ; un pair monte, un impair descend. */
function follow<T extends Uint16Array | Int16Array>(raw: ArrayBuffer, at: number, out: T, stride: number): T {
  const bytes = new Uint8Array(raw, at, out.length * 2);
  const count = out.length / stride;
  for (let k = 0, p = 0; k < stride; k++) {
    let value = 0;
    for (let i = 0; i < count; i++, p++) {
      const z = bytes[p]! | (bytes[out.length + p]! << 8);
      value += (z >> 1) ^ -(z & 1);
      // Au-delà de 16 bits, le tableau retombe de lui-même sur la bonne valeur.
      out[i * stride + k] = value;
    }
  }
  return out;
}

function triangles(raw: ArrayBuffer, at: number, length: number): Uint16Array {
  const bytes = new Uint8Array(raw, at, length * 2);
  const out = new Uint16Array(length);
  for (let i = 0, next = 0; i < length; i++) {
    const point = next - (bytes[i]! | (bytes[length + i]! << 8));
    out[i] = point;
    if (point === next) next++;
  }
  return out;
}

export const bit = (bits: Uint8Array, i: number): boolean => (bits[i >> 3]! & (1 << (i & 7))) !== 0;
