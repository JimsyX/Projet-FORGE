import { readFileSync } from 'node:fs';
import { writeGame } from '../../packages/engine/src/game.ts';
import { FACE_COUNTS, FACE_OBJECTS, FACE_PLAY, FACE_PRINT } from '../../packages/engine/test/faces.ts';
import { LEA } from './human-game.ts';
import { wav } from './sound-game.ts';
import { withModels } from './with-models.ts';

/**
 * La scène de référence des visages (14q-2), en jeu `.forgejeu`, avec les deux personnages rangés dans Forge :
 * Malik dit bonjour à Léa, une gardienne en colère la rattrape et éclate de rire avec sa voix. Son tirage est
 * toujours le même : la partie finit à 7 s, avec les mêmes comptes et la même empreinte que dans le moteur
 * natif, sur un ordinateur comme sur un téléphone.
 */
export const FACE_GAME = 'La rencontre';
/** La ligne que le lecteur écrit dans son journal à la fin de la partie. */
export const FACE_END = `forge-lecteur: partie : ${FACE_PLAY.counters.map((c, i) => `${c.name}=${FACE_COUNTS[i]}`).join(' ')} · fin : gagné (Fin) · empreinte ${FACE_PRINT}`;
export { FACE_COUNTS, FACE_PRINT };

export const MALIK = new URL('../../apps/forge-web/src/views/engine/humans/malik.glb', import.meta.url);

/** « Ah ah ah ! » : une note qui enfle et se tait trois fois. La bouche s'ouvre avec elle. */
export function laughter(): Uint8Array {
  const bytes = wav(220, 1200);
  const samples = new DataView(bytes.buffer, 44);
  for (let i = 0; i < samples.byteLength; i += 2) samples.setInt16(i, samples.getInt16(i, true) * Math.max(0, Math.sin((6 * Math.PI * i) / samples.byteLength)), true);
  return bytes;
}

export function faceGame(): Uint8Array {
  const { objects, assets } = withModels(FACE_OBJECTS, { lea: new Uint8Array(readFileSync(LEA)), malik: new Uint8Array(readFileSync(MALIK)) });
  return writeGame({
    name: FACE_GAME,
    version: '1.0.0',
    madeWith: 'Forge',
    entry: 'main',
    scenes: [{ id: 'main', name: FACE_GAME, objects, play: FACE_PLAY }],
    assets: [...assets, { key: 'voix', kind: 'sound', files: [{ name: 'voix.wav', bytes: laughter() }] }],
  });
}
