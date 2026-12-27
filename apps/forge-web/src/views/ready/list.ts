/**
 * Les jeux prêts à modifier (14p) : un jeu complet, déjà jouable, que l'on ouvre dans l'éditeur pour en
 * faire le sien. Ici, seulement de quoi les montrer sur « Créer » et guider les premiers changements ;
 * leurs niveaux sont dans leur propre fichier, chargé quand on les choisit.
 *
 * Un jeu prêt n'a rien de spécial : des objets, des règles en phrases, des formes de la Conception 3D. Tout
 * ce qu'il fait peut se refaire à la main dans Forge.
 */
import type { Game } from '@eco/engine';

export interface ReadyIdea {
  title: string;
  /** Comment le faire, avec les mots des boutons. */
  how: string;
}

export interface ReadyGame {
  id: string;
  name: string;
  /** Le nom proposé pour le projet. */
  projectName: string;
  description: string;
  /** Ce qu'on y trouve, en quelques mots chacun. */
  facts: readonly string[];
  pitch: string;
  genre: string;
  ideas: readonly ReadyIdea[];
  /** Le jeu entier (niveaux, modèles, sons), fabriqué sur l'appareil : toujours le même. */
  make: () => Promise<Game>;
}

export const READY_GAMES: readonly ReadyGame[] = [
  {
    id: 'chasse-au-tresor',
    name: 'La chasse au trésor',
    projectName: 'Ma chasse au trésor',
    description: 'Ramasse toutes les pièces sans te faire attraper par les fantômes.',
    facts: ['3 niveaux', '3 vies', 'des fantômes qui te poursuivent', 'un record de vitesse'],
    pitch: 'Un jeu d’action : ramasser des trésors sans se faire attraper par les fantômes, en trois niveaux',
    genre: 'adventure',
    ideas: [
      { title: 'Rends les fantômes plus rapides', how: 'Dans « Règles du jeu », la première règle dit comment ils bougent : change leur vitesse, ou la distance à laquelle un fantôme rouge te repère.' },
      { title: 'Ajoute une pièce', how: 'Touche une pièce, puis « Dupliquer », et glisse la nouvelle où tu veux. Dans les règles, ajoute 1 au nombre de Trésors à atteindre.' },
      { title: 'Change le décor', how: 'Touche le sol ou une haie, puis choisis sa couleur dans « Propriétés ». Avec une matière, le sol devient de l’eau ou de la lave.' },
      { title: 'Ouvre un passage', how: 'La haie est en morceaux : retires-en un, et ajoute un bout de sol derrière pour agrandir le niveau.' },
      { title: 'Invente un quatrième niveau', how: 'Ouvre le niveau 3, touche « Copier ce niveau », puis déplace les murs et les pièces.' },
    ],
    make: async () => (await import('./treasure-hunt.ts')).treasureHunt(),
  },
];

export const readyGame = (id: string | undefined): ReadyGame | undefined => READY_GAMES.find((g) => g.id === id);
