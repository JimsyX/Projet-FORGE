import { defaultLibrary, familyPlan, build, toGlb } from '../../packages/architect/src/index.ts';
import { writeGame } from '../../packages/engine/src/game.ts';
import { LIVELY_COUNTS, LIVELY_OBJECTS, LIVELY_PLAY, LIVELY_PRINT } from '../../packages/engine/test/lively.ts';
import { withModels } from './with-models.ts';

/**
 * La scène de référence des personnages animés (14p-4), en jeu `.forgejeu`, avec les vraies formes de la
 * Conception 3D : un chien, une voiture et un oiseau défilent, des monstres poursuivent le héros, un ami
 * salue et tombe. Son tirage est toujours le même : la partie finit à 10 s, avec les mêmes comptes et la
 * même empreinte que dans le moteur natif, sur un ordinateur comme sur un téléphone.
 */
export const LIVELY_GAME = 'La parade';
/** La ligne que le lecteur écrit dans son journal à la fin de la partie. */
export const LIVELY_END = `forge-lecteur: partie : ${LIVELY_PLAY.counters.map((c, i) => `${c.name}=${LIVELY_COUNTS[i]}`).join(' ')} · fin : gagné (Fin) · empreinte ${LIVELY_PRINT}`;
export { LIVELY_COUNTS, LIVELY_PRINT };

/** La forme de jeu `jeu-…`, telle que la Conception 3D la dessine. */
function character(name: string): Uint8Array {
  const library = defaultLibrary();
  return toGlb(build(familyPlan(library, `jeu-${name}`)!, library));
}

/** `lively: false` : le même jeu, dont les personnages glissent comme avant la version 13. */
export function livelyGame({ lively = true, name = LIVELY_GAME }: { lively?: boolean; name?: string } = {}): Uint8Array {
  const { lively: _, ...still } = LIVELY_PLAY;
  const names = ['chien', 'heros', 'monstre', 'oiseau', 'voiture'];
  const { objects, assets } = withModels(LIVELY_OBJECTS, Object.fromEntries(names.map((n) => [n, character(n)])));
  return writeGame({
    name,
    version: '1.0.0',
    madeWith: 'Forge',
    entry: 'main',
    scenes: [{ id: 'main', name, objects, play: lively ? LIVELY_PLAY : still }],
    assets,
  });
}
