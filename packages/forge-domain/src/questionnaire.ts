import type { Condition, QuestionnaireDefinition } from '@eco/core';
import { READY_TYPES } from './catalog/index.ts';

const isType = (...types: string[]): Condition => ({ q: 'type', in: types });
/** Complexité de départ de chaque type de projet. */
const BASE_COMPLEXITY: Partial<Record<string, number>> = { game: 3, model3d: 2 };

/**
 * Questionnaire de démarrage de Forge.
 * Les réponses produisent des étiquettes (« audio », « network »…) et des scores
 * (« complexity »), que les règles transforment en outils et technologies.
 * Ce sont des données : on peut ajouter des questions sans toucher au code.
 * Version 2 : seulement les choix que Forge sait mener jusqu'au bout (ADR-168).
 */
export const FORGE_QUESTIONNAIRE: QuestionnaireDefinition = {
  id: 'forge.start',
  version: '2.0.0',
  title: 'Nouveau projet',
  description: 'Quelques questions pour que Forge choisisse les bons outils à ta place.',
  questions: [
    {
      id: 'type',
      section: 'Projet',
      text: 'Que veux-tu créer ?',
      kind: 'single',
      options: READY_TYPES.map((t) => ({
        value: t.id,
        label: t.name,
        icon: t.icon,
        description: t.description,
        tags: [`type:${t.id}`, ...t.tags],
        scores: { complexity: BASE_COMPLEXITY[t.id] ?? 1 },
      })),
    },
    {
      id: 'pitch',
      section: 'Projet',
      text: 'Décris ton idée en une phrase',
      help: 'Facultatif. Forge s’en sert pour rédiger la vision et la documentation.',
      kind: 'text',
      required: false,
    },
    {
      id: 'goal',
      section: 'Projet',
      text: 'Quel est l’objectif principal ?',
      kind: 'single',
      options: [
        { value: 'personal', label: 'Pour le plaisir', icon: '🌱', tags: ['goal:personal'] },
        { value: 'learning', label: 'Pour apprendre', icon: '📚', tags: ['goal:learning'] },
        { value: 'portfolio', label: 'Pour mon portfolio', icon: '🗂️', tags: ['goal:portfolio'] },
        { value: 'commercial', label: 'Pour le vendre / en vivre', icon: '💼', tags: ['goal:commercial'], scores: { complexity: 1 } },
        { value: 'community', label: 'Pour une communauté (libre)', icon: '🤝', tags: ['goal:community'] },
      ],
    },
    {
      id: 'experience',
      section: 'Projet',
      text: 'Quelle est ton expérience dans ce domaine ?',
      kind: 'single',
      options: [
        { value: 'beginner', label: 'Débutant', icon: '🐣', tags: ['level:beginner'] },
        { value: 'intermediate', label: 'Intermédiaire', icon: '🧗', tags: ['level:intermediate'] },
        { value: 'advanced', label: 'Avancé', icon: '🦅', tags: ['level:advanced'] },
      ],
    },

    // — 3D —
    {
      id: 'model_usage',
      section: '3D',
      text: 'À quoi serviront tes modèles 3D ?',
      kind: 'multi',
      when: isType('model3d'),
      options: [
        { value: 'game', label: 'Dans un jeu', icon: '🎮', tags: ['game-asset'] },
        { value: 'viz', label: 'Visualisation (produit, architecture)', icon: '🏠', tags: ['viz'] },
      ],
    },

    // — Jeu —
    {
      id: 'game_dimension',
      section: 'Jeu',
      text: 'Ton jeu sera en…',
      kind: 'single',
      when: isType('game'),
      options: [
        { value: '2d', label: '2D', icon: '🟦', tags: ['2d'] },
        { value: '3d', label: '3D', icon: '🧊', tags: ['3d'], scores: { complexity: 2 } },
      ],
    },
    {
      id: 'game_genre',
      section: 'Jeu',
      text: 'Quel genre ?',
      kind: 'single',
      when: isType('game'),
      options: [
        { value: 'platformer', label: 'Plateforme', tags: ['physics'] },
        { value: 'adventure', label: 'Aventure / RPG', tags: ['narrative'], scores: { complexity: 1 } },
        { value: 'puzzle', label: 'Réflexion / puzzle' },
        { value: 'racing', label: 'Course', tags: ['physics'] },
        { value: 'shooter', label: 'Action / tir', tags: ['physics'] },
        { value: 'simulation', label: 'Simulation / gestion', scores: { complexity: 1 } },
        { value: 'narrative', label: 'Narratif / visual novel', tags: ['narrative'] },
      ],
    },

    // — Site —
    {
      id: 'site_kind',
      section: 'Site',
      text: 'Quel genre de site ?',
      kind: 'single',
      when: isType('website'),
      options: [
        { value: 'showcase', label: 'Vitrine' },
        { value: 'portfolio', label: 'Portfolio' },
        { value: 'blog', label: 'Blog' },
        { value: 'shop', label: 'Produits à présenter', description: 'Sans paiement en ligne : tes clients te contactent.' },
        { value: 'docs', label: 'Documentation' },
      ],
    },

    // — Plateformes —
    {
      id: 'platforms',
      section: 'Diffusion',
      text: 'Sur quels appareils doit-il fonctionner ?',
      kind: 'multi',
      when: isType('game'),
      options: [
        { value: 'web', label: 'Navigateur', icon: '🌐', tags: ['platform:web'] },
        { value: 'android', label: 'Android', icon: '🤖', tags: ['platform:android', 'mobile'] },
        { value: 'windows', label: 'Windows', icon: '🪟', tags: ['platform:windows', 'desktop'] },
        { value: 'linux', label: 'Linux', icon: '🐧', tags: ['platform:linux', 'desktop'] },
      ],
    },
    {
      id: 'audience',
      section: 'Diffusion',
      text: 'Pour combien de personnes ?',
      kind: 'single',
      options: [
        { value: 'me', label: 'Moi seulement', scores: { reach: 0 } },
        { value: 'friends', label: 'Mes proches (< 100)', scores: { reach: 1 } },
        { value: 'community', label: 'Une communauté (< 10 000)', scores: { reach: 2 } },
        { value: 'public', label: 'Le grand public', tags: ['scale'], scores: { reach: 3, complexity: 1 } },
      ],
    },
    {
      id: 'publish',
      section: 'Diffusion',
      text: 'Veux-tu publier le projet ?',
      kind: 'boolean',
      when: { not: { q: 'audience', eq: 'me' } },
      tagsIfTrue: ['publish'],
    },

    // — Organisation —
    {
      id: 'team',
      section: 'Organisation',
      text: 'Travailles-tu seul ou en équipe ?',
      kind: 'single',
      options: [
        { value: 'solo', label: 'Seul', icon: '🧑' },
        { value: 'small', label: 'Petite équipe (2–5)', icon: '👥', tags: ['team'] },
        { value: 'large', label: 'Équipe (6 et plus)', icon: '🏢', tags: ['team', 'team-large'], scores: { complexity: 1 } },
      ],
    },
    {
      id: 'budget',
      section: 'Organisation',
      text: 'Quel budget pour des services externes ?',
      kind: 'single',
      options: [
        { value: 'free', label: 'Gratuit uniquement', tags: ['budget:free'] },
        { value: 'small', label: 'Petit budget', tags: ['budget:small'] },
        { value: 'open', label: 'Pas de contrainte', tags: ['budget:open'] },
      ],
    },
    {
      id: 'timeline',
      section: 'Organisation',
      text: 'En combien de temps aimerais-tu un premier résultat ?',
      kind: 'single',
      options: [
        { value: 'weekend', label: 'Un week-end', scores: { time: 1 } },
        { value: 'month', label: 'Un mois', scores: { time: 4 } },
        { value: 'quarter', label: 'Trois mois', scores: { time: 12 } },
        { value: 'long', label: 'Plus longtemps', scores: { time: 26 } },
      ],
    },
  ],
};
