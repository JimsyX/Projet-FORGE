import { describe, expect, it } from 'vitest';
import { canPropose, coreChanges, guardDecision, parseZoneMap, pathProblem, testProblems, testProblemsIn, vaultChanges, zoneOf, type PullRequestInfo } from '../src/zones.ts';

const map = parseZoneMap({
  format: 2,
  builder: ['apps/web/src/views/', 'apps/web/src/App.tsx', 'studio/code/', 'docs/ROADMAP.md'],
  core: ['core/src/cache.ts', 'core/test/', 'packages/site/'],
  protect: ['apps/web/src/views/Control.tsx', 'docs/SECURITY.md', '**/package.json'],
  guard: { forgeBranches: ['forge/'], forgeAuthors: ['forge-bot'] },
});
const zone = (p: string) => zoneOf(p, map).zone;

describe('Zones : classement des chemins', () => {
  it('chaque zone ne contient que ce qui est listé ; tout le reste est au coffre', () => {
    expect(zone('apps/web/src/views/Home.tsx')).toBe('builder');
    expect(zone('apps/web/src/views/sous/dossier/x.ts')).toBe('builder');
    expect(zone('apps/web/src/App.tsx')).toBe('builder');
    expect(zone('studio/code/src/workspace.ts')).toBe('builder');
    expect(zone('core/src/kernel.ts')).toBe('vault');
    expect(zone('apps/web/src/control.ts')).toBe('vault');
    expect(zone('nouveau-dossier/fichier.ts')).toBe('vault');
    expect(zone('forge.zones.json')).toBe('vault');
    expect(zoneOf('brands/hope/x.ts', map).reason).toMatch(/par défaut/);
  });

  it('le Core ouvert : modifiable depuis Forge, le coffre jamais', () => {
    expect(zone('core/src/cache.ts')).toBe('core');
    expect(zone('packages/site/src/site.ts')).toBe('core');
    expect(zone('packages/site/package.json')).toBe('vault'); // protégé, même dans un dossier ouvert
    expect(zone('core/src/Cache.ts')).toBe('vault');
    expect(['studio/code/a.ts', 'core/src/cache.ts', 'core/src/kernel.ts'].map((p) => canPropose(p, map))).toEqual([true, true, false]);
    expect(coreChanges([{ path: 'studio/code/a.ts', previousPath: 'core/src/cache.ts' }], map).map((v) => v.path)).toEqual(['core/src/cache.ts']);
  });

  it('un préfixe de dossier ne déborde pas sur un dossier voisin', () => {
    expect(zone('studio/code-evil/x.ts')).toBe('vault');
    expect(zone('apps/web/src/App.tsx.bak')).toBe('vault');
    expect(zone('apps/web/src/views')).toBe('vault');
  });

  it('les fichiers protégés restent au coffre dans un dossier ouvert, quelle que soit la casse', () => {
    expect(zone('apps/web/src/views/Control.tsx')).toBe('vault');
    expect(zone('apps/web/src/views/control.tsx')).toBe('vault');
    expect(zone('studio/code/package.json')).toBe('vault');
    expect(zone('studio/code/sous/Package.JSON')).toBe('vault');
  });

  it('Builder respecte la casse : une variante de nom n’est pas Builder', () => {
    expect(zone('Studio/code/x.ts')).toBe('vault');
    expect(zone('docs/roadmap.md')).toBe('vault');
  });

  it('chemins mal formés : toujours au coffre', () => {
    for (const p of [
      '',
      '/studio/code/x.ts',
      'studio/code/../../core/src/kernel.ts',
      'studio/code/./x.ts',
      'studio//code/x.ts',
      'studio\\code\\x.ts',
      'studio/code/x.ts.',
      'studio/code/x.ts ',
      'studio/code/.git/config',
      'studio/code/a\u0000b',
    ]) {
      expect(pathProblem(p), p).not.toBeNull();
      expect(zone(p), p).toBe('vault');
    }
    expect(pathProblem('studio/code/src/a.ts')).toBeNull();
  });

  it('un renommage vérifie le chemin d’origine et le nouveau', () => {
    expect(vaultChanges([{ path: 'studio/code/a.ts', previousPath: 'studio/code/b.ts' }], map)).toEqual([]);
    const out = vaultChanges([{ path: 'studio/code/kernel.ts', previousPath: 'core/src/kernel.ts' }], map);
    expect(out.map((v) => v.path)).toEqual(['core/src/kernel.ts']);
  });
});

