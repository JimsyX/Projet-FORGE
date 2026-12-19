import { build, checkPlan, familyPlan, rotation, type FamilyPrefs, type Library, type Model, type Plan } from '@eco/architect';

/**
 * Concevoir depuis une photo, version simple (14f-3). Tu choisis la famille et tu cadres l'objet ;
 * Forge lit dans le cadre :
 *
 * - les **proportions** (largeur ÷ hauteur du cadre) : la hauteur est celle de la famille, ou
 *   celle que tu donnes ; la largeur suit la photo ; la profondeur ne se voit pas de face et garde
 *   sa valeur ;
 * - les **couleurs** : chaque partie de l'objet prend la couleur principale de la zone de la
 *   photo où elle se trouve (vue de face), sans le fond.
 *
 * Tout est calculé ici, sur une petite copie de l'image ; la photo n'est ni gardée ni envoyée.
 */

/** Une image RGBA (comme ImageData). */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** Un cadre, en fractions de l'image (de 0 à 1). */
export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Rgb = [number, number, number];

/** La plus grande image analysée (côté, en pixels). */
export const PHOTO_SIDE = 256;
/** Le plus petit cadre permis (fraction de l'image). */
export const MIN_FRAME = 0.04;
/** Un pixel plus proche du fond que cette distance (0–441) est du fond. */
const BACKGROUND_DISTANCE = 60;

const at = (img: Pixels, x: number, y: number): Rgb => {
  const i = (y * img.width + x) * 4;
  return [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!];
};
const dist = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const hex = (c: Rgb) => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
};

/** Ramène un cadre dans l'image, avec une taille minimale. */
export function clampFrame(f: Frame): Frame {
  const w = Math.min(1, Math.max(MIN_FRAME, Number.isFinite(f.w) ? f.w : 1));
  const h = Math.min(1, Math.max(MIN_FRAME, Number.isFinite(f.h) ? f.h : 1));
  const x = Math.min(1 - w, Math.max(0, Number.isFinite(f.x) ? f.x : 0));
  const y = Math.min(1 - h, Math.max(0, Number.isFinite(f.y) ? f.y : 0));
  return { x, y, w, h };
}

/** La couleur du fond : la médiane des pixels du bord de l'image. */
export function backgroundColor(img: Pixels): Rgb {
  const ring = Math.max(1, Math.round(Math.min(img.width, img.height) * 0.03));
  const r: number[] = [];
  const g: number[] = [];
  const b: number[] = [];
  const step = Math.max(1, Math.round((img.width + img.height) / 400));
  for (let y = 0; y < img.height; y += step) {
    for (let x = 0; x < img.width; x += step) {
      if (x >= ring && x < img.width - ring && y >= ring && y < img.height - ring) continue;
      const c = at(img, x, y);
      r.push(c[0]);
      g.push(c[1]);
      b.push(c[2]);
    }
  }
  return [median(r), median(g), median(b)];
}

/**
 * Un cadre proposé autour de l'objet : les lignes et colonnes où assez de pixels diffèrent du
 * fond. Sans objet net (photo uniforme), le cadre couvre le milieu de l'image.
 */
export function autoFrame(img: Pixels): Frame {
  const bg = backgroundColor(img);
  const cols = new Array<number>(img.width).fill(0);
  const rows = new Array<number>(img.height).fill(0);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (dist(at(img, x, y), bg) > BACKGROUND_DISTANCE) {
        cols[x]!++;
        rows[y]!++;
      }
    }
  }
  // Un peu de bruit (poussière, ombre légère) ne compte pas.
  const colMin = Math.max(1, img.height * 0.02);
  const rowMin = Math.max(1, img.width * 0.02);
  const x0 = cols.findIndex((n) => n >= colMin);
  const y0 = rows.findIndex((n) => n >= rowMin);
  const last = (list: readonly number[], least: number) => {
    for (let i = list.length - 1; i >= 0; i--) if (list[i]! >= least) return i;
    return -1;
  };
  const x1 = last(cols, colMin);
  const y1 = last(rows, rowMin);
  if (x0 < 0 || y0 < 0 || x1 - x0 < 2 || y1 - y0 < 2) return { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
  return clampFrame({ x: x0 / img.width, y: y0 / img.height, w: (x1 - x0 + 1) / img.width, h: (y1 - y0 + 1) / img.height });
}

/**
 * Les couleurs principales d'une zone (sans le fond), de la plus présente à la moins présente :
 * un petit regroupement (k-moyennes) sur au plus 4 096 points.
 */
