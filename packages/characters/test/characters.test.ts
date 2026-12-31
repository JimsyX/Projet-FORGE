import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { bit } from '../src/library.ts';
import { BASE, BEARDS, BROWS, buildBody, checkRecipe, DETAILS, dressed, EYES, faceTouch, HAIR, HATS, heightsOf, LASHES, LEAST, NAIL_COLORS, OUTFITS, pictureOf, PRESETS, printOf, randomName, randomRecipe, readLibrary, SHOES, BARE_CHEST, BARE_CHEST_FROM, FITTED, skinKey, skinOf, wornOutfit, writeGlb, type Library, type Recipe } from '../src/index.ts';

const DATA = new URL('../data/', import.meta.url);
let library: Library;
beforeAll(async () => {
  const raw = gunzipSync(await readFile(new URL('corps.bin', DATA)));
  library = readLibrary(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
});

/** Un hasard qui se répète. */
const dice = (seed: number) => () => ((seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0) / 2 ** 32;
const boxOf = (points: Float32Array) => [0, 1, 2].map((k) => points.reduce(([lo, hi], v, i) => (i % 3 === k ? [Math.min(lo!, v), Math.max(hi!, v)] : [lo!, hi!]), [Infinity, -Infinity]));

describe('la bibliothèque', () => {
  it('contient tout ce que l’écran propose, avec ses images', async () => {
    const has = (kind: string, ids: object) => Object.keys(ids).filter((id) => id && !library.pieces.has(`${kind}:${id}`));
    expect([has('outfits', OUTFITS), has('shoes', SHOES), has('hair', HAIR), has('eyebrows', BROWS), has('eyelashes', LASHES), has('hats', HATS), has('beards', { pleine: 1, longue: 1 })]).toEqual([[], [], [], [], [], [], []]);
    const files = new Set<string>();
    for (const recipe of everything()) {
      for (const file of [...skinOf(recipe).map((l) => l.file), ...DETAILS, ...heightsOf(recipe)]) files.add(file);
      // Vide : une couleur suffit (des ongles vernis).
      for (const part of buildBody(library, recipe, { face: false }).parts) files.add(pictureOf(part, recipe) || DETAILS[0]);
    }
    for (const file of files) expect((await readFile(new URL(`images/${file}`, DATA))).length, file).toBeGreaterThan(500);
  });

  it('reste léger : rangé au plus serré, il pèse moins de trois mégaoctets', async () => {
    expect((await readFile(new URL('corps.bin', DATA))).length).toBeLessThan(3_000_000);
    // Trois parts font un, un triangle ne vise que des points qui existent, et tout est un nombre.
    for (const [name, piece] of library.pieces) {
      for (let i = 0; i < piece.shares.length; i += 3) expect(Math.abs(piece.shares[i]! + piece.shares[i + 1]! + piece.shares[i + 2]! - 1), name).toBeLessThan(1e-5);
      expect(Math.max(...piece.faces), name).toBe(piece.vertices.length - 1);
      expect(piece.uvs.length, name).toBe(piece.vertices.length * 2);
      expect(piece.offsets.every(Number.isFinite), name).toBe(true);
    }
  });

  it('refuse un fichier d’une autre version', () => {
    const text = new TextEncoder().encode('{"format":1}');
    const raw = new Uint8Array(4 + text.length);
    new DataView(raw.buffer).setUint32(0, text.length, true);
    raw.set(text, 4);
    expect(() => readLibrary(raw.buffer)).toThrow('autre version');
  });
});

/** Combien de morceaux séparés : des triangles qui ne partagent aucun point. */
function islands(indices: ArrayLike<number>, origins: ArrayLike<number>): number {
  const up = new Map<number, number>();
  const top = (v: number): number => (up.get(v) === undefined || up.get(v) === v ? v : top(up.get(v)!));
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => top(origins[indices[t + k]!]!));
    for (const v of [a!, b!, c!]) up.set(v, a!);
  }
  return [...up.keys()].filter((v) => top(v) === v).length;
}

