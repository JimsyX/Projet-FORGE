import type { ModuleDefinition } from '@eco/core';
import { hasTag } from '../../blueprint.ts';
import { MANIFESTS } from '../../manifests.ts';
import type { Blueprint } from '../../types.ts';

export interface PrototypeStep {
  title: string;
  deliverable: string;
  tool?: string;
  days: number;
}

export interface PrototypePlan {
  goal: string;
  keep: string[];
  later: string[];
  steps: PrototypeStep[];
}

export interface PrototypesAPI {
  plan(bp: Blueprint): PrototypePlan;
}

const SPEED: Record<string, number> = { beginner: 1.5, intermediate: 1, advanced: 0.7 };

export function plan(bp: Blueprint): PrototypePlan {
  const t = (tag: string) => hasTag(bp, tag);
  const k = SPEED[String(bp.answers.experience)] ?? 1;
  const step = (title: string, deliverable: string, days: number, tool?: string): PrototypeStep => ({ title, deliverable, tool, days: Math.max(0.5, Math.round(days * k * 2) / 2) });

  const later: string[] = [];
  if (t('realtime-net')) later.push('Multijoueur / temps réel (après validation du solo)');
  if (t('payments')) later.push('Paiements (simulés dans le prototype)');
  if (t('auth')) later.push('Comptes réels (compte de démonstration dans le prototype)');
  if (t('vr')) later.push('Mode VR');
  if (t('pathtracing')) later.push('Lancer de rayons (rastérisation d’abord)');
  if (t('editor')) later.push('Éditeur intégré');
  if (bp.publishTargets.length) later.push('Publication');

  switch (bp.projectType) {
    case 'game':
      return {
        goal: 'Une minute de jeu amusante',
        keep: ['Un niveau', 'Le mécanisme principal', 'Un son de retour'],
        later,
        steps: [
          step('Personnage contrôlable', 'Un personnage qui bouge', 1, 'Logique visuelle'),
          step('Mécanisme principal', 'L’action centrale fonctionne', 2, 'Logique visuelle'),
          step('Un niveau jouable', 'Début, obstacle, fin', 2, 'Éditeur de scène'),
          step('Retours sonores et visuels', 'Sons et effets de base', 1, 'Studio audio'),
          step('Test avec 3 personnes', 'Notes de retours', 0.5),
        ],
      };
    case 'engine':
      return {
        goal: 'Afficher une scène animée à 60 images par seconde',
        keep: ['Boucle principale', 'Un triangle puis un modèle', 'Caméra'],
        later,
        steps: [
          step('Boucle et fenêtre de rendu', 'Écran effacé à chaque image', 1, 'BoréalFX'),
          step('Première géométrie', 'Un modèle affiché', 2, 'BoréalFX'),
          step('Caméra et contrôle', 'Navigation dans la scène', 1, 'BoréalFX'),
          step('Matériau personnalisé', 'Un effet visuel', 2, 'Graphe de shaders'),
          step('Mesure de performance', 'Rapport d’images par seconde', 0.5),
        ],
      };
    case 'music':
      return {
        goal: 'Une boucle de 16 mesures qui donne envie',
        keep: ['Rythme', 'Basse', 'Mélodie'],
        later: [...later, 'Mixage final et mastering'],
        steps: [
          step('Rythme', 'Boucle de batterie', 0.5, 'Studio audio'),
          step('Harmonie et basse', 'Suite d’accords', 1, 'Studio audio'),
          step('Mélodie', 'Thème principal', 1, t('recording') ? 'Enregistreur' : 'Studio audio'),
          step('Structure', 'Couplet / refrain', 1, 'Studio audio'),
        ],
      };
    case 'podcast':
      return {
        goal: 'Un épisode pilote de 10 minutes',
        keep: ['Introduction', 'Un sujet', 'Conclusion'],
        later: [...later, 'Habillage sonore complet'],
        steps: [
          step('Conducteur', 'Plan de l’épisode', 0.5),
          step('Enregistrement', 'Pistes voix', 0.5, 'Enregistreur'),
          step('Montage et nettoyage', 'Épisode monté', 1, 'Studio podcast'),
          step('Écoute test', 'Retours de 3 auditeurs', 0.5),
        ],
      };
    case 'video':
    case 'animation':
      return {
        goal: 'Une séquence de 30 secondes représentative',
        keep: ['Une scène clé', 'Le style visuel'],
        later: [...later, 'Version longue'],
        steps: [
          step('Scénarimage', 'Plans dessinés ou décrits', 1),
          step(bp.projectType === 'video' ? 'Tournage / capture' : 'Animation des personnages', 'Rushs ou animations', 2, bp.projectType === 'video' ? 'Enregistreur' : 'Animateur 2D'),
          step('Montage', 'Séquence montée', 1, 'Studio vidéo'),
          step('Export', 'Fichier vidéo', 0.5, 'Studio vidéo'),
        ],
      };
    case 'model3d':
      return {
        goal: 'Un modèle simple, propre et exporté',
        keep: ['Formes principales', 'Un matériau'],
        later: [...later, 'Détails fins et textures avancées'],
        steps: [
          step('Formes principales', 'Silhouette', 1, 'Atelier 3D'),
          step('Détails', 'Modèle détaillé', 2, 'Atelier 3D'),
          step('Matériaux', 'Rendu coloré', 1, 'Atelier 3D'),
          step('Export', t('print') ? 'Fichier STL vérifié' : 'Fichier glTF', 0.5, t('print') ? 'Export impression 3D' : 'Atelier 3D'),
        ],
      };
    case 'website':
      return {
        goal: 'Une page d’accueil en ligne',
        keep: ['Accueil', 'Contact'],
        later,
        steps: [
          step('Contenu', 'Textes et images', 1),
          step('Mise en page', 'Page d’accueil', 1, 'Constructeur de site'),
          step('Pages secondaires', 'Navigation complète', 1, 'Constructeur de site'),
          step('Mise en ligne de test', 'Lien partageable', 0.5, 'Publication'),
        ],
      };
    default:
      return {
        goal: 'Le parcours principal utilisable de bout en bout',
        keep: ['Écran d’accueil', 'La fonction principale', 'Données de démonstration'],
        later,
        steps: [
          step('Parcours utilisateur', 'Liste des écrans', 0.5),
          step('Modèle de données', 'Collections et champs', 1, 'Studio de données'),
          step('Écrans principaux', 'Maquette cliquable', 2, 'Constructeur d’interface'),
          step('Comportements', 'Fonction principale active', 2, 'Flux logiques'),
          step('Test avec 3 personnes', 'Notes de retours', 0.5),
        ],
      };
  }
}

const definition: ModuleDefinition<PrototypesAPI> = {
  manifest: MANIFESTS.prototypes,
  setup: () => ({ plan }),
};

export default definition;
