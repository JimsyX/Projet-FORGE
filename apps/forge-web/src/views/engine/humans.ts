import type { AssetFile } from '@eco/engine';
import lea from './humans/lea.glb?url';

/** Un personnage réaliste rangé dans Forge (14q), prêt à être placé. Son origine et sa licence : `humans/README.md`. */
export interface ReadyHuman {
  id: string;
  name: string;
  url: string;
}
export const READY_HUMANS: readonly ReadyHuman[] = [{ id: 'lea', name: 'Léa', url: lea }];

/** Son fichier, lu seulement quand on s'en sert (dans l'application installée : sans réseau). */
export async function humanFile(human: ReadyHuman): Promise<AssetFile> {
  const response = await fetch(human.url).catch(() => undefined);
  if (!response?.ok) throw new Error(`« ${human.name} » n’a pas pu être ouverte : recharge la page, ou vérifie la connexion.`);
  return { name: `${human.name}.glb`, bytes: new Uint8Array(await response.arrayBuffer()) };
}
