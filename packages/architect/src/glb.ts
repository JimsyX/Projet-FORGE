/**
 * Écrire un objet construit en fichier **.glb** (glTF 2.0 binaire), lisible par le moteur de
 * Forge et par les autres logiciels 3D (Blender…).
 *
 * - Chaque forme de base (boîte, cylindre…) est écrite une seule fois, à la taille d'un mètre ;
 *   chaque pièce est un nœud qui la place, la tourne et l'étire (mètres).
 * - Une matière par couleur, en PBR métal/rugosité ; le verre est transparent, l'ampoule éclaire.
 * - Le plan de l'objet est rangé dans le fichier (`asset.extras.forgePlan`) : on peut le rouvrir
 *   dans Forge et continuer à le corriger.
 * - Le même objet donne toujours exactement le même fichier.
 */

import type { Model, Vec3 } from './build.ts';
import type { ShapeId } from './library.ts';
import { hexToLinear } from './materials.ts';

interface UnitMesh {
  positions: number[];
  normals: number[];
  indices: number[];
}

/** Arrondi stable : les petites différences de calcul entre appareils disparaissent. */
const fix = (v: number, digits = 6) => {
  const k = 10 ** digits;
  const r = Math.round(v * k) / k;
  return Object.is(r, -0) ? 0 : r;
};

class MeshBuilder implements UnitMesh {
  positions: number[] = [];
  normals: number[] = [];
  indices: number[] = [];

  vertex(p: Vec3, n: Vec3): number {
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    this.positions.push(fix(p[0]), fix(p[1]), fix(p[2]));
    this.normals.push(fix(n[0] / len), fix(n[1] / len), fix(n[2] / len));
    return this.positions.length / 3 - 1;
  }

  /** Un triangle tourné vers l'extérieur (sens inverse des aiguilles d'une montre vu de dehors). */
  triangle(a: number, b: number, c: number): void {
    const p = (i: number): Vec3 => [this.positions[i * 3]!, this.positions[i * 3 + 1]!, this.positions[i * 3 + 2]!];
    const n = (i: number): Vec3 => [this.normals[i * 3]!, this.normals[i * 3 + 1]!, this.normals[i * 3 + 2]!];
    const [pa, pb, pc] = [p(a), p(b), p(c)];
    const u = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
    const v = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    const cross = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    const area = Math.hypot(cross[0]!, cross[1]!, cross[2]!);
    if (area < 1e-9) return;
    const out = [0, 1, 2].map((k) => n(a)[k]! + n(b)[k]! + n(c)[k]!);
    const facing = cross[0]! * out[0]! + cross[1]! * out[1]! + cross[2]! * out[2]!;
    if (facing >= 0) this.indices.push(a, b, c);
    else this.indices.push(a, c, b);
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.triangle(a, b, c);
    this.triangle(a, c, d);
  }
}

const SEGMENTS = 24;
const SPHERE_SEGMENTS = 16;
const SPHERE_RINGS = 12;

function box(): UnitMesh {
  const m = new MeshBuilder();
  for (let axis = 0; axis < 3; axis++) {
    for (const side of [-1, 1]) {
      const n: Vec3 = [0, 0, 0];
      n[axis] = side;
      const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
      const corner = (a: number, b: number) => {
        const p: Vec3 = [0, 0, 0];
        p[axis] = side * 0.5;
        p[u] = a * 0.5;
        p[v] = b * 0.5;
        return m.vertex(p, n);
      };
      m.quad(corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1));
    }
  }
  return m;
}

const ring = (k: number, count: number) => {
  const t = (2 * Math.PI * k) / count;
  return [Math.cos(t), Math.sin(t)] as const;
};

function cap(m: MeshBuilder, y: number, count: number): void {
  const n: Vec3 = [0, Math.sign(y), 0];
  const center = m.vertex([0, y, 0], n);
  const points = Array.from({ length: count }, (_, k) => {
    const [c, s] = ring(k, count);
    return m.vertex([c * 0.5, y, s * 0.5], n);
  });
  for (let k = 0; k < count; k++) m.triangle(center, points[k]!, points[(k + 1) % count]!);
}

function cylinder(): UnitMesh {
  const m = new MeshBuilder();
  const bottom: number[] = [];
  const top: number[] = [];
  for (let k = 0; k <= SEGMENTS; k++) {
    const [c, s] = ring(k % SEGMENTS, SEGMENTS);
    bottom.push(m.vertex([c * 0.5, -0.5, s * 0.5], [c, 0, s]));
    top.push(m.vertex([c * 0.5, 0.5, s * 0.5], [c, 0, s]));
  }
  for (let k = 0; k < SEGMENTS; k++) m.quad(bottom[k]!, bottom[k + 1]!, top[k + 1]!, top[k]!);
  cap(m, 0.5, SEGMENTS);
  cap(m, -0.5, SEGMENTS);
  return m;
}