describe('Zones : lecture de la carte', () => {
  const base = { format: 2, builder: ['a/'], core: [], protect: [], guard: { forgeBranches: ['forge/'], forgeAuthors: [] } };
  it('refuse une carte mal formée', () => {
    expect(() => parseZoneMap(null)).toThrow(/objet/);
    expect(() => parseZoneMap({ ...base, format: 1 })).toThrow(/format/);
    expect(() => parseZoneMap({ ...base, builder: 'a/' })).toThrow(/listes/);
    expect(() => parseZoneMap({ ...base, core: undefined })).toThrow(/listes/);
    expect(() => parseZoneMap({ ...base, guard: { forgeBranches: [], forgeAuthors: [] } })).toThrow(/branche/);
  });
  it('refuse les motifs trop larges ou ambigus', () => {
    for (const bad of ['**', '*', 'a/*.ts', 'a/**/b', '../a/', '/a/', 'a/../b']) {
      expect(() => parseZoneMap({ ...base, builder: [bad] }), bad).toThrow();
      expect(() => parseZoneMap({ ...base, core: [bad] }), bad).toThrow();
    }
    expect(() => parseZoneMap({ ...base, builder: ['**/x.ts'] })).toThrow(/Builder/);
    expect(() => parseZoneMap({ ...base, core: ['**/x.ts'] })).toThrow(/Core ouvert/);
    expect(() => parseZoneMap({ ...base, protect: ['**/a/b.json'] })).toThrow(/un seul nom/);
    expect(parseZoneMap({ ...base, protect: ['**/package.json'] }).protect).toEqual(['**/package.json']);
  });
});

describe('Garde du noyau (GitHub)', () => {
  const pr = (over: Partial<PullRequestInfo> = {}): PullRequestInfo => ({ headRef: 'forge/lab/123', author: 'JimsyX', fromFork: false, changedFiles: 1, ...over });

  it('une demande de Forge limitée à Builder passe', () => {
    const d = guardDecision(map, pr(), [{ path: 'studio/code/src/a.ts' }]);
    expect(d).toMatchObject({ strict: true, ok: true, core: [] });
  });

  it('une demande de Forge qui touche le Core ouvert passe, signalée pour relecture', () => {
    const d = guardDecision(map, pr(), [{ path: 'core/src/cache.ts', patch: '@@ -1 +1 @@\n-a\n+b' }]);
    expect(d).toMatchObject({ strict: true, ok: true, vault: [], problems: [] });
    expect(d.core.map((v) => v.path)).toEqual(['core/src/cache.ts']);
  });

  it('une copie du dépôt (public) n’a pas droit au Core, même ouvert', () => {
    expect(guardDecision(map, pr({ headRef: 'x', fromFork: true }), [{ path: 'core/src/cache.ts', patch: '' }]).ok).toBe(false);
    expect(guardDecision(map, pr({ headRef: 'x', fromFork: true }), [{ path: 'studio/code/a.ts', patch: '' }]).ok).toBe(true);
  });

  it('un test du Core supprimé ou désactivé bloque Forge, pas la voie habituelle', () => {
    const touch = [{ path: 'core/test/cache.test.ts', removed: true }];
    expect(guardDecision(map, pr(), touch).ok).toBe(false);
    expect(guardDecision(map, pr({ headRef: 'claude/x' }), touch)).toMatchObject({ ok: true, problems: [expect.stringMatching(/supprimés/)] });
  });

  it('une demande de Forge qui touche le coffre est refusée', () => {
    const d = guardDecision(map, pr({ changedFiles: 2 }), [{ path: 'studio/code/src/a.ts' }, { path: 'forge.zones.json' }]);
    expect(d.ok).toBe(false);
    expect(d.vault.map((v) => v.path)).toEqual(['forge.zones.json']);
    expect(d.problems[0]).toMatch(/coffre/);
  });

  it('Forge est reconnu par sa branche, son auteur ou un fork', () => {
    const touch = [{ path: 'core/src/kernel.ts' }];
    expect(guardDecision(map, pr({ headRef: 'claude/x', author: 'forge-bot' }), touch).ok).toBe(false);
    expect(guardDecision(map, pr({ headRef: 'claude/x', author: 'FORGE-BOT' }), touch).ok).toBe(false);
    expect(guardDecision(map, pr({ headRef: 'main', fromFork: true }), touch).ok).toBe(false);
    expect(guardDecision(map, pr({ headRef: 'forgeron/x' }), touch).strict).toBe(false);
  });

  it('la voie de développement habituelle peut toucher le coffre, signalé pour relecture', () => {
    const d = guardDecision(map, pr({ headRef: 'claude/phase-12' }), [{ path: 'core/src/kernel.ts' }]);
    expect(d).toMatchObject({ strict: false, ok: true });
    expect(d.vault.map((v) => v.path)).toEqual(['core/src/kernel.ts']);
  });

  it('une liste de fichiers incomplète bloque une demande de Forge', () => {
    const d = guardDecision(map, pr({ changedFiles: 5000 }), [{ path: 'studio/code/src/a.ts' }]);
    expect(d.ok).toBe(false);
    expect(d.problems[0]).toMatch(/incomplète/);
  });
});

