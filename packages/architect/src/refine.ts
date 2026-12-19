import type { Model } from './build.ts';

/**
 * Point de branchement du **chemin C** (ADR-120, ADR-123) : plus tard, un modèle libre pourra
 * affiner un objet construit par l'architecte (forme plus fine, textures), sur une carte
 * graphique ou un serveur que tu acceptes.
 *
 * **Inactif en 14f** : aucun affineur n'est fourni et rien ne l'appelle. Un affineur « ailleurs »
 * (`remote`) enverrait des données : il ne pourra être utilisé qu'avec ton autorisation explicite,
 * demandée et journalisée par Forge Control, jamais par défaut.
 */
export interface Refiner {
  id: string;
  /** Où le calcul a lieu : sur l'appareil, ou ailleurs (envoi de données : autorisation obligatoire). */
  where: 'device' | 'remote';
  /** Le modèle affiné, en .glb (le plan reste celui de l'architecte). */
  refine(model: Model, signal: AbortSignal): Promise<Uint8Array>;
}
