import { namespaced, type StorageAdapter } from '@eco/core';

/**
 * Où l'application range chaque partie d'un projet dans son stockage. Une seule définition,
 * partagée par l'Evolution, le Code Studio, l'IA et la synchronisation : la synchronisation
 * relit exactement ce que les autres écrivent (vérifié par tests/integration).
 */
export const SPACES = {
  /** Historique des versions (Forge Evolution) d'un projet. */
  evolution: (projectId: string) => `eco:forge:evolution:${projectId}`,
  /** Brouillon du Code Studio d'un projet. */
  code: (projectId: string) => `eco:forge:code:${projectId}`,
  /** Politique de l'IA (marque et projets). */
  ai: 'eco:forge:ai',
  /** Moteur de synchronisation (appareil, horloges, journal, sauvegardes). */
  sync: 'eco:forge:sync',
  /** Journal des exécutions (Forge Runtime). */
  runtime: 'eco:forge:runtime',
  /** Projet « Forge » (le code de Forge ouvert dans Forge) : provenance de la copie. Jamais synchronisé. */
  self: 'eco:forge:self',
} as const;

/** Clés écrites dans ces espaces par les paquets (@eco/code-studio, @eco/ai-hub, @eco/evolution). */
export const KEYS = {
  draft: 'brouillon',
  aiPolicy: 'ai.policy',
  evolutionRefs: 'evo.refs',
  evolutionCommit: 'evo.commit.',
} as const;

/**
 * Vide les espaces propres à un projet supprimé : l'historique de ses versions et son brouillon de
 * code. Son réglage de confidentialité reste exprès (un numéro et un niveau, rien d'autre) : si le
 * projet revient d'un autre appareil, il ne doit pas devenir moins protégé qu'avant.
 */
export async function clearProjectSpaces(storage: StorageAdapter, projectId: string): Promise<void> {
  for (const space of [SPACES.evolution(projectId), SPACES.code(projectId)]) {
    const own = namespaced(storage, space);
    for (const key of await own.keys()) await own.delete(key);
  }
}
