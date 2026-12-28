import type { PublishTarget } from '../types.ts';

export const PUBLISH_TARGETS: PublishTarget[] = [
  { id: 'web-link', name: 'Lien web', icon: '🔗', tags: ['web'], external: false, requirements: ['Hébergement statique', 'Nom de domaine (optionnel)'], description: 'Accessible par un simple lien.' },
  { id: 'play-store', name: 'Google Play', icon: '🤖', tags: ['android'], external: true, requirements: ['Compte développeur Google Play (frais d’inscription)', 'Politique de confidentialité', 'Captures d’écran', 'Classification du contenu'], description: 'Store Android.' },
  { id: 'pc-stores', name: 'Stores PC (itch.io, Steam…)', icon: '🕹️', tags: ['desktop', 'game'], external: true, requirements: ['Compte sur la plateforme', 'Page du jeu (visuels, description)', 'Frais selon la plateforme'], description: 'Distribution de jeux et logiciels PC.' },
  { id: 'download', name: 'Fichier téléchargeable', icon: '💾', tags: ['desktop', 'file'], external: false, requirements: ['Installateur signé (recommandé)'], description: 'Installateur ou archive à partager.' },
  { id: 'model-file', name: 'Fichiers 3D', icon: '🧊', tags: ['3d'], external: false, requirements: ['Export glTF (.glb)', 'Licence d’utilisation'], description: 'Partage ou vente de modèles 3D.' },
];
