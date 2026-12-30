/**
 * La bibliothèque du créateur : le corps de référence, ce qui le change (cibles), les vêtements, les os. Un seul
 * fichier (`data/corps.bin`), fabriqué par `tools/library.py` à partir des données libres de MakeHuman (CC0).
 */

/** Une cible : un déplacement des points du corps. `dense` : tous les points ; sinon, seulement ceux qui bougent. */
export interface Target {
  dense: boolean;
  /** Le plus grand déplacement, en unités du corps (10 cm). */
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

const KINDS = { f4: Float32Array, u2: Uint16Array, u1: Uint8Array, i1: Int8Array } as const;
type Numbers = Float32Array | Uint16Array | Uint8Array | Int8Array;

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
  arrays: Record<string, [keyof typeof KINDS, number, number]>;
}

/** Ouvre la bibliothèque, telle qu'elle est rangée dans Forge (compressée). */
export async function openLibrary(packed: Uint8Array<ArrayBuffer>): Promise<Library> {
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'));
  return readLibrary(await new Response(stream).arrayBuffer());
}

export function readLibrary(raw: ArrayBuffer): Library {
  const size = new DataView(raw).getUint32(0, true);
  const sheet = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, size))) as Sheet;
  if (sheet.format !== 1) throw new Error('Cette bibliothèque de personnages est d’une autre version de Forge.');
  const start = 4 + size;
  const find = (name: string): Numbers | null => {
    const entry = sheet.arrays[name];
    if (!entry) return null;
    const [type, at, length] = entry;
    return new KINDS[type](raw, start + at, length);
  };
  const take = <T extends Numbers>(name: string): T => {
    const found = find(name);
    if (!found) throw new Error(`Bibliothèque de personnages incomplète : ${name}.`);
    return found as T;
  };
  const targets = new Map<string, Target>();
  for (const [name, dense, most] of sheet.targets) {
    targets.set(name, dense ? { dense: true, most, values: unpack(take<Uint8Array>(`t:${name}`)), points: null } : { dense: false, most, values: take<Int8Array>(`t:${name}`), points: take<Uint16Array>(`i:${name}`) });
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

/** Des écarts d'un nombre au suivant (octets faibles, puis octets forts) redeviennent des nombres. */
function unpack(bytes: Uint8Array): Int16Array {
  const n = bytes.length / 2;
  const out = new Int16Array(n);
  let value = 0;
  for (let i = 0; i < n; i++) {
    value = ((value + (bytes[i]! | (bytes[n + i]! << 8))) << 16) >> 16;
    out[i] = value;
  }
  return out;
}

export const bit = (bits: Uint8Array, i: number): boolean => (bits[i >> 3]! & (1 << (i & 7))) !== 0;
