import {
  bumpVersion,
  createId,
  QuestionnaireSession,
  RuleEngine,
  VersionedStore,
  type AnswerValue,
  type BumpKind,
  type Gate,
  type HistoryEntry,
  type ModuleDefinition,
  type QuestionnaireDefinition,
  type UpdateManager,
} from '@eco/core';
import { createBlueprint } from '../blueprint.ts';
import { createCatalogs, type ForgeCatalogs } from '../catalog/index.ts';
import { MANIFESTS } from '../manifests.ts';
import { validateProject } from '../project-check.ts';
import { FORGE_QUESTIONNAIRE } from '../questionnaire.ts';
import { FORGE_RULES, type Recommendation } from '../rules.ts';
import type { Blueprint, ForgeTool, Project } from '../types.ts';

export interface ProjectPatch {
  name?: string;
  blueprint?: Blueprint;
  content?: Record<string, unknown>;
}

export interface ForgeCoreAPI {
  catalogs: ForgeCatalogs;
  questionnaire: QuestionnaireDefinition;
  rules: RuleEngine<Recommendation>;
  startQuestionnaire(initial?: Record<string, AnswerValue>): QuestionnaireSession;
  blueprint(answers: Record<string, AnswerValue>): Blueprint;
  projects: {
    list(): Promise<Project[]>;
    get(id: string): Promise<Project | undefined>;
    /** `content` : ce que le projet contient déjà (un jeu apporté tout fait, 15-1). */
    create(name: string, blueprint: Blueprint, content?: Record<string, unknown>): Promise<Project>;
    /** Modifie un projet : nouvelle version + instantané de la précédente. */
    update(id: string, patch: ProjectPatch, options?: { bump?: BumpKind; note?: string }): Promise<Project>;
    remove(id: string): Promise<void>;
    history(id: string): readonly HistoryEntry[];
    rollback(id: string): Promise<Project>;
    /**
     * Reçoit la version d'un projet venue d'un autre appareil (Forge Sync), **après** que Sync a
     * obtenu l'autorisation. Le projet est revérifié ; la version remplacée reste dans
     * l'historique (retour arrière possible). Ne supprime jamais rien.
     */
    adopt(project: Project, options: { note: string }): Promise<Project>;
  };
}

type ProjectMap = Record<string, Project>;

