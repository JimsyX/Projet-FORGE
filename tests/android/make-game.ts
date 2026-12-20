/**
 * Écrit le petit jeu de `shapes-game.ts` dans un fichier `.forgejeu` : la CI le range dans le
 * lecteur modèle (forge-apk), installe l'APK sur un émulateur et regarde l'image (14h).
 *
 *   node --experimental-transform-types tests/android/make-game.ts <fichier.forgejeu>
 */
import { writeFileSync } from 'node:fs';
import { shapesGame } from './shapes-game.ts';

const out = process.argv[2];
if (!out) throw new Error('usage : make-game.ts <fichier.forgejeu>');
const bytes = shapesGame();
writeFileSync(out, bytes);
console.log(`${out} : ${bytes.length} octets`);
