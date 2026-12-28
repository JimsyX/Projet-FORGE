import type { Rule } from '@eco/core';
import { FORGE_MODULES as M, type ForgeModuleId, type Warning } from './types.ts';

/** Conclusion d'une règle de Forge. */
export type Recommendation =
  | { kind: 'tool'; id: string }
  | { kind: 'tech'; id: string }
  | { kind: 'module'; id: ForgeModuleId }
  | { kind: 'publish'; id: string }
  | { kind: 'warning'; warning: Warning };

const tools = (...ids: string[]): Recommendation[] => ids.map((id) => ({ kind: 'tool', id }));
const tech = (...ids: string[]): Recommendation[] => ids.map((id) => ({ kind: 'tech', id }));
const mods = (...ids: ForgeModuleId[]): Recommendation[] => ids.map((id) => ({ kind: 'module', id }));
const publish = (...ids: string[]): Recommendation[] => ids.map((id) => ({ kind: 'publish', id }));
const warn = (text: string, level: Warning['level'] = 'attention'): Recommendation => ({ kind: 'warning', warning: { level, text } });

/** Le moteur graphique de Forge : ce que ses jeux, ses scènes et ses objets 3D utilisent vraiment (14m). */
const FORGE_ENGINE = ['wgpu', 'rust', 'wasm', 'webgpu', 'webgl2'] as const;

/**
 * Règles de Forge : réponses → outils, technologies, modules, cibles de publication, alertes.
 * Elles constituent le premier niveau de décision ; l'IA n'intervient jamais ici.
 * Elles ne citent que des outils qui marchent (ADR-168).
 */
export const FORGE_RULES: Rule<Recommendation>[] = [
  // Socle commun à tous les projets
  {
    id: 'base',
    when: { q: 'type', answered: true },
    because: 'Socle de tout projet Forge',
    priority: 100,
    then: [
      ...tools('tool.questionnaire', 'tool.blueprint'),
      ...mods(M.core, M.ai, M.vision, M.analyse, M.architecture, M.aiDocs, M.versions, M.tests, M.prototypes, M.references, M.builder, M.update, M.security, M.documentation),
    ],
  },

  // 3D
  { id: 'model3d', when: { tag: 'type:model3d' }, because: 'Conception 3D', then: [...tools('tool.architect', 'tool.scene-editor'), ...tech(...FORGE_ENGINE, 'gltf'), ...mods(M.render)] },

  // Jeu
  { id: 'game', when: { tag: 'type:game' }, because: 'Jeu vidéo', then: [...tools('tool.game-logic', 'tool.scene-editor'), ...mods(M.render)] },
  { id: 'game-2d', when: { all: [{ tag: 'type:game' }, { tag: '2d' }] }, because: 'Jeu en 2D, par BoréalFX', then: tech(...FORGE_ENGINE) },
  { id: 'game-3d', when: { all: [{ tag: 'type:game' }, { tag: '3d' }] }, because: 'Jeu en 3D, par BoréalFX', then: [...tools('tool.architect'), ...tech(...FORGE_ENGINE, 'gltf')] },
  { id: 'physics', when: { tag: 'physics' }, because: 'Le genre ou les fonctions demandent de la physique', then: [...tools('tool.physics'), ...tech('rapier')] },
  { id: 'game-audio', when: { tag: 'type:game' }, because: 'Sons et musique du jeu', then: [...tools('tool.audio-studio'), ...tech('web-audio')] },

  // Site
  { id: 'website', when: { tag: 'type:website' }, because: 'Site web', then: [...tools('tool.site-builder'), ...tech('vite'), ...publish('web-link')] },

  // Plateformes
  { id: 'platform-web', when: { tag: 'platform:web' }, because: 'Navigateur', then: publish('web-link') },
  { id: 'platform-mobile', when: { tag: 'mobile' }, because: 'Mobile', then: tools('tool.packager-mobile') },
  { id: 'platform-android', when: { tag: 'platform:android' }, because: 'Android', then: publish('play-store') },
  { id: 'platform-desktop', when: { tag: 'desktop' }, because: 'Ordinateur', then: [...tools('tool.packager-desktop'), ...tech('tauri'), ...publish('download')] },
  { id: 'pc-stores', when: { all: [{ tag: 'type:game' }, { tag: 'desktop' }] }, because: 'Jeu sur PC', then: publish('pc-stores') },

  // Publication
  { id: 'publish', when: { tag: 'publish' }, because: 'Publication souhaitée', then: [...tools('tool.publisher'), ...mods(M.network)] },
  { id: 'publish-3d', when: { all: [{ tag: 'publish' }, { tag: 'type:model3d' }] }, because: 'Modèles publiés', then: publish('model-file') },

  // Alertes
  {
    id: 'w-budget-stores',
    when: { all: [{ tag: 'budget:free' }, { tag: 'publish' }, { tag: 'platform:android' }] },
    because: 'Budget gratuit',
    then: [warn('Google Play demande des frais d’inscription. Donner toi-même le fichier de ton jeu, ou le mettre en page web, reste gratuit.', 'info')],
  },
  {
    id: 'w-beginner-complex',
    when: { all: [{ tag: 'level:beginner' }, { score: 'complexity', gte: 5 }] },
    because: 'Projet ambitieux',
    then: [warn('Projet ambitieux pour un débutant : Forge Prototypes propose de commencer par une version réduite.', 'info')],
  },
  {
    id: 'w-short-timeline',
    when: { all: [{ score: 'time', lte: 1 }, { score: 'complexity', gte: 4 }] },
    because: 'Délai court',
    then: [warn('Un week-end est court pour ce projet : vise un prototype jouable ou une démo.', 'info')],
  },
  {
    id: 'w-commercial-license',
    when: { tag: 'goal:commercial' },
    because: 'Usage commercial',
    then: [warn('Usage commercial : Forge Security vérifiera les licences des technologies et des ressources utilisées.', 'info')],
  },
];
