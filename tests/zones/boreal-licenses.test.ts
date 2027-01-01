// Licences du paquet de personnages BoréalFX : chaque fichier livré a une licence déclarée, sûre pour un jeu
// vendu ; la couche anatomique (CC BY-SA) n'est jamais dans un build standard.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { COMMERCIAL_SAFE_SPDX, licenseCoverage, type LicenseEntry } from '../../packages/characters-contract/src/index.ts';
import { packFiles } from '../../apps/forge-web/boreal-pack.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const CORE = 'boreal/characters/core/';
const FILES = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
const ENTRIES: LicenseEntry[] = JSON.parse(readFileSync(join(ROOT, CORE, 'licenses.json'), 'utf8')).entries;
const shipped = FILES.filter((f) => f.startsWith(`${CORE}data/`) && !f.endsWith('README.md')).concat(FILES.filter((f) => f.startsWith(`${CORE}ready/`) && f.endsWith('.glb'))).map((f) => f.slice(CORE.length));

describe('licences du paquet BoréalFX', () => {
  it('chaque fichier livré a une licence déclarée, et chaque déclaration sert', () => {
    expect(shipped.length).toBeGreaterThan(50);
    expect(licenseCoverage(ENTRIES, shipped)).toEqual({ uncovered: [], unused: [] });
  });

  it('toutes les licences sont sûres pour un build standard', () => {
    for (const e of ENTRIES) {
      expect(e.commercialSafe, e.asset).toBe(true);
      expect(COMMERCIAL_SAFE_SPDX, e.asset).toContain(e.spdx);
      expect(e.attributionRequired, e.asset).toBe(false);
    }
  });

  it('ce que le build embarque est exactement ce qui est couvert', async () => {
    const built = [...(await packFiles()).values()].map((p) => p.slice(join(ROOT, CORE).length).replaceAll('\\', '/'));
    expect(licenseCoverage(ENTRIES, built).uncovered).toEqual([]);
  });

  it('la couche anatomique (CC BY-SA) n\'est ni dans le paquet ni importée par Forge', async () => {
    const built = [...(await packFiles()).values()];
    expect(built.filter((p) => /anatom/i.test(p))).toEqual([]);
    const leaks = FILES.filter((f) => /\.(ts|tsx|mjs|js)$/.test(f) && !f.startsWith('boreal/anatomy-optional/') && /anatomy-optional/.test(readFileSync(join(ROOT, f), 'utf8')) && f !== 'tests/zones/boreal-licenses.test.ts');
    expect(leaks).toEqual([]);
  });
});
