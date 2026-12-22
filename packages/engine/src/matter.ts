/**
 * Les matières vivantes (14k-3) : de quoi un objet a l'air d'être fait.
 *
 * En clair : au lieu d'une couleur unie, un objet peut être fait d'eau, de lave, de lumière
 * (hologramme) ou de métal. Une matière est une **donnée** : un nom pris dans une liste fermée et
 * trois réglages de 0 à 100. Elle ne contient jamais de code. Elle est vérifiée ici, puis revérifiée
 * par le moteur (engine-core : matter), avant d'être dessinée. Une matière faite soi-même (« custom »)
 * désigne une recette de la scène par son numéro (voir recipe.ts).
 */

import { RECIPE_LIMITS, type Recipe } from './recipe.ts';

export type MatterId = 'water' | 'lava' | 'hologram' | 'metal';

/** Trois entiers de 0 à 100, dans l'ordre de {@link MatterInfo.settings}. */
export type MatterSettings = [number, number, number];

/** La matière d'un objet : prête à l'emploi, ou faite soi-même (`recipe` : le numéro de sa recette). */
export type Matter = { kind: MatterId; settings: MatterSettings } | { kind: 'custom'; recipe: number; settings: MatterSettings };

/** Un réglage : son nom, et ce qu'il donne à chaque bout. */
export interface MatterSetting {
  label: string;
  low: string;
  high: string;
}

export interface MatterInfo {
  id: MatterId;
  label: string;
  icon: string;
  hint: string;
  settings: readonly [MatterSetting, MatterSetting, MatterSetting];
  /** Les réglages et la couleur de départ : on la reconnaît tout de suite. */
  usual: readonly [number, number, number];
  color: string;
}

const MOVEMENT: MatterSetting = { label: 'Mouvement', low: 'figé', high: 'rapide' };

export const MATTERS: readonly MatterInfo[] = [
  {
    id: 'water',
    label: 'Eau',
    icon: '💧',
    hint: 'On voit au travers, elle ondule et reflète le ciel. Pour y entrer pendant le jeu, donne-lui le corps « Fantôme ».',
    settings: [{ label: 'Vagues', low: 'calme', high: 'agitée' }, { label: 'Transparence', low: 'trouble', high: 'claire' }, MOVEMENT],
    usual: [50, 50, 50],
    color: '#2882d2',
  },
  {
    id: 'lava',
    label: 'Lave',
    icon: '🌋',
    hint: 'Une croûte sombre qui dérive sur un cœur brûlant. Elle brille même dans le noir.',
    settings: [{ label: 'Chaleur', low: 'presque froide', high: 'en fusion' }, { label: 'Plaques', low: 'petites', high: 'grandes' }, MOVEMENT],
    usual: [55, 40, 50],
    color: '#ff5414',
  },
  {
    id: 'hologram',
    label: 'Hologramme',
    icon: '🛸',
    hint: 'Une image de lumière, striée de lignes, qui ne fait pas d’ombre.',
    settings: [{ label: 'Lignes', low: 'aucune', high: 'marquées' }, { label: 'Transparence', low: 'dense', high: 'légère' }, MOVEMENT],
    usual: [60, 50, 50],
    color: '#3cdcff',
  },
  {
    id: 'metal',
    label: 'Métal',
    icon: '⚙️',
    hint: 'Il reflète le ciel et le sol. Une couleur dorée donne de l’or, une couleur orangée du cuivre.',
    settings: [
      { label: 'Poli', low: 'mat', high: 'miroir' },
      { label: 'Brossage', low: 'aucun', high: 'rayé' },
      { label: 'Rouille', low: 'neuf', high: 'rouillé' },
    ],
    usual: [80, 15, 0],
    color: '#c3c9d3',
  },
];

/** Les réglages d'une matière faite soi-même : A et B servent si sa recette s'en sert. */
export const CUSTOM_SETTINGS: MatterInfo['settings'] = [{ label: 'Réglage A', low: '0', high: '100' }, { label: 'Réglage B', low: '0', high: '100' }, MOVEMENT];
export const customMatter = (recipe: number): Matter => ({ kind: 'custom', recipe, settings: [50, 50, 50] });

export const matterInfo = (id: MatterId): MatterInfo => MATTERS.find((m) => m.id === id)!;
export const isMatterId = (id: string): id is MatterId => MATTERS.some((m) => m.id === id);

/** Une matière à ses réglages de départ. */
export const usualMatter = (id: MatterId): Matter => ({ kind: id, settings: [...matterInfo(id).usual] });

/** Les numéros des recettes dont ces objets sont faits. */
export const usedRecipes = (objects: readonly { matter?: Matter }[]): Set<number> => new Set(objects.flatMap((o) => (o.matter?.kind === 'custom' ? [o.matter.recipe] : [])));

/** Vérifie une matière lue dans un fichier : exactement un nom connu et trois réglages, sinon `null`. */
export function checkMatter(value: unknown): Matter | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { kind, settings, recipe, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0) return null;
  const custom = kind === 'custom';
  if (typeof kind !== 'string' || !(custom || isMatterId(kind))) return null;
  if (custom ? !(typeof recipe === 'number' && Number.isInteger(recipe) && recipe >= 1 && recipe <= RECIPE_LIMITS.maxRecipes) : 'recipe' in value) return null;
  if (!Array.isArray(settings) || settings.length !== 3) return null;
  // `every` saute les cases vides d'un tableau à trous : on passe par une copie.
  const values = Array.from(settings as unknown[]);
  if (!values.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100)) return null;
  return custom ? { kind, recipe: recipe as number, settings: values as MatterSettings } : { kind: kind as MatterId, settings: values as MatterSettings };
}

/** « Eau », « Lave », le nom d'une recette…, pour l'écran et le journal. */
export const matterLabel = (matter: Matter, recipes: readonly Recipe[] = []): string =>
  matter.kind === 'custom' ? (recipes.find((r) => r.id === matter.recipe)?.name ?? 'Matière inconnue') : matterInfo(matter.kind).label;