function cone(): UnitMesh {
  const m = new MeshBuilder();
  // Rayon 0,5 et hauteur 1 : la normale du flanc penche de (cos, 0,5, sin).
  for (let k = 0; k < SEGMENTS; k++) {
    const [c0, s0] = ring(k, SEGMENTS);
    const [c1, s1] = ring(k + 1, SEGMENTS);
    const [cm, sm] = ring(k + 0.5, SEGMENTS);
    const a = m.vertex([c0 * 0.5, -0.5, s0 * 0.5], [c0, 0.5, s0]);
    const b = m.vertex([c1 * 0.5, -0.5, s1 * 0.5], [c1, 0.5, s1]);
    const apex = m.vertex([0, 0.5, 0], [cm, 0.5, sm]);
    m.triangle(a, b, apex);
  }
  cap(m, -0.5, SEGMENTS);
  return m;
}

function sphere(): UnitMesh {
  const m = new MeshBuilder();
  const grid: number[][] = [];
  for (let j = 0; j <= SPHERE_RINGS; j++) {
    const phi = (Math.PI * j) / SPHERE_RINGS;
    const row: number[] = [];
    for (let k = 0; k <= SPHERE_SEGMENTS; k++) {
      const [c, s] = ring(k % SPHERE_SEGMENTS, SPHERE_SEGMENTS);
      const n: Vec3 = [Math.sin(phi) * c, Math.cos(phi), Math.sin(phi) * s];
      row.push(m.vertex([n[0] * 0.5, n[1] * 0.5, n[2] * 0.5], n));
    }
    grid.push(row);
  }
  for (let j = 0; j < SPHERE_RINGS; j++) {
    for (let k = 0; k < SPHERE_SEGMENTS; k++) m.quad(grid[j]![k]!, grid[j]![k + 1]!, grid[j + 1]![k + 1]!, grid[j + 1]![k]!);
  }
  return m;
}

/** Un toit à deux pentes : un triangle (pointe en haut, au milieu en Z) étiré le long de X. */
function prism(): UnitMesh {
  const m = new MeshBuilder();
  const tri: [number, number][] = [
    [-0.5, -0.5],
    [-0.5, 0.5],
    [0.5, 0],
  ]; // (y, z)
  for (const x of [-0.5, 0.5]) {
    const n: Vec3 = [Math.sign(x), 0, 0];
    m.triangle(...(tri.map(([y, z]) => m.vertex([x, y, z], n)) as [number, number, number]));
  }
  const side = (a: [number, number], b: [number, number], n: Vec3) => {
    m.quad(m.vertex([-0.5, a[0], a[1]], n), m.vertex([0.5, a[0], a[1]], n), m.vertex([0.5, b[0], b[1]], n), m.vertex([-0.5, b[0], b[1]], n));
  };
  side(tri[0]!, tri[1]!, [0, -1, 0]);
  side(tri[1]!, tri[2]!, [0, 0.5, 1]);
  side(tri[2]!, tri[0]!, [0, 0.5, -1]);
  return m;
}

const UNIT_MESHES: Record<ShapeId, () => UnitMesh> = { box, cylinder, sphere, cone, prism };
const cache = new Map<ShapeId, UnitMesh>();
/** La forme de base, d'un mètre, centrée (partagée par toutes les pièces de cette forme). */
export function unitMesh(shape: ShapeId): UnitMesh {
  let mesh = cache.get(shape);
  if (!mesh) cache.set(shape, (mesh = UNIT_MESHES[shape]()));
  return mesh;
}

/** Le quaternion (x, y, z, w) de la rotation Y, puis X, puis Z (degrés) : q = qY · qX · qZ. */
export function quaternion([x, y, z]: Vec3): [number, number, number, number] {
  const h = Math.PI / 360;
  const qx = [Math.sin(x * h), 0, 0, Math.cos(x * h)] as const;
  const qy = [0, Math.sin(y * h), 0, Math.cos(y * h)] as const;
  const qz = [0, 0, Math.sin(z * h), Math.cos(z * h)] as const;
  const mul = (a: readonly number[], b: readonly number[]) =>
    [
      a[3]! * b[0]! + a[0]! * b[3]! + a[1]! * b[2]! - a[2]! * b[1]!,
      a[3]! * b[1]! - a[0]! * b[2]! + a[1]! * b[3]! + a[2]! * b[0]!,
      a[3]! * b[2]! + a[0]! * b[1]! - a[1]! * b[0]! + a[2]! * b[3]!,
      a[3]! * b[3]! - a[0]! * b[0]! - a[1]! * b[1]! - a[2]! * b[2]!,
    ] as const;
  const q = mul(mul(qy, qx), qz);
  return [fix(q[0]), fix(q[1]), fix(q[2]), fix(q[3])];
}

const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;
const FLOAT = 5126;
const UNSIGNED_SHORT = 5123;
const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

