import { staticSource, type Release } from '@eco/core';
import { MANIFESTS } from '../manifests.ts';

/**
 * Flux de versions embarqué. Plus tard, Forge interrogera aussi un serveur de mises à jour :
 * il suffira d'ajouter une autre UpdateSource, rien d'autre ne change.
 */
export const BUILTIN_RELEASES: Release[] = [
  {
    targetId: MANIFESTS.references.id,
    version: '1.1.0',
    channel: 'stable',
    date: '2026-12-15',
    notes: 'Ajoute des banques de ressources libres (sons, textures, ressources de jeu) et un guide des licences.',
    payload: { manifest: { ...MANIFESTS.references, version: '1.1.0' }, load: () => import('./references-1.1.0.ts') },
  },
];

export const builtinReleaseSource = () => staticSource('forge.builtin', BUILTIN_RELEASES);