/** Chaque choix de l'écran, au moins une fois, sur des corps différents. */
function everything(): Recipe[] {
  const lists = { outfit: OUTFITS, shoes: SHOES, hair: HAIR, brow: BROWS, lash: LASHES, hat: HATS, eyes: EYES, beard: BEARDS, nails: NAIL_COLORS };
  const list = PRESETS.map((p) => p.recipe);
  for (const [key, ids] of Object.entries(lists)) Object.keys(ids).forEach((id, i) => {
    const recipe = { ...PRESETS[i % PRESETS.length]!.recipe, [key]: id } as Recipe;
    if (key === 'outfit') {
      const selected = wornOutfit({ ...recipe, topWear: id, bottomWear: id });
      recipe.topWear = selected;
      recipe.bottomWear = selected;
    }
    list.push(recipe);
  });
  return list;
}

/** Ce rayon touche-t-il un de ces triangles, à moins de cette distance (mètres) ? */
function touches(from: number[], way: number[], { positions, indices }: { positions: Float32Array; indices: ArrayLike<number> }, most: number): boolean {
  const [ox, oy, oz] = from as [number, number, number];
  const [dx, dy, dz] = way as [number, number, number];
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]! * 3, b = indices[t + 1]! * 3, c = indices[t + 2]! * 3;
    // Un triangle entièrement trop loin, d'un côté ou de l'autre, ne compte pas : c'est presque toujours le cas.
    let away = false;
    for (let k = 0; k < 3 && !away; k++) {
      const p = positions[a + k]! - from[k]!, q = positions[b + k]! - from[k]!, r = positions[c + k]! - from[k]!;
      away = (p > most && q > most && r > most) || (p < -most && q < -most && r < -most);
    }
    if (away) continue;
    const [ax, ay, az] = [positions[a]!, positions[a + 1]!, positions[a + 2]!];
    const [ex, ey, ez] = [positions[b]! - ax, positions[b + 1]! - ay, positions[b + 2]! - az];
    const [fx, fy, fz] = [positions[c]! - ax, positions[c + 1]! - ay, positions[c + 2]! - az];
    const [hx, hy, hz] = [dy * fz - dz * fy, dz * fx - dx * fz, dx * fy - dy * fx];
    const det = ex * hx + ey * hy + ez * hz;
    if (Math.abs(det) < 1e-14) continue;
    const [sx, sy, sz] = [ox - ax, oy - ay, oz - az];
    const u = (sx * hx + sy * hy + sz * hz) / det;
    if (u < 0 || u > 1) continue;
    const [qx, qy, qz] = [sy * ez - sz * ey, sz * ex - sx * ez, sx * ey - sy * ex];
    const v = (dx * qx + dy * qy + dz * qz) / det;
    if (v < 0 || u + v > 1) continue;
    const far = (fx * qx + fy * qy + fz * qz) / det;
    if (far > 1e-4 && far < most) return true;
  }
  return false;
}
/** Le milieu de chaque triangle. */
const middles = ({ positions, indices }: { positions: Float32Array; indices: ArrayLike<number> }) =>
  Array.from({ length: indices.length / 3 }, (_, t) => [0, 1, 2].map((k) => [0, 1, 2].reduce((sum, j) => sum + positions[indices[t * 3 + j]! * 3 + k]! / 3, 0)));
/** Des corps très différents. */
const BODIES: Partial<Recipe>[] = [{ shape: 1 }, { shape: 0 }, { shape: 1, weight: 1, age: 1 }, { shape: 0, weight: 1, muscle: 1 }, { shape: 0, weight: 0, height: 0 }, { shape: 1, muscle: 1, height: 1, traits: [0, 0, 1] }];

