import { writeGame } from '../../packages/engine/src/game.ts';
import { STEER_CAUGHT, STEER_OBJECTS, STEER_PLAY, STEER_PRINT } from '../../packages/engine/test/steer.ts';

/**
 * La scène de référence des ennemis (14p), en jeu `.forgejeu` : poursuivre, fuir, faire sa ronde, se tourner
 * vers où l'on va. Tout vient des règles et du temps (rien au clavier) ; la partie finit à 10 s, avec le même
 * compte et la même empreinte que dans le moteur natif, sur un ordinateur comme sur un téléphone.
 */
export const STEER_GAME = 'La meute';
/** La ligne que le lecteur écrit dans son journal à la fin de la partie. */
export const STEER_END = `forge-lecteur: partie : Touché=${STEER_CAUGHT} · fin : gagné (Fin) · empreinte ${STEER_PRINT}`;
export { STEER_CAUGHT, STEER_PRINT };

export function steerGame(): Uint8Array {
  return writeGame({ name: STEER_GAME, version: '1.0.0', madeWith: 'Forge', entry: 'main', scenes: [{ id: 'main', name: STEER_GAME, objects: STEER_OBJECTS, play: STEER_PLAY }], assets: [] });
}
