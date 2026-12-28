import { readFileSync } from 'node:fs';
import { writeGame } from '../../packages/engine/src/game.ts';
import { GAIT_COUNTS, GAIT_OBJECTS, GAIT_PLAY, GAIT_PRINT } from '../../packages/engine/test/gait.ts';
import { LEA, MANNEQUIN } from './human-game.ts';
import { withModels } from './with-models.ts';

/**
 * La scène de référence de la marche (14q-4), en jeu `.forgejeu` : Léa et un mannequin montent un escalier et
 * redescendent une pente. Son tirage est toujours le même : la partie finit à 12 s, avec les mêmes comptes et
 * la même empreinte que dans le moteur natif, sur un ordinateur comme sur un téléphone.
 */
export const GAIT_GAME = 'La montée';
/** La ligne que le lecteur écrit dans son journal à la fin de la partie. */
export const GAIT_END = `forge-lecteur: partie : ${GAIT_PLAY.counters.map((c, i) => `${c.name}=${GAIT_COUNTS[i]}`).join(' ')} · fin : gagné (Fin) · empreinte ${GAIT_PRINT}`;
export { GAIT_COUNTS, GAIT_PRINT };

export function gaitGame(): Uint8Array {
  const { objects, assets } = withModels(GAIT_OBJECTS, { lea: new Uint8Array(readFileSync(LEA)), mannequin: new Uint8Array(readFileSync(MANNEQUIN)) });
  return writeGame({
    name: GAIT_GAME,
    version: '1.0.0',
    madeWith: 'Forge',
    entry: 'main',
    scenes: [{ id: 'main', name: GAIT_GAME, objects, play: GAIT_PLAY }],
    assets,
  });
}
