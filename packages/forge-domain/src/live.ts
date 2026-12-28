import { PROJECT_TYPES, TECHNOLOGIES, TOOLS } from './catalog/index.ts';
import { FORGE_RULES } from './rules.ts';
import type { Blueprint } from './types.ts';

/**
 * Ce qui a quitté Forge (ADR-168) : des outils annoncés mais jamais construits, et ce qui n'était qu'une
 * suggestion. Les projets créés avant les citent encore dans leur plan : il reste gardé, exporté et
 * synchronisé tel quel ; Forge n'en montre que ce qui marche.
 */
export const RETIRED_TOOLS: ReadonlySet<string> = new Set([
  'tool.data-studio', 'tool.recorder', 'tool.midi', 'tool.video-editor', 'tool.subtitles', 'tool.color', 'tool.modeler-3d', 'tool.print-3d', 'tool.animator-2d',
  'tool.xr', 'tool.ui-builder', 'tool.logic-flows', 'tool.accounts', 'tool.payments', 'tool.realtime', 'tool.notifications', 'tool.podcast',
]);
export const RETIRED_TARGETS: ReadonlySet<string> = new Set(['pwa', 'app-store', 'video-platforms', 'audio-platforms', 'podcast-feed']);

/** Les outils qui valent pour tout projet, même d'un type que Forge ne propose plus. */
const BASE_TOOLS: ReadonlySet<string> = new Set(['tool.questionnaire', 'tool.blueprint']);

const conclusions = FORGE_RULES.flatMap((r) => (typeof r.then === 'function' ? [] : r.then));
const liveTechs = new Set([...TOOLS.flatMap((t) => t.technologies), ...conclusions.flatMap((c) => (c.kind === 'tech' ? [c.id] : []))]);
const idleTechs = new Set(TECHNOLOGIES.filter((t) => !liveTechs.has(t.id)).map((t) => t.id));
const liveWarnings = new Set(conclusions.flatMap((c) => (c.kind === 'warning' ? [c.warning.text] : [])));

/** Forge propose-t-il encore ce type de projet ? Les autres restent ouvrables, exportables et synchronisés. */
export const isReadyType = (id: string): boolean => PROJECT_TYPES.some((t) => t.id === id && t.ready);

/**
 * Le plan d'un projet, réduit à ce qui marche aujourd'hui. Ne change jamais le projet lui-même.
 * Un ancien projet « Moteur graphique » garde ses outils : BoréalFX et sa scène fonctionnent.
 */
export function livePlan(bp: Blueprint): Blueprint {
  const followed = isReadyType(bp.projectType) || bp.projectType === 'engine';
  return {
    ...bp,
    tools: bp.tools.filter(({ item }) => !RETIRED_TOOLS.has(item.id) && (followed || BASE_TOOLS.has(item.id))),
    technologies: followed ? bp.technologies.filter(({ item }) => !idleTechs.has(item.id)) : [],
    publishTargets: followed ? bp.publishTargets.filter(({ item }) => !RETIRED_TARGETS.has(item.id)) : [],
    warnings: bp.warnings.filter((w) => liveWarnings.has(w.text)),
  };
}
