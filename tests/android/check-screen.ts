/**
 * Regarde une capture d'écran de l'émulateur Android (14h-3) : le jeu d'essai (`shapes-game.ts`)
 * montre un cube rouge et une boule bleue. Dans un navigateur, ils couvrent environ 5 % et 4 % de
 * l'écran d'un téléphone tenu à l'horizontale ; l'émulateur doit en montrer au moins le tiers
 * (son rendu n'est pas tout à fait le même), sinon le jeu ne s'est pas affiché.
 *
 *   node --experimental-transform-types tests/android/check-screen.ts <capture.png> [--dump]
 *
 * Le journal montre une petite carte de l'écran (R rouge, B bleu, · sombre, o autre). Avec
 * `--dump`, en cas d'échec, il montre aussi l'image réduite (lignes « forge-image ») : la CI ne
 * garde pas toujours les captures lisibles, et `rebuild-screen.ts` la refait à partir du journal.
 */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { decodePng } from '../e2e/png.ts';

const MIN_RED = 0.015;
const MIN_BLUE = 0.01;
const MAP_COLUMNS = 60;
const DUMP_STEP = 10;

const isRed = (r: number, g: number, b: number) => r > 110 && r > g * 1.5 && r > b * 1.6;
const isBlue = (r: number, g: number, b: number) => b > 110 && b > r * 1.4 && b > g * 1.1;

const file = process.argv[2];
if (!file) throw new Error('usage : check-screen.ts <capture.png> [--dump]');
const dump = process.argv.includes('--dump');
const shot = decodePng(readFileSync(file));

/** Couleur moyenne d'un rectangle de l'image. */
function average(x0: number, y0: number, w: number, h: number): [number, number, number] {
  let [r, g, b, n] = [0, 0, 0, 0];
  for (let y = y0; y < Math.min(shot.height, y0 + h); y += 2)
    for (let x = x0; x < Math.min(shot.width, x0 + w); x += 2) {
      const p = shot.pixel(x, y);
      r += p[0];
      g += p[1];
      b += p[2];
      n++;
    }
  return n === 0 ? [0, 0, 0] : [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
}

let red = 0;
let blue = 0;
let n = 0;
for (let y = 0; y < shot.height; y += 2)
  for (let x = 0; x < shot.width; x += 2) {
    const [r, g, b] = shot.pixel(x, y);
    n++;
    if (isRed(r, g, b)) red++;
    if (isBlue(r, g, b)) blue++;
  }
const pct = (v: number) => `${((100 * v) / n).toFixed(2)} %`;
const mean = average(0, 0, shot.width, shot.height);
console.log(`${file} : ${shot.width}×${shot.height}, rouge ${pct(red)}, bleu ${pct(blue)}, moyenne rgb(${mean.join(', ')})`);

// La carte : une case pour quelques dizaines de pixels.
const cell = Math.max(1, Math.floor(shot.width / MAP_COLUMNS));
const rows: string[] = [];
for (let y = 0; y < shot.height; y += cell * 2) {
  let line = '';
  for (let x = 0; x < shot.width; x += cell) {
    const [r, g, b] = average(x, y, cell, cell * 2);
    line += isRed(r, g, b) ? 'R' : isBlue(r, g, b) ? 'B' : r + g + b < 120 ? '·' : 'o';
  }
  rows.push(line);
}
console.log(rows.join('\n'));

const ok = red / n >= MIN_RED && blue / n >= MIN_BLUE;
if (!ok && dump) {
  const w = Math.floor(shot.width / DUMP_STEP);
  const h = Math.floor(shot.height / DUMP_STEP);
  for (let y = 0; y < h; y++) {
    let hex = '';
    for (let x = 0; x < w; x++) for (const c of average(x * DUMP_STEP, y * DUMP_STEP, DUMP_STEP, DUMP_STEP)) hex += c.toString(16).padStart(2, '0');
    console.log(`forge-image ${basename(file)} ${w}x${h} ${y} ${hex}`);
  }
}
if (!ok) throw new Error(`le cube rouge et la boule bleue ne sont pas à l’écran (au moins ${MIN_RED * 100} % et ${MIN_BLUE * 100} % attendus)`);
