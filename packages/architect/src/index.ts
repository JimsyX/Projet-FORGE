/**
 * @eco/architect — « ton IA architecte » (14f, chemin A).
 *
 * Une phrase en français devient un objet 3D aux vraies dimensions, sans réseau :
 *
 * ```ts
 * const result = design('une chaise en bois');
 * result.model?.size; // [44, 85, 44] : largeur, hauteur, profondeur en cm
 * toGlb(result.model!); // le fichier .glb
 * ```
 *
 * Tout repose sur une bibliothèque de formes (des données, vérifiées) lue par un petit
 * calculateur de formules borné : jamais de code exécuté, rien n'est envoyé.
 */

import { build, type Model } from './build.ts';
import { DEFAULT_LIBRARY_FILE } from './families.ts';
import { checkLibrary, type Library } from './library.ts';
import { makePlan, type FamilyPrefs, type Plan } from './plan.ts';
import { understand, type LearnedWords, type Understanding } from './understand.ts';

export * from './build.ts';
export { DEFAULT_LIBRARY_FILE } from './families.ts';
export * from './formula.ts';
export { GAME_FAMILIES } from './game-families.ts';
export * from './glb.ts';
export * from './library.ts';
export * from './materials.ts';
export * from './plan.ts';
export type { Refiner } from './refine.ts';
export * from './text.ts';
export * from './understand.ts';

let cached: Library | null = null;

/** La bibliothèque de départ (12 familles d'objets et 6 de jeu), vérifiée une fois. */
export function defaultLibrary(): Library {
  return (cached ??= checkLibrary(DEFAULT_LIBRARY_FILE));
}

export interface DesignOptions {
  library?: Library;
  learned?: LearnedWords;
  prefs?: Readonly<Record<string, FamilyPrefs>>;
}

export interface DesignResult {
  understanding: Understanding;
  plan: Plan | null;
  model: Model | null;
  notes: string[];
}

/** De la phrase à l'objet : comprendre, faire le plan, construire. */
export function design(text: string, options: DesignOptions = {}): DesignResult {
  const library = options.library ?? defaultLibrary();
  const understanding = understand(text, library, options.learned);
  const { plan, notes } = makePlan(understanding, library, options.prefs);
  return { understanding, plan, model: plan ? build(plan, library) : null, notes };
}
