import { writeGame } from '../../packages/engine/src/game.ts';
import { PHYSICS_OBJECTS, PHYSICS_PLAY, PHYSICS_PRINT } from '../../packages/engine/test/physics.ts';

/**
 * La scène de référence de la physique (14j), en jeu `.forgejeu` : une chute, une pile, une balle
 * qui rebondit, un héros qui saute et pousse une caisse, un plateau qui avance. Tout vient des règles
 * et du temps (rien au clavier) ; la partie finit à 10 s, avec la même empreinte que dans le moteur
 * natif ({@link PHYSICS_PRINT}), sur un ordinateur comme sur un téléphone.
 */
export const PHYSICS_GAME = 'La cour';
export { PHYSICS_PRINT };

export function physicsGame(): Uint8Array {
  return writeGame({ name: PHYSICS_GAME, version: '1.0.0', madeWith: 'Forge', entry: 'main', scenes: [{ id: 'main', name: 'La cour', objects: PHYSICS_OBJECTS, play: PHYSICS_PLAY }], assets: [] });
}
