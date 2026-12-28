import type { ProjectType } from '../types.ts';

/** Ceux que Forge mène jusqu'à un résultat d'abord, dans l'ordre où il les propose. */
export const PROJECT_TYPES: ProjectType[] = [
  { id: 'game', name: 'Jeu vidéo', icon: '🎮', ready: true, tags: ['interactive', 'realtime'], description: 'Créer un jeu en 2D ou en 3D, à jouer seul, et le publier.' },
  { id: 'website', name: 'Site web', icon: '🧭', ready: true, tags: ['web'], description: 'Site vitrine, portfolio, blog ou présentation de produits.' },
  { id: 'model3d', name: 'Conception 3D', icon: '🧊', ready: true, tags: ['3d'], description: 'Créer des objets et des personnages en 3D.' },
  { id: 'engine', name: 'Moteur graphique', icon: '⚙️', ready: false, tags: ['realtime', 'render'], description: 'Concevoir son propre moteur de rendu ou de jeu.' },
  { id: 'music', name: 'Musique', icon: '🎵', ready: false, tags: ['audio'], description: 'Composer, enregistrer, mixer et masteriser un morceau ou un album.' },
  { id: 'video', name: 'Vidéo', icon: '🎬', ready: false, tags: ['video'], description: 'Monter un film, un clip, un tutoriel ou une vidéo courte.' },
  { id: 'animation', name: 'Animation 2D', icon: '✏️', ready: false, tags: ['2d'], description: 'Animer des personnages, des logos ou des sprites.' },
  { id: 'podcast', name: 'Podcast / audio', icon: '🎙️', ready: false, tags: ['audio'], description: 'Enregistrer, monter et diffuser un podcast.' },
  { id: 'app-web', name: 'Application web', icon: '🌐', ready: false, tags: ['app', 'web'], description: 'Une application utilisable dans le navigateur.' },
  { id: 'app-mobile', name: 'Application mobile', icon: '📱', ready: false, tags: ['app', 'mobile'], description: 'Une application pour Android et iOS.' },
  { id: 'app-desktop', name: 'Application de bureau', icon: '🖥️', ready: false, tags: ['app', 'desktop'], description: 'Un logiciel pour Windows, macOS ou Linux.' },
];

/** Les types que Forge propose aujourd'hui. */
export const READY_TYPES: readonly ProjectType[] = PROJECT_TYPES.filter((t) => t.ready);
