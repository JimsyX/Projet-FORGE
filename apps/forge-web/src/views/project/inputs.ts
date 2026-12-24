import { FORGE_MODULES, type Project, type TestCategory } from '@eco/forge';
import { forge } from '../../forge.ts';
import { webGameOf } from '../webgame/about.ts';
import { canDoStep } from './next-action.ts';
import { progressOf, type Progress } from './progress.ts';

/** Le plan de construction et la liste de vérification d'un projet, tels que Forge les calcule. */
export function projectInputs(project: Project) {
  const plan = forge.builder().plan(project.blueprint);
  const groups = forge.kernel.registry.api<{ plan(bp: Project['blueprint']): TestCategory[] }>(FORGE_MODULES.tests).plan(project.blueprint);
  return { plan, groups };
}

/** Progression d'un projet sur cet appareil ; la prochaine étape est une étape que Forge permet déjà de faire. */
export function projectProgress(project: Project, done: ReadonlySet<string>): Progress {
  // Un jeu apporté tout fait (15-1) n'a pas d'étapes à suivre dans Forge.
  if (webGameOf(project)) return { done: 1, total: 1, ratio: 1, waiting: [] };
  const { plan, groups } = projectInputs(project);
  return progressOf(plan, groups, done, canDoStep(project));
}

/** Nom de fichier sûr : « Mes plantes » → « mes-plantes ». */
export const slug = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'projet';
