/** Les images d'un personnage : lesquelles, et comment mélanger sa peau. Les fichiers sont dans `data/images`. */
import type { Part } from './body.ts';
import { wornOutfit, type Recipe } from './recipe.ts';

/** L'image d'un morceau ; `null` : sa peau, mélangée exprès pour lui ({@link skinOf}). */
export function pictureOf(part: Pick<Part, 'kind' | 'id'>, r: Recipe): string | null {
  switch (part.kind) {
    case 'body':
    case 'mouth': return null;
    case 'top':
    case 'bottom': return part.id === 'ajustee' || part.id === 'short' ? 'tenue-ajustee.jpg' : `tenue-${part.id}.jpg`;
    case 'shoes': return `chaussures-${part.id}.jpg`;
    case 'hats': return `chapeau-${part.id}.jpg`;
    case 'hair': return `cheveux-${part.id}.png`;
    case 'eyebrows':
    case 'eyelashes': return `poil-${part.id}.png`;
    case 'eyes': return `yeux-${r.eyes}.png`;
    case 'teeth': return 'dents.jpg';
  }
}

/** La peau : des images posées l'une sur l'autre, chacune plus ou moins transparente. La première est pleine. */
export interface SkinLayer {
  file: string;
  alpha: number;
}

/** Les pas du mélange : en dessous, l'œil ne voit pas la différence. */
const STEP = 1 / 20;

export function skinOf(r: Recipe): SkinLayer[] {
  // « Short seul » demande la peau d'un torse d'homme ; toutes les autres sont neutres sous la tenue ajustée.
  const figure = r.shape > 0.5 || wornOutfit(r) === 'short' ? 'male' : 'female';
  const tone = r.tone * 2;
  const [light, dark] = tone < 1 ? ['caucasian', 'asian'] : ['asian', 'african'];
  const mix = Math.round((tone < 1 ? tone : tone - 1) / STEP) * STEP;
  const old = Math.round(Math.min(1, Math.max(0, (r.age - 0.15) / 0.85)) / STEP) * STEP;
  // Mélanger quatre images par transparences successives : la dernière posée compte entièrement.
  const layers: SkinLayer[] = [];
  let total = 0;
  for (const [age, share] of [['young', 1 - old], ['old', old]] as const) {
    for (const [origin, part] of [[light, 1 - mix], [dark, mix]] as const) {
      const weight = share * part;
      if (weight < 1e-3) continue;
      total += weight;
      layers.push({ file: `peau-${figure}-${age}-${origin}.jpg`, alpha: Math.round((weight / total) * 1000) / 1000 });
    }
  }
  return layers;
}

/** Deux recettes qui ont la même clé ont la même peau. */
export const skinKey = (r: Recipe): string => skinOf(r).map((l) => `${l.file}@${l.alpha}`).join(' ');
