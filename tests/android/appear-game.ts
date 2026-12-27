import { writeGame } from '../../packages/engine/src/game.ts';
import { APPEAR_COUNTS, APPEAR_OBJECTS, APPEAR_PLAY, APPEAR_PRINT } from '../../packages/engine/test/appear.ts';

/**
 * La scène de référence des apparitions et du hasard (14p-2), en jeu `.forgejeu` : des copies tombent d'un
 * ciel, sortent d'un nid ou rebondissent, à des moments et à des endroits tirés au sort. Son tirage est
 * toujours le même : la partie finit à 20 s, avec les mêmes comptes et la même empreinte que dans le moteur
 * natif, sur un ordinateur comme sur un téléphone.
 */
export const APPEAR_GAME = 'L’averse';
/** La ligne que le lecteur écrit dans son journal à la fin de la partie. */
export const APPEAR_END = `forge-lecteur: partie : ${APPEAR_PLAY.counters.map((c, i) => `${c.name}=${APPEAR_COUNTS[i]}`).join(' ')} · fin : gagné (Fin) · empreinte ${APPEAR_PRINT}`;
export { APPEAR_COUNTS, APPEAR_PRINT };

export function appearGame(): Uint8Array {
  return writeGame({ name: APPEAR_GAME, version: '1.0.0', madeWith: 'Forge', entry: 'main', scenes: [{ id: 'main', name: APPEAR_GAME, objects: APPEAR_OBJECTS, play: APPEAR_PLAY }], assets: [] });
}
