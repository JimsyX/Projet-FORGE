import { createKernel, type AIProvider, type Gate, type Kernel, type LogLevel, type StorageAdapter, type UpdateSource } from '@eco/core';
import { FORGE_MODULE_SOURCES } from './modules/index.ts';
import { builtinReleaseSource } from './releases/index.ts';
import { FORGE_MODULES as M, type ForgeEvents } from './types.ts';
import type { ForgeCoreAPI } from './modules/core.ts';
import type { ForgeAIAPI } from './modules/ai/index.ts';
import type { ForgeBuilderAPI } from './modules/builder.ts';
import type { ForgeDataAPI } from './modules/data.ts';
import type { ForgeUpdateAPI } from './modules/update.ts';
import type { ForgeNetworkAPI } from './modules/network.ts';
import type { ForgeRenderAPI } from './modules/render.ts';
import type { ForgeSecurityAPI } from './modules/security.ts';
import type { ForgeDocumentationAPI } from './modules/documentation.ts';

export * from './types.ts';
export * from './catalog/index.ts';
export { MANIFESTS } from './manifests.ts';
export { FORGE_QUESTIONNAIRE } from './questionnaire.ts';
export { FORGE_RULES, type Recommendation } from './rules.ts';
export { createBlueprint, hasTag, hasTool, hasModule } from './blueprint.ts';
export { toBlueprintV1, fromBlueprintV1, slugify, type IntakeRecord } from './blueprint-v1.ts';
export { answerLabel, answerLabels } from './labels.ts';
export { isReadyType, livePlan } from './live.ts';
export {
  STARTERS,
  MAX_QUICK_QUESTIONS,
  starter,
  understandIdea,
  guessType,
  suggestName,
  normalizeIdea,
  beginnerDefault,
  completeWithDefaults,
  nextQuickQuestion,
  type Starter,
  type Understanding,
  type IdeaFinding,
} from './starters.ts';
export { validateProject } from './project-check.ts';
export { BUILTIN_RELEASES } from './releases/index.ts';
export { FORGE_MODULE_SOURCES } from './modules/index.ts';
export type { ForgeCoreAPI, ProjectPatch } from './modules/core.ts';
export type { ForgeAIAPI, Dossier, Answer, AISettings } from './modules/ai/index.ts';
export type { Vision } from './modules/ai/vision.ts';
export type { Analysis, Risk } from './modules/ai/analyse.ts';
export type { Architecture, Layer } from './modules/ai/architecture.ts';
export type { Milestone, ChangeKind, VersionsAPI } from './modules/ai/versions.ts';
export type { TestCategory } from './modules/ai/tests.ts';
export type { PrototypePlan, PrototypeStep } from './modules/ai/prototypes.ts';
export type { Reference } from './modules/ai/references.ts';
export type { ForgeBuilderAPI, BuildStage, VirtualFile } from './modules/builder.ts';
export type { ForgeDataAPI, DataModel, Collection, Field } from './modules/data.ts';
export type { ForgeUpdateAPI } from './modules/update.ts';
export type { ForgeNetworkAPI, PublishStep, Publisher } from './modules/network.ts';
export type { ForgeRenderAPI } from './modules/render.ts';
export type { ForgeSecurityAPI, Finding } from './modules/security.ts';
export type { ForgeDocumentationAPI, DocPage } from './modules/documentation.ts';

export interface ForgeOptions {
  storage?: StorageAdapter;
  updateSources?: UpdateSource[];
  aiProvider?: AIProvider;
  logLevel?: LogLevel;
  /** Porte d'autorisation (Forge Control). Sans porte, tout est autorisé : réservé aux tests. */
  gate?: Gate;
}

export interface Forge {
  kernel: Kernel<ForgeEvents>;
  /** Démarre Forge : seuls les modules demandés sont chargés (tous par défaut). */
  start(modules?: 'all' | string[]): Promise<void>;
  /** Active un module à la demande et renvoie son API. */
  load<T>(id: string): Promise<T>;
  core(): ForgeCoreAPI;
  ai(): ForgeAIAPI;
  builder(): ForgeBuilderAPI;
  data(): ForgeDataAPI;
  update(): ForgeUpdateAPI;
  network(): ForgeNetworkAPI;
  render(): ForgeRenderAPI;
  security(): ForgeSecurityAPI;
  documentation(): ForgeDocumentationAPI;
}

/** Crée une instance de Forge branchée sur le cerveau commun. */
export function createForge(options: ForgeOptions = {}): Forge {
  const kernel = createKernel<ForgeEvents>({
    app: 'forge',
    modules: FORGE_MODULE_SOURCES,
    storage: options.storage,
    updateSources: [builtinReleaseSource(), ...(options.updateSources ?? [])],
    logLevel: options.logLevel,
    gate: options.gate,
  });
  const api = <T>(id: string) => () => kernel.registry.api<T>(id);

  return {
    kernel,
    async start(modules = 'all') {
      await kernel.start({ activate: modules });
      if (options.aiProvider) kernel.registry.tryApi<ForgeAIAPI>(M.ai)?.setProvider(options.aiProvider);
    },
    load: (id) => kernel.registry.activate(id),
    core: api<ForgeCoreAPI>(M.core),
    ai: api<ForgeAIAPI>(M.ai),
    builder: api<ForgeBuilderAPI>(M.builder),
    data: api<ForgeDataAPI>(M.data),
    update: api<ForgeUpdateAPI>(M.update),
    network: api<ForgeNetworkAPI>(M.network),
    render: api<ForgeRenderAPI>(M.render),
    security: api<ForgeSecurityAPI>(M.security),
    documentation: api<ForgeDocumentationAPI>(M.documentation),
  };
}
