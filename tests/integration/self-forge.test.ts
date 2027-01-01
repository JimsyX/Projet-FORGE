/**
 * Forge s'ouvre lui-même (phase 12b) : le projet « Forge » de l'application, branché sur la vraie
 * Forge Control et un faux GitHub. Rien n'est téléchargé sans votre accord ; seul Forge Builder est
 * copié et modifiable ; Forge Core reste intouchable, dans l'éditeur comme dans une proposition.
 * Forge Lab (12c) éprouve la proposition, attend votre autorisation, puis produit un .patch que Git applique.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canPropose, GateRefusedError, zoneOf } from '@eco/core';
import { pushDigest, pushTarget, verifyPatch, type LabGitHubStatus, type PushRequest } from '@eco/lab';
import { commitUrl, gitBlobSha, rawUrl, treeUrl, type SnapshotTransport } from '@eco/evolution';
import { CoreLockedError, createSelfProject, SELF_REPO, ZONES, type SelfDeps } from '@eco/forge-app/src/self-project.ts';
import { HUMAN_AUTHOR, device, type Device } from './device.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const COMMIT = '1'.repeat(40);
const TREE = '2'.repeat(40);

/** Le dépôt de Forge, en petit : du Builder, du Core et les fichiers de contexte. */
const REPO_FILES: Record<string, string> = {
  'apps/forge-web/src/views/Projects.tsx': 'export const titre = "Projets";\n',
  'apps/forge-web/src/views/Control.tsx': 'export const garde = true;\n', // Core (protégé dans un dossier Builder)
  'studio/code/src/workspace.ts': 'export const brouillon = 1;\n',
  'core/src/kernel.ts': 'export const noyau = 1;\n',
  'core/src/cache.ts': 'export const cache = 1;\n', // Core ouvert
  'core/test/saves.test.ts': "it('garde', f);\n",
  'packages/control/src/control.ts': 'export const control = 1;\n',
  'forge.blueprint.json': '{ "version": "0.8.0" }\n', // une proposition n'augmente jamais la version de Forge (Core)
  'forge.zones.json': '{}\n',
};

function fakeGitHub(files = REPO_FILES, commit = COMMIT) {
  const urls: string[] = [];
  const transport: SnapshotTransport = {
    async get(url) {
      urls.push(url);
      if (url === commitUrl(SELF_REPO, 'main')) {
        return { status: 200, text: JSON.stringify({ sha: commit, commit: { message: 'Forge 0.0.1', committer: { date: '2026-12-18T10:00:00Z' }, tree: { sha: TREE } } }) };
      }
      if (url === treeUrl(SELF_REPO, TREE)) {
        const tree = await Promise.all(Object.entries(files).map(async ([path, t]) => ({ path, mode: '100644', type: 'blob', sha: await gitBlobSha(enc(t)), size: enc(t).byteLength })));
        return { status: 200, text: JSON.stringify({ truncated: false, tree }) };
      }
      const path = Object.keys(files).find((p) => rawUrl(SELF_REPO, commit, p) === url);
      return path === undefined ? { status: 404, text: '' } : { status: 200, text: files[path]!, bytes: enc(files[path]!) };
    },
  };
  return { transport, urls };
}

function selfOn(d: Device, extra: Partial<SelfDeps> = {}, github = fakeGitHub()) {
  const opened: (string | undefined)[] = [];
  const project = createSelfProject({
    storage: d.storage,
    gate: d.gate,
    backendConsumes: false,
    openCore: false,
    async connect(token) {
      opened.push(token);
      return { transport: github.transport, close: async () => undefined };
    },
    ...extra,
  });
  return { project, github, opened };
}

