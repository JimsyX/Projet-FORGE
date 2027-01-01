/**
 * La peau peinte et son relief : ce que l'on ajoute à la photo de peau, point par point. Des calculs simples sur des
 * tableaux de couleurs, sans rien qui dépende du navigateur : la même recette donne toujours la même peau.
 */
import { BARE_CHEST, wornOutfit, type Recipe } from './recipe.ts';

/** Des images déjà ouvertes : quatre octets par point (rouge, vert, bleu, opacité), toutes de la même taille. */
export type Pixels = Uint8Array | Uint8ClampedArray;

/**
 * Les trois cartes de détails, chacune avec trois dessins (rouge, vert, bleu) :
 * `a` veines, poils des membres, taches de rousseur ; `b` moustache, menton, joues ; `c` rougeurs, poils du torse,
 * cuir chevelu.
 */
export interface SkinMaps {
  a: Pixels;
  b: Pixels;
  c: Pixels;
}

/** Une barbe dessinée : la part de chaque zone (moustache, menton, joues), les poils visibles et leur ombre. */
const BEARDS: Record<string, { zones: [number, number, number]; hair: number; shade: number }> = {
  ombre: { zones: [1, 1, 1], hair: 0.3, shade: 0.34 },
  jours: { zones: [1, 1, 1], hair: 0.42, shade: 0.34 },
  courte: { zones: [1, 1, 1], hair: 0.95, shade: 0.62 },
  // Celles-là ont en plus leurs mèches en volume : dessous, la peau doit être aussi sombre qu'elles.
  pleine: { zones: [0.3, 0.8, 0.8], hair: 1, shade: 0.72 },
  longue: { zones: [0.3, 0.8, 0.8], hair: 1, shade: 0.72 },
  moustache: { zones: [1, 0, 0], hair: 1, shade: 0.62 },
  bouc: { zones: [1, 1, 0.08], hair: 1, shade: 0.6 },
};

const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

/** À quel point la peau a l'âge de la photo la plus âgée, de 0 à 1. */
export const oldness = (r: Pick<Recipe, 'age'>): number => Math.min(1, Math.max(0, (r.age - 0.15) / 0.85));

/** Ce qui change la peau peinte ; deux recettes qui ont la même clé ont la même. */
export const paintKey = (r: Recipe): string => [r.veins, r.freckles, r.blush, r.fuzz, r.shape > 0.5 ? 1 : 0, wornOutfit(r) in BARE_CHEST ? 1 : 0, r.beard, r.hair ? 1 : 0, r.hairColor].join(' ');
/** La même chose pour son relief. */
export const reliefKey = (r: Recipe): string => [Math.round(oldness(r) * 20) / 20, r.lines, r.veins].join(' ');

/** Peint les détails sur la photo de peau `skin`, qui est modifiée. `size` : son côté. */
export function paintSkin(skin: Pixels, { a, b, c }: SkinMaps, r: Recipe, size: number): void {
  const [hr, hg, hb] = rgb(r.hairColor);
  const beard = BEARDS[r.beard];
  const shadow = beard && shadowOf(b, r.beard, size);
  const chest = r.shape > 0.5 ? r.fuzz : 0;
  const scalp = r.hair ? 0.5 : 0;
  for (let i = 0; i < size * size * 4; i += 4) {
    let [x, y, z] = [skin[i]!, skin[i + 1]!, skin[i + 2]!];
    const [vein, limb, spot] = [(a[i]! / 255) * r.veins, (a[i + 1]! / 255) * r.fuzz, (a[i + 2]! / 255) * r.freckles];
    const pink = (c[i]! / 255 - 0.08) * r.blush * 1.5;
    if (pink) {
      x *= 1 + pink * 0.05;
      y *= 1 - pink * 0.3;
      z *= 1 - pink * 0.27;
    }
    if (vein) {
      x *= 1 - vein * 0.42;
      y *= 1 - vein * 0.16;
      z *= 1 - vein * 0.03;
    }
    if (spot) {
      x *= 1 - spot * 0.26;
      y *= 1 - spot * 0.42;
      z *= 1 - spot * 0.5;
    }
    // Les poils prennent la couleur des cheveux ; sur une peau sombre, ils se voient donc moins.
    let hair = Math.min(0.8, limb * 0.75 + (c[i + 1]! / 255) * chest * 0.95);
    let deep = (c[i + 2]! / 255) * scalp;
    if (beard) {
      hair = Math.max(hair, Math.min(1, ((b[i]! * beard.zones[0] + b[i + 1]! * beard.zones[1] + b[i + 2]! * beard.zones[2]) / 255) * 2.1 * beard.hair));
      deep = Math.max(deep, shadow![i >> 2]! * beard.shade);
    }
    if (deep) {
      x += (hr * 0.8 - x) * deep;
      y += (hg * 0.8 - y) * deep;
      z += (hb * 0.8 - z) * deep;
    }
    if (hair) {
      x += (hr * 0.75 - x) * hair;
      y += (hg * 0.75 - y) * hair;
      z += (hb * 0.75 - z) * hair;
    }
    skin[i] = x;
    skin[i + 1] = y;
    skin[i + 2] = z;
  }
}

