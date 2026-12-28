import type { IconName } from '../../components/Icon.tsx';
import type { ProjectTypeId } from '@eco/forge';

/**
 * Ce qui se prépare (ADR-168). Forge ne montre ailleurs que ce qui marche : c'est le seul endroit où
 * une sortie à venir est annoncée, dans l'ordre prévu et sans date. Une ligne quitte cette liste le
 * jour où elle marche vraiment.
 */
export interface Upcoming {
  id: string;
  name: string;
  icon: IconName;
  hint: string;
  items: readonly string[];
}

export const UPCOMING: readonly Upcoming[] = [
  {
    id: 'borealfx',
    name: 'BoréalFX',
    icon: 'engine',
    hint: 'Le moteur graphique : des jeux plus beaux et plus faciles à construire.',
    items: [
      'Le ciel et l’heure du jour, les lampes et les reflets',
      'Une démarche propre à chaque personnage',
      'Des cheveux et un équipement qui bougent avec lui',
      'Construire un niveau en posant les objets au doigt, et l’essayer aussitôt',
      'Des armes en 3D pour Strain Chronicles',
      'De grands mondes à explorer',
    ],
  },
  {
    id: 'forge-ai',
    name: 'Forge AI',
    icon: 'ai',
    hint: 'Un assistant qui fonctionne sur ton appareil. Rien n’en sort sans ton accord.',
    items: ['La mémoire de tes projets et de tes préférences', 'Des choix guidés, à toucher plutôt qu’à écrire', 'L’IA sur le téléphone, sans ordinateur'],
  },
  {
    id: 'application',
    name: 'Première application',
    icon: 'create',
    hint: 'Construire une application simple, sans coder, du premier écran jusqu’au téléphone.',
    items: ['Des écrans faits de blocs, comme pour un site', 'Des listes et des fiches gardées sur l’appareil'],
  },
];

/** Des idées gardées, pas commencées : annoncées comme telles, sans promesse. */
export const LATER = 'Musique, vidéo, animation 2D, podcast, multijoueur en ligne, iPhone et macOS';

/** « Forge ne sait pas encore créer … jusqu'au bout. » */
export const NOT_YET: Partial<Record<ProjectTypeId, string>> = {
  music: 'de la musique',
  video: 'des vidéos',
  animation: 'des animations 2D',
  podcast: 'des podcasts',
  'app-web': 'des applications',
  'app-mobile': 'des applications',
  'app-desktop': 'des applications',
};