/** Le fichier .glb d'un objet construit. */
export function toGlb(model: Model): Uint8Array {
  const shapes: ShapeId[] = [];
  for (const p of model.parts) if (!shapes.includes(p.shape)) shapes.push(p.shape);

  // Données binaires : positions, normales et indices de chaque forme utilisée.
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const bufferViews: Record<string, unknown>[] = [];
  const accessors: Record<string, unknown>[] = [];
  const addView = (bytes: Uint8Array, target: number) => {
    const padded = new Uint8Array(Math.ceil(bytes.byteLength / 4) * 4);
    padded.set(bytes);
    chunks.push(padded);
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.byteLength, target });
    offset += padded.byteLength;
    return bufferViews.length - 1;
  };
  const shapeAccessors = new Map<ShapeId, { position: number; normal: number; indices: number }>();
  for (const shape of shapes) {
    const mesh = unitMesh(shape);
    const count = mesh.positions.length / 3;
    const min = [0, 1, 2].map((k) => Math.min(...mesh.positions.filter((_, i) => i % 3 === k)));
    const max = [0, 1, 2].map((k) => Math.max(...mesh.positions.filter((_, i) => i % 3 === k)));
    const position = accessors.push({ bufferView: addView(new Uint8Array(new Float32Array(mesh.positions).buffer), ARRAY_BUFFER), componentType: FLOAT, count, type: 'VEC3', min: min.map((v) => Math.fround(v)), max: max.map((v) => Math.fround(v)) }) - 1;
    const normal = accessors.push({ bufferView: addView(new Uint8Array(new Float32Array(mesh.normals).buffer), ARRAY_BUFFER), componentType: FLOAT, count, type: 'VEC3' }) - 1;
    const indices = accessors.push({ bufferView: addView(new Uint8Array(new Uint16Array(mesh.indices).buffer), ELEMENT_ARRAY_BUFFER), componentType: UNSIGNED_SHORT, count: mesh.indices.length, type: 'SCALAR' }) - 1;
    shapeAccessors.set(shape, { position, normal, indices });
  }

  const materials = model.materials.map((m) => {
    const [r, g, b] = hexToLinear(m.color).map((v) => fix(v));
    const out: Record<string, unknown> = {
      name: `${m.label} ${m.color}`,
      pbrMetallicRoughness: { baseColorFactor: [r, g, b, fix(m.alpha)], metallicFactor: fix(m.metallic), roughnessFactor: fix(m.roughness) },
    };
    if (m.glow) out.emissiveFactor = [r, g, b];
    if (m.alpha < 1) out.alphaMode = 'BLEND';
    return out;
  });

  const meshes: Record<string, unknown>[] = [];
  const meshOf = new Map<string, number>();
  const nodes: Record<string, unknown>[] = [{ name: model.name, children: model.parts.map((_, i) => i + 1) }];
  for (const p of model.parts) {
    const key = `${p.shape}:${p.material}`;
    let mesh = meshOf.get(key);
    if (mesh === undefined) {
      const a = shapeAccessors.get(p.shape)!;
      mesh = meshes.push({ name: `${p.shape} ${model.materials[p.material]!.label}`, primitives: [{ attributes: { POSITION: a.position, NORMAL: a.normal }, indices: a.indices, material: p.material, mode: 4 }] }) - 1;
      meshOf.set(key, mesh);
    }
    const node: Record<string, unknown> = { name: p.name, mesh, translation: p.at.map((v) => fix(v / 100)) };
    if (p.rotate.some((r) => r !== 0)) node.rotation = quaternion(p.rotate);
    node.scale = p.size.map((v) => fix(v / 100));
    // Le moteur trouve lui-même où sont la hanche, l'épaule, l'axe (engine-assets : limbs.rs).
    if (p.move) node.extras = { forgeMove: p.move };
    nodes.push(node);
  }

  const json = {
    asset: { version: '2.0', generator: 'Forge · IA architecte', extras: { forgePlan: model.plan } },
    scene: 0,
    scenes: [{ name: model.name, nodes: [0] }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: offset }],
  };
  return glbContainer(new TextEncoder().encode(JSON.stringify(json)), chunks, offset);
}

function glbContainer(jsonBytes: Uint8Array, bin: Uint8Array[], binLength: number): Uint8Array {
  const jsonLength = Math.ceil(jsonBytes.byteLength / 4) * 4;
  const total = 12 + 8 + jsonLength + 8 + binLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, CHUNK_JSON, true);
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.byteLength, 20 + jsonLength);
  let at = 20 + jsonLength;
  view.setUint32(at, binLength, true);
  view.setUint32(at + 4, CHUNK_BIN, true);
  at += 8;
  for (const c of bin) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** Le plus gros bloc JSON qu'on accepte de relire dans un .glb. */
export const MAX_GLB_JSON = 4 * 1024 * 1024;

/** Le plan rangé dans un .glb fait par Forge (à vérifier ensuite avec checkPlan), sinon `null`. */
export function readGlbPlan(bytes: Uint8Array): unknown {
  if (bytes.byteLength < 20) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC || view.getUint32(4, true) !== 2) return null;
  const length = view.getUint32(12, true);
  if (view.getUint32(16, true) !== CHUNK_JSON || length > MAX_GLB_JSON || 20 + length > bytes.byteLength) return null;
  try {
    const json: unknown = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length)));
    const asset = typeof json === 'object' && json !== null ? (json as { asset?: { extras?: { forgePlan?: unknown } } }).asset : undefined;
    return asset?.extras?.forgePlan ?? null;
  } catch {
    return null;
  }
}
