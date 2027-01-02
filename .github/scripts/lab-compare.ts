// Forge Lab, niveau 2 (phase 12d) : compare les résultats des tests d'une amélioration avec ceux de son
// commit de départ. Exécuté depuis main par la construction « Forge Lab » (.github/workflows/forge-lab.yml).
// Usage : node .github/scripts/lab-compare.ts <résultats-du-départ> <résultats-de-l'amélioration>
// Chaque dossier contient unit.json (Vitest), e2e.json (Playwright) et root.txt (racine du dépôt).
// Écrit le résumé dans la page de la construction ; échoue si l'amélioration fait échouer un test.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseZoneMap, zoneOf } from '../../core/src/zones.ts';
import { compareResults, comparisonMarkdown, fromPlaywright, fromVitest, type TestResults } from '../../packages/lab/src/compare.ts';

const [baseDir, headDir] = process.argv.slice(2);
if (!baseDir || !headDir) {
  console.error('Usage : node .github/scripts/lab-compare.ts <départ> <amélioration>');
  process.exit(2);
}

function load(dir: string, file: string, parse: (json: unknown, root: string) => TestResults): TestResults | null {
  const path = join(dir, file);
  if (!existsSync(path)) return null;
  const root = existsSync(join(dir, 'root.txt')) ? readFileSync(join(dir, 'root.txt'), 'utf8').trim() : '';
  try {
    return parse(JSON.parse(readFileSync(path, 'utf8')), root);
  } catch {
    return null;
  }
}

// La carte vient de main, comme ce script : l'amélioration ne peut pas l'assouplir.
const zones = parseZoneMap(JSON.parse(readFileSync(join(import.meta.dirname, '../../forge.zones.json'), 'utf8')));
const parts: string[] = ['## Forge Lab : comparaison avec le commit de départ', ''];
let blocking = false;
for (const [label, file, parse, dir] of [
  ['Tests unitaires', 'unit.json', fromVitest, ''],
  ['Parcours complets', 'e2e.json', (json: unknown) => fromPlaywright(json), 'tests/e2e/'],
] as const) {
  const base = load(baseDir, file, parse);
  const head = load(headDir, file, parse);
  if (!head) {
    blocking = true;
    parts.push(`### ${label} : ❌ bloqué`, '', '- aucun résultat lisible pour l’amélioration (installation ou lancement en échec)', '');
    continue;
  }
  if (!base) parts.push(`> ${label} : aucun résultat lisible pour le commit de départ ; chaque test en échec compte comme nouveau.`, '');
  const c = compareResults(base ?? {}, head, (f) => zoneOf(`${dir}${f}`, zones).zone !== 'builder');
  blocking ||= c.blocking;
  parts.push(comparisonMarkdown(c, label), '');
}
parts.push(blocking ? '**Bloqué** : l’amélioration ne doit pas être fusionnée en l’état.' : '**Aucune régression** : la décision de fusion t’appartient.');

const text = parts.join('\n');
console.log(text);
if (process.env['GITHUB_STEP_SUMMARY']) appendFileSync(process.env['GITHUB_STEP_SUMMARY'], `${text}\n`);
process.exit(blocking ? 1 : 0);