export function mainColors(img: Pixels, zone: Frame, bg: Rgb = backgroundColor(img), k = 3): { color: string; share: number }[] {
  const f = clampFrame(zone);
  const x0 = Math.floor(f.x * img.width);
  const y0 = Math.floor(f.y * img.height);
  const x1 = Math.max(x0 + 1, Math.ceil((f.x + f.w) * img.width));
  const y1 = Math.max(y0 + 1, Math.ceil((f.y + f.h) * img.height));
  const step = Math.max(1, Math.ceil(Math.sqrt(((x1 - x0) * (y1 - y0)) / 4096)));
  const points: Rgb[] = [];
  for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) {
    const c = at(img, Math.min(x, img.width - 1), Math.min(y, img.height - 1));
    if (dist(c, bg) > BACKGROUND_DISTANCE) points.push(c);
  }
  return cluster(points, k);
}

function cluster(points: readonly Rgb[], k: number): { color: string; share: number }[] {
  if (points.length === 0) return [];
  // Départ : le point le plus proche de la moyenne, puis les plus éloignés (résultat stable).
  const mean: Rgb = [0, 1, 2].map((i) => points.reduce((s, p) => s + p[i]!, 0) / points.length) as Rgb;
  const centers: Rgb[] = [points.reduce((best, p) => (dist(p, mean) < dist(best, mean) ? p : best))];
  while (centers.length < k) {
    const far = points.reduce((best, p) => (Math.min(...centers.map((c) => dist(p, c))) > Math.min(...centers.map((c) => dist(best, c))) ? p : best));
    if (Math.min(...centers.map((c) => dist(far, c))) < 24) break;
    centers.push(far);
  }
  let groups: Rgb[][] = [];
  for (let round = 0; round < 8; round++) {
    groups = centers.map(() => []);
    for (const p of points) {
      let best = 0;
      for (let c = 1; c < centers.length; c++) if (dist(p, centers[c]!) < dist(p, centers[best]!)) best = c;
      groups[best]!.push(p);
    }
    for (const [c, g] of groups.entries()) if (g.length) centers[c] = [0, 1, 2].map((i) => g.reduce((s, p) => s + p[i]!, 0) / g.length) as Rgb;
  }
  return centers
    .map((c, i) => ({ color: hex(c), share: groups[i]!.length / points.length }))
    .filter((c) => c.share > 0)
    .sort((a, b) => b.share - a.share);
}

/** Où se trouve chaque partie de l'objet, vue de face : des rectangles en fractions du cadre. */
export function roleZones(model: Model): Map<string, Frame[]> {
  const { min, max } = model.bounds;
  const W = Math.max(max[0] - min[0], 1e-6);
  const H = Math.max(max[1] - min[1], 1e-6);
  const out = new Map<string, Frame[]>();
  for (const p of model.parts) {
    const r = rotation(p.rotate);
    const half = [0, 1].map((i) => [0, 1, 2].reduce((s, j) => s + Math.abs(r[i]![j]!) * (p.size[j]! / 2), 0));
    const zone: Frame = {
      x: (p.at[0] - half[0]! - min[0]) / W,
      y: (max[1] - (p.at[1] + half[1]!)) / H,
      w: (2 * half[0]!) / W,
      h: (2 * half[1]!) / H,
    };
    const list = out.get(p.role) ?? [];
    list.push(zone);
    out.set(p.role, list);
  }
  return out;
}

export interface PhotoReading {
  /** Largeur ÷ hauteur du cadre, en pixels. */
  aspect: number;
  /** La couleur principale de tout le cadre. */
  main: string | null;
  /** Une zone du cadre → sa couleur principale (pour les parties). */
  colorIn: (zone: Frame) => string | null;
}

/** Lit une photo dans un cadre. */
export function readPhoto(img: Pixels, frame: Frame): PhotoReading {
  const f = clampFrame(frame);
  const bg = backgroundColor(img);
  const inFrame = (z: Frame): Frame => ({ x: f.x + z.x * f.w, y: f.y + z.y * f.h, w: z.w * f.w, h: z.h * f.h });
  return {
    aspect: (f.w * img.width) / (f.h * img.height),
    main: mainColors(img, f, bg)[0]?.color ?? null,
    colorIn: (zone) => {
      const z = inFrame(zone);
      // Une zone trop fine (un pied vu de face) est un peu élargie pour avoir assez de points.
      const gx = Math.max(0, (2 / img.width - z.w) / 2);
      const gy = Math.max(0, (2 / img.height - z.h) / 2);
      return mainColors(img, { x: z.x - gx, y: z.y - gy, w: z.w + 2 * gx, h: z.h + 2 * gy }, bg, 2)[0]?.color ?? null;
    },
  };
}