/** La dernière ombre calculée pour chaque image de poils : un autre curseur qui glisse ne la change pas. */
const shadows = new WeakMap<Pixels, { beard: string; at: Float32Array }>();
function shadowOf(b: Pixels, beard: string, size: number): Float32Array {
  const known = shadows.get(b);
  if (known?.beard === beard) return known.at;
  const at = soften(b, BEARDS[beard]!.zones, size);
  shadows.set(b, { beard, at });
  return at;
}

/** L'ombre d'une barbe : ses poils, flous. Seule la zone où il y en a est calculée. */
function soften(b: Pixels, zones: readonly number[], size: number): Float32Array {
  const at = new Float32Array(size * size);
  let [x0, x1, y0, y1] = [size, 0, size, 0];
  for (let y = 0, p = 0; y < size; y++) {
    for (let x = 0; x < size; x++, p++) {
      const v = b[p * 4]! * zones[0]! + b[p * 4 + 1]! * zones[1]! + b[p * 4 + 2]! * zones[2]!;
      if (v < 6) continue;
      at[p] = v / 255;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  const R = Math.max(1, Math.round(size / 200));
  [x0, x1, y0, y1] = [Math.max(0, x0 - 3 * R), Math.min(size - 1, x1 + 3 * R), Math.max(0, y0 - 3 * R), Math.min(size - 1, y1 + 3 * R)];
  const line = new Float32Array(size);
  for (let pass = 0; pass < 2; pass++) {
    for (const [from, to, low, high, step, jump] of [[y0, y1, x0, x1, 1, size], [x0, x1, y0, y1, size, 1]] as const) {
      for (let k = from; k <= to; k++) {
        let sum = 0;
        for (let q = low - R; q <= high + R; q++) {
          sum += q + R <= high && q + R >= low ? at[k * jump + (q + R) * step]! : 0;
          sum -= q - R - 1 >= low && q - R - 1 <= high ? at[k * jump + (q - R - 1) * step]! : 0;
          if (q >= low && q <= high) line[q] = sum / (2 * R + 1);
        }
        for (let q = low; q <= high; q++) at[k * jump + q * step] = line[q]!;
      }
    }
  }
  for (let y = y0; y <= y1; y++) for (let p = y * size + x0; p <= y * size + x1; p++) at[p] = Math.min(1, at[p]! * 4.2);
  return at;
}

/** Combien de creux représente un pas de l'image des hauteurs. */
const DEPTH = 1 / 80;

/**
 * Le relief de la peau, au format des fichiers 3D (rouge : penché à droite, vert : penché vers le haut). `young`,
 * `old` : les hauteurs lues sur les photos jeune et âgée ; 128, c'est plat.
 */
export function reliefOf(young: Pixels, old: Pixels, { a, c }: Pick<SkinMaps, 'a' | 'c'>, r: Recipe, size: number): Uint8ClampedArray<ArrayBuffer> {
  const part = oldness(r);
  // Au milieu du curseur : les rides de son âge. À gauche une peau lissée, à droite une peau très marquée.
  const force = r.lines < 0.5 ? 0.35 + r.lines * 1.3 : 1 + (r.lines - 0.5) * 1.6;
  const height = new Float32Array(size * size);
  for (let p = 0, i = 0; p < height.length; p++, i += 4) {
    const own = (young[i]! - 128) * (1 - part) + (old[i]! - 128) * part;
    // Le duvet du crâne rasé n'est pas un relief.
    height[p] = own * DEPTH * force * (1 - (c[i + 2]! / 255) * 0.8) + (a[i]! / 255) * r.veins * 0.85;
  }
  const out = new Uint8ClampedArray(size * size * 4);
  const slope = (2.6 * 1024) / size;
  for (let y = 0, p = 0; y < size; y++) {
    const [up, down] = [y ? -size : 0, y < size - 1 ? size : 0];
    for (let x = 0; x < size; x++, p++) {
      const dx = (height[p + (x < size - 1 ? 1 : 0)]! - height[p - (x ? 1 : 0)]!) * slope * 0.5;
      const dy = (height[p + down]! - height[p + up]!) * slope * 0.5;
      const k = 127 / Math.sqrt(dx * dx + dy * dy + 1);
      out[p * 4] = 128 - dx * k;
      out[p * 4 + 1] = 128 + dy * k;
      out[p * 4 + 2] = 128 + k;
      out[p * 4 + 3] = 255;
    }
  }
  return out;
}

/** La couleur de l'ongle : son vernis, ou ce qui assombrit l'image d'un ongle naturel sur une peau foncée. */
export function nailColor(r: Recipe): string {
  if (r.nails) return r.nails;
  const k = r.tone ** 1.3;
  return `#${[0.62, 0.5, 0.44].map((dark) => Math.round(255 * (1 - (1 - dark) * k)).toString(16).padStart(2, '0')).join('')}`;
}
