import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseZoneMap, zoneOf } from '@eco/core';
import type { VerificationReport } from '@eco/evolution';
import { buildPatch, gitDiff, impactOf, runLab, verifyPatch, type PatchHeader, type PatchTree } from '../src/index.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const ZONES = parseZoneMap(JSON.parse(readFileSync(join(ROOT, 'forge.zones.json'), 'utf8')));
const BLUEPRINT = readFileSync(join(ROOT, 'forge.blueprint.json'), 'utf8');
const BASE = 'a'.repeat(40);
const HEADER: PatchHeader = { title: 'Titre de la page', author: 'humain:local', repo: 'JimsyX/Projet-FORGE', base: BASE, report: 'prête', approvedBy: 'humain:local', approvedAt: '2026-12-18T12:00:00.000Z' };
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function writeTree(dir: string, tree: PatchTree) {
  for (const [p, c] of Object.entries(tree)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), c);
  }
}
function readTree(dir: string, at = dir): PatchTree {
  const out: PatchTree = {};
  for (const e of readdirSync(at, { withFileTypes: true })) {
    if (e.name === '.git') continue;
    const full = join(at, e.name);
    if (e.isDirectory()) Object.assign(out, readTree(dir, full));
    else out[relative(dir, full).split('\\').join('/')] = readFileSync(full, 'utf8');
  }
  return out;
}

