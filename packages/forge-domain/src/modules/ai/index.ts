import {
  aiResolver,
  normalize,
  ResolverChain,
  VersionedStore,
  type AIProvider,
  type ModuleDefinition,
  type Resolution,
} from '@eco/core';
import { livePlan } from '../../live.ts';
import { MANIFESTS } from '../../manifests.ts';
import { FORGE_MODULES as M, type Blueprint } from '../../types.ts';
import type { ForgeCoreAPI } from '../core.ts';
import type { AnalyseAPI, Analysis } from './analyse.ts';
import type { Architecture, ArchitectureAPI } from './architecture.ts';
import type { AIDocsAPI } from './documentation.ts';
import type { PrototypePlan, PrototypesAPI } from './prototypes.ts';
import type { Reference, ReferencesAPI } from './references.ts';
import type { TestCategory, TestsAPI } from './tests.ts';
import type { Milestone, VersionsAPI } from './versions.ts';
import type { Vision, VisionAPI } from './vision.ts';

/** Dossier complet d'un projet, produit par les sous-modules de Forge AI. */
export interface Dossier {
  vision: Vision;
  analysis: Analysis;
  architecture: Architecture;
  roadmap: Milestone[];
  tests: TestCategory[];
  prototype: PrototypePlan;
  references: Reference[];
  readme: string;
}

export interface Answer {
  text: string;
  sources?: string[];
}

export interface AskContext {
  blueprint?: Blueprint;
}

export interface AISettings {
  /** L'IA générative n'est appelée qu'en dernier recours, et seulement si ceci est vrai. */
  allowAI: boolean;
}

export interface ForgeAIAPI {
  dossier(name: string, bp: Blueprint): Dossier;
  /** Répond à une question : règles → connaissances → IA (si autorisée et configurée). */
  ask(question: string, context?: AskContext): Promise<Resolution<Answer> | null>;
  settings(): AISettings;
  setSettings(settings: Partial<AISettings>): Promise<AISettings>;
  /** Branche un fournisseur d'IA (Gemini, Claude, modèle local…). null pour le retirer. */
  setProvider(provider: AIProvider | null): void;
  provider(): AIProvider | null;
}

interface Query {
  question: string;
  blueprint?: Blueprint;
}

const has = (q: string, ...words: string[]) => words.some((w) => q.includes(w));