describe('Forge ouvre son propre code', () => {
  it('rien n’est téléchargé sans votre accord « Télécharger depuis Internet »', async () => {
    const d = await device('Ordinateur');
    const { project, github, opened } = selfOn(d);
    d.human.answer = () => 'reject';
    await expect(project.importSource()).rejects.toBeInstanceOf(GateRefusedError);
    expect(d.human.asked.map((r) => [r.kind, r.scope.target])).toEqual([['net.download', `github.com/${SELF_REPO}`]]);
    expect(opened).toEqual([]);
    expect(github.urls).toEqual([]);
    expect(await project.source()).toBeNull();
    await expect(project.workspace()).rejects.toThrow(/pas encore téléchargé/);
  });

  it('seuls Forge Builder et les fichiers de contexte sont copiés ; le Core reste lecture seule', async () => {
    const d = await device('Ordinateur');
    const { project, github } = selfOn(d);
    const source = await project.importSource();
    expect(source).toMatchObject({ repo: SELF_REPO, commit: COMMIT, message: 'Forge 0.0.1', files: 4, skipped: [] });
    // Le noyau hors contexte n'est même pas téléchargé.
    expect(github.urls.some((u) => u.includes('kernel') || u.includes('packages/control') || u.includes('Control.tsx'))).toBe(false);

    const ws = await project.workspace();
    expect(ws.files()).toEqual(['apps/forge-web/src/views/Projects.tsx', 'forge.blueprint.json', 'forge.zones.json', 'studio/code/src/workspace.ts']);

    // Builder : modifiable, et la proposition passe les contrôles.
    await ws.write('apps/forge-web/src/views/Projects.tsx', 'export const titre = "Mes projets";\n');
    await ws.create('studio/code/src/nouveau.ts', 'export const n = 2;\n');
    const ok = await ws.propose('Renommer la page Projets', HUMAN_AUTHOR);
    expect(ok.report.ok).toBe(true);
    expect(ok.report.diff.files.map((f) => f.path).sort()).toEqual(['apps/forge-web/src/views/Projects.tsx', 'studio/code/src/nouveau.ts']);

    // Core : ni écriture, ni création, ni suppression, ni renommage (même par un chemin détourné).
    await expect(ws.write('forge.zones.json', '{"builder":["core/"]}')).rejects.toBeInstanceOf(CoreLockedError);
    await expect(ws.create('core/src/porte-derobee.ts', 'x')).rejects.toBeInstanceOf(CoreLockedError);
    await expect(ws.create('apps/forge-web/src/views/../self.ts', 'x')).rejects.toBeInstanceOf(CoreLockedError);
    await expect(ws.create('apps/forge-web/src/views/Control.tsx', 'x')).rejects.toBeInstanceOf(CoreLockedError);
    await expect(ws.remove('forge.blueprint.json')).rejects.toBeInstanceOf(CoreLockedError);
    await expect(ws.rename('studio/code/src/workspace.ts', 'core/src/workspace.ts')).rejects.toBeInstanceOf(CoreLockedError);
    await expect(ws.rename('forge.zones.json', 'modules/zones.json')).rejects.toBeInstanceOf(CoreLockedError);
    expect(ws.read('forge.zones.json')).toBe('{}\n');
  });

  it('dans l’application installée, le Core ouvert se modifie aussi ; le coffre jamais, ses tests restent', async () => {
    const d = await device('Ordinateur');
    const { project, github } = selfOn(d, { openCore: true });
    expect(await project.importSource()).toMatchObject({ files: 6 });
    expect(d.human.asked[0]!.reason).toMatch(/Core ouvert/);
    expect(github.urls.some((u) => u.includes('kernel') || u.includes('packages/control') || u.includes('Control.tsx'))).toBe(false);
    const ws = await project.workspace();
    await expect(ws.write('forge.zones.json', '{}')).rejects.toThrow(/au coffre/);
    await expect(ws.create('core/src/gate.ts', 'x')).rejects.toBeInstanceOf(CoreLockedError);

    await ws.write('core/src/cache.ts', 'export const cache = 2;\n');
    await ws.propose('Cache plus rapide', HUMAN_AUTHOR);
    const [item] = await project.lab.list();
    const out = await project.lab.approve(item!.change);
    expect(d.human.asked.find((r) => r.kind === 'lab.approve')!.reason).toMatch(/dont 1 du Core ouvert/);
    expect((await verifyPatch(out.text, (p) => canPropose(p, ZONES))).ok).toBe(true);

    await ws.write('core/test/saves.test.ts', "it.skip('garde', f);\n");
    const weak = await ws.propose('Sans test', HUMAN_AUTHOR);
    expect(weak.report.ok).toBe(false);
  });

  it('dans un navigateur, le Core ouvert n’est ni copié ni modifiable, et c’est dit', async () => {
    const d = await device('Navigateur');
    const { project } = selfOn(d);
    await project.importSource();
    await expect((await project.workspace()).create('core/src/cache.ts', 'x')).rejects.toThrow(/application Forge installée/);
  });

  it('une proposition qui toucherait le coffre est refusée par le contrôle des zones', async () => {
    const d = await device('Ordinateur');
    const { project } = selfOn(d);
    await project.importSource();
    // Même en contournant l'éditeur (Evolution directement), le contrôle « Zones » bloque.
    const stable = await project.evolution.current();
    const change = await project.evolution.prepare({
      title: 'Élargir Forge Builder',
      author: HUMAN_AUTHOR,
      changes: { 'forge.zones.json': '{"builder":["core/"]}\n', 'studio/code/src/ok.ts': 'ok\n' },
    });
    const report = await project.evolution.verify(change);
    expect(report.ok).toBe(false);
    expect(report.checks.find((c) => c.name === 'Zones (coffre fermé)')?.issues.map((i) => i.message).join(' ')).toMatch(/forge\.zones\.json/);
    expect((await project.evolution.current()).commit).toBe(stable.commit);
  });

  it('mise à jour : la référence avance, votre brouillon est conservé', async () => {
    const d = await device('Ordinateur');
    const { project } = selfOn(d);
    await project.importSource();
    const ws = await project.workspace();
    await ws.write('studio/code/src/workspace.ts', 'export const brouillon = 2;\n');

    // Second téléchargement du même commit : aucune nouvelle version, brouillon intact.
    const before = (await project.evolution.current()).commit;
    await project.importSource();
    expect((await project.evolution.current()).commit).toBe(before);
    expect(ws.read('studio/code/src/workspace.ts')).toBe('export const brouillon = 2;\n');
    expect(d.human.asked.filter((r) => r.kind === 'net.download')).toHaveLength(2); // un accord à chaque fois
  });

  it('sur ordinateur et Android, l’accord est remis au backend, qui le consomme lui-même', async () => {
    // La porte du backend Rust (desktop.ts) rend une autorisation à usage unique au lieu de la consommer ;
    // le backend la consomme en ouvrant sa fenêtre de téléchargement (testé dans forge_source.rs et lib.rs).
    const d = await device('Ordinateur');
    const asked: unknown[] = [];
    const { project, opened } = selfOn(d, {
      backendConsumes: true,
      gate: { authorize: async (req) => (asked.push(req), 'jeton-unique') },
    });
    await project.importSource();
    expect(asked).toEqual([expect.objectContaining({ kind: 'net.download', target: `github.com/${SELF_REPO}`, consumeLater: true })]);
    expect(opened).toEqual(['jeton-unique']);

    // Sans autorisation rendue : rien ne s'ouvre.
    const other = selfOn(d, { backendConsumes: true, gate: { authorize: async () => undefined } });
    await expect(other.project.importSource()).rejects.toThrow(/Autorisation manquante/);
    expect(other.opened).toEqual([]);
  });

  it('le projet « Forge » est rangé à part, jamais parmi vos projets', async () => {
    const d = await device('Ordinateur');
    const { storage } = d;
    const { project } = selfOn(d);
    await project.importSource();
    expect(await d.forge.core().projects.list()).toEqual([]);
    expect((await storage.keys()).some((k) => k.startsWith('eco:forge:self'))).toBe(true);
  });
});

