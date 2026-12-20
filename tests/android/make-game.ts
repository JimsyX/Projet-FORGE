/**
 * Écrit un jeu d'essai dans un fichier `.forgejeu` : la CI le range dans le lecteur modèle
 * (forge-apk), installe l'APK sur un émulateur et le fait jouer.
 *
 *   node --experimental-transform-types tests/android/make-game.ts <fichier.forgejeu> [formes|pieces]
 *
 * « formes » (par défaut, 14h) : le petit jeu de `shapes-game.ts`, regardé au pixel.
 * « pieces » (14i) : le jeu des trois pièces de `coins-game.ts`, gagné au doigt sur la croix.
 */
import { writeFileSync } from 'node:fs';
import { coinsGame } from './coins-game.ts';
import { shapesGame } from './shapes-game.ts';

const [out, kind = 'formes'] = process.argv.slice(2);
if (!out || (kind !== 'formes' && kind !== 'pieces')) throw new Error('usage : make-game.ts <fichier.forgejeu> [formes|pieces]');
const bytes = kind === 'pieces' ? coinsGame() : shapesGame();
writeFileSync(out, bytes);
console.log(`${out} : ${bytes.length} octets (${kind})`);
