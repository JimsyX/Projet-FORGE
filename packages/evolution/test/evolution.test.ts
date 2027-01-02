import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { canonicalJson, GateRefusedError, MemoryStorage, parseZoneMap, sha256 } from '@eco/core';
import { Control, LOCAL_USER } from '@eco/control';
import type { Actor } from '@eco/contracts';
import { blueprintChecks, ConflictError, coreTestsCheck, zonesCheck, diffLines, Evolution, MemoryRepository, requiredKinds, diffTrees, type Repository } from '../src/index.ts';
import { GitRepository } from '../src/git-repo.ts';

const agent: Actor = { kind: 'agent', role: 'developer', sessionId: 's1' };
const tick = () => new Promise((r) => setTimeout(r, 0));

const blueprint = (version: string, extra: Record<string, unknown> = {}) =>
  `${JSON.stringify(
    {
      $blueprint: '1.0.0',
      identity: { id: 'prj_1', slug: 'luciole', name: 'Luciole', brand: 'forge', kind: 'game' },
      version,
      goals: [{ id: 'g.fun', text: 'Une minute de jeu amusante' }],
      features: [{ id: 'f.jump', name: 'Saut', status: 'planned', goals: ['g.fun'] }],
      provenance: { createdBy: 'human', updatedBy: 'human', updatedAt: '2026-12-15T00:00:00Z' },
      ...extra,
    },
    null,
    2,
  )}\n`;

const tmpDirs: string[] = [];
afterAll(async () => {
  for (const d of tmpDirs) await rm(d, { recursive: true, force: true });
});

const REPOS: [string, () => Promise<Repository>][] = [
  ['dépôt en base', async () => new MemoryRepository(new MemoryStorage())],
  [
    'dépôt Git',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'forge-evo-'));
      tmpDirs.push(dir);
      return GitRepository.open(join(dir, 'repo.git'));
    },
  ],
];

