import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkPlan, defaultLibrary, design, quaternion, readGlbPlan, rotation, SHAPES, toGlb, unitMesh, type Model, type Vec3 } from '../src/index.ts';

/** Le fichier lu par le test du moteur (engine-assets) : la même chaise, octet pour octet. */
const FIXTURE = fileURLToPath(new URL('../../../engine/crates/engine-assets/tests/data/architecte-chaise.glb', import.meta.url));

interface Gltf {
  asset: { version: string; extras: { forgePlan: unknown } };
  scene: number;
  scenes: { nodes: number[] }[];
  nodes: { name: string; extras?: { forgeMove: string }; mesh?: number; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[];
  meshes: { primitives: { attributes: { POSITION: number; NORMAL: number }; indices: number; material: number; mode: number }[] }[];
  materials: { pbrMetallicRoughness: { baseColorFactor: number[] }; alphaMode?: string; emissiveFactor?: number[] }[];
  accessors: { bufferView: number; componentType: number; count: number; type: string; min?: number[]; max?: number[] }[];
  bufferViews: { buffer: number; byteOffset: number; byteLength: number; target: number }[];
  buffers: { byteLength: number }[];
}

function parse(bytes: Uint8Array): { json: Gltf; bin: Uint8Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(view.getUint32(0, true)).toBe(0x46546c67);
  expect(view.getUint32(4, true)).toBe(2);
  expect(view.getUint32(8, true)).toBe(bytes.byteLength);
  const jsonLength = view.getUint32(12, true);
  expect(jsonLength % 4).toBe(0);
  expect(view.getUint32(16, true)).toBe(0x4e4f534a);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength))) as Gltf;
  const binLength = view.getUint32(20 + jsonLength, true);
  expect(view.getUint32(24 + jsonLength, true)).toBe(0x004e4942);
  expect(28 + jsonLength + binLength).toBe(bytes.byteLength);
  return { json, bin: bytes.subarray(28 + jsonLength) };
}

const chair = (): Model => design('une chaise en bois').model!;

