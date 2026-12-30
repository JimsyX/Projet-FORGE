/**
 * Un personnage construit, rangé dans un fichier **.glb** ordinaire (glTF 2.0) : avec son squelette, son visage et
 * ses images. Le moteur de Forge le lit déjà, les autres logiciels 3D aussi.
 */
import type { Body, Part, PartKind } from './body.ts';
import type { Library } from './library.ts';
import type { Recipe } from './recipe.ts';
import { nailColor } from './skin.ts';

export interface Picture {
  /** Deux morceaux qui ont la même clé partagent l'image. */
  key: string;
  type: 'image/png' | 'image/jpeg';
  bytes: Uint8Array;
}

const NAMES: Record<PartKind, string> = { body: 'Peau', nails: 'Ongles', mouth: 'Bouche', top: 'Haut', bottom: 'Bas', gear: 'Équipement', shoes: 'Chaussures', hair: 'Cheveux', beards: 'Barbe', hats: 'Chapeau', eyebrows: 'Sourcils', eyelashes: 'Cils', eyes: 'Yeux', teeth: 'Dents' };

/** La force des reflets d'une surface, dans un fichier 3D. */
const SPECULAR = 'KHR_materials_specular';

/** Une couleur « #rrggbb », telle qu'elle est écrite dans un fichier 3D (lumière linéaire). */
const linear = (hex: string): number[] =>
  [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return round(v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  });
const round = (v: number) => Math.round(v * 1e6) / 1e6 || 0;
/** Plus sombre et plus chaude : à côté de la peau, des sourcils d'un gris exact paraissent bleus. */
const browColor = (hex: string) => `#${[0.8, 0.73, 0.64].map((k, i) => Math.round(parseInt(hex.slice(i * 2 + 1, i * 2 + 3), 16) * k).toString(16).padStart(2, '0')).join('')}`;

/** La couleur qui teinte l'image d'un morceau ; `null` : l'image a déjà la sienne. */
export function tintOf(part: Pick<Part, 'kind' | 'id'>, r: Recipe): string | null {
  switch (part.kind) {
    case 'hair':
    case 'beards': return r.hairColor;
    case 'top': return r.topColor;
    case 'bottom': return r.bottomColor;
    case 'eyebrows': return r.browColor || browColor(r.hairColor);
    case 'eyelashes': return r.lashColor || '#1b1210';
    case 'nails': return nailColor(r);
    case 'mouth': return r.lipColor || '#401616';
    default: return null;
  }
}

/** Écrit les tableaux les uns après les autres, alignés sur quatre octets. */
class Store {
  chunks: Uint8Array[] = [];
  length = 0;
  views: Record<string, number>[] = [];
  accessors: Record<string, unknown>[] = [];

