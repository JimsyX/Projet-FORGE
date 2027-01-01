import { describe, expect, it } from 'vitest';
import { changedFiles, CHECKS, compareResults, comparisonMarkdown, fromPlaywright, fromVitest, labBranch, LAB_BRANCH, prBody, pushDigest, pushProblems, pushTarget, trackLab, type LabGitHubStatus, type PushRequest } from '../src/index.ts';

const builder = (p: string) => p.startsWith('apps/forge-web/src/views/') || p.startsWith('studio/');
const request = (): PushRequest => ({
  base: '0123456789abcdef0123456789abcdef01234567',
  branch: 'forge/lab/titre-plus-clair-0a1b2c3d',
  title: 'Titre plus clair',
  body: 'Rapport',
  sha256: 'f'.repeat(64),
  files: [
    { path: 'apps/forge-web/src/views/Projects.tsx', content: "export const titre = 'Mes projets';\n" },
    { path: 'studio/code/src/vieux.ts', content: null },
  ],
});

describe('Forge Lab niveau 2 : préparer l’envoi', () => {
  it('nom de branche : titre lisible, puis le début de l’empreinte du patch', () => {
    expect(labBranch('Titre plus clair !', 'ab'.repeat(32))).toBe('forge/lab/titre-plus-clair-abababab');
    expect(labBranch('Écran « Projets » : améliorer', '0'.repeat(64))).toBe('forge/lab/ecran-projets-ameliorer-00000000');
    expect(labBranch('!!!', '1'.repeat(64))).toBe('forge/lab/amelioration-11111111');
    expect(LAB_BRANCH.test(labBranch('x'.repeat(200), '2'.repeat(64)))).toBe(true);
    expect(() => labBranch('x', 'court')).toThrow();
    for (const bad of ['main', 'forge/lab/', 'forge/lab/-x', 'forge/lab/x-', 'forge/lab/A', 'forge/lab/a/b', 'forge/lab/../x']) expect(LAB_BRANCH.test(bad), bad).toBe(false);
  });

  it('fichiers changés, triés ; une suppression est envoyée sans contenu', () => {
    expect(changedFiles({ b: '1', a: '1', c: '1' }, { a: '1', b: '2', d: '3' })).toEqual([
      { path: 'b', content: '2' },
      { path: 'c', content: null },
      { path: 'd', content: '3' },
    ]);
  });

  it('empreinte identique à celle du backend Rust (github.rs) ; chaque détail compte', async () => {
    const d = await pushDigest(request());
    expect(d).toBe('720bfa6056cc415496ee01541cb045469014deb898971aac663aa8e8d82e8173');
    expect(pushTarget('JimsyX/Projet-FORGE', d)).toBe(`github:JimsyX/Projet-FORGE#${d}`);
    for (const change of [(r: PushRequest) => (r.title = 'Autre'), (r: PushRequest) => (r.body = 'x'), (r: PushRequest) => (r.files[1]!.content = ''), (r: PushRequest) => (r.branch = 'forge/lab/autre')]) {
      const r = request();
      change(r);
      expect(await pushDigest(r)).not.toBe(d);
    }
  });

  it('demandes refusées avant tout envoi (mêmes règles qu’en Rust)', () => {
    expect(pushProblems(request(), builder)).toEqual([]);
    const bad = (f: (r: PushRequest) => void) => {
      const r = request();
      f(r);
      return pushProblems(r, builder).join(' ; ');
    };
    expect(bad((r) => (r.branch = 'main'))).toMatch(/branche/);
    expect(bad((r) => (r.files[0]!.path = 'core/src/kernel.ts'))).toMatch(/au coffre de Forge/);
    expect(bad((r) => r.files.reverse())).toMatch(/triés/);
    expect(bad((r) => (r.files[0]!.content = 'a\u0000b'))).toMatch(/binaire/);
    expect(bad((r) => (r.files = []))).toMatch(/aucun fichier/);
  });

  it('texte de la demande de fusion : commit, empreinte, fichiers, rapport', () => {
    const body = prBody({ report: '1. ✅ Copie de travail', sha256: 'f'.repeat(64), base: request().base, files: request().files, approvedAt: '2026-12-19T10:00:00Z' });
    expect(body).toContain(request().base);
    expect(body).toContain('`studio/code/src/vieux.ts` (supprimé)');
    expect(body).toContain('1. ✅ Copie de travail');
    expect(body).toMatch(/jamais de fusion automatique/);
  });
});

