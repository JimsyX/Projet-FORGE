import type { ModuleDefinition } from '@eco/core';
import { hasTag } from '../../blueprint.ts';
import { MANIFESTS } from '../../manifests.ts';
import type { Blueprint } from '../../types.ts';

export interface Layer {
  id: string;
  name: string;
  role: string;
  components: string[];
  technologies: string[];
}

export interface Architecture {
  style: string;
  layers: Layer[];
  /** Schéma au format Mermaid. */
  diagram: string;
}

export interface ArchitectureAPI {
  design(bp: Blueprint): Architecture;
}

type LayerSpec = { id: string; name: string; role: string; components: [boolean, string][] };

function specs(bp: Blueprint): { style: string; layers: LayerSpec[] } {
  const t = (tag: string) => hasTag(bp, tag);
  switch (bp.projectType) {
    case 'music':
    case 'podcast':
      return {
        style: 'Chaîne de traitement audio',
        layers: [
          { id: 'sources', name: 'Sources', role: 'Produire le son', components: [[t('recording'), 'Enregistrement'], [t('synth') || bp.projectType === 'music', 'Instruments virtuels'], [t('samples'), 'Banque d’échantillons'], [t('midi'), 'Entrée MIDI'], [t('remote-call'), 'Appel invités']] },
          { id: 'process', name: 'Traitement', role: 'Effets et mixage', components: [[true, 'Pistes et ligne de temps'], [true, 'Effets'], [true, 'Mixage'], [t('type:podcast'), 'Nettoyage de la voix']] },
          { id: 'export', name: 'Export', role: 'Fichiers finaux', components: [[true, 'Master'], [t('audio-stems'), 'Stems'], [t('audio-loop'), 'Boucles de jeu'], [t('type:podcast'), 'Épisodes + flux RSS']] },
        ],
      };
    case 'video':
    case 'animation':
      return {
        style: 'Pipeline de production média',
        layers: [
          { id: 'media', name: 'Médias', role: 'Rassembler les sources', components: [[true, 'Bibliothèque de médias'], [t('recording'), 'Capture'], [t('animation') || t('type:animation'), 'Animations 2D']] },
          { id: 'timeline', name: 'Montage', role: 'Organiser dans le temps', components: [[true, 'Ligne de temps'], [t('video-fx'), 'Effets et transitions'], [t('subtitles'), 'Sous-titres'], [t('color-grading'), 'Étalonnage']] },
          { id: 'encode', name: 'Rendu & export', role: 'Produire les fichiers', components: [[true, 'File de rendu'], [true, 'Encodage multi-formats']] },
        ],
      };
    case 'model3d':
      return {
        style: 'Pipeline de création 3D',
        layers: [
          { id: 'model', name: 'Modélisation', role: 'Créer les formes', components: [[true, 'Formes et maillages'], [true, 'Matériaux et textures']] },
          { id: 'scene', name: 'Scène', role: 'Composer', components: [[true, 'Lumières et caméras']] },
          { id: 'export', name: 'Export', role: 'Livrer', components: [[true, 'Fichier .glb']] },
        ],
      };
    case 'game':
      return {
        style: 'Architecture entité-composant (ECS) avec boucle de jeu',
        layers: [
          { id: 'content', name: 'Contenu', role: 'Niveaux, personnages, sons', components: [[true, 'Scènes et niveaux'], [t('3d'), 'Modèles 3D'], [t('2d'), 'Sprites'], [true, 'Sons et musique'], [t('narrative'), 'Dialogues']] },
          { id: 'logic', name: 'Logique', role: 'Règles du jeu', components: [[true, 'Boucle de jeu'], [true, 'Logique visuelle (blocs)'], [t('physics'), 'Physique'], [true, 'Partie gardée et records']] },
          { id: 'render', name: 'Rendu', role: 'Afficher', components: [[true, 'Caméra et rendu'], [true, 'Interface (HUD, menus)']] },
          { id: 'platform', name: 'Plateformes', role: 'Distribuer', components: [[true, 'Version web'], [t('mobile'), 'Paquet mobile'], [t('desktop'), 'Paquet PC']] },
        ],
      };
    case 'engine':
      return {
        style: 'Moteur modulaire piloté par un graphe de rendu',
        layers: [
          { id: 'kernel', name: 'Noyau', role: 'Boucle, ressources, ECS', components: [[true, 'Boucle principale'], [true, 'Gestion des ressources'], [true, 'Entités et composants']] },
          { id: 'render', name: 'Rendu', role: 'Graphe de passes', components: [[true, 'Graphe de rendu'], [t('lighting'), 'Éclairage et ombres'], [t('postfx'), 'Post-traitement'], [t('shaders'), 'Graphe de shaders'], [t('pathtracing'), 'Lancer de rayons']] },
          { id: 'sim', name: 'Simulation', role: 'Mouvement et effets', components: [[t('physics'), 'Physique'], [t('particles'), 'Particules']] },
          { id: 'tools', name: 'Outils', role: 'Pour les créateurs', components: [[t('editor'), 'Éditeur intégré'], [true, 'Profilage des performances']] },
          { id: 'backend', name: 'Back-ends GPU', role: 'Accès matériel', components: [[true, 'WebGPU'], [true, 'Repli WebGL 2']] },
        ],
      };
    case 'website':
      return {
        style: 'Site en pages simples, sans serveur',
        layers: [
          { id: 'content', name: 'Contenu', role: 'Textes, images, pages', components: [[true, 'Pages et blocs'], [true, 'Photos']] },
          { id: 'ui', name: 'Présentation', role: 'Thème et mise en page', components: [[true, 'Thème'], [true, 'Navigation']] },
          { id: 'delivery', name: 'Diffusion', role: 'Mise en ligne', components: [[true, 'Une page ou une archive à mettre en ligne'], [true, 'Photos allégées']] },
        ],
      };
    default:
      return {
        style: 'Application en couches (interface · logique · données · services)',
        layers: [
          { id: 'ui', name: 'Interface', role: 'Écrans et navigation', components: [[true, 'Écrans (constructeur visuel)'], [true, 'Thème et accessibilité']] },
          { id: 'logic', name: 'Logique', role: 'Comportements', components: [[true, 'Flux logiques'], [t('offline'), 'Synchronisation hors ligne']] },
          { id: 'data', name: 'Données', role: 'Collections et stockage', components: [[true, 'Modèle de données'], [t('storage-local') || t('offline'), 'Stockage sur l’appareil'], [t('storage-cloud'), 'Base en ligne']] },
          { id: 'services', name: 'Services', role: 'Fonctions connectées', components: [[t('auth'), 'Comptes'], [t('payments'), 'Paiements'], [t('notifications'), 'Notifications'], [t('realtime-net'), 'Temps réel'], [t('media-upload'), 'Médias'], [t('map'), 'Carte']] },
          { id: 'platform', name: 'Plateformes', role: 'Empaquetage', components: [[true, 'Web / PWA'], [t('mobile') || t('type:app-mobile'), 'Android / iOS'], [t('desktop') || t('type:app-desktop'), 'Bureau']] },
        ],
      };
  }
}

