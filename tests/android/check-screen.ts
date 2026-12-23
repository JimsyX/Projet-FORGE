/**
 * Regarde une capture d'écran de l'émulateur Android (14h-3) : le jeu d'essai (`shapes-game.ts`)
 * montre un cube rouge et une boule bleue. Dans un navigateur, ils couvrent environ 5 % et 4 % de
 * l'écran d'un téléphone tenu à l'horizontale ; l'émulateur doit en montrer au moins le tiers
 * (son rendu n'est pas tout à fait le même), sinon le jeu ne s'est pas affiché.
 *
 * Avec `--papier` (14k-2), le même jeu en style crayonné : le fond de l'image est du papier clair, et
 * le cube et la boule s'y voient encore (leurs couleurs, adoucies par le crayon).
 *
 * Avec `--matieres` (14k-3), le cube est en lave et la boule en eau : le cube montre le jaune orangé du
 * cœur brûlant, et moins de rouge que le cube uni (la croûte est sombre).
 *
 * Avec `--recette` (14k-3b), le cube est d'une matière faite soi-même : un damier rouge et vert.
 *
 *   node --experimental-transform-types tests/android/check-screen.ts <capture.png> [--papier|--matieres|--recette|--icone] [--dump]
 *
 * Avec `--icone` (14l-3), l'écran est la fiche de l'application dans les réglages d'Android : on y cherche
 * son icône d'essai (`make-icon.ts`), un disque bleu sur fond rouge, telle que le téléphone la découpe.
 *
 * Le journal montre une petite carte de l'écran (R rouge, B bleu, V vert, P papier, · sombre, o autre). Avec
 * `--dump`, en cas d'échec, il montre aussi l'image réduite (lignes « forge-image ») : la CI ne
 * garde pas toujours les captures lisibles, et `rebuild-screen.ts` la refait à partir du journal.
 */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { decodePng } from '../e2e/png.ts';

const MIN_RED = 0.015;
const MIN_BLUE = 0.01;
/** Le papier se voit au-dessus du sol : 12 % de l'écran dans un navigateur, au moins la moitié ici. */
const MIN_PAPER = 0.06;
/** Le cœur brûlant de la lave couvre environ 2 % de l'écran dans un navigateur ; un cube uni n'en a pas. */
const MIN_HOT = 0.006;
/** Un damier : environ 2,5 % de l'écran en vert et autant en rouge dans un navigateur, au moins le tiers ici. */
const MIN_CHECKERED = 0.0075;
/** L'icône d'une application, dans sa fiche : environ 0,7 % de l'écran d'un téléphone, à l'horizontale ou non. */
const MIN_ICON_RED = 0.001;
const MIN_ICON_BLUE = 0.0004;
const MAP_COLUMNS = 60;
const DUMP_STEP = 10;

const isRed = (r: number, g: number, b: number) => r > 110 && r > g * 1.5 && r > b * 1.6;
const isBlue = (r: number, g: number, b: number) => b > 110 && b > r * 1.4 && b > g * 1.1;
const isGreen = (r: number, g: number, b: number) => g > 90 && g > r * 1.6 && g > b * 1.6;
const isPaper = (r: number, g: number, b: number) => r > 220 && g > 212 && b > 195 && r >= b + 5;

/** Le cœur de la lave : orange clair. */
const isHot = (r: number, g: number, b: number) => r > 235 && g > 120 && g > b * 1.2;

const file = process.argv[2];
if (!file) throw new Error('usage : check-screen.ts <capture.png> [--papier|--matieres|--recette|--icone] [--dump]');
const onPaper = process.argv.includes('--papier');
const living = process.argv.includes('--matieres');
const crafted = process.argv.includes('--recette');
const icon = process.argv.includes('--icone');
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
let green = 0;
let paper = 0;
let hot = 0;
let n = 0;
for (let y = 0; y < shot.height; y += 2)
  for (let x = 0; x < shot.width; x += 2) {
    const [r, g, b] = shot.pixel(x, y);
    n++;
    if (isRed(r, g, b)) red++;
    if (isBlue(r, g, b)) blue++;
    if (isGreen(r, g, b)) green++;
    if (isPaper(r, g, b)) paper++;
    if (isHot(r, g, b)) hot++;
  }
const pct = (v: number) => `${((100 * v) / n).toFixed(2)} %`;
const mean = average(0, 0, shot.width, shot.height);
console.log(`${file} : ${shot.width}×${shot.height}, rouge ${pct(red)}, bleu ${pct(blue)}, vert ${pct(green)}, papier ${pct(paper)}, braise ${pct(hot)}, moyenne rgb(${mean.join(', ')})`);

// La carte : une case pour quelques dizaines de pixels.
const cell = Math.max(1, Math.floor(shot.width / MAP_COLUMNS));
const rows: string[] = [];
for (let y = 0; y < shot.height; y += cell * 2) {
  let line = '';
  for (let x = 0; x < shot.width; x += cell) {
    const [r, g, b] = average(x, y, cell, cell * 2);
    line += isRed(r, g, b) ? 'R' : isBlue(r, g, b) ? 'B' : isGreen(r, g, b) ? 'V' : isPaper(r, g, b) ? 'P' : r + g + b < 120 ? '·' : 'o';
  }
  rows.push(line);
}
console.log(rows.join('\n'));

// Sans style, aucun papier : sinon, le jeu s'est affiché avec le style d'un autre.
const paperOk = onPaper ? paper / n >= MIN_PAPER : paper / n < 0.01;
// Sans matière, aucune braise ; avec, le cœur de la lave se voit.
const hotOk = living ? hot / n >= MIN_HOT : onPaper || hot / n < 0.001;
// Sans recette, aucun vert ; avec, les deux couleurs du damier se voient.
const greenOk = crafted ? green / n >= MIN_CHECKERED : green / n < 0.001;
const minRed = icon ? MIN_ICON_RED : crafted ? MIN_CHECKERED : MIN_RED;
const minBlue = icon ? MIN_ICON_BLUE : MIN_BLUE;
const colorsOk = red / n >= minRed && blue / n >= minBlue;
// La fiche d'une application est l'écran d'Android, pas celui du jeu : seule son icône compte.
const ok = colorsOk && (icon || (paperOk && hotOk && greenOk));
if (!ok && dump) {
  const w = Math.floor(shot.width / DUMP_STEP);
  const h = Math.floor(shot.height / DUMP_STEP);
  for (let y = 0; y < h; y++) {
    let hex = '';
    for (let x = 0; x < w; x++) for (const c of average(x * DUMP_STEP, y * DUMP_STEP, DUMP_STEP, DUMP_STEP)) hex += c.toString(16).padStart(2, '0');
    console.log(`forge-image ${basename(file)} ${w}x${h} ${y} ${hex}`);
  }
}
if (icon && !ok) throw new Error('l’icône du jeu (un disque bleu sur fond rouge) n’est pas à l’écran');
if (!icon && !paperOk) throw new Error(onPaper ? `le jeu n’est pas dessiné sur du papier (au moins ${MIN_PAPER * 100} % attendus)` : 'du papier est à l’écran, alors que ce jeu n’a pas de style');
if (!icon && !hotOk) throw new Error(living ? 'le cube n’est pas en lave' : 'de la lave est à l’écran, alors que ce jeu n’en a pas');
if (!icon && !greenOk) throw new Error(crafted ? 'le cube n’est pas en damier rouge et vert' : 'du vert est à l’écran, alors que ce jeu n’en a pas');
if (!ok) throw new Error(`le cube rouge et la boule bleue ne sont pas à l’écran (au moins ${minRed * 100} % et ${minBlue * 100} % attendus)`);