  view(data: ArrayBufferView, target?: number): number {
    this.align();
    this.views.push({ buffer: 0, byteOffset: this.length, byteLength: data.byteLength, ...(target ? { target } : {}) });
    this.chunks.push(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    this.length += data.byteLength;
    return this.views.length - 1;
  }

  align(): void {
    const gap = (4 - (this.length % 4)) % 4;
    if (gap) this.chunks.push(new Uint8Array(gap));
    this.length += gap;
  }

  list(data: Float32Array | Uint16Array | Uint8Array, type: string, size: number, extra: Record<string, unknown> = {}, target: number | undefined = 34962): number {
    const componentType = data instanceof Float32Array ? 5126 : data instanceof Uint16Array ? 5123 : 5121;
    this.accessors.push({ bufferView: this.view(data, target), componentType, count: data.length / size, type, ...extra });
    return this.accessors.length - 1;
  }
}

function box(data: ArrayLike<number>): { min: number[]; max: number[] } {
  const [min, max] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (let i = 0; i < data.length; i++) {
    min[i % 3] = Math.min(min[i % 3]!, data[i]!);
    max[i % 3] = Math.max(max[i % 3]!, data[i]!);
  }
  return { min, max };
}

/**
 * Le fichier. `pictures` : la couleur et le relief de chaque morceau ; sans elles, un morceau n'a que sa forme (pour la
 * remplacer dans l'aperçu, qui les a déjà).
 */
export function writeGlb(library: Library, r: Recipe, body: Body, name: string, pictures?: (part: Part, use: 'color' | 'relief') => Picture | undefined): Uint8Array<ArrayBuffer> {
  const store = new Store();
  const materials: Record<string, unknown>[] = [];
  const meshes: { name: string }[] = [];
  const images: unknown[] = [];
  const used = new Map<string, number>();
  for (const part of body.parts) {
    const count = part.positions.length / 3;
    const inside = part.uvs.every((v) => v >= 0 && v <= 1);
    const attributes = {
      POSITION: store.list(part.positions, 'VEC3', 3, box(part.positions)),
      NORMAL: store.list(part.normals, 'VEC3', 3),
      TEXCOORD_0: inside ? store.list(Uint16Array.from(part.uvs, (v) => Math.round(v * 65535)), 'VEC2', 2, { normalized: true }) : store.list(part.uvs, 'VEC2', 2),
      JOINTS_0: store.list(part.joints, 'VEC4', 4),
      WEIGHTS_0: store.list(part.weights, 'VEC4', 4, { normalized: true }),
    };
    const primitive: Record<string, unknown> = { attributes, indices: store.list(part.indices, 'SCALAR', 1, {}, 34963), material: materials.length };
    if (part.face) {
      primitive.targets = part.face.map((move) => {
        const accessor: Record<string, unknown> = { componentType: 5126, count, type: 'VEC3', min: [0, 0, 0], max: [0, 0, 0] };
        if (move.points.length) {
          const values = Float32Array.from(move.moves);
          const reach = box(values);
          accessor.min = reach.min.map((v) => Math.min(v, 0));
          accessor.max = reach.max.map((v) => Math.max(v, 0));
          accessor.sparse = { count: move.points.length, indices: { bufferView: store.view(Uint16Array.from(move.points)), componentType: 5123 }, values: { bufferView: store.view(values) } };
        }
        store.accessors.push(accessor);
        return { POSITION: store.accessors.length - 1 };
      });
    }
    const textureOf = (picture: Picture | undefined): number | undefined => {
      if (!picture) return undefined;
      let index = used.get(picture.key);
      if (index === undefined) {
        index = images.push({ bufferView: store.view(picture.bytes), mimeType: picture.type }) - 1;
        used.set(picture.key, index);
      }
      return index;
    };
    const texture = textureOf(pictures?.(part, 'color'));
    // Son relief : les rides, les veines et le grain de la peau accrochent la lumière.
    const relief = textureOf(pictures?.(part, 'relief'));
    const tint = tintOf(part, r);
    const strands = part.kind === 'hair' || part.kind === 'beards' || part.kind === 'eyebrows' || part.kind === 'eyelashes';
    materials.push({
      name: NAMES[part.kind],
      pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: part.rough, ...(texture === undefined ? {} : { baseColorTexture: { index: texture } }), ...(tint ? { baseColorFactor: [...linear(tint), 1] } : {}) },
      ...(relief === undefined ? {} : { normalTexture: { index: relief } }),
      // Des poils renvoient peu de lumière blanche : sans cela, des cheveux noirs paraissent gris, et des sourcils blancs, bleus.
      ...(strands ? { extensions: { [SPECULAR]: { specularFactor: 0.3 } } } : {}),
      ...(strands || part.kind === 'top' || part.kind === 'bottom' ? { doubleSided: true } : {}),
      ...(strands || part.kind === 'eyes' ? { alphaMode: 'MASK', alphaCutoff: part.kind === 'eyelashes' ? 0.5 : 0.35 } : {}),
    });
    const units = part.face?.map((move) => move.name);
    meshes.push({ name: NAMES[part.kind], primitives: [primitive], ...(units ? { weights: units.map(() => 0), extras: { targetNames: units } } : {}) } as { name: string });
  }

  // ---- le squelette : chaque os à sa place, sans rotation
  const nodes: Record<string, unknown>[] = [];
  const places: number[][] = [];
  let root = 0;
  library.bones.forEach((bone, i) => {
    const head = body.heads[i]!;
    const from = bone.parent >= 0 ? body.heads[bone.parent]! : [0, 0, 0];
    const translation = head.map((v, k) => round(v - from[k]!));
    nodes.push({ name: bone.name, translation });
    places.push(translation.map((v, k) => v + (bone.parent >= 0 ? places[bone.parent]![k]! : 0)));
    if (bone.parent >= 0) ((nodes[bone.parent]!.children ??= []) as number[]).push(i);
    else root = i;
  });
  const back = new Float32Array(16 * places.length);
  places.forEach((at, i) => {
    for (const d of [0, 5, 10, 15]) back[i * 16 + d] = 1;
    for (let k = 0; k < 3; k++) back[i * 16 + 12 + k] = -at[k]!;
  });
  const skin = { joints: places.map((_, i) => i), inverseBindMatrices: store.list(back, 'MAT4', 16, {}, 0), skeleton: root };
  const scene = [root, ...meshes.map((mesh, i) => nodes.push({ name: mesh.name, mesh: i, skin: 0 }) - 1)];
  store.align();
  return pack(
    {
      asset: { version: '2.0', generator: 'Forge', copyright: 'CC0 1.0 (MakeHuman)' },
      scene: 0,
      scenes: [{ name, nodes: scene }],
      nodes, meshes, materials,
      ...(materials.some((m) => 'extensions' in m) ? { extensionsUsed: [SPECULAR] } : {}),
      ...(images.length ? { textures: images.map((_, source) => ({ source })), images } : {}),
      accessors: store.accessors,
      bufferViews: store.views,
      skins: [skin],
      buffers: [{ byteLength: store.length }],
    },
    store,
  );
}

function pack(sheet: object, store: Store): Uint8Array<ArrayBuffer> {
  const json = new TextEncoder().encode(JSON.stringify(sheet));
  const padded = Math.ceil(json.length / 4) * 4;
  const out = new Uint8Array(12 + 8 + padded + 8 + store.length);
  const view = new DataView(out.buffer);
  const words = [0x46546c67, 2, out.length, padded, 0x4e4f534a];
  words.forEach((w, i) => view.setUint32(i * 4, w, true));
  out.fill(32, 20, 20 + padded);
  out.set(json, 20);
  view.setUint32(20 + padded, store.length, true);
  view.setUint32(24 + padded, 0x004e4942, true);
  let at = 28 + padded;
  for (const chunk of store.chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
