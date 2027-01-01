// BoréalFX / Forge : Forge Core n'embarque ni Three.js, ni code de génération 3D. Seul le contrat léger
// (@eco/characters-contract) peut être importé ; le reste de la 3D personnage vit dans `boreal/`.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const FILES = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
const SOURCE = /\.(ts|tsx|mts|js|mjs|jsx)$/;
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const importsOf = (src: string) => [...src.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!);

/**
 * Importeurs historiques de @eco/characters dans Forge. Cette liste ne doit que rétrécir : la PR 2 du plan
 * de migration la vide, la PR 3 supprime la dépendance.
 */
const LEGACY_CHARACTERS_IMPORTERS = new Set([
  'apps/forge-web/src/views/Characters.tsx',
  'apps/forge-web/src/views/webgame/GameCharacters.tsx',
]);

const sources = FILES.filter((f) => SOURCE.test(f) && !f.startsWith('boreal/') && !f.startsWith('packages/characters/') && !/(^|\/)(test|tests)\//.test(f));

describe('Forge Core / BoréalFX', () => {
  it('aucun code hors boreal/ n\'importe Three.js', () => {
    const offenders = sources.filter((f) => importsOf(read(f)).some((i) => i === 'three' || i.startsWith('three/')));
    expect(offenders).toEqual([]);
  });

  it('aucun code hors boreal/ n\'importe boreal/* par chemin', () => {
    const offenders = sources.filter((f) => importsOf(read(f)).some((i) => /(^|\/)boreal\/(characters|anatomy)/.test(i)));
    expect(offenders).toEqual([]);
  });

  it('@eco/characters n\'a pas de nouvel importeur', () => {
    const importers = sources.filter((f) => importsOf(read(f)).includes('@eco/characters'));
    const fresh = importers.filter((f) => !LEGACY_CHARACTERS_IMPORTERS.has(f) && !f.includes('/test/') && !f.startsWith('apps/forge-web/src/views/characters/'));
    expect(fresh).toEqual([]);
  });

  it('le contrat léger n\'a aucune dépendance ni import externe', () => {
    const pkg = JSON.parse(read('packages/characters-contract/package.json'));
    expect(pkg.dependencies ?? {}).toEqual({});
    const files = FILES.filter((f) => f.startsWith('packages/characters-contract/src/'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(importsOf(read(f)).filter((i) => !i.startsWith('./')), f).toEqual([]);
  });
});
