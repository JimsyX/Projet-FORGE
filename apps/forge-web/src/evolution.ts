import { toBlueprintV1, type Project } from '@eco/forge';
import { namespaced } from '@eco/core';
import { CodeWorkspace } from '@eco/code-studio';
import { BLUEPRINT_FILE, blueprintChecks, Evolution, MemoryRepository, type FileTree } from '@eco/evolution';
import { localUserGate } from './control.ts';
import { appStorage } from './platform.ts';
import { clearProjectSpaces, SPACES } from './project-spaces.ts';

export const HUMAN_AUTHOR = 'humain:local';
export const blueprintJson = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Ce que contient un projet avant toute modification. */
export const firstFiles = (project: Project): FileTree => ({ [BLUEPRINT_FILE]: blueprintJson(toBlueprintV1(project)) });

/**
 * Un dépôt de versions par projet (chargé à la demande), partagé par l'onglet Blueprint
 * et les agents : une proposition de l'Architecte apparaît dans l'onglet Blueprint.
 */
const evolutions = new Map<string, Promise<Evolution>>();
export function evolutionFor(project: Project): Promise<Evolution> {
  let evo = evolutions.get(project.id);
  if (!evo) {
    evo = (async () => {
      const e = new Evolution({
        repo: new MemoryRepository(namespaced(appStorage(), SPACES.evolution(project.id))),
        gate: localUserGate,
        target: project.id,
        label: `Blueprint de « ${project.name} »`,
        checks: blueprintChecks(),
      });
      await e.init(firstFiles(project), HUMAN_AUTHOR);
      return e;
    })();
    evolutions.set(project.id, evo);
    evo.catch(() => evolutions.delete(project.id));
  }
  return evo;
}

/** Brouillon du Code Studio d'un projet (chargé à la demande), au-dessus de son Evolution. */
const workspaces = new Map<string, Promise<CodeWorkspace>>();
export function workspaceFor(project: Project): Promise<CodeWorkspace> {
  let ws = workspaces.get(project.id);
  if (!ws) {
    ws = evolutionFor(project).then((evolution) => CodeWorkspace.open({ evolution, storage: namespaced(appStorage(), SPACES.code(project.id)) }));
    workspaces.set(project.id, ws);
    ws.catch(() => workspaces.delete(project.id));
  }
  return ws;
}

/**
 * Oublie les instances chargées d'un projet (après une synchronisation reçue) : la prochaine
 * ouverture relit l'historique et le brouillon depuis le stockage.
 */
export function forgetProject(projectId: string): void {
  evolutions.delete(projectId);
  workspaces.delete(projectId);
}

/** Un projet supprimé emporte son historique de versions et son brouillon de code. */
export async function dropProject(projectId: string): Promise<void> {
  forgetProject(projectId);
  await clearProjectSpaces(appStorage(), projectId);
}