/** Applique un patch avec le vrai Git sur une copie du dépôt et rend les fichiers obtenus. */
function gitApply(files: Record<string, string>, patch: string): Record<string, string> {
  const dir = mkdtempSync(join(tmpdir(), 'forge-self-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    for (const [p, t] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    writeFileSync(join(dir, '.lab.patch'), patch);
    execFileSync('git', ['apply', '--check', '.lab.patch'], { cwd: dir });
    execFileSync('git', ['apply', '.lab.patch'], { cwd: dir });
    return Object.fromEntries(Object.keys(files).map((p) => [p, readFileSync(join(dir, p), 'utf8')]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('Forge Lab éprouve une amélioration de Forge', () => {
  async function proposed(d: Device) {
    const self = selfOn(d);
    await self.project.importSource();
    const ws = await self.project.workspace();
    await ws.write('apps/forge-web/src/views/Projects.tsx', 'export const titre = "Mes projets";\n');
    await ws.propose('Titre de la page Projets', HUMAN_AUTHOR);
    const [item] = await self.project.lab.list();
    expect(item?.record).toBeNull();
    return { ...self, change: item!.change };
  }

  it('les six étapes, puis rien n’est produit sans votre autorisation', async () => {
    const d = await device('Ordinateur');
    const { project, change } = await proposed(d);
    const { report, status } = await project.lab.trial(change);
    expect(status).toBe('tested');
    expect(report.ready).toBe(true);
    expect(report.steps.map((s) => s.status)).toEqual(['ok', 'ok', 'ok', 'warn', 'ok', 'waiting']);
    expect(report.base).toBe('1'.repeat(40));

    d.human.answer = (r) => (r.kind === 'lab.approve' ? 'reject' : 'approve');
    await expect(project.lab.approve(change)).rejects.toBeInstanceOf(GateRefusedError);
    const asked = d.human.asked.find((r) => r.kind === 'lab.approve')!;
    expect(asked.scope.target).toBe('forge.self');
    expect(asked.details).toMatchObject({ commit: '1'.repeat(40), files: ['modified apps/forge-web/src/views/Projects.tsx (+1 −1)'] });
    expect((await project.lab.list())[0]!.record?.status).toBe('tested');
  });

  it('autorisée : le .patch est vérifié, puis Git l’applique sur le code de Forge au commit annoncé', async () => {
    const d = await device('Ordinateur');
    const { project, change } = await proposed(d);
    const out = await project.lab.approve(change);
    expect(out.filename).toMatch(/^forge-lab-\d{4}-\d{2}-\d{2}-titre-de-la-page-projets\.patch$/);
    const check = await verifyPatch(out.text, (p) => zoneOf(p, ZONES).zone === 'builder');
    expect(check).toMatchObject({ ok: true, sha256: out.sha256, paths: ['apps/forge-web/src/views/Projects.tsx'], header: { base: '1'.repeat(40), approvedBy: 'humain:local' } });
    // Sur le dépôt complet (Core compris), seul le fichier Builder change.
    expect(gitApply(REPO_FILES, out.text)).toEqual({ ...REPO_FILES, 'apps/forge-web/src/views/Projects.tsx': 'export const titre = "Mes projets";\n' });
    expect((await project.lab.list())[0]!.record).toMatchObject({ status: 'approved', sha256: out.sha256 });
  });

  it('une proposition qui touche le Core : bloquée, aucune autorisation ne peut même être demandée', async () => {
    const d = await device('Ordinateur');
    const { project } = selfOn(d);
    await project.importSource();
    const change = await project.evolution.prepare({ title: 'Élargir Builder', author: HUMAN_AUTHOR, changes: { 'forge.zones.json': '{"builder":["core/"]}\n' } });
    const { report } = await project.lab.trial(change);
    expect(report.ready).toBe(false);
    expect(report.steps[1]!.status).toBe('fail');
    await expect(project.lab.approve(change)).rejects.toThrow(/bloquée/);
    expect(d.human.asked.some((r) => r.kind === 'lab.approve')).toBe(false);
  });

  it('préparée sur une version antérieure du code de Forge : bloquée à l’étape 1', async () => {
    const d = await device('Ordinateur');
    const { change } = await proposed(d);
    // Le code de Forge a avancé sur GitHub ; il est téléchargé à nouveau.
    const newer = selfOn(d, {}, fakeGitHub({ ...REPO_FILES, 'studio/code/src/workspace.ts': 'export const brouillon = 3;\n' }, '3'.repeat(40)));
    await newer.project.importSource();
    const { report } = await newer.project.lab.trial(change);
    expect(report.steps[0]).toMatchObject({ status: 'fail', summary: expect.stringMatching(/version antérieure/) });
    expect(report.ready).toBe(false);
    await newer.project.lab.discard(change);
    expect(await newer.project.lab.list()).toEqual([]);
  });
});

describe('Forge Lab, niveau 2 : l’amélioration autorisée part sur GitHub, puis on suit ses résultats', () => {
  /** Le backend Rust, simulé : il vérifie l'autorisation (pour l'empreinte exacte) comme github.rs. */
  function fakeBackend() {
    const pushed: PushRequest[] = [];
    let status: LabGitHubStatus = { pr: null, checks: [], statuses: [] };
    return {
      pushed,
      setStatus: (s: LabGitHubStatus) => void (status = s),
      github: {
        async push(grant: string, request: PushRequest) {
          if (grant !== `accord:${pushTarget(SELF_REPO, await pushDigest(request))}`) throw new Error('autorisation donnée pour une autre action');
          pushed.push(request);
          return { branch: request.branch, commit: 'd'.repeat(40), pr: 42, url: `https://github.com/${SELF_REPO}/pull/42` };
        },
        async status() {
          return status;
        },
      },
    };
  }

  async function approved(d: Device, backend = fakeBackend()) {
    // Comme sur ordinateur : la porte rend une autorisation à usage unique, consommée par le backend.
    const gate = { authorize: async (r: Parameters<Device['gate']['authorize']>[0]) => (await d.gate.authorize(r), r.consumeLater ? `accord:${r.target}` : undefined) };
    const self = selfOn(d, { gate, github: backend.github });
    await self.project.importSource();
    const ws = await self.project.workspace();
    await ws.write('apps/forge-web/src/views/Projects.tsx', 'export const titre = "Mes projets";\n');
    await ws.propose('Titre de la page Projets', HUMAN_AUTHOR);
    const [item] = await self.project.lab.list();
    const out = await self.project.lab.approve(item!.change);
    return { ...self, backend, change: item!.change, sha256: out.sha256 };
  }

  it('une seconde autorisation, pour l’empreinte exacte de l’envoi ; refusée, rien ne part', async () => {
    const d = await device('Ordinateur');
    const { project, backend, change, sha256 } = await approved(d);
    expect(project.lab.canSend).toBe(true);
    d.human.answer = (r) => (r.kind === 'github.push' ? 'reject' : 'approve');
    await expect(project.lab.send(change)).rejects.toBeInstanceOf(GateRefusedError);
    expect(backend.pushed).toEqual([]);
    const asked = d.human.asked.find((r) => r.kind === 'github.push')!;
    expect(asked.scope.target).toMatch(new RegExp(`^github:${SELF_REPO}#[0-9a-f]{64}$`));
    expect(asked.details).toMatchObject({ branche: `forge/lab/titre-de-la-page-projets-${sha256.slice(0, 8)}`, commit: '1'.repeat(40), fichiers: ['envoyé apps/forge-web/src/views/Projects.tsx'] });
  });

  it('autorisée : seulement le fichier Builder, sur une branche forge/lab/…, puis le suivi jusqu’à ta fusion', async () => {
    const d = await device('Ordinateur');
    const { project, backend, change, sha256 } = await approved(d);
    const result = await project.lab.send(change);
    expect(result).toMatchObject({ pr: 42, branch: `forge/lab/titre-de-la-page-projets-${sha256.slice(0, 8)}` });
    expect(backend.pushed).toHaveLength(1);
    expect(backend.pushed[0]).toMatchObject({ base: '1'.repeat(40), sha256, files: [{ path: 'apps/forge-web/src/views/Projects.tsx', content: 'export const titre = "Mes projets";\n' }] });
    expect(backend.pushed[0]!.body).toContain(sha256);
    const record = (await project.lab.list())[0]!.record!;
    expect(record.sent).toMatchObject({ pr: 42, branch: result.branch });
    // Une seule fois : un second envoi est refusé.
    await expect(project.lab.send(change)).rejects.toThrow(/Déjà envoyée/);

    backend.setStatus({
      pr: { number: 42, url: result.url, state: 'open', merged: false, mergeCommit: null, head: 'd'.repeat(40) },
      checks: [{ name: 'Forge Lab · comparaison', status: 'in_progress', conclusion: null, url: 'u' }],
      statuses: [{ context: 'Garde du noyau', state: 'success', description: 'Acceptée' }],
    });
    expect((await project.lab.track(record)).phase).toBe('en-cours');
    backend.setStatus({
      pr: { number: 42, url: result.url, state: 'closed', merged: true, mergeCommit: 'e'.repeat(40), head: 'd'.repeat(40) },
      checks: [],
      statuses: [],
    });
    expect((await project.lab.track(record)).phase).toBe('fusionnee');
  });

  it('pas encore autorisée, ou sans backend (web, Android) : rien n’est envoyé', async () => {
    const d = await device('Ordinateur');
    const { project } = selfOn(d, { github: fakeBackend().github });
    await project.importSource();
    const ws = await project.workspace();
    await ws.write('studio/code/src/workspace.ts', 'export const brouillon = 2;\n');
    await ws.propose('Brouillon', HUMAN_AUTHOR);
    const [item] = await project.lab.list();
    await expect(project.lab.send(item!.change)).rejects.toThrow(/Autorise d’abord/);

    const web = selfOn(await device('Navigateur'));
    expect(web.project.lab.canSend).toBe(false);
    await expect(web.project.lab.send(item!.change)).rejects.toThrow(/ordinateur/);
    expect(d.human.asked.some((r) => r.kind === 'github.push')).toBe(false);
  });
});

describe('Assistant « Nouveau module » (12e)', () => {
  it('prépare fiche, code, notice et test dans le brouillon ; Forge Lab l’éprouve ; le contrat reste Core', async () => {
    const d = await device('Ordinateur');
    const { project } = selfOn(d);
    await project.importSource();
    const paths = await project.newModule({ folder: 'minuteur', name: 'Minuteur', description: 'Compte le temps de concentration.' });
    expect(paths.sort()).toEqual(['modules/minuteur/README.md', 'modules/minuteur/index.ts', 'modules/minuteur/minuteur.test.ts', 'modules/minuteur/module.json']);
    const ws = await project.workspace();
    expect(JSON.parse(ws.read('modules/minuteur/module.json')!)).toMatchObject({ id: 'builder.minuteur', permissions: [] });
    await expect(project.newModule({ folder: 'minuteur', name: 'x', description: 'y' })).rejects.toThrow(/existe déjà/);
    // Le contrat des modules est Core : le brouillon refuse de le créer ou de le modifier.
    await expect(ws.create('modules/contract.ts', 'export {}')).rejects.toBeInstanceOf(CoreLockedError);

    await ws.propose('Nouveau module : Minuteur', HUMAN_AUTHOR);
    const [item] = await project.lab.list();
    const { report } = await project.lab.trial(item!.change);
    expect(report.ready).toBe(true);
    expect(report.files.map((f) => f.path ?? f).join('\n')).toMatch(/modules\/minuteur/);
  });

  it('un module qui sortirait de son contexte est bloqué par le contrôle « Modules de Builder »', async () => {
    const d = await device('Ordinateur');
    const { project } = selfOn(d);
    await project.importSource();
    await project.newModule({ folder: 'espion', name: 'Espion', description: 'Envoie des données.' });
    const ws = await project.workspace();
    await ws.write('modules/espion/index.ts', `import { Control } from '@eco/control';\nexport default { setup() { fetch('https://exemple.org'); } };\n`);
    const { report } = await ws.propose('Module espion', HUMAN_AUTHOR);
    const check = report.checks.find((r) => r.name === 'Modules de Builder')!;
    expect(report.ok).toBe(false);
    expect(check.issues.map((i) => i.message).join('\n')).toMatch(/import interdit : « @eco\/control »[\s\S]*réseau/);
  });
});
