/**
 * Regarde une capture d'écran de l'émulateur Android (14h-3) : le jeu d'essai (`shapes-game.ts`)
 * montre un cube rouge et une boule bleue. Dans un navigateur, ils couvrent environ 5 % et 4 % de
 * l'écran d'un téléphone tenu à l'horizontale ; l'émulateur doit en montrer au moins le tiers
 * (son rendu n'est pas tout à fait le même), sinon le jeu ne s'est pas affiché.
 *
 *   node --experimental-transform-types tests/android/check-screen.ts <capture.png>
 */
import { readFileSync } from 'node:fs';
import { decodePng } from '../e2e/png.ts';

const MIN_RED = 0.015;
const MIN_BLUE = 0.01;

const file = process.argv[2];
if (!file) throw new Error('usage : check-screen.ts <capture.png>');
const shot = decodePng(readFileSync(file));
let red = 0;
let blue = 0;
let n = 0;
for (let y = 0; y < shot.height; y += 2)
  for (let x = 0; x < shot.width; x += 2) {
    const [r, g, b] = shot.pixel(x, y);
    n++;
    if (r > 110 && r > g * 1.5 && r > b * 1.6) red++;
    if (b > 110 && b > r * 1.4 && b > g * 1.1) blue++;
  }
const pct = (v: number) => `${((100 * v) / n).toFixed(2)} %`;
console.log(`${file} : ${shot.width}×${shot.height}, rouge ${pct(red)}, bleu ${pct(blue)}`);
if (red / n < MIN_RED || blue / n < MIN_BLUE) throw new Error(`le cube rouge et la boule bleue ne sont pas à l’écran (au moins ${MIN_RED * 100} % et ${MIN_BLUE * 100} % attendus)`);
