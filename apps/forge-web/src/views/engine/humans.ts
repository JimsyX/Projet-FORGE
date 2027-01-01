import type { AssetFile } from '@eco/engine';
import { PACK_MISSING, packAvailable, packUrl } from '../characters/pack.ts';

/**
 * Un personnage réaliste rangé dans Forge (14q), avec son visage (14q-2), prêt à être placé. Un projet garde le
 * fichier qu'il a reçu : changer celui-ci ne change pas les projets déjà faits. Son origine et sa licence :
 * `boreal/characters/core/ready/README.md`.
 */
export interface ReadyHuman {
  id: string;
  name: string;
  url: string;
}
export const READY_HUMANS: readonly ReadyHuman[] = [
  { id: 'lea', name: 'Léa', url: packUrl('ready/lea.glb') },
  { id: 'malik', name: 'Malik', url: packUrl('ready/malik.glb') },
];

/** Son fichier, lu seulement quand on s'en sert (dans l'application installée : sans réseau). */
export async function humanFile(human: ReadyHuman): Promise<AssetFile> {
  if (!packAvailable()) throw new Error(PACK_MISSING);
  const response = await fetch(human.url).catch(() => undefined);
  if (!response?.ok) throw new Error(`Impossible d’ouvrir « ${human.name} » : recharge la page, ou vérifie la connexion.`);
  return { name: `${human.name}.glb`, bytes: new Uint8Array(await response.arrayBuffer()) };
}
