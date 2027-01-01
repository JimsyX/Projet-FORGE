import type { Character } from './shelf.ts';

/**
 * La seule porte vers la génération 3D pour le reste de Forge : le générateur (corps, données, .glb) n'est chargé
 * qu'au premier appel, jamais avec l'écran qui l'appelle. Plus tard, cette porte ouvrira BoréalFX (boreal/characters).
 */
export async function generateCharacterFile(character: Pick<Character, 'name' | 'recipe'>) {
  return (await import('./studio.ts')).characterFile(character);
}
