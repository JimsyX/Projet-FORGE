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

  // Musique & audio
  { id: 'music', when: { tag: 'type:music' }, because: 'Projet musical', then: [...tools('tool.audio-studio'), ...tech('web-audio', 'tone-js'), ...mods(M.render)] },
  { id: 'recording', when: { tag: 'recording' }, because: 'Enregistrement demandé', then: [...tools('tool.recorder'), ...tech('media-recorder')] },
  { id: 'midi', when: { tag: 'midi' }, because: 'Clavier MIDI', then: [...tools('tool.midi'), ...tech('web-midi')] },
  { id: 'music-export', when: { any: [{ tag: 'type:music' }, { tag: 'type:podcast' }] }, because: 'Export audio multi-formats', then: tech('ffmpeg-wasm') },
  { id: 'podcast', when: { tag: 'type:podcast' }, because: 'Podcast', then: [...tools('tool.podcast'), ...tech('web-audio', 'rss'), ...mods(M.render)] },
  { id: 'remote-call', when: { tag: 'remote-call' }, because: 'Invités à distance', then: [...tools('tool.realtime'), ...tech('webrtc')] },

  // Vidéo
  { id: 'video', when: { tag: 'type:video' }, because: 'Projet vidéo', then: [...tools('tool.video-editor'), ...tech('webcodecs', 'ffmpeg-wasm'), ...mods(M.render)] },
  { id: 'subtitles', when: { tag: 'subtitles' }, because: 'Sous-titres demandés', then: [...tools('tool.subtitles'), ...tech('webvtt')] },
  { id: 'color', when: { tag: 'color-grading' }, because: 'Étalonnage demandé', then: [...tools('tool.color'), ...tech('webgpu')] },

  // 3D
  { id: 'model3d', when: { tag: 'type:model3d' }, because: 'Conception 3D', then: [...tools('tool.architect', 'tool.modeler-3d', 'tool.scene-editor'), ...tech(...FORGE_ENGINE, 'gltf'), ...mods(M.render)] },
  { id: 'print', when: { tag: 'print' }, because: 'Impression 3D', then: [...tools('tool.print-3d'), ...tech('stl'), ...publish('model-file')] },
  { id: 'vr', when: { tag: 'vr' }, because: 'Réalité virtuelle', then: [...tools('tool.xr'), ...tech('webxr')] },

  // 2D & animation
  { id: 'animation', when: { any: [{ tag: 'type:animation' }, { tag: 'animation' }] }, because: 'Animation', then: [...tools('tool.animator-2d'), ...tech('lottie'), ...mods(M.render)] },
  { id: '2d-render', when: { all: [{ tag: '2d' }, { any: [{ tag: 'type:game' }, { tag: 'type:engine' }] }] }, because: 'Rendu 2D par le moteur de Forge', then: tech(...FORGE_ENGINE) },
  { id: '2d-animation', when: { all: [{ tag: '2d' }, { tag: 'type:animation' }] }, because: 'Dessin animé en 2D', then: tech('pixijs') },

  // Jeu
  { id: 'game', when: { tag: 'type:game' }, because: 'Jeu vidéo', then: [...tools('tool.game-logic', 'tool.scene-editor'), ...mods(M.render, M.data)] },
  { id: 'game-3d', when: { all: [{ tag: 'type:game' }, { tag: '3d' }] }, because: 'Jeu en 3D, par le moteur de Forge', then: [...tools('tool.modeler-3d'), ...tech(...FORGE_ENGINE, 'gltf')] },
  { id: 'physics', when: { tag: 'physics' }, because: 'Le genre ou les fonctions demandent de la physique', then: [...tools('tool.physics'), ...tech('rapier')] },
  { id: 'game-audio', when: { tag: 'type:game' }, because: 'Sons et musique du jeu', then: [...tools('tool.audio-studio'), ...tech('web-audio')] },

  // Moteur graphique
  { id: 'engine', when: { tag: 'type:engine' }, because: 'Moteur graphique', then: [...tools('tool.engine-lab', 'tool.shader-graph'), ...tech('webgpu', 'wgsl', 'webgl2', 'wasm'), ...mods(M.render)] },
  { id: 'engine-3d', when: { all: [{ tag: 'type:engine' }, { tag: '3d' }] }, because: 'Moteur 3D', then: [...tools('tool.scene-editor'), ...tech('gltf')] },
  { id: 'engine-editor', when: { all: [{ tag: 'type:engine' }, { tag: 'editor' }] }, because: 'Éditeur intégré au moteur', then: [...tools('tool.ui-builder'), ...tech('react')] },
  {
    id: 'pathtracing',
    when: { tag: 'pathtracing' },
    because: 'Lancer de rayons',
    then: [warn('Le rendu photoréaliste exige un GPU récent compatible WebGPU ; Forge prévoira un mode de secours plus simple.')],
  },

  // Applications & sites
  { id: 'app', when: { tag: 'app' }, because: 'Application', then: [...tools('tool.ui-builder', 'tool.logic-flows'), ...tech('react', 'vite'), ...mods(M.data)] },
  { id: 'website', when: { tag: 'type:website' }, because: 'Site web', then: [...tools('tool.site-builder'), ...tech('vite'), ...publish('web-link')] },
  { id: 'data', when: { any: [{ tag: 'data' }, { tag: 'app' }] }, because: 'Données structurées', then: [...tools('tool.data-studio'), ...mods(M.data)] },
  { id: 'storage-local', when: { any: [{ tag: 'storage-local' }, { tag: 'offline' }] }, because: 'Données sur l’appareil', then: tech('indexeddb') },
  { id: 'storage-sql', when: { all: [{ tag: 'data' }, { score: 'complexity', gte: 4 }] }, because: 'Données nombreuses et liées', then: tech('sqlite-wasm') },
  { id: 'offline', when: { tag: 'offline' }, because: 'Fonctionnement hors ligne', then: [...tech('pwa'), ...publish('pwa')] },
  { id: 'auth', when: { tag: 'auth' }, because: 'Comptes utilisateurs', then: [...tools('tool.accounts'), ...tech('webauthn', 'web-crypto'), ...mods(M.network)] },
  { id: 'payments', when: { tag: 'payments' }, because: 'Paiements', then: [...tools('tool.payments'), ...tech('stripe'), ...mods(M.network)] },
  { id: 'notifications', when: { tag: 'notifications' }, because: 'Notifications', then: [...tools('tool.notifications'), ...tech('web-push'), ...mods(M.network)] },
  { id: 'map', when: { tag: 'map' }, because: 'Carte / géolocalisation', then: tech('geolocation') },
  { id: 'media-upload', when: { tag: 'media-upload' }, because: 'Envoi de médias', then: [...tech('webcodecs'), ...mods(M.render)] },

  // Réseau & temps réel
  { id: 'realtime', when: { tag: 'realtime-net' }, because: 'Temps réel en ligne', then: [...tools('tool.realtime'), ...tech('websocket', 'webrtc'), ...mods(M.network)] },
  { id: 'cloud', when: { tag: 'storage-cloud' }, because: 'Données synchronisées en ligne', then: [...mods(M.network)] },

  // Plateformes
  { id: 'platform-web', when: { tag: 'platform:web' }, because: 'Navigateur', then: publish('web-link') },
  { id: 'platform-mobile', when: { any: [{ tag: 'mobile' }, { tag: 'type:app-mobile' }] }, because: 'Mobile', then: [...tools('tool.packager-mobile'), ...tech('capacitor', 'pwa')] },
  { id: 'platform-android', when: { any: [{ tag: 'platform:android' }, { all: [{ tag: 'type:app-mobile' }, { not: { tag: 'platform:ios' } }] }] }, because: 'Android', then: publish('play-store') },
  { id: 'platform-ios', when: { any: [{ tag: 'platform:ios' }, { all: [{ tag: 'type:app-mobile' }, { not: { tag: 'platform:android' } }] }] }, because: 'iOS', then: publish('app-store') },
  { id: 'platform-desktop', when: { any: [{ tag: 'desktop' }, { tag: 'type:app-desktop' }] }, because: 'Ordinateur', then: [...tools('tool.packager-desktop'), ...tech('tauri'), ...publish('download')] },
  { id: 'pc-stores', when: { all: [{ tag: 'type:game' }, { tag: 'desktop' }] }, because: 'Jeu sur PC', then: publish('pc-stores') },

  // Publication
  { id: 'publish', when: { tag: 'publish' }, because: 'Publication souhaitée', then: [...tools('tool.publisher'), ...mods(M.network)] },
  { id: 'publish-video', when: { all: [{ tag: 'publish' }, { tag: 'type:video' }] }, because: 'Vidéo publiée', then: publish('video-platforms') },
  { id: 'publish-music', when: { all: [{ tag: 'publish' }, { tag: 'type:music' }] }, because: 'Musique publiée', then: publish('audio-platforms') },
  { id: 'publish-podcast', when: { tag: 'type:podcast' }, because: 'Podcast', then: publish('podcast-feed') },
  { id: 'publish-3d', when: { all: [{ tag: 'publish' }, { tag: 'type:model3d' }] }, because: 'Modèles publiés', then: publish('model-file') },
  { id: 'publish-web-default', when: { all: [{ tag: 'publish' }, { any: [{ tag: 'type:app-web' }, { tag: 'type:animation' }, { tag: 'type:engine' }] }] }, because: 'Diffusion par lien', then: publish('web-link') },

  // Alertes
  {
    id: 'w-personal-data',
    when: { tag: 'personal-data' },
    because: 'Données personnelles',
    then: [warn('Tu collecteras des données personnelles : Forge Security préparera une politique de confidentialité et le consentement (RGPD).')],
  },
  {
    id: 'w-budget-stores',
    when: { all: [{ tag: 'budget:free' }, { any: [{ tag: 'platform:ios' }, { tag: 'payments' }, { tag: 'type:app-mobile' }] }] },
    because: 'Budget gratuit',
    then: [warn('Certains services demandés sont payants (compte Apple Developer, commissions de paiement). Une PWA gratuite est proposée en alternative.')],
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
    id: 'w-multiplayer-scale',
    when: { all: [{ tag: 'realtime-net' }, { tag: 'scale' }] },
    because: 'Temps réel à grande échelle',
    then: [warn('Le temps réel pour le grand public nécessite des serveurs : Forge Network dimensionnera l’hébergement.')],
  },
  {
    id: 'w-commercial-license',
    when: { tag: 'goal:commercial' },
    because: 'Usage commercial',
    then: [warn('Usage commercial : Forge Security vérifiera les licences des technologies et des ressources utilisées.', 'info')],
  },
];