for (const [label, makeRepo] of REPOS) {
  describe(`Evolution — ${label}`, () => {
    async function setup(actor: Actor = LOCAL_USER) {
      const repo = await makeRepo();
      const control = await Control.create({ brand: 'forge', storage: new MemoryStorage() });
      const evo = new Evolution({ repo, gate: control.gate(actor), target: 'prj_1', label: 'Luciole', checks: blueprintChecks() });
      await evo.init({ 'forge.blueprint.json': blueprint('0.1.0'), 'README.md': '# Luciole\n' }, 'humain:local');
      return { repo, control, evo };
    }
    const answer = async (control: Control, verdict: 'approve' | 'reject') => {
      for (let i = 0; i < 50 && !control.pending().length; i++) await tick();
      const req = control.pending()[0];
      expect(req, 'une demande d’approbation était attendue').toBeDefined();
      control.decide(req!.id, LOCAL_USER, verdict);
      return req!;
    };

    it('proposer → vérifier → intégrer → revenir en arrière', async () => {
      const { evo, control } = await setup();
      const stable = await evo.current();

      // 1. Proposer : la version stable ne bouge pas.
      const change = await evo.prepare({
        title: 'Ajout du double saut',
        author: 'humain:local',
        changes: { 'forge.blueprint.json': blueprint('0.2.0', { features: [{ id: 'f.jump', name: 'Double saut', status: 'planned', goals: ['g.fun'] }] }) },
      });
      expect((await evo.current()).commit).toBe(stable.commit);
      expect((await evo.staged()).map((s) => s.title)).toEqual(['Ajout du double saut']);

      // 2. Vérifier : comparaison et contrôles.
      const report = await evo.verify(change);
      expect(report.ok).toBe(true);
      expect(report.diff.files.map((f) => `${f.status} ${f.path}`)).toEqual(['modified forge.blueprint.json']);
      expect(report.kinds).toEqual(['project.edit']);

      // 3. Intégrer : modification ordinaire d'un humain → autorisée d'office, journalisée, sauvegardée.
      await evo.integrate(change);
      expect(JSON.parse((await evo.current()).tree['forge.blueprint.json']!).version).toBe('0.2.0');
      expect(await evo.staged()).toEqual([]);
      expect(Object.keys(await evo.backups())).toHaveLength(1);
      expect(control.audit.list().some((e) => e.type === 'allowed' && e.kind === 'project.edit')).toBe(true);

      // 4. Revenir en arrière : approbation obligatoire ; un refus ne change rien.
      const refused = evo.rollback('humain:local');
      expect((await answer(control, 'reject')).kind).toBe('data.migrate');
      await expect(refused).rejects.toBeInstanceOf(GateRefusedError);
      expect(JSON.parse((await evo.current()).tree['forge.blueprint.json']!).version).toBe('0.2.0');

      const accepted = evo.rollback('humain:local');
      await answer(control, 'approve');
      await accepted;
      expect((await evo.current()).tree).toEqual(stable.tree);
      // L'historique n'est jamais réécrit : 3 versions, la plus récente est le retour.
      const history = await evo.history();
      expect(history.map((h) => h.message)).toEqual(['Retour à « Version initiale »', 'Ajout du double saut', 'Version initiale']);
      expect(control.audit.verify().ok).toBe(true);
    });

    it('une modification qui échoue aux contrôles n’est jamais intégrée', async () => {
      const { evo } = await setup();
      const sameVersion = await evo.prepare({ title: 'Oubli de version', author: 'humain:local', changes: { 'forge.blueprint.json': blueprint('0.1.0', { goals: [{ id: 'g.fun', text: 'Autre' }] }) } });
      const r = await evo.verify(sameVersion);
      expect(r.ok).toBe(false);
      expect(r.checks.find((c) => c.name === 'Compatibilité des versions')?.issues[0]?.message).toMatch(/doit augmenter/);
      await expect(evo.integrate(sameVersion)).rejects.toThrow(/Vérification non réussie/);

      const broken = await evo.prepare({ title: 'JSON cassé', author: 'humain:local', changes: { 'forge.blueprint.json': '{ oups' } });
      expect((await evo.verify(broken)).checks[0]?.issues[0]?.message).toMatch(/JSON invalide/);
    });

    it('retirer une fonctionnalité demande une version incompatible', async () => {
      const { evo } = await setup();
      const patch = await evo.prepare({ title: 'Retrait du saut', author: 'humain:local', changes: { 'forge.blueprint.json': blueprint('0.1.1', { features: [] }) } });
      expect((await evo.verify(patch)).ok).toBe(false);
      const minor = await evo.prepare({ title: 'Retrait du saut', author: 'humain:local', changes: { 'forge.blueprint.json': blueprint('0.2.0', { features: [] }) } });
      expect((await evo.verify(minor)).ok).toBe(true);
    });

    it('une proposition d’agent IA attend un humain ; supprimer un fichier demande « fs.delete »', async () => {
      const { evo, control } = await setup(agent);
      const change = await evo.prepare({
        title: 'Nettoyage',
        author: 'agent:developer',
        changes: { 'forge.blueprint.json': blueprint('0.1.1'), 'README.md': null },
      });
      expect((await evo.verify(change)).kinds).toEqual(['project.edit', 'fs.delete']);
      const pending = evo.integrate(change);
      expect((await answer(control, 'approve')).kind).toBe('project.edit');
      expect((await answer(control, 'reject')).kind).toBe('fs.delete');
      await expect(pending).rejects.toBeInstanceOf(GateRefusedError);
      expect((await evo.current()).tree['README.md']).toBe('# Luciole\n');
      expect(() => control.decide(control.pending()[0]?.id ?? 'x', agent, 'approve')).toThrow();
    });

    it('aucun écrasement silencieux : une proposition basée sur une ancienne version est refusée', async () => {
      const { evo } = await setup();
      const a = await evo.prepare({ title: 'A', author: 'humain:local', changes: { 'forge.blueprint.json': blueprint('0.2.0') } });
      const b = await evo.prepare({ title: 'B', author: 'humain:local', changes: { 'forge.blueprint.json': blueprint('0.3.0') } });
      await evo.integrate(a);
      await expect(evo.integrate(b)).rejects.toBeInstanceOf(ConflictError);
      expect(JSON.parse((await evo.current()).tree['forge.blueprint.json']!).version).toBe('0.2.0');
      await evo.discard(b);
      expect(await evo.staged()).toEqual([]);
    });
  });
}

