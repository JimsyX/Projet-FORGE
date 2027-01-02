// Vérifie un .patch exporté par Forge Lab avant de l'envoyer sur GitHub (phase 12c, voir docs/DOGFOODING.md).
// Usage : node .github/scripts/verify-lab-patch.ts chemin/vers/fichier.patch
// Contrôle l'en-tête, l'empreinte SHA-256 des différences et qu'aucun fichier n'est au coffre,
// d'après la carte des zones de CE dépôt (à lancer depuis main). Le patch n'est ni appliqué ni exécuté.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canPropose, parseZoneMap, zoneOf } from '../../core/src/zones.ts';
import { verifyPatch } from '../../packages/lab/src/patch.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const file = process.argv[2];
if (!file) {
  console.error('Usage : node .github/scripts/verify-lab-patch.ts fichier.patch');
  process.exit(2);
}
const zones = parseZoneMap(JSON.parse(readFileSync(join(root, 'forge.zones.json'), 'utf8')));
const result = await verifyPatch(readFileSync(file, 'utf8'), (p) => canPropose(p, zones));
console.log(`Titre : ${result.header.title ?? '?'}`);
console.log(`Commit de départ : ${result.header.base ?? '?'}`);
console.log(`Autorisée par : ${result.header.approvedBy ?? '?'} le ${result.header.approvedAt ?? '?'}`);
console.log(`Empreinte : ${result.sha256}`);
console.log(`Fichiers (${result.paths.length}) :\n${result.paths.map((p) => `  ${p}${zoneOf(p, zones).zone === 'core' ? ' (Core ouvert)' : ''}`).join('\n')}`);
if (!result.ok) {
  console.error(`\nREFUSÉ :\n${result.problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
console.log('\nVérifié : en-tête complet, empreinte identique, aucun fichier du coffre.');