export interface PhotoPlan {
  plan: Plan;
  notes: string[];
}

/**
 * Le plan d'un objet d'après une photo lue : la famille choisie, ses proportions et les couleurs
 * de ses parties. `height` : la vraie hauteur, si on la connaît (en cm).
 */
export function planFromPhoto(library: Library, family: string, reading: PhotoReading, options: { height?: number; prefs?: Readonly<Record<string, FamilyPrefs>> } = {}): PhotoPlan | null {
  const f = library.family(family);
  const base = familyPlan(library, family, { prefs: options.prefs, phrase: 'D’après une photo' });
  if (!f || !base) return null;
  const notes: string[] = [];
  const heightId = f.def.axes.hauteur;
  const widthId = f.def.axes.largeur ?? f.def.axes.longueur ?? f.def.axes.diametre;
  let plan = { ...base, params: { ...base.params } };
  let model = build(plan, library);
  const targetH = options.height !== undefined && Number.isFinite(options.height) && options.height > 0 ? options.height : model.size[1];
  const targetW = targetH * (Number.isFinite(reading.aspect) && reading.aspect > 0 ? reading.aspect : 1);

  // Quelques passes : les cotes ne sont pas toujours exactement l'encombrement de l'objet.
  for (let pass = 0; pass < 4; pass++) {
    const [w, h] = [model.size[0], model.size[1]];
    const next = { ...plan.params };
    if (heightId && h > 0) {
      const factor = targetH / h;
      next[heightId] = next[heightId]! * factor;
      for (const p of f.def.params) if (p.follows === heightId) next[p.id] = next[p.id]! * factor;
    }
    if (widthId && widthId !== heightId && w > 0) next[widthId] = next[widthId]! * (targetW / w);
    plan = checkPlan({ ...plan, params: next }, library);
    model = build(plan, library);
  }

  const [w, h] = [model.size[0], model.size[1]];
  if (!heightId) notes.push(`La hauteur d’un objet « ${f.def.name.toLocaleLowerCase('fr')} » ne se règle pas : seules les couleurs suivent la photo.`);
  else if (Math.abs(h - targetH) > Math.max(1, targetH * 0.03)) notes.push(`La hauteur demandée (${Math.round(targetH)} cm) n’est pas possible pour cet objet : j’ai mis ${Math.round(h)} cm.`);
  if (widthId && Math.abs(w / h - targetW / targetH) > 0.1 * (targetW / targetH)) notes.push('Les proportions de la photo dépassent ce que permet cet objet : je me suis approché au mieux.');
  notes.push('La profondeur ne se voit pas sur une photo de face : elle garde sa valeur. Corrige-la avec les réglages.');

  // Les couleurs : chaque partie prend celle de sa zone ; sinon, la couleur principale.
  const zones = roleZones(model);
  const materials = { ...plan.materials };
  let colored = 0;
  for (const role of Object.keys(materials)) {
    const colors = (zones.get(role) ?? []).map((z) => reading.colorIn(z)).filter((c): c is string => c !== null);
    const color = colors[0] ?? reading.main;
    if (color) {
      materials[role] = { ...materials[role]!, color };
      colored++;
    }
  }
  if (colored === 0) notes.push('Je n’ai pas trouvé de couleur nette dans le cadre : l’objet garde ses couleurs.');
  return { plan: checkPlan({ ...plan, materials }, library), notes };
}

/** L'image affichée pendant le cadrage (le plus grand côté, en pixels). */
export const PHOTO_DISPLAY_SIDE = 1024;

/**
 * Lit une image choisie : une petite copie (le plus grand côté à PHOTO_SIDE pixels) pour
 * l'analyse, et une copie d'affichage (une adresse `data:`, rien à libérer). L'original n'est
 * pas gardé.
 */
export async function photoPixels(file: Blob): Promise<{ pixels: Pixels; url: string }> {
  const source = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = source;
    await image.decode();
    const copy = (side: number) => {
      const scale = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('lecture de l’image impossible sur cet appareil');
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return { canvas, context };
    };
    const small = copy(PHOTO_SIDE);
    const { data } = small.context.getImageData(0, 0, small.canvas.width, small.canvas.height);
    const url = copy(PHOTO_DISPLAY_SIDE).canvas.toDataURL('image/jpeg', 0.85);
    return { pixels: { width: small.canvas.width, height: small.canvas.height, data }, url };
  } finally {
    URL.revokeObjectURL(source);
  }
}