describe('un personnage', () => {
  it('montre le corps adulte sans vêtement et conserve la peau couverte en temps normal', () => {
    const naked = buildBody(library, { ...BASE, outfit: '', topWear: '', bottomWear: '', shoes: '' }, { face: false });
    const dressed = buildBody(library, BASE, { face: false });
    expect(naked.parts.some((p) => p.kind === 'top' || p.kind === 'bottom')).toBe(false);
    expect(naked.parts.find((p) => p.kind === 'body')!.indices.length).toBeGreaterThan(dressed.parts.find((p) => p.kind === 'body')!.indices.length);
  });

  it('porte un haut et un bas choisis séparément sans dessiner la peau à travers', () => {
    const recipe = { ...BASE, topWear: 'female_casualsuit01', bottomWear: 'male_casualsuit04' };
    const { parts } = buildBody(library, recipe, { face: false });
    expect(parts.find((p) => p.kind === 'top')?.id).toBe('female_casualsuit01');
    expect(parts.find((p) => p.kind === 'bottom')?.id).toBe('male_casualsuit04');
    const skin = parts.find((p) => p.kind === 'body')!;
    const drawn = new Set<string>();
    for (let t = 0; t < skin.indices.length; t += 3) drawn.add([0, 1, 2].map((k) => skin.origins[skin.indices[t + k]!]!).sort((a, b) => a - b).join());
    const { faces, vertices } = library.body;
    for (const [id, mask] of [['female_casualsuit01', 'hidesTop'], ['male_casualsuit04', 'hidesBottom']] as const) {
      const garment = library.pieces.get(`outfits:${id}`)!;
      for (let t = 0; t < library.body.mouth; t++) {
        if (!bit(garment[mask]!, t)) continue;
        const corners = [0, 1, 2].map((k) => vertices[faces[t * 3 + k]!]!).sort((a, b) => a - b).join();
        expect(drawn.has(corners), `${id} laisse voir la peau sous le tissu`).toBe(false);
      }
    }
  });

  it('ne masque ni ne déplace la peau sous une moitié de vêtement vide', () => {
    for (const piece of library.pieces.values()) {
      if (piece.kind !== 'outfits') continue;
      for (const [empty, hides, under] of [
        [piece.split === 0, piece.hidesTop, piece.underTop],
        [piece.split === piece.gear, piece.hidesBottom, piece.underBottom],
      ] as const) {
        if (empty) {
          expect(Array.from(hides ?? []).every((byte) => byte === 0), piece.id).toBe(true);
          expect(Array.from(under ?? []).every((byte) => byte === 0), piece.id).toBe(true);
        } else {
          expect(Array.from(hides ?? []).some((byte) => byte !== 0), piece.id).toBe(true);
          if (under) expect(Array.from(under).some((byte) => byte !== 0), piece.id).toBe(true);
        }
      }
    }
    const naked = { ...BASE, shape: 1, outfit: '', topWear: '', bottomWear: '', shoes: '' };
    const skin = (recipe: Recipe) => buildBody(library, recipe, { face: false }).parts.find((p) => p.kind === 'body')!;
    const bare = skin(naked);
    for (const recipe of [{ ...naked, topWear: 'short' }, { ...naked, bottomWear: 'male_worksuit01' }]) {
      const empty = skin(recipe);
      expect(empty.indices).toEqual(bare.indices);
      expect(empty.positions).toEqual(bare.positions);
    }
  });

  it('baisse le bras sans que la peau de l’épaule se plisse', () => {
    const { body, bones, base } = library;
    const arm = bones.findIndex((b) => b.name === 'upperarm01.L');
    const at = [0, 1].map((k) => bones[arm]!.at.reduce((sum, v) => sum + base[v * 3 + k]!, 0) / bones[arm]!.at.length) as [number, number];
    const inArm = bones.map((_, i) => {
      while (i >= 0 && i !== arm) i = bones[i]!.parent;
      return i === arm;
    });
    // Le bras tourne d'un peu moins de 50° autour de l'épaule.
    const lowered = (p: number) => {
      let share = 0;
      for (let k = p * 4; k < p * 4 + 4; k++) if (inArm[body.joints[k]!]) share += body.weights[k]! / 255;
      const [x, y, cos, sin] = [base[p * 3]! - at[0], base[p * 3 + 1]! - at[1], Math.cos(0.8), Math.sin(0.8)];
      return [base[p * 3]! + share * (cos * x + sin * y - x), base[p * 3 + 1]! + share * (cos * y - sin * x - y), base[p * 3 + 2]!];
    };
    const gap = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
    let [most, seen] = [0, 0];
    for (let i = 0; i < body.faces.length; i++) {
      const [a, b] = [i, i % 3 === 2 ? i - 2 : i + 1].map((k) => body.vertices[body.faces[k]!]!) as [number, number];
      const [p, q] = [a, b].map((v) => base.subarray(v * 3, v * 3 + 3)) as [Float32Array, Float32Array];
      if (p[1]! < at[1] - 0.2 || p[0]! < 0 || p[0]! > at[0]) continue;
      const stretch = gap(lowered(a), lowered(b)) / gap(p, q);
      most = Math.max(most, stretch, 1 / stretch);
      seen++;
    }
    expect(seen).toBeGreaterThan(200);
    // Garder les quatre os les plus forts, au lieu des quatre meilleurs, donnait 2 : un pli d'un centimètre.
    expect(most).toBeLessThan(1.6);
  });

  it('garde les silhouettes adultes et les recettes historiques habillées', () => {
    for (const [outfit, instead] of Object.entries(BARE_CHEST)) {
      expect(wornOutfit({ ...BASE, shape: 1, outfit, topWear: outfit, bottomWear: outfit })).toBe(outfit);
      expect(wornOutfit({ ...BASE, shape: BARE_CHEST_FROM - 0.01, outfit, topWear: outfit, bottomWear: outfit })).toBe(instead);
      expect(skinOf({ ...BASE, shape: 1, outfit }).every((l) => l.file.includes('male') && !l.file.includes('female'))).toBe(true);
    }
  });

  it('un maillot de bain couvre moins que la tenue de sport, sans trou entre lui et la peau', () => {
    const hides = (id: string) => library.pieces.get(`outfits:${id}`)!.hides!;
    const count = (id: string) => Array.from({ length: library.body.mouth }, (_, t) => bit(hides(id), t)).filter(Boolean).length;
    expect(count('bikini')).toBeLessThan(count('ajustee'));
    expect(count('slip')).toBeLessThan(count('short'));
    for (const body of BODIES) {
      const legacy = { ...BASE, ...body, outfit: 'slip', shoes: '' };
      const wear = wornOutfit({ ...legacy, topWear: 'slip', bottomWear: 'slip' });
      const recipe = { ...legacy, topWear: wear, bottomWear: wear };
      const { parts } = buildBody(library, recipe, { face: false });
      const skin = parts.find((p) => p.kind === 'body')!;
      const cloth = parts.filter((p) => p.kind === 'top' || p.kind === 'bottom');
      // Le bord de la peau dessinée (hors tête, mains et pieds) est toujours sous le tissu, à moins de deux centimètres.
      const sides = new Map<string, number[]>();
      for (let t = 0; t < skin.indices.length; t += 3) {
        for (let k = 0; k < 3; k++) {
          const [a, b] = [skin.indices[t + k]!, skin.indices[t + ((k + 1) % 3)]!];
          const key = [skin.origins[a]!, skin.origins[b]!].sort((x, y) => x - y).join();
          sides.set(key, [...(sides.get(key) ?? []), a]);
        }
      }
      const points = cloth.flatMap((p) => Array.from({ length: p.positions.length / 3 }, (_, i) => p.positions.subarray(i * 3, i * 3 + 3)));
      const [low, high] = [Math.min(...points.map((p) => p[1]!)), Math.max(...points.map((p) => p[1]!))];
      let [seen, far] = [0, 0];
      for (const users of sides.values()) {
        if (users.length !== 1) continue;
        const at = skin.positions.subarray(users[0]! * 3, users[0]! * 3 + 3);
        if (at[1]! < low || at[1]! > high || Math.abs(at[0]!) > 0.24) continue;
        seen++;
        far = Math.max(far, Math.min(...points.map((p) => Math.hypot(p[0]! - at[0]!, p[1]! - at[1]!, p[2]! - at[2]!))));
      }
      expect(seen).toBeGreaterThan(40);
      expect(far).toBeLessThan(0.02);
    }
  });

  it('est un adulte bien proportionné, posé sur le sol, même avec les réglages aux extrêmes', () => {
    for (const v of [0, 1]) {
      for (const shape of [0, 1]) {
        for (const height of [0, 0.5, 1]) {
          const { height: tall, parts } = buildBody(library, { ...BASE, shape, height, age: v, muscle: v, weight: v }, { face: false });
          expect(tall).toBeGreaterThan(1.42);
          expect(tall).toBeLessThan(2.1);
          const low = Math.min(...parts.map((p) => boxOf(p.positions)[1]![0]!));
          expect(Math.abs(low)).toBeLessThan(0.02);
          for (const p of parts) expect(p.positions.every(Number.isFinite) && p.normals.every(Number.isFinite), p.kind).toBe(true);
        }
      }
    }
  });

  it('a une barbe et des boucles en volume, qui suivent sa tête sans cacher ses yeux ni sa bouche', () => {
    const heads: Partial<Recipe>[] = [{}, { shape: 0 }, { weight: 1, age: 1 }, { weight: 0, height: 1, fine: { 'head-square': 1, 'ear-scale': 1, 'chin-width': 1 } }, { traits: [0, 1, 0], fine: { 'head-oval': 1, 'chin-height': 1 } }];
    // Jusqu'où les mèches s'éloignent de la peau, en mètres.
    const styles = [['pleine', 'crepus', 0.05, 0.07], ['longue', 'boucles', 0.14, 0.05]] as const;
    for (const head of heads) {
      for (const [beard, hair, farBeard, farHair] of styles) {
        const body = buildBody(library, { ...BASE, shape: 1, ...head, beard, hair, hat: '' }, { face: true });
        const part = (kind: string) => body.parts.find((p) => p.kind === kind)!;
        const skin = body.parts.filter((p) => p.kind === 'body').flatMap((p) => Array.from({ length: p.positions.length / 3 }, (_, i) => p.positions.subarray(i * 3, i * 3 + 3)));
        const near = skin.filter((p) => p[1]! > body.height - 0.35);
        for (const [kind, id, most] of [['beards', beard, farBeard], ['hair', hair, farHair]] as const) {
          const { positions, normals, indices, id: shown } = part(kind);
          expect(shown).toBe(id);
          expect(indices.length / 3).toBeLessThan(5000);
          let [far, uneven] = [0, 0];
          for (let i = 0; i < positions.length; i += 3) {
            uneven = Math.max(uneven, Math.abs(Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!) - 1));
            // Un point sur quatre suffit.
            if (i % 4) continue;
            const [x, y, z] = [positions[i]!, positions[i + 1]!, positions[i + 2]!];
            far = Math.max(far, near.reduce((least, p) => Math.min(least, (p[0]! - x) ** 2 + (p[1]! - y) ** 2 + (p[2]! - z) ** 2), 1));
          }
          expect(uneven).toBeLessThan(0.05);
          expect(Math.sqrt(far), `${kind} ${id}`).toBeLessThan(most);
          // Rien devant les yeux, ni devant la bouche.
          const [ex, ey] = boxOf(part('eyes').positions) as [number, number][];
          const teeth = boxOf(part('teeth').positions) as [number, number][];
          const eyes = [0.25, 0.75].map((k) => [ex![0]! + (ex![1]! - ex![0]!) * k, (ey![0]! + ey![1]!) / 2]);
          let hidden = 0;
          for (const [x, y] of [...eyes, [0, (teeth[1]![0]! + teeth[1]![1]!) / 2]] as [number, number][]) {
            for (let t = 0; t < indices.length; t += 3) {
              const [a, b, c] = [0, 1, 2].map((k) => positions.subarray(indices[t + k]! * 3, indices[t + k]! * 3 + 3)) as [Float32Array, Float32Array, Float32Array];
              if (a[2]! < 0) continue;
              const side = (p: Float32Array, q: Float32Array) => Math.sign((q[0]! - p[0]!) * (y - p[1]!) - (q[1]! - p[1]!) * (x - p[0]!));
              if (side(a, b) === side(b, c) && side(b, c) === side(c, a)) hidden++;
            }
          }
          expect(hidden, `${kind} ${id} cache le visage`).toBe(0);
        }
      }
    }
  });

  it('ouvre la bouche avec sa barbe', () => {
    const { parts } = buildBody(library, { ...BASE, shape: 1, beard: 'longue' }, { face: true });
    const drop = (kind: string) => Math.max(...parts.filter((p) => p.kind === kind && p.face).map((p) => Math.max(...p.face!.map((move) => move.moves.reduce((most, v, i) => (i % 3 === 1 ? Math.max(most, -v) : most), 0)))));
    expect(drop('beards')).toBeGreaterThan(0.005);
    expect(drop('beards')).toBeLessThan(drop('body') * 1.3);
  });

  it('porte la tenue de 1944 entière : son équipement reste sur la veste, son casque couvre son crâne et ses cheveux', () => {
    for (const shape of BODIES) {
      for (const hair of ['short02', 'long01', 'crepus']) {
        const recipe = { ...BASE, ...shape, hair, ...dressed(BASE, 'soldat1944') };
        const { parts, height, triangles } = buildBody(library, recipe, { face: false });
        const part = (kind: string) => parts.find((p) => p.kind === kind)!;
        const helmet = part('hats');
        const box = boxOf(helmet.positions) as [number, number][];
        const [cx, , cz] = box.map(([a, b]) => (a + b) / 2) as [number, number, number];
        expect(box[1]![1]).toBeGreaterThan(height);
        // Tout ce qui est au-dessus du bord avant du casque est dedans.
        const front = Math.max(...[0.9, 0.95].map((k) => box[1]![0] + (box[1]![1] - box[1]![0]) * (1 - k))) + 0.05;
        for (const inside of [part('body'), part('hair')]) {
          const above = middles(inside).filter(([, y]) => y! > front);
          const out = above.filter(([x, y, z]) => {
            const far = Math.hypot(x! - cx, z! - cz) || 1;
            return !touches([x!, y!, z!], [(x! - cx) / far, 0, (z! - cz) / far], helmet, 0.2);
          });
          expect(out.length, `${inside.kind} ${hair} hors du casque`).toBe(0);
        }
        expect(triangles).toBeLessThan(25_000);
        if (hair !== 'short02') continue;
        // Bretelles, cartouchières, gourde : rien n'est avalé par la veste.
        const gear = part('gear');
        const shown = middles(gear).map((p, t) => ({ p, n: [0, 1, 2].map((k) => gear.normals[gear.indices[t * 3]! * 3 + k]!) })).filter(({ p, n }) => p[1]! > height * 0.5 && (n[0]! * p[0]! + n[2]! * p[2]!) / (Math.hypot(p[0]!, p[2]!) || 1) > 0.5);
        expect(shown.length).toBeGreaterThan(150);
        const lost = shown.filter(({ p, n }) => touches(p, n, part('top'), 0.03));
        expect(lost.length / shown.length, 'équipement sous la veste').toBeLessThan(0.02);
      }
    }
  });

  it('laisse tomber ses cheveux longs sur sa veste, jamais dedans', () => {
    for (const shape of BODIES) {
      for (const outfit of ['soldat1944', 'male_casualsuit05', 'female_casualsuit01']) {
        const { parts, height } = buildBody(library, { ...BASE, ...shape, hair: 'long01', hat: '', outfit }, { face: false });
        const back = middles(parts.find((p) => p.kind === 'hair')!).filter(([x, y, z]) => y! < height * 0.8 && z! < 0 && Math.abs(x!) < 0.12);
        expect(back.length).toBeGreaterThan(20);
        const cloth = parts.filter((p) => ['top', 'gear'].includes(p.kind));
        const lost = back.filter((p) => cloth.some((c) => touches(p, [0, 0, -1], c, 0.1)));
        expect(lost.length / back.length, outfit).toBeLessThan(0.02);
      }
    }
  });

  it('dit que ses poils brillent peu', () => {
    const recipe = { ...BASE, shape: 1, beard: 'pleine', hair: 'crepus' };
    const glb = writeGlb(library, recipe, buildBody(library, recipe, { face: false }), 'Essai');
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + new DataView(glb.buffer, glb.byteOffset).getUint32(12, true)))) as { materials: { name: string; extensions?: object }[]; extensionsUsed: string[]; extensionsRequired?: string[] };
    expect(json.materials.filter((m) => m.extensions).map((m) => m.name)).toEqual(['Cheveux', 'Barbe', 'Sourcils', 'Cils']);
    expect(json.extensionsUsed).toEqual(['KHR_materials_specular']);
    // Un logiciel qui ne la connaît pas ouvre quand même le personnage.
    expect(json.extensionsRequired).toBeUndefined();
  });

  it('a ses vingt ongles, posés sur la peau, à tout âge et de toute taille', () => {
    for (const recipe of [BASE, { ...BASE, shape: 1, height: 1, weight: 1, age: 1 }, { ...BASE, height: 0, traits: [0, 1, 0] as Recipe['traits'], shoes: '' }]) {
      const { parts } = buildBody(library, recipe, { face: false });
      const nails = parts.find((p) => p.kind === 'nails')!;
      const skin = parts.find((p) => p.kind === 'body')!;
      // Les pieds sont dans ses chaussures : il ne reste que les mains.
      expect(islands(nails.indices, nails.origins)).toBe(recipe.shoes ? 10 : 20);
      const [min, max] = [0, 1].map((k) => [0, 1, 2].map((axis) => boxOf(skin.positions)[axis]![k]!));
      for (let i = 0; i < nails.positions.length; i++) expect(nails.positions[i]! > min![i % 3]! - 0.01 && nails.positions[i]! < max![i % 3]! + 0.01).toBe(true);
    }
  });

  it('change avec chaque réglage fin, dans le sens annoncé', () => {
    expect(library.sliders.length).toBeGreaterThan(30);
    const plain = buildBody(library, { ...BASE, outfit: LEAST, topWear: LEAST, bottomWear: LEAST }, { face: false }).parts;
    for (const s of library.sliders) {
      const nude = s.zone === 'poitrine' || s.zone === 'hanches';
      const clothing = nude ? { outfit: '', topWear: '', bottomWear: '' } : { outfit: LEAST, topWear: LEAST, bottomWear: LEAST };
      const before = buildBody(library, { ...BASE, ...clothing }, { face: false }).parts;
      const moved = buildBody(library, { ...BASE, ...clothing, fine: { [s.id]: 1 } }, { face: false }).parts;
      expect(moved.some((p, k) => p.positions.some((x, i) => Math.abs(x - before[k]!.positions[i]!) > 5e-4)), s.id).toBe(true);
    }
    const width = (v: number) => {
      const { parts } = buildBody(library, { ...BASE, fine: { 'hip-scale-horiz': v } }, { face: false });
      const [x] = boxOf(parts.find((p) => p.kind === 'bottom')!.positions);
      return x![1]! - x![0]!;
    };
    expect(width(1)).toBeGreaterThan(width(-1));
  });
});

