/**
 * Un appareil Forge complet, branché comme l'application (apps/forge-web) : un seul stockage,
 * les mêmes espaces (project-spaces.ts), Forge Control comme unique porte d'autorisation, et un
 * humain simulé qui répond aux demandes d'approbation comme il le ferait à l'écran.
 */
import { PolicyStore } from '@eco/ai-hub';
import { CodeWorkspace } from '@eco/code-studio';
import type { ApprovalRequest } from '@eco/contracts';
import { Control, LOCAL_USER } from '@eco/control';
import { MemoryStorage, namespaced, type StorageAdapter, type UpdateSource } from '@eco/core';
import { BLUEPRINT_FILE, blueprintChecks, Evolution, MemoryRepository } from '@eco/evolution';
import { createForge, toBlueprintV1, type Project } from '@eco/forge';
import { clearProjectSpaces, SPACES } from '@eco/forge-app/src/project-spaces.ts';
import { forgeSyncSources } from '@eco/forge-app/src/sync-sources.ts';
import { inlineBackend, Runtime } from '@eco/runtime';
import { executeIsolated } from '@eco/runtime/sandbox';
import * as syncModule from '@eco/sync';

export const HUMAN_AUTHOR = 'humain:local';
export const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Réponses d'un questionnaire Forge : un petit jeu de plateforme. */
export const GAME_ANSWERS = {
  type: 'game', goal: 'hobby', experience: 'beginner', game_dimension: '2d', game_genre: 'platformer',
  platforms: ['web'], audience: 'public', publish: false, team: 'solo', budget: 'free', timeline: 'weekend',
};

/** « later » : la demande reste affichée, sans réponse (le test décide lui-même). */
export type Verdict = 'approve' | 'reject' | 'later';

/** L'humain devant l'écran : voit chaque demande d'approbation et y répond. */
export interface Human {
  /** Toutes les demandes vues, dans l'ordre. */
  readonly asked: ApprovalRequest[];
  /** Sa règle de réponse (approuve tout par défaut). */
  answer: (request: ApprovalRequest) => Verdict;
}

function humanFor(control: Control): Human {
  const seen = new Set<string>();
  const human: Human = { asked: [], answer: () => 'approve' };
  control.subscribe(() => {
    for (const request of control.pending()) {
      if (seen.has(request.id)) continue;
      seen.add(request.id);
      human.asked.push(request);
      // Comme à l'écran : la réponse arrive après l'affichage de la demande.
      queueMicrotask(() => {
        const verdict = human.answer(request);
        if (verdict !== 'later') control.decide(request.id, LOCAL_USER, verdict);
      });
    }
  });
  return human;
}

export interface DeviceOptions {
  storage?: StorageAdapter;
  now?: () => Date;
  updateSources?: UpdateSource[];
}

export async function device(name: string, options: DeviceOptions = {}) {
  const storage = options.storage ?? new MemoryStorage();
  const control = await Control.create({ brand: 'forge', storage: namespaced(storage, 'eco:forge:control') });
  const human = humanFor(control);
  const gate = control.gate(LOCAL_USER);
  const forge = createForge({ storage, gate, logLevel: 'error', ...(options.updateSources && { updateSources: options.updateSources }) });
  await forge.start();

  // Comme apps/forge-web/src/evolution.ts : une Evolution et un brouillon par projet, oubliés après une synchronisation.
  const evolutions = new Map<string, Promise<Evolution>>();
  const workspaces = new Map<string, Promise<CodeWorkspace>>();
  const evolutionFor = (project: Project): Promise<Evolution> => {
    let evo = evolutions.get(project.id);
    if (!evo) {
      evo = (async () => {
        const e = new Evolution({
          repo: new MemoryRepository(namespaced(storage, SPACES.evolution(project.id))),
          gate,
          target: project.id,
          label: `Blueprint de « ${project.name} »`,
          checks: blueprintChecks(),
          ...(options.now && { now: options.now }),
        });
        await e.init({ [BLUEPRINT_FILE]: json(toBlueprintV1(project)) }, HUMAN_AUTHOR);
        return e;
      })();
      evolutions.set(project.id, evo);
    }
    return evo;
  };
  const workspaceFor = (project: Project): Promise<CodeWorkspace> => {
    let ws = workspaces.get(project.id);
    if (!ws) {
      ws = evolutionFor(project).then((evolution) => CodeWorkspace.open({ evolution, storage: namespaced(storage, SPACES.code(project.id)) }));
      workspaces.set(project.id, ws);
    }
    return ws;
  };
  const forget = (projectId: string) => {
    evolutions.delete(projectId);
    workspaces.delete(projectId);
  };
  // Comme apps/forge-web/src/evolution.ts (dropProject) : un projet supprimé emporte ses espaces.
  const drop = async (projectId: string) => {
    forget(projectId);
    await clearProjectSpaces(storage, projectId);
  };

  const policy = await PolicyStore.open(namespaced(storage, SPACES.ai), gate);
  const runtime = new Runtime({ gate, backend: inlineBackend(executeIsolated), journal: namespaced(storage, SPACES.runtime) });
  const sync = new syncModule.SyncEngine({
    brand: 'forge',
    storage: namespaced(storage, SPACES.sync),
    sources: forgeSyncSources({ storage, core: () => forge.core(), forget, sync: syncModule }),
    gate,
    defaultDeviceName: name,
  });

  return { name, storage, control, human, gate, forge, evolutionFor, workspaceFor, forget, drop, policy, runtime, sync };
}

export type Device = Awaited<ReturnType<typeof device>>;

/** Crée un projet de jeu depuis le questionnaire, comme l'écran « Nouveau projet ». */
export async function newGame(d: Device, name = 'Luciole'): Promise<Project> {
  return d.forge.core().projects.create(name, d.forge.core().blueprint(GAME_ANSWERS));
}
