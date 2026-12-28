import type { BumpKind, HistoryEntry, ModuleDefinition } from '@eco/core';
import { hasTag } from '../../blueprint.ts';
import { MANIFESTS } from '../../manifests.ts';
import type { Blueprint } from '../../types.ts';

export interface Milestone {
  version: string;
  title: string;
  goals: string[];
}

export type ChangeKind = 'correction' | 'contenu' | 'fonction' | 'rupture';

export interface VersionsAPI {
  roadmap(bp: Blueprint): Milestone[];
  /** Type d'incrément de version pour un ensemble de changements (versionnement sémantique). */
  suggestBump(changes: ChangeKind[]): BumpKind;
  changelog(name: string, history: readonly HistoryEntry[]): string;
}

export function roadmap(bp: Blueprint): Milestone[] {
  const publish = hasTag(bp, 'publish');
  const milestones: Milestone[] = [
    { version: '0.1.0', title: 'Prototype', goals: ['Valider l’idée principale', 'Premier résultat visible ou audible'] },
    { version: '0.5.0', title: 'Alpha', goals: ['Toutes les fonctions principales présentes', 'Premiers retours de testeurs'] },
    { version: '0.9.0', title: 'Bêta', goals: ['Plan de tests passé', 'Finitions et performances', 'Documentation complète'] },
    {
      version: '1.0.0',
      title: publish ? 'Publication' : 'Version complète',
      goals: publish ? ['Audit de sécurité validé', `Mise en ligne : ${bp.publishTargets.map((t) => t.item.name).join(', ') || 'à définir'}`] : ['Projet terminé et archivé dans Forge'],
    },
  ];
  return milestones;
}

export function suggestBump(changes: ChangeKind[]): BumpKind {
  if (changes.includes('rupture')) return 'major';
  if (changes.includes('fonction')) return 'minor';
  return 'patch';
}

export function changelog(name: string, history: readonly HistoryEntry[]): string {
  const label = { update: 'Mise à jour', change: 'Modification', rollback: 'Retour arrière' } as const;
  const lines = [`# Journal des versions — ${name}`, ''];
  for (const e of [...history].reverse()) {
    lines.push(`## ${e.to} — ${e.at.slice(0, 10)}`, '', `- ${label[e.action]} depuis ${e.from}${e.note ? ` : ${e.note}` : ''}`, '');
  }
  if (!history.length) lines.push('_Aucune version enregistrée pour l’instant._');
  return lines.join('\n');
}

const definition: ModuleDefinition<VersionsAPI> = {
  manifest: MANIFESTS.versions,
  setup: () => ({ roadmap, suggestBump, changelog }),
};

export default definition;