describe('Tests du Core : ni supprimés, ni désactivés', () => {
  const T = 'core/test/cache.test.ts';
  const of = (patch: string | undefined, path = T) => testProblems([{ path, ...(patch !== undefined && { patch }) }], map);

  it('d’après les différences listées par GitHub', () => {
    expect(of("@@ -1,2 +1,3 @@\n it('a', () => {\n-  expect(1).toBe(1);\n+  expect(2).toBe(2);")).toEqual([]);
    expect(of("-  it('a', () => {\n+  it('a, mieux dit', () => {")).toEqual([]); // renommé
    expect(of("-  it('a', () => {})")).toEqual([expect.stringMatching(/1 test\(s\) du Core supprimé/)]);
    expect(of("-  it('a', f);\n+  // it('a', f);")).toEqual([expect.stringMatching(/supprimé/)]); // mis en commentaire
    for (const muted of ["it.skip('a', f)", "it.only('a', f)", "test.fixme('a', f)", "describe.skip('a', f)", "xit('a', f)", "test.describe.skip('a', f)"]) {
      expect(of(`-it('a', f)\n-it('b', f)\n+${muted}\n+it('b', f)\n+it('c', f)\n+it('d', f)`), muted).toEqual([expect.stringMatching(/désactivé/)]);
    }
    expect(of(undefined)).toEqual([expect.stringMatching(/trop longues/)]);
  });

  it('ne confond pas « motif.test( » avec un test', () => {
    expect(of("-  if (/a/.test(x)) y();\n-  split(z);")).toEqual([]);
  });

  it('fichier supprimé, ou renommé pour ne plus être un test ; Builder n’est pas concerné', () => {
    expect(testProblems([{ path: T, removed: true }], map)).toHaveLength(1);
    expect(testProblems([{ path: 'core/test/cache.ts', previousPath: T }], map)).toHaveLength(1);
    expect(testProblems([{ path: 'core/test/autre.test.ts', previousPath: T }], map)).toEqual([]);
    expect(testProblems([{ path: 'studio/code/a.test.ts', removed: true }], map)).toEqual([]);
  });

  it('sur deux versions complètes, même quand le test est enfermé dans un commentaire', () => {
    const before = { [T]: "it('a', f);\nit('b', f);\n", 'studio/code/a.test.ts': "it('a', f);" };
    expect(testProblemsIn(before, { ...before, [T]: "it('a', g);\nit('b', f);\nit('c', f);\n" }, map)).toEqual([]);
    expect(testProblemsIn(before, { ...before, [T]: "it('a', f);\n/* it('b', f); */\n" }, map)).toHaveLength(1);
    expect(testProblemsIn(before, {}, map)).toEqual([`${T} : tests du Core supprimés`]);
  });
});