const definition: ModuleDefinition<ForgeCoreAPI> = {
  manifest: MANIFESTS.core,

  async setup(ctx) {
    const updates = ctx.service<UpdateManager>('updates');
    const gate = ctx.service<Gate>('gate');
    const catalogs = createCatalogs();
    const rules = new RuleEngine(FORGE_RULES);

    const projectsStore = new VersionedStore<ProjectMap>(ctx.storage, 'projects', { version: 1, defaults: () => ({}) });
    const toolOverrides = new VersionedStore<Record<string, ForgeTool>>(ctx.storage, 'tools', { version: 1, defaults: () => ({}) });

    // Outils mis à jour précédemment : on réapplique leurs versions installées, sauf ceux qui ont quitté Forge (ADR-168).
    for (const tool of Object.values(await toolOverrides.load())) if (catalogs.tools.get(tool.id)) catalogs.tools.upsert(tool);
    for (const { id } of updates.list('tool')) if (!catalogs.tools.get(id)) await updates.untrack(id);
    for (const tool of catalogs.tools.all()) {
      const known = updates.get(tool.id);
      await updates.track({ id: tool.id, kind: 'tool', name: tool.name, version: tool.version });
      if (known && known.version !== tool.version) {
        await updates.recordChange(tool.id, tool.version, { note: 'Version livrée avec Forge' });
      }
    }

    updates.setInstaller('tool', {
      async install(target, release) {
        const next = release.payload as ForgeTool | undefined;
        if (!next || next.id !== target.id) throw new Error(`La version ${release.version} ne contient pas l’outil ${target.id}`);
        const previous = catalogs.tools.get(target.id);
        catalogs.tools.upsert({ ...next, version: release.version });
        await toolOverrides.update((o) => ({ ...o, [target.id]: { ...next, version: release.version } }));
        return { snapshot: previous };
      },
      async rollback(target, entry) {
        const previous = entry.snapshot as ForgeTool | undefined;
        if (!previous) throw new Error(`Aucun état précédent pour ${target.id}`);
        catalogs.tools.upsert(previous);
        await toolOverrides.update((o) => ({ ...o, [target.id]: previous }));
      },
    });

    updates.setInstaller('project', {
      async install() {
        throw new Error('Les projets évoluent par modification, pas par téléchargement.');
      },
      async rollback(target, entry) {
        const previous = entry.snapshot as Project | undefined;
        if (!previous) throw new Error(`Aucun instantané pour ${target.id}`);
        await projectsStore.update((all) => ({ ...all, [target.id]: previous }));
      },
    });

    const projects: ForgeCoreAPI['projects'] = {
      async list() {
        const all = await projectsStore.load();
        return Object.values(all).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      },
      async get(id) {
        return (await projectsStore.load())[id];
      },
      async create(name, blueprint, content = {}) {
        const now = new Date().toISOString();
        const project: Project = {
          id: createId('prj'),
          name: name.trim() || 'Projet sans nom',
          version: '0.1.0',
          blueprint,
          content,
          createdAt: now,
          updatedAt: now,
        };
        await projectsStore.update((all) => ({ ...all, [project.id]: project }));
        await updates.track({ id: project.id, kind: 'project', name: project.name, version: project.version });
        ctx.bus.emit('forge:project:created', { id: project.id, name: project.name });
        return project;
      },
      async update(id, patch, options = {}) {
        const all = await projectsStore.load();
        const current = all[id];
        if (!current) throw new Error(`Projet introuvable : ${id}`);
        await gate.authorize({
          kind: 'project.edit',
          target: id,
          reason: `Modifier le projet « ${current.name} »${options.note ? ` : ${options.note}` : ''}`,
        });
        const bump = options.bump ?? (patch.blueprint ? 'minor' : 'patch');
        const next: Project = {
          ...current,
          ...patch,
          version: bumpVersion(current.version, bump),
          updatedAt: new Date().toISOString(),
        };
        await projectsStore.set({ ...all, [id]: next });
        await updates.track({ id, kind: 'project', name: next.name, version: current.version });
        await updates.recordChange(id, next.version, { note: options.note, snapshot: current });
        ctx.bus.emit('forge:project:updated', { id, from: current.version, to: next.version });
        return next;
      },
      async remove(id) {
        const project = (await projectsStore.load())[id];
        if (!project) throw new Error(`Projet introuvable : ${id}`);
        await gate.authorize({
          kind: 'fs.delete',
          target: id,
          reason: `Supprimer définitivement le projet « ${project.name} » (v${project.version}) et tout ce qu’il contient sur cet appareil : plan, scènes, photos, code, conversations avec Forge AI et historique. Ce que tu as déjà exporté ou publié ne change pas.`,
        });
        await projectsStore.update((all) => {
          const { [id]: _removed, ...rest } = all;
          return rest;
        });
        await updates.untrack(id);
        ctx.bus.emit('forge:project:removed', { id });
      },
      history(id) {
        return updates.history(id);
      },
      async adopt(project, options) {
        const invalid = validateProject(project);
        if (invalid) throw new Error(`Projet refusé : ${invalid}`);
        const incoming: Project = structuredClone(project);
        const all = await projectsStore.load();
        const current = all[incoming.id];
        await projectsStore.set({ ...all, [incoming.id]: incoming });
        if (current) {
          await updates.track({ id: incoming.id, kind: 'project', name: incoming.name, version: current.version });
          await updates.recordChange(incoming.id, incoming.version, { note: options.note, snapshot: current });
          ctx.bus.emit('forge:project:updated', { id: incoming.id, from: current.version, to: incoming.version });
        } else {
          await updates.track({ id: incoming.id, kind: 'project', name: incoming.name, version: incoming.version });
          ctx.bus.emit('forge:project:created', { id: incoming.id, name: incoming.name });
        }
        return incoming;
      },
      async rollback(id) {
        await updates.rollback(id);
        const restored = (await projectsStore.load())[id];
        if (!restored) throw new Error(`Projet introuvable : ${id}`);
        return restored;
      },
    };

    return {
      catalogs,
      questionnaire: FORGE_QUESTIONNAIRE,
      rules,
      startQuestionnaire: (initial) => new QuestionnaireSession(FORGE_QUESTIONNAIRE, initial),
      blueprint(answers) {
        const bp = createBlueprint(answers, catalogs, rules);
        ctx.bus.emit('forge:blueprint:ready', { projectType: bp.projectType, tools: bp.tools.length });
        return bp;
      },
      projects,
    };
  },
};

export default definition;
