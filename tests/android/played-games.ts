/**
 * Les petits jeux Flash, LÖVE et Scratch d'essai (B2, B3, packages/web-app/test/played.ts), pour l'émulateur Android.
 *
 *   node --experimental-transform-types tests/android/played-games.ts ecrire <dossier>
 *     y met « carres.swf », « carres.love » et « carres.sb3 ».
 *   node --experimental-transform-types tests/android/played-games.ts voir <capture.png> <n> [touche] [clic]
 *     vérifie les carrés du jeu ouvert pour la n-ième fois (celui du lancement, et ceux demandés, pas les autres),
 *     et rend « x y » : où le toucher pour le carré du clic.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { flashGame, loveGame, scratchGame, TRIAL } from '../../packages/web-app/test/played.ts';
import { decodePng } from '../e2e/png.ts';

const [what, path, times, ...asked] = process.argv.slice(2);
if (what === 'ecrire' && path) {
  writeFileSync(join(path, 'carres.swf'), flashGame());
  writeFileSync(join(path, 'carres.love'), loveGame());
  writeFileSync(join(path, 'carres.sb3'), scratchGame());
} else if (what === 'voir' && path && Number(times)) {
  const shot = decodePng(readFileSync(path));
  const near = (x: number, y: number, color: readonly number[]) => shot.pixel(Math.round(x), Math.round(y)).every((v, i) => Math.abs(v - color[i]!) < 10);
  // L'image du jeu : les lignes et les colonnes qui ont, pour une bonne part, la couleur de son fond.
  const steps = (length: number) => Array.from({ length: Math.floor(length / 3) }, (_, i) => i * 3);
  const [across, down] = [steps(shot.width), steps(shot.height)];
  // D'un seul tenant, le plus grand morceau : les touches à l'écran (B4), plus bas, ont presque cette couleur.
  const runs: number[][] = [[]];
  for (const y of down) {
    if (across.filter((x) => near(x, y, TRIAL.background)).length > across.length / 5) runs.at(-1)!.push(y);
    else if (runs.at(-1)!.length) runs.push([]);
  }
  const rows = runs.reduce((a, b) => (b.length > a.length ? b : a));
  const columns = across.filter((x) => rows.filter((y) => near(x, y, TRIAL.background)).length > rows.length / 5);
  const [left, top, right, bottom] = [columns[0] ?? 0, rows[0] ?? 0, columns.at(-1) ?? 0, rows.at(-1) ?? 0];
  const at = ([x, y]: readonly [number, number]) => [left + (x / TRIAL.width) * (right - left), top + (y / TRIAL.height) * (bottom - top)] as const;
  const seen = { lancement: TRIAL.started(Number(times)), touche: TRIAL.key(Number(times)), clic: TRIAL.click(Number(times)) };
  const wrong = right <= left ? ['image du jeu absente'] : Object.entries(seen).filter(([name, point]) => !near(...at(point), name === 'lancement' || asked.includes(name) ? TRIAL.square : TRIAL.background)).map(([name]) => name);
  if (wrong.length) {
    console.error(`Pas comme attendu : ${wrong.join(', ')} (écran ${shot.width}×${shot.height}, jeu de ${left},${top} à ${right},${bottom}).`);
    // L'écran en petit, pour le journal : « # » le fond du jeu, « O » un carré, « . » du noir, « ? » autre chose.
    const letter = (x: number, y: number) => (near(x, y, TRIAL.background) ? '#' : near(x, y, TRIAL.square) ? 'O' : near(x, y, [0, 0, 0]) ? '.' : '?');
    for (let y = 0; y < 40; y++) console.error(Array.from({ length: 40 }, (_, x) => letter(((x + 0.5) * shot.width) / 40, ((y + 0.5) * shot.height) / 40)).join(''));
    process.exit(1);
  }
  console.log(at([100, 250]).map(Math.round).join(' '));
} else throw new Error('usage : played-games.ts ecrire <dossier> | voir <capture.png> <n> [touche] [clic]');