describe('Forge Lab niveau 2 : comparer avec le départ', () => {
  const vitest = (root: string, tests: [string, string, string][]) => ({
    testResults: [...new Set(tests.map((t) => t[0]))].map((file) => ({ name: `${root}/${file}`, assertionResults: tests.filter((t) => t[0] === file).map(([, fullName, status]) => ({ fullName, status })) })),
  });

  it('lit les rapports de Vitest et de Playwright', () => {
    expect(fromVitest(vitest('/tmp/head', [['a.test.ts', 'x', 'passed'], ['a.test.ts', 'y', 'pending']]), '/tmp/head')).toEqual({ 'a.test.ts › x': 'passed', 'a.test.ts › y': 'skipped' });
    const pw = { suites: [{ title: 'forge.spec.ts', file: 'forge.spec.ts', specs: [{ title: 'accueil', tests: [{ projectName: 'desktop', status: 'expected' }] }], suites: [{ title: 'groupe', specs: [{ title: 'b', tests: [{ projectName: 'desktop', status: 'unexpected' }] }] }] }] };
    expect(fromPlaywright(pw)).toEqual({ 'forge.spec.ts › accueil [desktop]': 'passed', 'forge.spec.ts › groupe › b [desktop]': 'failed' });
    expect(() => fromVitest(null)).toThrow();
  });

  it('un test qui passait et échoue bloque ; supprimé ou désactivé est signalé', () => {
    const base = { a: 'passed', b: 'passed', c: 'passed', d: 'failed', e: 'failed' } as const;
    const head = { a: 'passed', b: 'failed', d: 'failed', e: 'passed', f: 'passed', g: 'failed', c: 'skipped' } as const;
    const c = compareResults(base, head);
    expect(c).toMatchObject({ regressions: ['b'], newFailures: ['g'], stillFailing: ['d'], disabled: ['c'], fixed: ['e'], added: ['f'], removed: [], blocking: true });
    expect(compareResults(base, { ...base, c: 'skipped' })).toMatchObject({ blocking: false, disabled: ['c'] });
    expect(compareResults({ a: 'passed' }, {})).toMatchObject({ blocking: true, removed: ['a'] });
    // Un test du Core : ni supprimé, ni désactivé ; le renommer dans son fichier reste permis.
    const core = { 'core/test/a.test.ts › un': 'passed', 'studio/b.test.ts › deux': 'passed' } as const;
    const isCore = (f: string) => f.startsWith('core/');
    expect(compareResults(core, { 'studio/b.test.ts › deux': 'passed' }, isCore)).toMatchObject({ blocking: true, weakened: ['core/test/a.test.ts › un'] });
    expect(compareResults(core, { ...core, 'core/test/a.test.ts › un': 'skipped' }, isCore).blocking).toBe(true);
    expect(compareResults(core, { 'core/test/a.test.ts › un, renommé': 'passed', 'studio/b.test.ts › deux': 'passed' }, isCore).blocking).toBe(false);
    expect(compareResults(core, { 'core/test/a.test.ts › un': 'passed' }, isCore).blocking).toBe(false);
    const md = comparisonMarkdown(c, 'Tests unitaires');
    expect(md).toContain('❌ bloqué');
    expect(md).toContain('Passaient, échouent maintenant (1)');
    expect(comparisonMarkdown(compareResults(base, base), 'Tests')).toContain('✅ aucune régression');
  });
});

