// Passerelle entre le plan issu du questionnaire (« intake ») et le format Blueprint v1.
// Import de types uniquement : aucun code de validation n'est ajouté au démarrage de Forge.
import type { AnswerValue } from '@eco/core';
import type { BlueprintV1, BrandId, Platform } from '@eco/contracts';
import type { ForgeCatalogs } from './catalog/index.ts';
import { answerLabel } from './labels.ts';
import { RETIRED_TARGETS, RETIRED_TOOLS } from './live.ts';
import { MANIFESTS } from './manifests.ts';
import { FORGE_QUESTIONNAIRE } from './questionnaire.ts';
import type { Blueprint, ForgeModuleId, Project, ProjectTypeId, Reason, Warning } from './types.ts';

const PLATFORMS: readonly Platform[] = ['windows', 'linux', 'macos', 'web', 'android', 'ios'];
const MODULE_VERSIONS = new Map(Object.values(MANIFESTS).map((m) => [m.id, m.version]));

/** Données complètes du questionnaire, conservées dans « x-intake » : la conversion est sans perte. */
export interface IntakeRecord {
  questionnaire: string;
  questionnaireVersion: string;
  projectType: ProjectTypeId;
  answers: Record<string, AnswerValue>;
  tags: string[];
  scores: Record<string, number>;
  tools: { id: string; reasons: Reason[] }[];
  technologies: { id: string; reasons: Reason[] }[];
  modules: { id: ForgeModuleId; reasons: Reason[] }[];
  publishTargets: { id: string; reasons: Reason[] }[];
  warnings: Warning[];
  createdAt: string;
}

export const slugify = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'projet';

/** Projet Forge → Blueprint v1 (identité, objectifs, modules, technologies, plateformes, provenance). */
export function toBlueprintV1(project: Project, options: { brand?: BrandId } = {}): BlueprintV1 {
  const bp = project.blueprint;
  const pitch = typeof bp.answers.pitch === 'string' && bp.answers.pitch.trim() ? bp.answers.pitch.trim() : undefined;
  const goal = answerLabel(bp, 'goal');

  const toolModules = bp.tools.map(({ item }) => ({ id: `m.${item.id}`, ref: item.id, version: `^${item.version}` }));
  const forgeModules = bp.modules.map(({ item }) => ({ id: `m.${item}`, ref: item, version: `^${MODULE_VERSIONS.get(item) ?? '1.0.0'}` }));
  const declared = new Set([...toolModules, ...forgeModules].map((m) => m.id));
  const relations = bp.tools
    .filter(({ item }) => declared.has(`m.${item.module}`))
    .map(({ item }) => ({ from: `m.${item.id}`, to: `m.${item.module}`, kind: 'depends-on' as const }));

  const platforms = (Array.isArray(bp.answers.platforms) ? bp.answers.platforms : [])
    .filter((p): p is Platform => typeof p === 'string' && (PLATFORMS as readonly string[]).includes(p));

  const intake: IntakeRecord = {
    questionnaire: FORGE_QUESTIONNAIRE.id,
    questionnaireVersion: bp.questionnaireVersion,
    projectType: bp.projectType,
    answers: bp.answers,
    tags: bp.tags,
    scores: bp.scores,
    tools: bp.tools.map((r) => ({ id: r.item.id, reasons: r.reasons })),
    technologies: bp.technologies.map((r) => ({ id: r.item.id, reasons: r.reasons })),
    modules: bp.modules.map((r) => ({ id: r.item, reasons: r.reasons })),
    publishTargets: bp.publishTargets.map((r) => ({ id: r.item.id, reasons: r.reasons })),
    warnings: bp.warnings,
    createdAt: bp.createdAt,
  };

  return {
    $blueprint: '1.0.0',
    identity: {
      id: project.id,
      slug: slugify(project.name),
      name: project.name,
      brand: options.brand ?? 'forge',
      kind: bp.projectType,
      ...(pitch && { description: pitch }),
    },
    version: project.version,
    goals: [
      { id: 'g.main', text: pitch ?? `Réaliser « ${project.name} »` },
      ...(goal ? [{ id: 'g.purpose', text: goal }] : []),
    ],
    features: [],
    modules: [...forgeModules, ...toolModules],
    technologies: bp.technologies.map((t) => t.item.id),
    relations,
    ...(platforms.length && { platforms }),
    configurations: { default: {} },
    history: { vcs: 'forge' },
    provenance: {
      createdBy: `questionnaire:${FORGE_QUESTIONNAIRE.id}@${bp.questionnaireVersion}`,
      updatedBy: 'forge',
      updatedAt: project.updatedAt,
    },
    'x-intake': intake,
    'x-publish': bp.publishTargets.map((t) => t.item.id),
  };
}

/**
 * Blueprint v1 → plan du questionnaire, reconstruit à partir de « x-intake » et des catalogues.
 * Sert à prouver que la conversion est sans perte, et à rouvrir un Blueprint importé dans Forge.
 * Les outils et cibles qui ont quitté Forge (ADR-168) sont passés, sans empêcher la relecture.
 */
export function fromBlueprintV1(v1: BlueprintV1, catalogs: ForgeCatalogs): Blueprint {
  const intake = v1['x-intake'] as IntakeRecord | undefined;
  if (!intake) throw new Error('Ce Blueprint ne vient pas du questionnaire de Forge (champ « x-intake » absent).');
  const need = <T>(item: T | undefined, what: string, id: string): T => {
    if (item === undefined) throw new Error(`${what} « ${id} » inconnu de ce catalogue`);
    return item;
  };
  return {
    questionnaireVersion: intake.questionnaireVersion,
    projectType: intake.projectType,
    answers: intake.answers,
    tags: intake.tags,
    scores: intake.scores,
    tools: intake.tools.filter((t) => !RETIRED_TOOLS.has(t.id)).map((t) => ({ item: need(catalogs.tools.get(t.id), 'outil', t.id), reasons: t.reasons })),
    technologies: intake.technologies.map((t) => ({ item: need(catalogs.technologies.get(t.id), 'technologie', t.id), reasons: t.reasons })),
    modules: intake.modules.map((m) => ({ item: m.id, reasons: m.reasons })),
    publishTargets: intake.publishTargets.filter((t) => !RETIRED_TARGETS.has(t.id)).map((t) => ({ item: need(catalogs.publishTargets.get(t.id), 'cible', t.id), reasons: t.reasons })),
    warnings: intake.warnings,
    createdAt: intake.createdAt,
  };
}