const definition: ModuleDefinition<ForgeAIAPI> = {
  manifest: MANIFESTS.ai,

  async setup(ctx) {
    const core = ctx.use<ForgeCoreAPI>(M.core);
    const vision = ctx.use<VisionAPI>(M.vision);
    const analyse = ctx.use<AnalyseAPI>(M.analyse);
    const architecture = ctx.use<ArchitectureAPI>(M.architecture);
    const docs = ctx.use<AIDocsAPI>(M.aiDocs);
    const versions = ctx.use<VersionsAPI>(M.versions);
    const tests = ctx.use<TestsAPI>(M.tests);
    const prototypes = ctx.use<PrototypesAPI>(M.prototypes);
    const references = ctx.use<ReferencesAPI>(M.references);

    const settingsStore = new VersionedStore<AISettings>(ctx.storage, 'settings', { version: 1, defaults: () => ({ allowAI: false }) });
    let settings = await settingsStore.load();
    let provider: AIProvider | null = null;

    // Clé de cache : la question normalisée + le type de projet (le contexte compte).
    const chain = new ResolverChain<Query, Answer>((q) => `${q.blueprint?.projectType ?? '-'}|${normalize(q.question).trim()}`);

    // Niveau 1 — règles : questions fréquentes sur le projet en cours.
    chain.use({
      id: 'forge.rules',
      tier: 'rules',
      canHandle: (q) => !!q.blueprint,
      resolve({ question, blueprint: bp }) {
        if (!bp) return null;
        const q = normalize(question);
        if (has(q, 'technolog', 'outil', 'logiciel', 'quoi utiliser')) {
          return {
            confidence: 0.9,
            value: {
              text: `Pour ce projet, Forge utilise : ${bp.tools.map((t) => t.item.name).join(', ')}. En coulisses : ${bp.technologies.map((t) => t.item.name).join(', ')}.`,
              sources: [...new Set(bp.tools.flatMap((t) => t.reasons.map((r) => r.because ?? r.ruleId)))],
            },
          };
        }
        if (has(q, 'combien de temps', 'duree', 'delai', 'effort')) {
          const a = analyse.analyze(bp);
          return { confidence: 0.85, value: { text: `Effort estimé : ${a.effortWeeks[0]} à ${a.effortWeeks[1]} semaines (complexité ${a.complexity}/10, délai ${a.feasibility}).` } };
        }
        if (has(q, 'publier', 'publication', 'store', 'mettre en ligne')) {
          const t = bp.publishTargets;
          return {
            confidence: 0.85,
            value: {
              text: t.length
                ? `Cibles de publication : ${t.map((x) => `${x.item.name} (${x.item.requirements.join(', ')})`).join(' ; ')}.`
                : 'Aucune cible de publication pour l’instant : indique les appareils visés dans le questionnaire.',
            },
          };
        }
        if (has(q, 'risque', 'danger', 'probleme')) {
          const a = analyse.analyze(bp);
          return { confidence: 0.85, value: { text: a.risks.length ? a.risks.map((r) => `• [${r.level}] ${r.text} → ${r.mitigation}`).join('\n') : 'Aucun risque majeur détecté.' } };
        }
        if (has(q, 'commencer', 'premiere etape', 'par ou', 'prototype')) {
          const p = prototypes.plan(bp);
          return { confidence: 0.85, value: { text: `Commence par : ${p.steps[0]?.title} (${p.steps[0]?.deliverable}). Objectif du prototype : ${p.goal}.` } };
        }
        return null;
      },
    });

    // Niveau 2 — connaissances : catalogues de technologies, d'outils et de références.
    chain.use({
      id: 'forge.knowledge',
      tier: 'knowledge',
      resolve({ question }) {
        // Seuls les résultats couvrant au moins la moitié de la question sont retenus.
        const relevant = <T>(hits: { item: T; coverage: number }[]) => hits.filter((h) => h.coverage >= 0.5);
        const tool = relevant(core.catalogs.tools.searchScored(question, 1))[0];
        const tech = relevant(core.catalogs.technologies.searchScored(question, 1))[0];
        const refs = references.search(question).slice(0, 3);
        const parts: string[] = [];
        if (tool) parts.push(`${tool.item.icon} ${tool.item.name} : ${tool.item.description}.`);
        if (tech) parts.push(`${tech.item.name} : ${tech.item.description} — ${tech.item.url}`);
        if (!parts.length) return null;
        const coverage = Math.max(tool?.coverage ?? 0, tech?.coverage ?? 0);
        return {
          confidence: 0.4 + 0.5 * coverage,
          value: { text: parts.join('\n'), sources: [...new Set([...(tech ? [tech.item.url] : []), ...refs.map((r) => r.url)])] },
        };
      },
    });

    const syncAI = () => {
      if (provider) {
        chain.use(
          aiResolver<Query, Answer>({
            id: 'forge.ai.provider',
            provider,
            toRequest: (q) => ({
              system: 'Tu es Forge AI, assistant d’une plateforme de création sans code. Réponds en français, brièvement, sans demander à l’utilisateur d’écrire du code.',
              prompt: q.blueprint
                ? `Projet : ${q.blueprint.projectType}, outils : ${q.blueprint.tools.map((t) => t.item.name).join(', ')}.\nQuestion : ${q.question}`
                : q.question,
            }),
            parse: (raw) => (raw.trim() ? { text: raw.trim(), sources: [`IA : ${provider?.label}`] } : null),
          }),
        );
      }
    };

    return {
      dossier(name, kept) {
        // Un projet d'avant l'ADR-168 : on ne montre que ce qui marche ; le projet, lui, ne change pas.
        const bp = livePlan(kept);
        const parts = {
          vision: vision.envision(name, bp),
          analysis: analyse.analyze(bp),
          architecture: architecture.design(bp),
          roadmap: versions.roadmap(bp),
          tests: tests.plan(bp),
          prototype: prototypes.plan(bp),
          references: references.forBlueprint(bp),
        };
        return { ...parts, readme: docs.readme(name, bp, parts) };
      },
      ask: (question, context = {}) => chain.resolve({ question, blueprint: context.blueprint && livePlan(context.blueprint) }, { allowAI: settings.allowAI && !!provider }),
      settings: () => settings,
      async setSettings(patch) {
        settings = await settingsStore.update((s) => ({ ...s, ...patch }));
        return settings;
      },
      setProvider(p) {
        provider = p;
        if (p) syncAI();
        else chain.remove('forge.ai.provider');
        chain.clearCache();
      },
      provider: () => provider,
    };
  },
};

export default definition;
