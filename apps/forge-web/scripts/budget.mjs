/**
 * Le budget de poids du web, comme `WASM_BUDGET` pour le moteur : `node scripts/budget.mjs [dossier]` (après `pnpm build`).
 *
 * Les tailles sont celles que reçoit l'appareil (gzip). Monaco et ses analyseurs sont lourds exprès : ils ne se chargent
 * qu'à l'ouverture du Code Studio, et le téléphone ne les emporte pas ; ils ont leur propre plafond plutôt que d'échapper
 * à tout contrôle. Dépasser un budget fait échouer la construction : on allège, ou on relève le plafond en le disant.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const KB = 1024;
const BUDGET = {
  /** Ce que l'écran charge pour s'ouvrir : le point d'entrée, React et les styles. */
  firstLoad: 160 * KB,
  /** Le plus gros morceau chargé à la demande (hors Monaco). */
  chunk: 320 * KB,
  /** Tous les morceaux, hors Monaco. */
  total: 1600 * KB,
  /** Monaco et ses analyseurs, ensemble. */
  monaco: 3700 * KB,
};
const MONACO = /^(monaco|(ts|css|html|json|editor)\.worker)-/;
const kb = (n) => `${Math.round(n / KB)} Ko`;

async function measure(dist) {
  const dir = path.join(dist, 'assets');
  const files = (await readdir(dir)).filter((f) => /\.(js|css)$/.test(f));
  const sizes = new Map(await Promise.all(files.map(async (f) => [f, gzipSync(await readFile(path.join(dir, f)), { level: 9 }).length])));
  const html = await readFile(path.join(dist, 'index.html'), 'utf8');
  const first = new Set([...html.matchAll(/(?:src|href)="\/?assets\/([^"]+\.(?:js|css))"/g)].map((m) => m[1]));
  return { sizes, first };
}

/** Les dépassements, une phrase chacun (rien si tout est dans le budget). */
function judge({ sizes, first }) {
  const sum = (names) => [...names].reduce((n, f) => n + (sizes.get(f) ?? 0), 0);
  const all = [...sizes.keys()];
  const monaco = all.filter((f) => MONACO.test(f));
  const rest = all.filter((f) => !MONACO.test(f));
  const biggest = rest.reduce((a, f) => ((sizes.get(f) ?? 0) > (sizes.get(a) ?? 0) ? f : a), rest[0] ?? '');
  const over = [];
  if (sum(first) > BUDGET.firstLoad) over.push(`premier affichage : ${kb(sum(first))} (budget ${kb(BUDGET.firstLoad)})`);
  if (biggest && sizes.get(biggest) > BUDGET.chunk) over.push(`${biggest} : ${kb(sizes.get(biggest))} (budget ${kb(BUDGET.chunk)} par morceau)`);
  if (sum(rest) > BUDGET.total) over.push(`ensemble hors Monaco : ${kb(sum(rest))} (budget ${kb(BUDGET.total)})`);
  if (sum(monaco) > BUDGET.monaco) over.push(`Monaco et analyseurs : ${kb(sum(monaco))} (budget ${kb(BUDGET.monaco)})`);
  return { over, report: { premierAffichage: sum(first), plusGrosMorceau: sizes.get(biggest) ?? 0, horsMonaco: sum(rest), monaco: sum(monaco) } };
}

const { sizes, first } = await measure(path.resolve(process.argv[2] ?? 'dist'));
const { over, report } = judge({ sizes, first });
console.log(`• Poids (gzip) : premier affichage ${kb(report.premierAffichage)}, plus gros morceau ${kb(report.plusGrosMorceau)}, hors Monaco ${kb(report.horsMonaco)}, Monaco ${kb(report.monaco)}`);
if (over.length > 0) {
  console.error(`\n✖ Budget de poids dépassé :\n${over.map((o) => `  - ${o}`).join('\n')}\n`);
  process.exit(1);
}
console.log('✔ Dans le budget de poids');
