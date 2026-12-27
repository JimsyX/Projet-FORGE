import { writeGame } from '../../packages/engine/src/game.ts';
import { SIDE_COUNTS, SIDE_OBJECTS, SIDE_PLAY, SIDE_PRINT } from '../../packages/engine/test/side.ts';

/**
 * La scène de référence de la vue de côté (14p-3), en jeu `.forgejeu` : une plateforme porte le héros, il
 * tombe, reprend au drapeau, rebondit sur des ennemis. Son tirage est toujours le même : la partie finit à
 * 20 s, avec les mêmes comptes et la même empreinte que dans le moteur natif, sur un ordinateur comme sur
 * un téléphone.
 */
export const SIDE_GAME = 'La traversée';
/** La ligne que le lecteur écrit dans son journal à la fin de la partie. */
export const SIDE_END = `forge-lecteur: partie : ${SIDE_PLAY.counters.map((c, i) => `${c.name}=${SIDE_COUNTS[i]}`).join(' ')} · fin : gagné (Fin) · empreinte ${SIDE_PRINT}`;
export { SIDE_COUNTS, SIDE_PRINT };

export function sideGame(): Uint8Array {
  return writeGame({ name: SIDE_GAME, version: '1.0.0', madeWith: 'Forge', entry: 'main', scenes: [{ id: 'main', name: SIDE_GAME, objects: SIDE_OBJECTS, play: SIDE_PLAY }], assets: [] });
}
