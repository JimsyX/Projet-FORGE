import type { AnswerValue, CatalogEntry, TaskInfo } from '@eco/core';

/** Identifiants des modules de Forge. */
export const FORGE_MODULES = {
  core: 'forge.core',
  ai: 'forge.ai',
  vision: 'forge.ai.vision',
  analyse: 'forge.ai.analyse',
  architecture: 'forge.ai.architecture',
  aiDocs: 'forge.ai.documentation',
  versions: 'forge.ai.versions',
  tests: 'forge.ai.tests',
  prototypes: 'forge.ai.prototypes',
  references: 'forge.ai.references',
  builder: 'forge.builder',
  data: 'forge.data',
  update: 'forge.update',
  network: 'forge.network',
  render: 'forge.render',
  security: 'forge.security',
  documentation: 'forge.documentation',
} as const;

export type ForgeModuleId = (typeof FORGE_MODULES)[keyof typeof FORGE_MODULES];

export type ProjectTypeId =
  | 'music'
  | 'video'
  | 'model3d'
  | 'game'
  | 'engine'
  | 'app-web'
  | 'app-mobile'
  | 'app-desktop'
  | 'website'
  | 'animation'
  | 'podcast';

export interface ProjectType extends CatalogEntry {
  id: ProjectTypeId;
  icon: string;
  description: string;
  /**
   * Forge mène ce type de projet jusqu'à un résultat : il est proposé (ADR-168). Les autres restent
   * connus, pour ouvrir, exporter et synchroniser les projets déjà créés, mais ne sont plus proposés.
   */
  ready: boolean;
}

export type TechCategory =
  | 'audio'
  | 'video'
  | '3d'
  | 'rendu'
  | 'physique'
  | 'interface'
  | 'données'
  | 'réseau'
  | 'plateforme'
  | 'sécurité'
  | 'paiement'
  | 'format';

/** Technologie sous-jacente que Forge pilote pour l'utilisateur (il n'a jamais à la coder). */
export interface Technology extends CatalogEntry {
  category: TechCategory;
  url: string;
  license: string;
  /** Service tiers payant ou soumis à compte. */
  external?: boolean;
}

/** « prévu » ne se trouve plus que dans les plans d'avant l'ADR-168 : Forge ne montre que ce qui marche. */
export type ToolMaturity = 'disponible' | 'prototype' | 'prévu';

/** Outil (studio) de Forge : l'interface sans code qui produit une partie du projet. */
export interface ForgeTool extends CatalogEntry {
  icon: string;
  version: string;
  maturity: ToolMaturity;
  technologies: string[];
  /** Module Forge qui héberge l'outil. */
  module: ForgeModuleId;
}

export interface PublishTarget extends CatalogEntry {
  icon: string;
  requirements: string[];
  /** Nécessite un compte ou des frais auprès d'un tiers. */
  external: boolean;
}

export interface Reason {
  ruleId: string;
  because?: string;
}

export interface Recommended<T> {
  item: T;
  reasons: Reason[];
}

export interface Warning {
  level: 'info' | 'attention';
  text: string;
}

/** Plan technique d'un projet, produit à partir du questionnaire. */
export interface Blueprint {
  questionnaireVersion: string;
  projectType: ProjectTypeId;
  answers: Record<string, AnswerValue>;
  tags: string[];
  scores: Record<string, number>;
  tools: Recommended<ForgeTool>[];
  technologies: Recommended<Technology>[];
  modules: Recommended<ForgeModuleId>[];
  publishTargets: Recommended<PublishTarget>[];
  warnings: Warning[];
  createdAt: string;
}

export interface Project {
  id: string;
  name: string;
  version: string;
  blueprint: Blueprint;
  /** Contenu libre du projet (scènes, pistes, écrans…), géré par les outils. */
  content: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

/** Événements propres à Forge. */
export type ForgeEvents = {
  'forge:project:created': { id: string; name: string };
  'forge:project:updated': { id: string; from: string; to: string };
  'forge:project:removed': { id: string };
  'forge:blueprint:ready': { projectType: ProjectTypeId; tools: number };
  'forge:render:task': TaskInfo;
};