/** Applique le patch avec le vrai Git sur une copie de `base` et rend l'arbre obtenu. */
function applyWithGit(base: PatchTree, patch: string): PatchTree {
  const dir = mkdtempSync(join(tmpdir(), 'forge-lab-'));
  try {
    git(dir, 'init', '-q');
    writeTree(dir, base);
    writeFileSync(join(dir, '..', `${dir.split(/[\\/]/).pop()}.patch`), patch);
    const file = join(dir, '..', `${dir.split(/[\\/]/).pop()}.patch`);
    git(dir, 'apply', '--check', file);
    git(dir, 'apply', file);
    rmSync(file);
    return readTree(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const builder = (p: string) => zoneOf(p, ZONES).zone === 'builder';

describe('Le .patch de Forge Lab', () => {
  const base: PatchTree = {
    'studio/code/src/a.ts': Array.from({ length: 40 }, (_, i) => `ligne ${i + 1}`).join('\n') + '\n',
    'studio/code/src/sans-fin.ts': 'export const x = 1;',
    'studio/code/src/vide.ts': '',
    'studio/code/src/ancien.ts': 'à supprimer\n-- commentaire SQL\n',
    'modules/README.md': '# Modules\r\nWindows\r\n',
  };
  const next: PatchTree = {
    ...base,
    'studio/code/src/a.ts': base['studio/code/src/a.ts']!.replace('ligne 3\n', 'ligne trois\n').replace('ligne 30\n', 'ligne 30\nligne 30 bis\n'),
    'studio/code/src/sans-fin.ts': 'export const x = 2;\n',
    'studio/code/src/nouveau.ts': 'export const n = "é";',
    'studio/code/src/nouveau-vide.ts': '',
    'modules/README.md': '# Modules\r\nWindows et Android\r\n',
  };
  delete next['studio/code/src/ancien.ts'];
  delete next['studio/code/src/vide.ts'];

  it('s’applique avec Git et donne exactement le contenu proposé', async () => {
    const { text, files } = await buildPatch(HEADER, base, next);
    expect(applyWithGit(base, text)).toEqual(next);
    expect(files.map((f) => `${f.status} ${f.path}`)).toEqual([
      'modified modules/README.md',
      'modified studio/code/src/a.ts',
      'removed studio/code/src/ancien.ts',
      'added studio/code/src/nouveau-vide.ts',
      'added studio/code/src/nouveau.ts',
      'modified studio/code/src/sans-fin.ts',
      'removed studio/code/src/vide.ts',
    ]);
    // Deux modifications éloignées dans a.ts : deux blocs ; fichiers vides : aucun bloc.
    const a = gitDiff({ x: base['studio/code/src/a.ts']! }, { x: next['studio/code/src/a.ts']! }).text;
    expect(a.match(/^@@ .* @@$/gm)).toEqual(['@@ -1,6 +1,6 @@', '@@ -28,6 +28,7 @@']);
    expect(gitDiff(base, next).text.match(/^@@ .* @@$/gm)).toHaveLength(6);
  });

  it('des centaines de modifications au hasard : Git reconstruit toujours le contenu exact', async () => {
    let seed = 7;
    const rand = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
    const words = ['a', 'b', 'c', '', '-- x', '+ y', '\\ z', '@@ w'];
    const file = () => Array.from({ length: rand(25) }, () => words[rand(words.length)]).join('\n') + (rand(3) ? '\n' : '');
    for (let round = 0; round < 12; round++) {
      const b: PatchTree = {};
      const n: PatchTree = {};
      for (let f = 0; f < 6; f++) {
        const path = `modules/f${f}.ts`;
        const before = rand(5) ? file() : undefined;
        if (before !== undefined) b[path] = before;
        const r = rand(4);
        const after = r === 0 ? undefined : r === 1 ? before : file();
        if (after !== undefined) n[path] = after;
      }
      if (gitDiff(b, n).files.length === 0) continue;
      const { text } = await buildPatch(HEADER, b, n);
      expect(applyWithGit(b, text), `tour ${round}`).toEqual(n);
      expect((await verifyPatch(text, builder)).problems, `tour ${round}`).toEqual([]);
    }
  });

  it('vérification : empreinte, en-tête et zones', async () => {
    const { text, sha256 } = await buildPatch({ ...HEADER, title: 'Titre\nInjecté : oui' }, base, next);
    const ok = await verifyPatch(text, builder);
    expect(ok).toMatchObject({ ok: true, sha256, header: { base: BASE, title: 'Titre Injecté : oui' } });
    expect(ok.paths).toContain('studio/code/src/nouveau.ts');

    // Une seule ligne changée après l'export : refusé.
    const tampered = text.replace('+ligne trois', '+ligne 3 piégée');
    expect((await verifyPatch(tampered, builder)).problems).toContain('empreinte différente : le patch a été modifié après son export');
    // Le commit de départ changé après l'export : refusé aussi.
    expect((await verifyPatch(text.replace(`Commit de départ : ${BASE}`, `Commit de départ : ${'b'.repeat(40)}`), builder)).problems).toContain('empreinte différente : le patch a été modifié après son export');
    // Un fichier du coffre : refusé, même avec une empreinte recalculée.
    const core = await buildPatch(HEADER, { 'core/src/kernel.ts': 'a\n' }, { 'core/src/kernel.ts': 'b\n' });
    expect((await verifyPatch(core.text, builder)).problems).toEqual(['fichier au coffre de Forge : core/src/kernel.ts']);
    // Pas un patch de Forge Lab.
    expect((await verifyPatch('diff --git a/x b/x\n', builder)).ok).toBe(false);
  });

  it('refuse les opérations que le Lab ne produit jamais (renommage, mode, binaire, patch tronqué)', async () => {
    const { text } = await buildPatch(HEADER, { 'modules/a.ts': 'a\n' }, { 'modules/a.ts': 'b\n' });
    const [head, body] = [text.slice(0, text.indexOf('\n---\n') + 5), text.slice(text.indexOf('\n---\n') + 5)];
    const reSign = async (b: string) => {
      const { sha256Hex } = await import('../src/patch.ts');
      const lines = head.split('\n').slice(0, -2); // sans « --- » ni la ligne vide finale
      const unsigned = lines.filter((l) => !l.startsWith('Empreinte SHA-256 : '));
      return `${unsigned.join('\n')}\nEmpreinte SHA-256 : ${await sha256Hex(`${unsigned.join('\n')}\n${b}`)}\n---\n${b}`;
    };
    const cases: [string, RegExp][] = [
      [`diff --git a/modules/a.ts b/core/a.ts\nrename from modules/a.ts\nrename to core/a.ts\n`, /renommage non pris en charge|ligne non prise en charge/],
      [`${body}diff --git a/modules/b.sh b/modules/b.sh\nold mode 100644\nnew mode 100755\n`, /ligne non prise en charge : old mode/],
      [`diff --git a/modules/x.png b/modules/x.png\nGIT binary patch\n`, /ligne non prise en charge : GIT binary patch/],
      [body.replace(/\+b\n$/, ''), /bloc de différences incomplet/],
      [`diff --git a/modules/../core/x b/modules/../core/x\n`, /chemin refusé/],
    ];
    for (const [b, why] of cases) expect((await verifyPatch(await reSign(b), builder)).problems.join(' | ')).toMatch(why);
  });

  it('refuse un nom de fichier qu’un patch ne sait pas représenter', async () => {
    await expect(buildPatch(HEADER, {}, { 'modules/a b.ts': 'x' })).rejects.toThrow(/nom de fichier non pris en charge/);
    await expect(buildPatch(HEADER, {}, { 'modules/a.ts': 'x\u0000y' })).rejects.toThrow(/fichier binaire/);
    await expect(buildPatch(HEADER, { 'modules/a.ts': 'x' }, { 'modules/a.ts': 'x' })).rejects.toThrow(/Aucun changement/);
    await expect(buildPatch({ ...HEADER, base: 'main' }, {}, { 'modules/a.ts': 'x' })).rejects.toThrow(/Commit de départ invalide/);
  });
});

const checks = (ok: boolean, extra: VerificationReport['checks'] = []): VerificationReport => ({
  ok,
  checks: [{ name: 'Zones (coffre fermé)', ok, issues: ok ? [] : [{ level: 'error', message: 'core/x : au coffre' }] }, { name: 'Aucun secret dans les fichiers', ok: true, issues: [] }, ...extra],
  diff: { files: [], added: 0, removed: 0 },
  kinds: [],
});

describe('Forge Lab : les six étapes', () => {
  const tree = { 'forge.blueprint.json': BLUEPRINT, 'studio/code/src/workspace.ts': 'export const a = 1;\n', 'apps/forge-web/src/views/Projects.tsx': 'x\n' };
  const lab = (proposed: Record<string, string>, report = checks(true)) =>
    runLab({ title: 'Essai', author: 'humain:local', repo: 'JimsyX/Projet-FORGE', base: { commit: BASE, tree }, proposed, checks: report, zones: ZONES, now: new Date('2026-12-18T12:00:00Z') });

  it('une amélioration de Builder : prête, en attente de ton autorisation', () => {
    const r = lab({ ...tree, 'studio/code/src/workspace.ts': 'export const a = 2;\n' });
    expect(r.ready).toBe(true);
    expect(r.steps.map((s) => `${s.n}:${s.status}`)).toEqual(['1:ok', '2:ok', '3:ok', '4:warn', '5:ok', '6:waiting']);
    expect(r.steps[0]!.summary).toContain('commit aaaaaaa');
    expect(r.steps[2]!.summary).toMatch(/tourneront sur GitHub/);
    expect(r.impact.components.map((c) => c.id)).toEqual(['c.code-studio']);
    expect(r.impact.suites).toEqual(expect.arrayContaining([{ id: 't.code-studio', kind: 'unit', why: 'même partie de Forge' }, expect.objectContaining({ id: 't.e2e', why: 'parcours complets' })]));
    expect(r.impact.features.map((f) => f.id)).toContain('f.code-studio');
  });

  it('un fichier du coffre : bloquée dès l’application, sans autorisation possible', () => {
    const r = lab({ ...tree, 'forge.zones.json': '{}' });
    expect(r.ready).toBe(false);
    expect(r.steps[1]).toMatchObject({ status: 'fail' });
    expect(r.steps[1]!.details[0]).toMatch(/forge\.zones\.json : au coffre de Forge/);
    expect(r.steps.map((s) => s.status).slice(4)).toEqual(['fail', 'fail']);
  });

  it('un fichier du Core ouvert : permis, mais signalé à l’étape 2', () => {
    const r = lab({ ...tree, 'core/src/cache.ts': 'x\n' });
    expect(r.ready).toBe(true);
    expect(r.steps[1]).toMatchObject({ status: 'warn', summary: expect.stringMatching(/dont 1 du Core ouvert à relire/) });
  });

  it('un contrôle échoue : bloquée à l’étape 3 ; aucun changement : bloquée à l’étape 2', () => {
    const r = lab({ ...tree, 'modules/x.ts': 'x\n' }, checks(false));
    expect(r.steps[2]).toMatchObject({ status: 'fail', summary: '1 contrôle à corriger.' });
    expect(r.steps[4]!.summary).toMatch(/Bloquée à l’étape 3/);
    expect(lab(tree).steps[1]!.details).toEqual(['aucun changement par rapport à la version de référence']);
  });

  it('impact : fichier de test modifié, fichier non décrit', () => {
    const i = impactOf(BLUEPRINT, ['studio/code/test/code-studio.test.ts', 'modules/README.md']);
    expect(i.suites).toContainEqual({ id: 't.code-studio', kind: 'unit', why: 'fichier de test modifié' });
    expect(i.outside).toEqual(['studio/code/test/code-studio.test.ts', 'modules/README.md']);
    expect(impactOf('pas du JSON', ['modules/a.ts']).outside).toEqual(['modules/a.ts']);
  });
});
