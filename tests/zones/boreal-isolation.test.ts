// BoréalFX / Forge : Forge Core n'embarque ni Three.js, ni code de génération 3D. Seul le contrat léger
// (@boreal/characters-core-contract) peut être importé ; le reste de la 3D personnage vit dans `boreal/`.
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

/** Les imports statiques qui s'exécutent : `import type` n'en est pas un. */
const staticImportsOf = (src: string) =>
  [...src.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?!type\s)[^;'"]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g)].map((m) => m[1] ?? m[2]!);

/**
 * Le côté 3D de Forge, qui peut importer le générateur : l'écran « Mes personnages » et son dossier. Le reste de
 * Forge passe par `@boreal/characters-core/recipe` (données pures) ou par `views/characters/generate.ts` (import dynamique).
 */
const IS_3D_SIDE = (f: string) => f === 'apps/forge-web/src/views/Characters.tsx' || f.startsWith('apps/forge-web/src/views/characters/');

const sources = FILES.filter((f) => SOURCE.test(f) && !f.startsWith('boreal/') && !f.startsWith('boreal/characters/core/') && !/(^|\/)(test|tests)\//.test(f));

describe('Forge Core / BoréalFX', () => {
  it('aucun code hors boreal/ n\'importe Three.js', () => {
    const offenders = sources.filter((f) => importsOf(read(f)).some((i) => i === 'three' || i.startsWith('three/')));
    expect(offenders).toEqual([]);
  });

  it('aucun code hors boreal/ n\'importe boreal/* par chemin', () => {
    const offenders = sources.filter((f) => importsOf(read(f)).some((i) => /(^|\/)boreal\/(characters|anatomy)/.test(i)));
    expect(offenders).toEqual([]);
  });

  it('hors de l\'écran 3D, @boreal/characters-core ne s\'importe que par sa porte « recipe »', () => {
    const offenders = sources.filter((f) => !IS_3D_SIDE(f) && staticImportsOf(read(f)).some((i) => i === '@boreal/characters-core' || i.startsWith('@boreal/characters-core/data')));
    expect(offenders).toEqual([]);
  });

  it('hors de l\'écran 3D, le générateur (studio.ts) ne s\'importe qu\'à la demande', () => {
    const offenders = sources.filter((f) => !IS_3D_SIDE(f) && staticImportsOf(read(f)).some((i) => /characters\/(studio|stage|skin-[a-z]+|Editor)(\.tsx?)?$/.test(i)));
    expect(offenders).toEqual([]);
  });

  it('le contrat léger n\'a aucune dépendance ni import externe', () => {
    const pkg = JSON.parse(read('packages/characters-contract/package.json'));
    expect(pkg.dependencies ?? {}).toEqual({});
    const files = FILES.filter((f) => f.startsWith('packages/characters-contract/src/'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(importsOf(read(f)).filter((i) => !i.startsWith('./')), f).toEqual([]);
  });
});
