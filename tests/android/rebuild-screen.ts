/**
 * Refait l'image réduite qu'a écrite `check-screen.ts --dump` (lignes « forge-image ») à partir
 * du journal de la CI, pour la regarder sans télécharger les captures.
 *
 *   node --experimental-transform-types tests/android/rebuild-screen.ts <journal.txt> <image.png> [capture.png]
 *
 * Le dernier argument choisit l'image quand le journal en contient plusieurs (nom de la capture).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { encodePng } from '../e2e/png.ts';

const [log, out, name] = process.argv.slice(2);
if (!log || !out) throw new Error('usage : rebuild-screen.ts <journal.txt> <image.png> [capture.png]');
const rows = new Map<number, string>();
let width = 0;
let height = 0;
for (const line of readFileSync(log, 'utf8').split('\n')) {
  const found = /forge-image (\S+) (\d+)x(\d+) (\d+) ([0-9a-f]+)/.exec(line);
  if (!found || (name && found[1] !== name)) continue;
  width = Number(found[2]);
  height = Number(found[3]);
  rows.set(Number(found[4]), found[5]!);
}
if (rows.size === 0) throw new Error('aucune ligne « forge-image » dans ce journal');
const png = encodePng(width, height, (x, y) => {
  const hex = rows.get(y) ?? '';
  const at = (i: number) => parseInt(hex.slice(x * 6 + i * 2, x * 6 + i * 2 + 2), 16) || 0;
  return [at(0), at(1), at(2)];
});
writeFileSync(out, png);
console.log(`${out} : ${width}×${height} (${rows.size} lignes)`);
