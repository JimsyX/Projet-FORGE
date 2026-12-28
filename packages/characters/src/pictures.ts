/** Les images d'un personnage : lesquelles, et comment mélanger sa peau. Les fichiers sont dans `data/images`. */
import type { Part } from './body.ts';
import { wornOutfit, type Recipe } from './recipe.ts';
import { oldness, paintKey, reliefKey } from './skin.ts';

/** L'image d'un morceau ; `null` : sa peau, mélangée exprès pour lui ({@link skinOf}) ; vide : une couleur suffit. */
export function pictureOf(part: Pick<Part, 'kind' | 'id'>, r: Recipe): string | null {
  switch (part.kind) {
    case 'body':
    case 'mouth': return null;
    // Du vernis cache l'ongle naturel, sa lune et son bord.
    case 'nails': return r.nails ? '' : 'ongles.jpg';
    case 'top':
    case 'bottom': return part.id === 'ajustee' || part.id === 'short' ? 'tenue-ajustee.jpg' : `tenue-${part.id}.jpg`;
    case 'gear': return `equipement-${part.id}.jpg`;
    case 'shoes': return `chaussures-${part.id}.jpg`;
    case 'hats': return `chapeau-${part.id}.jpg`;
    case 'hair': return `cheveux-${part.id}.png`;
    case 'beards': return 'barbe.png';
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

/** « Short seul » demande la peau d'un torse d'homme ; toutes les autres sont neutres sous la tenue ajustée. */
const figureOf = (r: Recipe): 'male' | 'female' => (r.shape > 0.5 || wornOutfit(r) === 'short' ? 'male' : 'female');

export function skinOf(r: Recipe): SkinLayer[] {
  const figure = figureOf(r);
  const tone = r.tone * 2;
  const [light, dark] = tone < 1 ? ['caucasian', 'asian'] : ['asian', 'african'];
  const mix = Math.round((tone < 1 ? tone : tone - 1) / STEP) * STEP;
  const old = Math.round(oldness(r) / STEP) * STEP;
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

/** Les hauteurs de la peau, jeune puis âgée. */
export function heightsOf(r: Recipe): [string, string] {
  const figure = figureOf(r);
  return [`relief-${figure}-young.jpg`, `relief-${figure}-old.jpg`];
}
/** Ce que l'on peint sur la peau : trois images, trois dessins dans chacune ({@link SkinMaps}). */
export const DETAILS = ['detail-a.jpg', 'detail-b.jpg', 'detail-c.jpg'] as const;

/** Deux recettes qui ont la même clé ont la même peau, et le même relief. */
export const skinKey = (r: Recipe): string => `${skinOf(r).map((l) => `${l.file}@${l.alpha}`).join(' ')} ${paintKey(r)} ${figureOf(r)} ${reliefKey(r)}`;
