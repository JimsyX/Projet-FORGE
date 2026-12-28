import type { ModuleDefinition } from '@eco/core';
import { hasTag } from '../../blueprint.ts';
import { MANIFESTS } from '../../manifests.ts';
import type { Blueprint } from '../../types.ts';

export type RiskLevel = 'faible' | 'moyen' | 'élevé';

export interface Risk {
  level: RiskLevel;
  text: string;
  mitigation: string;
}

export interface Analysis {
  /** Complexité de 1 à 10. */
  complexity: number;
  /** Effort estimé en semaines (fourchette). */
  effortWeeks: [number, number];
  feasibility: 'réaliste' | 'serré' | 'irréaliste';
  risks: Risk[];
  gaps: string[];
  strengths: string[];
}

export interface AnalyseAPI {
  analyze(bp: Blueprint): Analysis;
}

const EXPERIENCE: Record<string, number> = { beginner: 1.5, intermediate: 1, advanced: 0.7 };
const TEAM: Record<string, number> = { solo: 1, small: 0.6, large: 0.45 };

export function analyze(bp: Blueprint): Analysis {
  const raw = (bp.scores.complexity ?? 1) + bp.tools.length / 5;
  const complexity = Math.max(1, Math.min(10, Math.round(raw)));

  const base = 0.5 * complexity ** 1.6; // semaines pour une personne intermédiaire
  const factor = (EXPERIENCE[String(bp.answers.experience)] ?? 1) * (TEAM[String(bp.answers.team)] ?? 1);
  const mid = base * factor;
  const effortWeeks: [number, number] = [round(mid * 0.7), round(mid * 1.4)];

  const available = bp.scores.time ?? 12;
  const feasibility = effortWeeks[0] > available * 1.5 ? 'irréaliste' : effortWeeks[1] > available ? 'serré' : 'réaliste';

  const risks: Risk[] = [];
  const add = (cond: boolean, level: RiskLevel, text: string, mitigation: string) => {
    if (cond) risks.push({ level, text, mitigation });
  };
  add(bp.publishTargets.some((t) => t.item.id === 'play-store'), 'moyen', 'Les stores imposent une revue et des règles strictes.', 'Préparer tôt captures, descriptions et politique de confidentialité.');
  add(hasTag(bp, 'team-large'), 'moyen', 'Coordination d’une grande équipe.', 'Versions fréquentes et documentation partagée (Forge Versions).');
  add(feasibility !== 'réaliste', feasibility === 'irréaliste' ? 'élevé' : 'moyen', 'Le délai souhaité est court pour l’ampleur du projet.', 'Réduire le périmètre du premier prototype (Forge Prototypes).');
  add(hasTag(bp, 'goal:commercial') && hasTag(bp, 'budget:free'), 'faible', 'Ambition commerciale sans budget.', 'Commencer par une distribution gratuite (lien web, fichier à partager).');

  const gaps: string[] = [];
  if (hasTag(bp, 'publish') && !bp.publishTargets.length) gaps.push('Publication souhaitée mais aucune plateforme déterminée : précise les appareils ciblés.');
  if (hasTag(bp, 'type:game') && !bp.answers.platforms) gaps.push('Aucune plateforme choisie pour le jeu.');

  const strengths: string[] = [];
  const open = bp.technologies.filter((t) => !t.item.external).length;
  if (bp.technologies.length) strengths.push(`${open} technologie(s) sur ${bp.technologies.length} sont des standards ouverts ou libres.`);
  if (hasTag(bp, 'team')) strengths.push('Travail en équipe : tâches parallélisables.');
  if (complexity <= 3) strengths.push('Périmètre maîtrisé : résultat rapide possible.');

  return {
    complexity,
    effortWeeks,
    feasibility,
    risks: risks.sort((a, b) => rank(b.level) - rank(a.level)),
    gaps,
    strengths,
  };
}

const rank = (l: RiskLevel) => ({ faible: 0, moyen: 1, élevé: 2 })[l];
const round = (n: number) => Math.max(0.5, Math.round(n * 2) / 2);

const definition: ModuleDefinition<AnalyseAPI> = {
  manifest: MANIFESTS.analyse,
  setup: () => ({ analyze }),
};

export default definition;