describe('le fichier .glb', () => {
  const pictures = () => ({ key: 'une', type: 'image/png' as const, bytes: new Uint8Array([1, 2, 3, 4, 5]) });
  const sheet = (glb: Uint8Array) => {
    const view = new DataView(glb.buffer, glb.byteOffset);
    return JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + view.getUint32(12, true)))) as { meshes: { primitives: { targets?: unknown[] }[] }[]; nodes: { name: string }[]; images?: unknown[]; accessors: { min?: number[]; max?: number[] }[]; materials: { name: string }[] };
  };

  it('a son squelette, son visage et ses images partagées ; il est toujours le même', () => {
    const body = buildBody(library, BASE);
    const file = writeGlb(library, BASE, body, 'Inès', pictures);
    expect(file.length % 4).toBe(0);
    expect(new DataView(file.buffer).getUint32(8, true)).toBe(file.length);
    const json = sheet(file);
    expect(json.materials).toHaveLength(body.parts.length);
    expect(json.images).toHaveLength(1);
    expect(json.nodes.map((n) => n.name)).toContain(library.bones[0]!.name);
    expect(json.meshes[0]!.primitives[0]!.targets).toHaveLength(library.units.length);
    expect(writeGlb(library, BASE, buildBody(library, BASE), 'Inès', pictures)).toEqual(file);
  });

  it('peut n’apporter que ses formes, ou une seule image, pour l’aperçu', () => {
    const body = buildBody(library, BASE, { face: false });
    const light = writeGlb(library, BASE, body, 'Inès');
    expect(sheet(light).images ?? []).toHaveLength(0);
    expect(sheet(light).meshes.every((m) => m.primitives.every((p) => !p.targets))).toBe(true);
    expect(sheet(writeGlb(library, BASE, body, 'Inès', (part) => (part.kind === 'body' ? pictures() : undefined))).images).toHaveLength(1);
  });
});