describe('Evolution — outils', () => {
  it('diff ligne à ligne', () => {
    expect(diffLines('a\nb\nc', 'a\nB\nc\nd').map((l) => `${l.op}${l.text}`)).toEqual([' a', '-b', '+B', ' c', '+d']);
  });
  it('permissions nécessaires selon les fichiers touchés', () => {
    const d = diffTrees({ 'a.txt': '1', 'package.json': '{}', 'old.ts': 'x' }, { 'a.txt': '2', 'package.json': '{"a":1}', 'migrations/001.sql': 'x' });
    expect(requiredKinds(d)).toEqual(['project.edit', 'fs.delete', 'deps.install', 'data.migrate']);
  });
  it('un commit altéré dans le stockage est détecté', async () => {
    const storage = new MemoryStorage();
    const repo = new MemoryRepository(storage);
    const id = await repo.commit({ parent: null, tree: { 'a.txt': 'vrai' }, message: 'm', author: 'x', at: '2026-12-15T00:00:00.000Z' });
    const raw = JSON.parse((await storage.get(`evo.commit.${id}`))!) as { tree: Record<string, string> };
    raw.tree['a.txt'] = 'falsifié';
    await storage.set(`evo.commit.${id}`, JSON.stringify(raw));
    // Encore ouverte : la vraie version, jamais la fausse. Rouverte : refusée.
    expect(await repo.readTree(id)).toEqual({ 'a.txt': 'vrai' });
    await expect(new MemoryRepository(storage).readTree(id)).rejects.toThrow(/altéré/);
  });
});

describe('Dépôt en base : on ne range que ce qui change', () => {
  const at = '2027-01-02T00:00:00.000Z';
  const KEY = 'evo.commit.';
  const project = (n = 300) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`src/f${i}.ts`, `export const x${i} = 1;\n`.repeat(100)]));
  const sizes = async (s: MemoryStorage) => Promise.all((await s.keys(KEY)).map(async (k) => (await s.get(k))!.length));
  /** L'identifiant d'une version, calculé comme toujours : sur la version entière. */
  const idOf = (c: object) => sha256(canonicalJson(c));

  it('garde-fou : changer une ligne n’écrit pas tout le projet', async () => {
    const storage = new MemoryStorage();
    const repo = new MemoryRepository(storage);
    const tree = project();
    const first = await repo.commit({ parent: null, tree, message: 'un', author: 'x', at });
    const whole = (await storage.get(KEY + first))!.length;
    const second = await repo.commit({ parent: first, tree: { ...tree, 'src/f1.ts': 'changé' }, message: 'deux', author: 'x', at });
    expect((await storage.get(KEY + second))!.length).toBeLessThan(whole / 1000);
  });

  it('les mêmes identifiants et le même contenu qu’avant, même rouvert, avec fichiers ajoutés, retirés et vides', async () => {
    const storage = new MemoryStorage();
    const repo = new MemoryRepository(storage);
    const trees = [project(5), { ...project(5), neuf: '' }, { autre: 'é\u2028😀' }, {}, project(5)];
    let parent: string | null = null;
    const ids: string[] = [];
    for (const [i, tree] of trees.entries()) {
      const c = { parent, tree, message: `v${i}`, author: 'x', at };
      ids.push((parent = await repo.commit(c)));
      expect(parent).toBe(idOf(c));
    }
    for (const [i, id] of ids.entries()) expect(await new MemoryRepository(storage).readTree(id)).toEqual(trees[i]);
    expect((await new MemoryRepository(storage).log(ids.at(-1)!)).map((c) => c.message)).toEqual(['v4', 'v3', 'v2', 'v1', 'v0']);
  });

  it('une longue suite reste lisible : une version entière revient de temps en temps', async () => {
    const storage = new MemoryStorage();
    const repo = new MemoryRepository(storage);
    const tree: Record<string, string> = project();
    let parent: string | null = null;
    for (let i = 0; i < 230; i++) {
      tree['src/f1.ts'] = `version ${i}`;
      parent = await repo.commit({ parent, tree, message: `v${i}`, author: 'x', at });
    }
    expect(await new MemoryRepository(storage).readTree(parent!)).toEqual(tree);
    const all = await sizes(storage);
    expect(all.filter((n) => n > Math.max(...all) / 2)).toHaveLength(3);
  });

  it('les versions déjà enregistrées par un ancien Forge se lisent, et la suite s’appuie dessus', async () => {
    const storage = new MemoryStorage();
    const old = { parent: null, tree: project(20), message: 'ancienne', author: 'x', at };
    const id = idOf(old);
    await storage.set(KEY + id, JSON.stringify(old));
    const repo = new MemoryRepository(storage);
    const next = await repo.commit({ parent: id, tree: { ...old.tree, b: '2' }, message: 'nouvelle', author: 'x', at });
    expect(await new MemoryRepository(storage).readTree(next)).toEqual({ ...old.tree, b: '2' });
    expect(JSON.parse((await storage.get(KEY + id))!)).toEqual(old); // jamais réécrite
  });

  it('abîmer une version plus ancienne se voit aussi dans celles qui s’appuient dessus', async () => {
    const storage = new MemoryStorage();
    const repo = new MemoryRepository(storage);
    const a = await repo.commit({ parent: null, tree: { x: '1', y: '1' }, message: 'a', author: 'x', at });
    const b = await repo.commit({ parent: a, tree: { x: '1', y: '2' }, message: 'b', author: 'x', at });
    await storage.set(KEY + a, (await storage.get(KEY + a))!.replace('"x":"1"', '"x":"9"'));
    await expect(new MemoryRepository(storage).readTree(b)).rejects.toThrow(/altéré/);
  });

  it('synchronisation : envoyées entières, rangées légères, dans n’importe quel ordre ; une fausse est refusée', async () => {
    const from = new MemoryRepository(new MemoryStorage());
    const tree = project();
    const a = await from.commit({ parent: null, tree, message: 'a', author: 'x', at });
    const b = await from.commit({ parent: a, tree: { ...tree, z: '1' }, message: 'b', author: 'x', at });
    const sent = await from.exportCommits();
    expect(sent[b]).toEqual({ parent: a, tree: { ...tree, z: '1' }, message: 'b', author: 'x', at });
    const storage = new MemoryStorage();
    const to = new MemoryRepository(storage);
    await to.importCommits({ [b]: sent[b]!, [a]: sent[a]! });
    expect(await new MemoryRepository(storage).exportCommits()).toEqual(sent);
    expect((await storage.get(KEY + b))!.length).toBeLessThan(1000);
    await expect(new MemoryRepository(new MemoryStorage()).importCommits({ [a]: { ...sent[a]!, message: 'faux' } })).rejects.toThrow(/altéré/);
  });
});