describe('Forge Lab niveau 2 : suivre l’amélioration envoyée', () => {
  const status = (over: Partial<LabGitHubStatus> = {}): LabGitHubStatus => ({
    pr: { number: 42, url: 'https://github.com/x/pull/42', state: 'open', merged: false, mergeCommit: null, head: 'd'.repeat(40) },
    checks: [
      { name: CHECKS.web, status: 'completed', conclusion: 'success', url: 'u1' },
      { name: CHECKS.web, status: 'completed', conclusion: 'success', url: 'u1b' },
      { name: CHECKS.compare, status: 'completed', conclusion: 'success', url: 'u2' },
      { name: CHECKS.apk, status: 'completed', conclusion: 'success', url: 'u3' },
    ],
    statuses: [{ context: CHECKS.guard, state: 'success', description: 'Acceptée : 1 fichier(s) de Forge Builder.' }],
    ...over,
  });

  it('tout est vert : prête, en attente de ta fusion', () => {
    const t = trackLab(status());
    expect(t.phase).toBe('prete');
    expect(t.steps.map((s) => [s.id, s.state])).toEqual([['guard', 'ok'], ['web', 'ok'], ['compare', 'ok'], ['apk', 'ok'], ['merge', 'waiting'], ['built', 'waiting'], ['installed', 'waiting']]);
  });

  it('une vérification échoue ou la Garde refuse : bloquée', () => {
    expect(trackLab(status({ statuses: [{ context: CHECKS.guard, state: 'failure', description: 'Refusée : Core' }] })).phase).toBe('bloquee');
    const s = status();
    s.checks[1] = { name: CHECKS.web, status: 'completed', conclusion: 'failure', url: 'u9' };
    expect(trackLab(s)).toMatchObject({ phase: 'bloquee', steps: expect.arrayContaining([expect.objectContaining({ id: 'web', state: 'fail', url: 'u9' })]) });
  });

  it('encore en cours, pas encore lancée, fusionnée ou fermée', () => {
    expect(trackLab(status({ checks: [], statuses: [] })).phase).toBe('en-cours');
    const running = status();
    running.checks[2] = { name: CHECKS.compare, status: 'in_progress', conclusion: null, url: 'u2' };
    expect(trackLab(running).phase).toBe('en-cours');
    expect(trackLab(status({ pr: { number: 42, url: 'u', state: 'closed', merged: true, mergeCommit: 'e'.repeat(40), head: 'd'.repeat(40) } })).phase).toBe('fusionnee');
    expect(trackLab(status({ pr: { number: 42, url: 'u', state: 'closed', merged: false, mergeCommit: null, head: 'd'.repeat(40) } })).phase).toBe('fermee');
  });

  it('après ta fusion : construite sur main, puis installée (cette application contient le commit de fusion)', () => {
    const merged = { number: 42, url: 'u', state: 'closed' as const, merged: true, mergeCommit: 'e'.repeat(40), head: 'd'.repeat(40) };
    const release = (conclusion: string | null, installed: boolean | null) => ({
      commit: 'e'.repeat(40),
      checks: [{ name: CHECKS.release, status: conclusion ? 'completed' : 'in_progress', conclusion, url: 'r1' }],
      installed,
    });
    expect(trackLab(status({ pr: merged, release: null })).phase).toBe('fusionnee');
    expect(trackLab(status({ pr: merged, release: release(null, false) })).steps.find((s) => s.id === 'built')!.state).toBe('running');
    const built = trackLab(status({ pr: merged, release: release('success', false) }));
    expect(built.phase).toBe('construite');
    expect(built.steps.find((s) => s.id === 'installed')).toMatchObject({ state: 'waiting', summary: expect.stringMatching(/Pas encore/) });
    expect(trackLab(status({ pr: merged, release: release('failure', null) })).steps.find((s) => s.id === 'built')!.state).toBe('fail');
    expect(trackLab(status({ pr: merged, release: release('success', null) })).steps.find((s) => s.id === 'installed')!.summary).toMatch(/Impossible à savoir/);
    const done = trackLab(status({ pr: merged, release: release('success', true) }));
    expect(done.phase).toBe('installee');
    expect(done.steps.map((s) => s.state).slice(-3)).toEqual(['ok', 'ok', 'ok']);
  });
});