describe('la recette', () => {
  it('met une tenue complète d’un seul choix, et la retire de même', () => {
    const soldier = { ...BASE, ...dressed(BASE, 'soldat1944') };
    expect(soldier).toMatchObject({ outfit: 'soldat1944', hat: 'casque1944', shoes: 'brodequins1944' });
    expect(checkRecipe(soldier, library.sliders)).toEqual(soldier);
    expect({ ...soldier, ...dressed(soldier, 'male_casualsuit04') }).toMatchObject({ outfit: 'male_casualsuit04', hat: '' });
    // Le chapeau choisi à la main reste.
    const other = Object.keys(HATS).find((id) => id && id !== 'casque1944')!;
    expect(dressed({ ...soldier, hat: other }, 'male_casualsuit04')).toMatchObject({ outfit: 'male_casualsuit04', topWear: 'male_casualsuit04', bottomWear: 'male_casualsuit04' });
  });

  it('se relit prudemment', () => {
    expect(checkRecipe(null)).toEqual({ ...BASE, outfit: LEAST, topWear: LEAST, bottomWear: LEAST });
    expect(checkRecipe({ outfit: '' }).outfit).toBe(LEAST);
    expect(checkRecipe({ outfit: '', topWear: '', bottomWear: '' })).toMatchObject({ topWear: '', bottomWear: '' });
    const read = checkRecipe({ ...BASE, shape: 7, age: 'vieux', tone: -3, traits: [0, 0, 0], hair: 'toString', eyes: 3, outfit: 'rien', topColor: 'red', bottomColor: '#ABCDEF', fine: { 'nose-hump': 9, inconnu: 1, 'NON VALIDE': 1, 'chin-width': 0 } }, library.sliders);
    expect(read).toMatchObject({ shape: 1, age: BASE.age, tone: 0, traits: BASE.traits, hair: BASE.hair, eyes: BASE.eyes, outfit: LEAST, topColor: BASE.topColor, bottomColor: '#abcdef' });
    expect(read.fine).toEqual({ 'nose-hump': 1 });
    for (const { recipe } of PRESETS) expect(checkRecipe(recipe, library.sliders)).toEqual(recipe);
  });

  it('au hasard, donne des personnages valables et différents', () => {
    const random = dice(3);
    const some = Array.from({ length: 30 }, () => randomRecipe(library.sliders, random));
    for (const r of some) {
      expect(checkRecipe(r, library.sliders)).toEqual(r);
      expect([...FITTED, 'soldat1944']).not.toContain(r.outfit);
      expect(randomName(r, random).length).toBeGreaterThan(1);
    }
    expect(new Set(some.map(printOf)).size).toBe(30);
  });

  it('teinte sourcils, cils et lèvres, et rejette une couleur invalide', () => {
    const r = checkRecipe({ ...BASE, browColor: '#17120F', lashColor: 'rouge', lipColor: '#b3202c' });
    expect([r.browColor, r.lashColor, r.lipColor]).toEqual(['#17120f', '', '#b3202c']);
    expect(printOf(r)).not.toBe(printOf(BASE));
  });

  it('a une empreinte : la même pour le même personnage seulement', () => {
    expect(printOf({ ...BASE, fine: { b: 0, 'nose-hump': 0.2, 'chin-width': 0.1 } })).toBe(printOf({ ...BASE, fine: { 'chin-width': 0.1, 'nose-hump': 0.2 } }));
    expect(printOf({ ...BASE, tone: 0.5 })).not.toBe(printOf(BASE));
  });

  it('mélange la peau : la première image est pleine, la clé suit le teint et l’âge', () => {
    for (const tone of [0, 0.2, 0.5, 0.77, 1]) {
      for (const age of [0, 0.4, 1]) {
        const layers = skinOf({ ...BASE, tone, age });
        expect(layers[0]!.alpha).toBe(1);
        expect(layers.length).toBeLessThanOrEqual(4);
      }
    }
    expect(skinKey({ ...BASE, tone: 0.5 })).toBe(skinKey({ ...BASE, tone: 0.505 }));
    expect(skinKey({ ...BASE, tone: 0.5 })).not.toBe(skinKey({ ...BASE, tone: 0.7 }));
  });
});

describe('toucher le visage', () => {
  it('reconnaît la partie touchée, de face et de côté', () => {
    const body = buildBody(library, { ...BASE, hair: '' }, { face: false });
    const head = body.height - 0.115;
    const at = (x: number, y: number) => faceTouch(library, body, { from: [x, head + y, 5], toward: [0, 0, -1] });
    expect(at(0, -0.02)).toBe('nez');
    expect(at(0, 0.07)).toBe('front');
    expect(at(0.033, 0.01)).toBe('yeux');
    expect(at(0, -0.05)).toBe('bouche');
    expect(at(0, -0.1)).toBe('menton');
    expect(at(0.045, -0.035)).toBe('joues');
    expect(at(0, -1)).toBe(null);
    expect(at(3, 0)).toBe(null);
    expect(faceTouch(library, body, { from: [5, head, 0.0], toward: [-1, 0, 0] })).toBe('oreilles');
  });
});
