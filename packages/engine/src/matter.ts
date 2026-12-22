/**
 * Les matières vivantes (14k-3) : de quoi un objet a l'air d'être fait.
 *
 * En clair : au lieu d'une couleur unie, un objet peut être fait d'eau, de lave, de lumière
 * (hologramme) ou de métal. Une matière est une **donnée** : un nom pris dans une liste fermée et
 * trois réglages de 0 à 100. Elle ne contient jamais de code. Elle est vérifiée ici, puis revérifiée
 * par le moteur (engine-core : matter), avant d'être dessinée.
 */

export type MatterId = 'water' | 'lava' | 'hologram' | 'metal';

/** La matière d'un objet. */
export interface Matter {
  kind: MatterId;
  /** Trois entiers de 0 à 100, dans l'ordre de {@link MatterInfo.settings}. */
  settings: [number, number, number];
}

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

export const matterInfo = (id: MatterId): MatterInfo => MATTERS.find((m) => m.id === id)!;
export const isMatterId = (id: string): id is MatterId => MATTERS.some((m) => m.id === id);

/** Une matière à ses réglages de départ. */
export const usualMatter = (id: MatterId): Matter => ({ kind: id, settings: [...matterInfo(id).usual] });

/** Vérifie une matière lue dans un fichier : exactement un nom connu et trois réglages, sinon `null`. */
export function checkMatter(value: unknown): Matter | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { kind, settings, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0) return null;
  if (typeof kind !== 'string' || !isMatterId(kind)) return null;
  if (!Array.isArray(settings) || settings.length !== 3) return null;
  // `every` saute les cases vides d'un tableau à trous : on passe par une copie.
  const values = Array.from(settings as unknown[]);
  if (!values.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100)) return null;
  return { kind, settings: values as [number, number, number] };
}

/** « Eau », « Lave »…, pour l'écran et le journal. */
export const matterLabel = (matter: Matter): string => matterInfo(matter.kind).label;