describe('fichier .glb', () => {
  it('est un glTF 2.0 binaire bien formé', () => {
    const model = design('une table basse en verre et métal').model!;
    const { json, bin } = parse(toGlb(model));
    expect(json.asset.version).toBe('2.0');
    expect(json.buffers[0]!.byteLength).toBe(bin.byteLength);
    for (const v of json.bufferViews) {
      expect(v.byteOffset % 4).toBe(0);
      expect(v.byteOffset + v.byteLength).toBeLessThanOrEqual(bin.byteLength);
    }
    for (const a of json.accessors) {
      const v = json.bufferViews[a.bufferView]!;
      const size = a.type === 'VEC3' ? 12 : 2;
      expect(a.count * size).toBe(v.byteLength);
      expect(v.target).toBe(a.type === 'VEC3' ? 34962 : 34963);
    }
    // Les indices restent dans leur forme.
    for (const mesh of json.meshes) {
      const p = mesh.primitives[0]!;
      const idx = json.accessors[p.indices]!;
      const view = json.bufferViews[idx.bufferView]!;
      const indices = new Uint16Array(bin.slice(view.byteOffset, view.byteOffset + view.byteLength).buffer);
      expect(Math.max(...indices)).toBeLessThan(json.accessors[p.attributes.POSITION]!.count);
      expect(indices.length % 3).toBe(0);
      expect(p.mode).toBe(4);
    }
    // Un nœud racine, puis un nœud par pièce, en mètres.
    expect(json.scenes[json.scene]!.nodes).toEqual([0]);
    expect(json.nodes).toHaveLength(model.parts.length + 1);
    expect(json.nodes[0]!.children).toEqual(model.parts.map((_, i) => i + 1));
    expect(json.nodes[1]!.scale).toEqual(model.parts[0]!.size.map((v) => v / 100));
    // Le verre est transparent.
    expect(json.materials.some((m) => m.alphaMode === 'BLEND' && m.pbrMetallicRoughness.baseColorFactor[3] === 0.35)).toBe(true);
  });

  it('ce qui bouge est écrit sur sa pièce, et seulement là (14p-4)', () => {
    const { json } = parse(toGlb(design('un chien').model!));
    const moves = json.nodes.filter((n) => n.extras).map((n) => `${n.name.replace(/ \d+$/, '')} ${n.extras!.forgeMove}`);
    expect(moves.filter((m) => m === 'Patte leg')).toHaveLength(4);
    expect(new Set(moves)).toEqual(new Set(['Patte leg', 'Bout de la patte leg', 'Bout de la patte arrière leg', 'Queue tail', 'Bout de la queue tail']));
    expect(parse(toGlb(chair())).json.nodes.some((n) => n.extras)).toBe(false);
  });

  it('un nouveau héros a des genoux et des coudes, et un ancien lecteur le fait encore marcher (14q)', () => {
    const { json } = parse(toGlb(design('un héros').model!));
    const moves = json.nodes.filter((n) => n.extras).map((n) => `${n.name} ${n.extras!.forgeMove}`);
    const count = (what: string) => moves.filter((m) => m === what).length;
    expect([count('Jambe leg'), count('Jambe shin'), count('Chaussure shin')]).toEqual([4, 2, 2]);
    expect([count('Bras arm'), count('Bras forearm'), count('Main forearm')]).toEqual([2, 2, 2]);
    // Avant 14q, `shin` et `forearm` étaient ignorés : c'est le nom de la pièce qui la faisait bouger.
    expect(json.nodes.filter((n) => ['shin', 'forearm'].includes(n.extras?.forgeMove ?? '')).every((n) => ['Jambe', 'Chaussure', 'Bras', 'Main'].includes(n.name))).toBe(true);
  });

  it('écrit chaque forme une seule fois, partagée par les pièces', () => {
    const { json } = parse(toGlb(chair()));
    expect(json.accessors).toHaveLength(3);
    expect(json.meshes).toHaveLength(1);
    expect(json.nodes.filter((n) => n.mesh === 0)).toHaveLength(8);
    expect(json.accessors[0]!.min).toEqual([-0.5, -0.5, -0.5]);
    expect(json.accessors[0]!.max).toEqual([0.5, 0.5, 0.5]);
  });

  it('garde le plan, qu’on peut relire et reconstruire', () => {
    const model = design('une étagère de 2 m à 6 tablettes en chêne').model!;
    const raw = readGlbPlan(toGlb(model));
    const plan = checkPlan(raw, defaultLibrary());
    expect(plan).toEqual(model.plan);
    expect(readGlbPlan(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(readGlbPlan(new Uint8Array(64))).toBeNull();
  });

  it('le même objet donne exactement le même fichier', () => {
    expect(toGlb(chair())).toEqual(toGlb(chair()));
    expect(toGlb(chair())).not.toEqual(toGlb(design('une chaise en pin').model!));
  });

  it('les formes de base sont fermées et tournées vers l’extérieur', () => {
    const expected: Record<string, number> = { box: 1, cylinder: Math.PI / 4, sphere: Math.PI / 6, cone: Math.PI / 12, prism: 0.5 };
    for (const shape of SHAPES) {
      const m = unitMesh(shape);
      const p = (i: number): Vec3 => [m.positions[i * 3]!, m.positions[i * 3 + 1]!, m.positions[i * 3 + 2]!];
      let volume = 0;
      for (let t = 0; t < m.indices.length; t += 3) {
        const [a, b, c] = [p(m.indices[t]!), p(m.indices[t + 1]!), p(m.indices[t + 2]!)];
        const cross = [b[1] * c[2] - b[2] * c[1], b[2] * c[0] - b[0] * c[2], b[0] * c[1] - b[1] * c[0]];
        volume += (a[0] * cross[0]! + a[1] * cross[1]! + a[2] * cross[2]!) / 6;
      }
      // Un polygone à 16 ou 24 côtés approche le cercle à quelques pour cent près.
      expect(volume, shape).toBeGreaterThan(expected[shape]! * 0.95);
      expect(volume, shape).toBeLessThanOrEqual(expected[shape]! + 1e-6);
      for (let i = 0; i < m.normals.length; i += 3) expect(Math.hypot(m.normals[i]!, m.normals[i + 1]!, m.normals[i + 2]!)).toBeCloseTo(1, 5);
      expect(m.positions.every((v) => Math.abs(v) <= 0.5)).toBe(true);
    }
  });

  it('la rotation du fichier est celle des pièces', () => {
    for (const r of [
      [0, 90, 0],
      [10, 20, 30],
      [-45, 135, 60],
    ] as Vec3[]) {
      const [x, y, z, w] = quaternion(r);
      expect(Math.hypot(x, y, z, w)).toBeCloseTo(1, 6);
      // Matrice du quaternion, comparée à celle des pièces.
      const q = [
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
      ];
      const m = rotation(r);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(q[i]![j]!).toBeCloseTo(m[i]![j]!, 5);
    }
  });

  it('la chaise du moteur est à jour (ARCHITECT_UPDATE_FIXTURE=1 pour la refaire)', () => {
    const bytes = toGlb(chair());
    if (process.env.ARCHITECT_UPDATE_FIXTURE === '1') writeFileSync(FIXTURE, bytes);
    expect(existsSync(FIXTURE), FIXTURE).toBe(true);
    expect(new Uint8Array(readFileSync(FIXTURE))).toEqual(bytes);
  });
});