describe('Evolution — zones (Forge modifie Forge)', () => {
  const zones = parseZoneMap({
    format: 2,
    builder: ['studio/', 'docs/ROADMAP.md'],
    core: ['core/src/cache.ts', 'core/test/'],
    protect: ['**/package.json'],
    guard: { forgeBranches: ['forge/'], forgeAuthors: [] },
  });

  async function setup() {
    const control = await Control.create({ brand: 'forge', storage: new MemoryStorage() });
    const evo = new Evolution({ repo: new MemoryRepository(new MemoryStorage()), gate: control.gate(LOCAL_USER), target: 'forge', label: 'Forge', checks: [zonesCheck(zones), coreTestsCheck(zones)] });
    await evo.init({ 'core/src/kernel.ts': 'export {};\n', 'core/src/cache.ts': 'export {};\n', 'core/test/cache.test.ts': "it('a', f);\n", 'studio/a.ts': 'export const a = 1;\n', 'studio/package.json': '{}\n' }, 'humain:local');
    return evo;
  }

  it('un changement limité à Builder passe le contrôle', async () => {
    const evo = await setup();
    const change = await evo.prepare({ title: 'Builder', author: 'agent:developer', changes: { 'studio/a.ts': 'export const a = 2;\n', 'studio/b.ts': 'export {};\n' } });
    expect((await evo.verify(change)).ok).toBe(true);
  });

  it('le Core ouvert peut changer : signalé, pas bloqué ; en retirer un test est bloquant', async () => {
    const evo = await setup();
    const ok = await evo.verify(await evo.prepare({ title: 'Cache', author: 'humain:local', changes: { 'core/src/cache.ts': 'export const x = 1;\n' } }));
    expect(ok.ok).toBe(true);
    expect(ok.checks.flatMap((c) => c.issues)).toEqual([{ level: 'warning', message: expect.stringMatching(/core\/src\/cache\.ts : Core ouvert/) }]);
    const bad = await evo.verify(await evo.prepare({ title: 'Sans test', author: 'humain:local', changes: { 'core/test/cache.test.ts': null } }));
    expect(bad.ok).toBe(false);
    expect(bad.checks.find((c) => c.name === 'Tests du Core gardés')?.ok).toBe(false);
  });

  it('modifier, supprimer ou ajouter un fichier du coffre est bloquant, même pour l’humain', async () => {
    const evo = await setup();
    const change = await evo.prepare({
      title: 'Toucher au noyau',
      author: 'humain:local',
      changes: { 'core/src/kernel.ts': 'export const ouvert = true;\n', 'studio/package.json': null, 'nouveau.ts': 'x' },
    });
    const report = await evo.verify(change);
    expect(report.ok).toBe(false);
    const messages = report.checks.flatMap((c) => c.issues.map((i) => i.message));
    expect(messages).toHaveLength(3);
    expect(messages.join('\n')).toMatch(/core\/src\/kernel\.ts : au coffre/);
    expect(messages.join('\n')).toMatch(/studio\/package\.json : au coffre.*protégé/);
    expect(messages.join('\n')).toMatch(/nouveau\.ts : au coffre.*par défaut/);
  });
});
