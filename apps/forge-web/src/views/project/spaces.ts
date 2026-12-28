/**
 * Page d'un projet (phase 13c) : les sections sont rangées dans quatre espaces.
 * Le mode Débutant montre l'essentiel de Créer, Tester et Publier ; le mode Expert montre tout.
 * Toutes les anciennes adresses fonctionnent (ADR-097), même celles des trois sections retirées (ADR-168).
 */

export type Mode = 'beginner' | 'expert';
export type SpaceId = 'creer' | 'tester' | 'publier' | 'avance';

export interface Section {
  id: string;
  label: string;
}

export interface Space {
  id: SpaceId;
  label: string;
  /** Une phrase simple sous le nom de l'espace. */
  hint: string;
  /** La première section est l'essentiel, visible dans les deux modes. */
  sections: readonly Section[];
  /** Espace réservé au mode Expert. */
  expertOnly?: boolean;
}

export const SPACES: readonly Space[] = [
  {
    id: 'creer',
    label: 'Créer',
    hint: 'La prochaine étape et le plan',
    sections: [
      { id: 'etapes', label: 'Étapes' },
      { id: 'plan', label: 'Plan détaillé' },
      { id: 'visuel', label: 'Visuel' },
      { id: 'code', label: 'Code' },
      { id: 'agents', label: 'Agents' },
      { id: 'prototype', label: 'Prototype' },
    ],
  },
  {
    id: 'tester',
    label: 'Tester',
    hint: 'S’assurer que tout marche',
    sections: [
      { id: 'tests', label: 'Vérifications' },
      { id: 'securite', label: 'Sécurité' },
      { id: 'analyse', label: 'Analyse' },
    ],
  },
  {
    id: 'publier',
    label: 'Publier',
    hint: 'Partager et sauvegarder',
    sections: [
      { id: 'diffuser', label: 'Diffuser' },
      { id: 'versions', label: 'Versions' },
      { id: 'documentation', label: 'Documentation' },
    ],
  },
  {
    id: 'avance',
    label: 'Avancé',
    hint: 'Blueprint, architecture, vision',
    expertOnly: true,
    sections: [
      { id: 'blueprint', label: 'Blueprint' },
      { id: 'architecture', label: 'Architecture' },
      { id: 'vision', label: 'Vision' },
      { id: 'references', label: 'Références' },
    ],
  },
];

/** Les dix-sept sections d'avant la phase 13c : leurs adresses doivent toujours fonctionner. */
export const LEGACY_SECTIONS = [
  'plan', 'blueprint', 'code', 'visuel', 'agents', 'vision', 'analyse', 'architecture', 'prototype',
  'versions', 'tests', 'donnees', 'rendu', 'publication', 'securite', 'documentation', 'references',
] as const;

/**
 * Les sections retirées (ADR-168), et celle qui les remplace : « Rendu » montrait une progression
 * simulée, « Publication » répétait « Diffuser », « Données » n'était qu'une suggestion.
 */
const RETIRED_SECTIONS: Readonly<Record<string, string>> = { rendu: 'diffuser', publication: 'diffuser', donnees: 'plan' };

export const DEFAULT_SECTION = 'etapes';

const ALL_SECTIONS = SPACES.flatMap((s) => s.sections.map((section) => ({ space: s, section })));

/** L'espace et la section d'une adresse ; une section inconnue mène aux étapes. */
export function locate(sectionId: string | undefined): { space: Space; section: Section } {
  const id = RETIRED_SECTIONS[sectionId ?? ''] ?? sectionId;
  return ALL_SECTIONS.find((x) => x.section.id === id) ?? ALL_SECTIONS.find((x) => x.section.id === DEFAULT_SECTION)!;
}

/** Les espaces montrés dans ce mode. */
export function spacesFor(mode: Mode): Space[] {
  return SPACES.filter((s) => mode === 'expert' || !s.expertOnly);
}

/** Les sections montrées dans un espace : l'essentiel seulement en Débutant. */
export function sectionsFor(space: Space, mode: Mode): readonly Section[] {
  return mode === 'expert' ? space.sections : space.sections.slice(0, 1);
}

/** Une section qui ne fait pas partie de ce que montre le mode (ouverte par un lien, par exemple). */
export function isBeyond(sectionId: string, mode: Mode): boolean {
  const { space, section } = locate(sectionId);
  return !spacesFor(mode).includes(space) || !sectionsFor(space, mode).includes(section);
}
