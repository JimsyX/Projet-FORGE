import { GateRefusedError } from '@eco/core';
import { forge } from '../../forge.ts';

/**
 * Supprime un projet, après la question de Forge Control (qui dit son nom et ce qui part avec lui).
 * `false` : la réponse est non, rien n'a changé.
 */
export async function removeProject(id: string): Promise<boolean> {
  try {
    await forge.core().projects.remove(id);
    return true;
  } catch (e) {
    if (e instanceof GateRefusedError) return false;
    throw e;
  }
}
