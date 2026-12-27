import { readFileSync } from 'node:fs';
import { writeGame, type GameAsset } from '../../packages/engine/src/game.ts';
import { HUMAN_COUNTS, HUMAN_OBJECTS, HUMAN_PLAY, HUMAN_PRINT } from '../../packages/engine/test/human.ts';

/**
 * La scène de référence des vrais corps (14q), en jeu `.forgejeu` : Léa, le personnage rangé dans Forge, et
 * un mannequin dont le fichier a ses propres mouvements. Son tirage est toujours le même : la partie finit à
 * 9 s, avec les mêmes comptes et la même empreinte que dans le moteur natif, sur un ordinateur comme sur un
 * téléphone.
 */
export const HUMAN_GAME = 'La balade';
/** La ligne que le lecteur écrit dans son journal à la fin de la partie. */
export const HUMAN_END = `forge-lecteur: partie : ${HUMAN_PLAY.counters.map((c, i) => `${c.name}=${HUMAN_COUNTS[i]}`).join(' ')} · fin : gagné (Fin) · empreinte ${HUMAN_PRINT}`;
export { HUMAN_COUNTS, HUMAN_PRINT };

export const LEA = new URL('../../apps/forge-web/src/views/engine/humans/lea.glb', import.meta.url);
export const MANNEQUIN = new URL('../../engine/crates/engine-assets/tests/data/mannequin.glb', import.meta.url);

const character = (key: string, file: URL): GameAsset => ({ key, kind: 'model', files: [{ name: `${key}.glb`, bytes: new Uint8Array(readFileSync(file)) }] });

export function humanGame(): Uint8Array {
  return writeGame({
    name: HUMAN_GAME,
    version: '1.0.0',
    madeWith: 'Forge',
    entry: 'main',
    scenes: [{ id: 'main', name: HUMAN_GAME, objects: HUMAN_OBJECTS, play: HUMAN_PLAY }],
    assets: [character('lea', LEA), character('mannequin', MANNEQUIN)],
  });
}
