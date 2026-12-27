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
  {
    id: 'pluie-de-fruits',
    name: 'La pluie de fruits',
    projectName: 'Ma pluie de fruits',
    description: 'Attrape les fruits qui tombent avec ton panier, et évite les bombes.',
    facts: ['3 vies', 'jamais deux fois la même partie', 'de plus en plus vite', 'un record de points'],
    pitch: 'Un jeu d’action et d’adresse : attraper avec un panier les fruits qui tombent, éviter les bombes, et battre son record',
    genre: 'shooter',
    ideas: [
      { title: 'Change la vitesse de la pluie', how: 'Dans « Règles du jeu », les règles qui commencent par « toutes les… » font tomber les fruits et les bombes : change le temps entre deux, ou la vitesse vers le bas.' },
      { title: 'Ajoute un fruit', how: 'Sous la scène, touche « Sphère » pour en ajouter une, choisis sa couleur, écris « Fruit » dans Groupe, et donne-lui le corps « Fantôme ». Elle tombera avec les autres.' },
      { title: 'Rends le jeu plus difficile', how: 'Trouve la règle « Quand « Sol » touche un objet du groupe « Fruit » » et ajoute une action : ajouter -1 à Vies. Chaque fruit par terre coûtera une vie.' },
      { title: 'Fais tomber plus de fruits d’or', how: 'Leur règle dit « une fois sur 3 au hasard » : écris 2 à la place de 3, ou change les 5 points qu’ils rapportent.' },
      { title: 'Organise un défi', how: 'Coche « même tirage à chaque partie » : tout le monde aura exactement la même pluie. Que le meilleur gagne !' },
    ],
    make: async () => (await import('./fruit-rain.ts')).fruitRain(),
  },
  {
    id: 'cap-sur-le-drapeau',
    name: 'Cap sur le drapeau',
    projectName: 'Mon jeu de plateforme',
    description: 'Cours et saute jusqu’au drapeau : des pièces à ramasser, des trous à passer, des monstres sur lesquels sauter.',
    facts: ['vu de côté', '3 niveaux', 'des planches qui bougent', 'des drapeaux où reprendre', 'un record de points'],
    pitch: 'Un jeu de plateforme vu de côté : courir, sauter par-dessus l’eau et sur les monstres, et atteindre le drapeau de chaque niveau',
    genre: 'platformer',
    ideas: [
      { title: 'Agrandis le niveau', how: 'Touche « De côté » au-dessus de la scène. Choisis une « Planche », puis « Dupliquer », et glisse la nouvelle où tu veux : tu vois tout de suite le chemin.' },
      { title: 'Fais sauter le héros plus haut', how: 'Dans « Règles du jeu », la règle « Quand on appuie sur le bouton A » fait sauter le héros : change la hauteur du saut. Pour des sauts plus lents, change la gravité.' },
      { title: 'Ajoute un monstre', how: 'Touche « Monstre 1 », puis « Dupliquer », et pose le nouveau sur une île. Pour qu’il marche, ajoute « faire aller et venir » dans la dernière règle, celle qui fait bouger les autres.' },
      { title: 'Rends une planche plus rapide', how: 'Dans les niveaux 2 et 3, la dernière règle fait bouger « Planche mobile 1 » : change sa vitesse, ou jusqu’où elle va.' },
      { title: 'Vois plus loin', how: 'Dans « Règles du jeu », change « Ce qu’on voit autour du héros ». Et sur « La chasse au trésor », essaie « On regarde le jeu : de dessus » !' },
      { title: 'Invente un quatrième niveau', how: 'Ouvre le niveau 3, touche « Copier ce niveau », puis déplace les îles, les pièces et le drapeau d’arrivée.' },
    ],
    make: async () => (await import('./platform-game.ts')).platformGame(),
  },
];

export const readyGame = (id: string | undefined): ReadyGame | undefined => READY_GAMES.find((g) => g.id === id);
