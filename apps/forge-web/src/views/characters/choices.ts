/** Les mots et les listes de l'écran « Mes personnages ». */
import type { Recipe, Slider } from '@boreal/characters-core';
import type { NearPart } from '@eco/engine';

export const TABS = [
  { id: 'visage', label: 'Visage' },
  { id: 'corps', label: 'Corps' },
  { id: 'anatomie', label: 'Anatomie' },
  { id: 'peau', label: 'Peau' },
  { id: 'cheveux', label: 'Cheveux' },
  { id: 'tenue', label: 'Tenue' },
  { id: 'jeu', label: 'Jeu' },
] as const;
export type Tab = (typeof TABS)[number]['id'];

/** Les parties du visage, et comment on dit qu'on tire dessus. */
export const FACE_ZONES = [
  { id: 'visage', label: 'Forme', pull: '' },
  { id: 'front', label: 'Front', pull: 'le front' },
  { id: 'yeux', label: 'Yeux', pull: 'les yeux' },
  { id: 'nez', label: 'Nez', pull: 'le nez' },
  { id: 'joues', label: 'Joues', pull: 'les joues' },
  { id: 'bouche', label: 'Bouche', pull: 'la bouche' },
  { id: 'menton', label: 'Menton', pull: 'le menton' },
  { id: 'oreilles', label: 'Oreilles', pull: 'les oreilles' },
  { id: 'cou', label: 'Cou', pull: 'le cou' },
] as const;

/** Les parties du corps et les réglages anatomiques. */
export const BODY_ZONES = ['buste', 'jambes'];

/** Combien de curseurs une partie du visage montre avant « Réglages fins ». */
export const SIMPLE = 2;

/** Tirer sur une partie : ce que change un geste vers l'extérieur, et un geste vers le haut (avec leur sens). */
const PULLS: Record<string, readonly [string, 1 | -1, string, 1 | -1]> = {
  front: ['forehead-temple', 1, 'forehead-scale-vert', 1],
  yeux: ['eye-trans-out', 1, 'eye-scale', 1],
  nez: ['nose-scale-horiz', 1, 'nose-scale-vert', -1],
  joues: ['cheek-volume', 1, 'cheek-bones', 1],
  bouche: ['mouth-scale-horiz', 1, 'mouth-lowerlip-volume', -1],
  menton: ['chin-width', 1, 'chin-height', -1],
  oreilles: ['ear-wing', 1, 'ear-scale', 1],
  cou: ['neck-scale-horiz', 1, 'neck-scale-vert', 1],
};
/** Autant de pixels vont du milieu au bout d'un réglage. */
const PULL_PIXELS = 110;
/** En dessous, le doigt a tremblé. */
const STILL = 3;

export const canPull = (zone: string | null): zone is string => zone !== null && Object.hasOwn(PULLS, zone);

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

/** La recette après avoir tiré de (`dx`, `dy`) pixels sur cette partie, depuis `start`. `side` : 1 à droite, -1 à gauche. */
export function pulled(start: Recipe, zone: string, side: 1 | -1, dx: number, dy: number): Recipe {
  if (!canPull(zone)) return start;
  const pull = PULLS[zone]!;
  const fine = { ...start.fine };
  const put = (id: string, v: number) => (fine[id] = Math.round(clamp((start.fine[id] ?? 0) + v, -1, 1) * 100) / 100);
  if (Math.abs(dx) > STILL) put(pull[0], (dx * side * pull[1]) / PULL_PIXELS);
  if (Math.abs(dy) > STILL) put(pull[2], (-dy * pull[3]) / PULL_PIXELS);
  return { ...start, fine };
}

/** Un curseur en mots : « au milieu », « plutôt large », « large ». */
export function wordOf(slider: Pick<Slider, 'less' | 'more' | 'both'>, value: number): string {
  if (!slider.more) return value < 0.05 ? 'pas du tout' : `${Math.round(value * 100)} %`;
  const from = slider.both ? value : value * 2 - 1;
  if (Math.abs(from) < 0.15) return 'au milieu';
  const word = from < 0 ? slider.less : slider.more;
  return Math.abs(from) < 0.6 ? `plutôt ${word}` : word;
}

/** Les grandes mesures du corps, dans l'ordre de l'écran. */
export const BODY = [
  { key: 'shape', label: 'Silhouette', less: 'féminine', more: 'masculine' },
  { key: 'height', label: 'Taille', less: 'petite', more: 'grande' },
  { key: 'weight', label: 'Corpulence', less: 'mince', more: 'ronde' },
  { key: 'muscle', label: 'Muscles', less: 'discrets', more: 'marqués' },
  { key: 'age', label: 'Âge adulte', less: 'jeune', more: 'âgé' },
] as const satisfies readonly Measure[];

/** Un réglage de la recette, de 0 à 1. Sans mots pour ses deux bouts, il se dit en pourcentage. */
interface Measure {
  key: keyof Recipe;
  label: string;
  less: string;
  more: string;
}

/** La peau en détail (14q-3c). */
const SKIN = {
  tone: { key: 'tone', label: 'Teint', less: 'clair', more: 'foncé' },
  lines: { key: 'lines', label: 'Rides et relief', less: 'lisses', more: 'marqués' },
  freckles: { key: 'freckles', label: 'Taches de rousseur', less: '', more: '' },
  blush: { key: 'blush', label: 'Rougeurs', less: '', more: '' },
  veins: { key: 'veins', label: 'Veines', less: '', more: '' },
  fuzz: { key: 'fuzz', label: 'Poils', less: '', more: '' },
} as const satisfies Record<string, Measure>;

/** Où regarder sa peau : la vue s'en approche, et seuls les réglages qui s'y voient sont montrés. */
export const SKIN_ZONES = [
  { id: 'visage', label: 'Visage', near: 'face', sliders: [SKIN.tone, SKIN.lines, SKIN.freckles, SKIN.blush], nails: false },
  { id: 'mains', label: 'Mains', near: 'hand', sliders: [SKIN.veins, SKIN.fuzz], nails: true },
  { id: 'pieds', label: 'Pieds', near: 'foot', sliders: [SKIN.veins, SKIN.fuzz], nails: true },
  { id: 'corps', label: 'Corps entier', near: null, sliders: [SKIN.tone, SKIN.fuzz, SKIN.freckles], nails: false },
] as const satisfies readonly { id: string; label: string; near: NearPart | null; sliders: readonly Measure[]; nails: boolean }[];
export type SkinZone = (typeof SKIN_ZONES)[number]['id'];

export const TRAITS = ['Europe', 'Asie', 'Afrique'] as const;

/** Les couleurs qui ont un nom, pour les montrer : celles des yeux, et des ongles naturels. */
export const NAMED_COLORS: Record<string, string> = { '': '#e6b8a6', brownlight: '#9a6a35', brown: '#6b4423', darkbrown: '#3f2413', blue: '#4d83b8', green: '#5f8d57', grey: '#8b98a3' };

/** Ces tenues n'ont qu'une couleur : le bas a celle de son image. */
export const ONE_COLOR = new Set(['male_worksuit01']);

/** « 1,68 m ». */
export const metres = (height: number): string => `${height.toFixed(2).replace('.', ',')} m`;
