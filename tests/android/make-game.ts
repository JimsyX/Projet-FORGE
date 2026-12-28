/**
 * Écrit un jeu d'essai dans un fichier `.forgejeu` : la CI le range dans le lecteur modèle
 * (forge-apk), installe l'APK sur un émulateur et le fait jouer.
 *
 *   node --experimental-transform-types tests/android/make-game.ts <fichier.forgejeu> [formes|crayonne|matieres|recette|pieces|physique|meute|averse|traversee|parade|balade|rencontre|montee|concert|aventure|minijeux|musee|record]
 *
 * « formes » (par défaut, 14h) : le petit jeu de `shapes-game.ts`, regardé au pixel.
 * « crayonne » (14k-2) : le même, dessiné sur du papier, regardé au pixel aussi.
 * « matieres » (14k-3) : le même, le cube en lave et la boule en eau, regardé au pixel aussi.
 * « recette » (14k-3b) : le même, le cube en damier, une matière faite soi-même, regardé au pixel aussi.
 * « pieces » (14i) : le jeu des trois pièces de `coins-game.ts`, gagné au doigt sur la croix.
 * « physique » (14j) : la scène de référence de `physics-game.ts`, qui finit avec son empreinte.
 * « meute » (14p) : la scène de référence de `steer-game.ts` (poursuivre, fuir, faire sa ronde), même principe.
 * « averse » (14p-2) : la scène de référence de `appear-game.ts` (apparitions et hasard), même principe.
 * « traversee » (14p-3) : la scène de référence de `side-game.ts` (vue de côté), même principe.
 * « parade » (14p-4) : la scène de référence de `lively-game.ts` (personnages animés), même principe.
 * « balade » (14q) : la scène de référence de `human-game.ts` (vrais corps, à squelette), même principe.
 * « rencontre » (14q-2) : la scène de référence de `face-game.ts` (les visages), même principe.
 * « montee » (14q-4) : la scène de référence de `gait-game.ts` (escalier, pente, élan), même principe.
 * « concert » (14j) : le jeu des sons de `sound-game.ts`, ses sons décodés sur le téléphone.
 * « aventure », « minijeux », « musee » (14n-1) : les jeux à plusieurs niveaux de `levels-game.ts`.
 * « record » (14n-2) : l'aventure, avec un record (le plus grand Score).
 */
import { writeFileSync } from 'node:fs';
import { appearGame } from './appear-game.ts';
import { coinsGame } from './coins-game.ts';
import { faceGame } from './face-game.ts';
import { gaitGame } from './gait-game.ts';
import { humanGame } from './human-game.ts';
import { levelsGame } from './levels-game.ts';
import { livelyGame } from './lively-game.ts';
import { physicsGame } from './physics-game.ts';
import { shapesGame } from './shapes-game.ts';
import { sideGame } from './side-game.ts';
import { soundGame } from './sound-game.ts';
import { steerGame } from './steer-game.ts';

const GAMES: Record<string, () => Uint8Array> = {
  formes: () => shapesGame(),
  crayonne: () => shapesGame({ style: 'crayonne', intensity: 100 }),
  matieres: () => shapesGame(undefined, 'living'),
  recette: () => shapesGame(undefined, 'recipe'),
  pieces: coinsGame,
  physique: physicsGame,
  meute: steerGame,
  averse: appearGame,
  traversee: sideGame,
  parade: () => livelyGame(),
  balade: humanGame,
  rencontre: faceGame,
  montee: gaitGame,
  concert: soundGame,
  aventure: () => levelsGame('aventure'),
  minijeux: () => levelsGame('minijeux'),
  musee: () => levelsGame('musee'),
  record: () => levelsGame('aventure', { record: { counter: 'Score', best: 'high' } }),
};
const [out, kind = 'formes'] = process.argv.slice(2);
const make = GAMES[kind];
if (!out || !make) throw new Error(`usage : make-game.ts <fichier.forgejeu> [${Object.keys(GAMES).join('|')}]`);
const bytes = make();
writeFileSync(out, bytes);
console.log(`${out} : ${bytes.length} octets (${kind})`);
