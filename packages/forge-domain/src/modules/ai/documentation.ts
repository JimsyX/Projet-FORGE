import type { ModuleDefinition } from '@eco/core';
import { answerLabel } from '../../labels.ts';
import { MANIFESTS } from '../../manifests.ts';
import type { Blueprint } from '../../types.ts';
import type { Analysis } from './analyse.ts';
import type { Architecture } from './architecture.ts';
import type { PrototypePlan } from './prototypes.ts';
import type { Reference } from './references.ts';
import type { TestCategory } from './tests.ts';
import type { Milestone } from './versions.ts';
import type { Vision } from './vision.ts';

export interface DocParts {
  vision?: Vision;
  analysis?: Analysis;
  architecture?: Architecture;
  roadmap?: Milestone[];
  tests?: TestCategory[];
  prototype?: PrototypePlan;
  references?: Reference[];
}

export interface AIDocsAPI {
  /** Génère le README du projet en Markdown. */
  readme(name: string, bp: Blueprint, parts: DocParts): string;
}

export function readme(name: string, bp: Blueprint, p: DocParts): string {
  const out: string[] = [`# ${name}`, ''];
  const line = (s = '') => out.push(s);
  const list = (items: string[]) => items.forEach((i) => line(`- ${i}`));

  if (p.vision) {
    line(`> ${p.vision.pitch}`);
    line();
    line(`**Type :** ${answerLabel(bp, 'type') ?? bp.projectType} · **Public :** ${p.vision.audience} · **Plateformes :** ${p.vision.platforms.join(', ')}`);
    line();
    line('## Objectifs');
    list(p.vision.goals);
    line();
    line('## Piliers');
    list(p.vision.pillars);
    line();
  }

  line('## Outils Forge');
  list(bp.tools.map((t) => `${t.item.icon} **${t.item.name}** — ${t.item.description ?? ''}`));
  line();
  if (bp.technologies.length) {
    line('## Technologies (pilotées par Forge)');
    list(bp.technologies.map((t) => `${t.item.name} — ${t.item.description ?? ''} (${t.item.license})`));
    line();
  }

  if (p.architecture) {
    line('## Architecture');
    line(`_${p.architecture.style}_`);
    line();
    p.architecture.layers.forEach((l) => line(`- **${l.name}** (${l.role}) : ${l.components.join(', ')}`));
    line();
    line('```mermaid');
    line(p.architecture.diagram);
    line('```');
    line();
  }

  if (p.analysis) {
    line('## Analyse');
    line(`Complexité **${p.analysis.complexity}/10** · effort estimé **${p.analysis.effortWeeks[0]} à ${p.analysis.effortWeeks[1]} semaines** · délai **${p.analysis.feasibility}**`);
    line();
    if (p.analysis.risks.length) {
      line('| Risque | Niveau | Parade |');
      line('|---|---|---|');
      p.analysis.risks.forEach((r) => line(`| ${r.text} | ${r.level} | ${r.mitigation} |`));
      line();
    }
  }

  if (p.prototype) {
    line('## Prototype');
    line(`Objectif : **${p.prototype.goal}**`);
    line();
    p.prototype.steps.forEach((s, i) => line(`${i + 1}. ${s.title} → ${s.deliverable}${s.tool ? ` _(${s.tool})_` : ''} — ${s.days} j`));
    line();
  }

  if (p.roadmap) {
    line('## Feuille de route');
    p.roadmap.forEach((m) => line(`- **${m.version} — ${m.title}** : ${m.goals.join(' ; ')}`));
    line();
  }

  if (p.tests) {
    line('## Plan de tests');
    p.tests.forEach((c) => {
      line(`### ${c.name}`);
      c.checks.forEach((x) => line(`- [ ] ${x}`));
      line();
    });
  }

  if (bp.warnings.length) {
    line('## Points d’attention');
    list(bp.warnings.map((w) => w.text));
    line();
  }

  if (p.references?.length) {
    line('## Références');
    list(p.references.map((r) => `[${r.name}](${r.url})`));
    line();
  }

  line('---');
  line(`_Généré par Forge · questionnaire ${bp.questionnaireVersion} · ${bp.createdAt.slice(0, 10)}_`);
  return out.join('\n');
}

const definition: ModuleDefinition<AIDocsAPI> = {
  manifest: MANIFESTS.aiDocs,
  setup: () => ({ readme }),
};

export default definition;