const LAYER_TECH: Record<string, string[]> = {
  sources: ['audio'], process: ['audio'], export: ['format', 'video'], media: ['video', 'audio'], timeline: ['video'],
  encode: ['video', 'format'], model: ['3d'], scene: ['3d', 'rendu'], content: ['3d', 'format'], logic: ['physique'],
  render: ['rendu', '3d'], platform: ['plateforme'], kernel: ['plateforme'], sim: ['physique'],
  tools: ['interface'], backend: ['rendu'], ui: ['interface'], data: ['données'], services: ['réseau', 'sécurité', 'paiement'],
  delivery: ['plateforme'],
};

export function design(bp: Blueprint): Architecture {
  const { style, layers: raw } = specs(bp);
  const used = new Set<string>();
  const layers: Layer[] = raw
    .map((l) => {
      const technologies = bp.technologies
        .filter((t) => (LAYER_TECH[l.id] ?? []).includes(t.item.category) && !used.has(t.item.id))
        .map((t) => (used.add(t.item.id), t.item.name));
      return { id: l.id, name: l.name, role: l.role, components: l.components.filter(([on]) => on).map(([, c]) => c), technologies };
    })
    .filter((l) => l.components.length > 0);

  const lines = ['flowchart LR'];
  for (const l of layers) lines.push(`  ${l.id}["${l.name}<br/><small>${l.components.slice(0, 3).join(' · ')}</small>"]`);
  for (let i = 0; i < layers.length - 1; i++) lines.push(`  ${layers[i]!.id} --> ${layers[i + 1]!.id}`);
  return { style, layers, diagram: lines.join('\n') };
}

const definition: ModuleDefinition<ArchitectureAPI> = {
  manifest: MANIFESTS.architecture,
  setup: () => ({ design }),
};

export default definition;
