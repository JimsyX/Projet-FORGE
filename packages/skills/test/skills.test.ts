import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Control, LOCAL_USER } from '@eco/control';
import { GateRefusedError, MemoryStorage, openGate } from '@eco/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkpoint, networkIsolated, SandboxUnavailableError, CoreProtectedError, assertWritable, createOrUpdateSkill, protectCoreEnabled, readRegistry, SkillLoader, SkillValidationError } from '../src/index.ts';

let root: string;
let skillsDir: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const sandbox = { allowUnrestrictedNetwork: !networkIsolated() };
const opts = (gate = openGate) => ({ repoRoot: root, skillsDir, gate, sandbox });
const skill = (n: number) => `export const run = (x) => x + ${n};\nexport const selfTest = () => { if (run(1) !== ${1 + n}) throw new Error('KO'); };\n`;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'skills-'));
  skillsDir = join(root, 'skills');
  await mkdir(skillsDir);
  await writeFile(join(skillsDir, 'skills_registry.json'), '{ "format": 1, "skills": [] }\n');
  git('init', '-q');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  git('add', '.');
  git('-c', 'commit.gpgsign=false', 'commit', '-qm', 'init');
});
afterAll(() => rm(root, { recursive: true, force: true }));

describe('skills dynamiques', () => {
  it('crée un skill après sauvegarde Git, le charge, puis le recharge à chaud quand il change', async () => {
    const created = await createOrUpdateSkill('plus', skill(1), 'Ajoute 1', opts());
    expect(created).toMatchObject({ name: 'plus', created: true });
    expect(git('branch', '--list', 'auto-upgrade/*')).toContain(created.backupBranch);

    const loader = new SkillLoader(skillsDir, sandbox);
    expect(await loader.run('plus', 1)).toBe(2);
    const updated = await createOrUpdateSkill('plus', skill(2), 'Ajoute 2', opts());
    expect(updated.created).toBe(false);
    expect(await loader.run('plus', 1)).toBe(3);
    expect((await readRegistry(skillsDir)).skills).toHaveLength(1);
  });

  it('refuse un skill cassé (syntaxe ou test) sans rien changer', async () => {
    const before = await readFile(join(skillsDir, 'plus.mjs'), 'utf8');
    await expect(createOrUpdateSkill('plus', 'export const run = (', 'x', opts())).rejects.toMatchObject({ step: 'syntax' });
    await expect(createOrUpdateSkill('plus', "export const run = () => 1;\nexport const selfTest = () => { throw new Error('non'); };", 'x', opts())).rejects.toBeInstanceOf(SkillValidationError);
    expect(await readFile(join(skillsDir, 'plus.mjs'), 'utf8')).toBe(before);
    expect((await readdir(skillsDir)).filter((f) => f.includes('candidate'))).toEqual([]);
  });

  it('teste le skill avec les permissions de Node : pas d’écriture, pas de secrets', async () => {
    const write = `import { writeFileSync } from 'node:fs';\nexport const run = () => 1;\nexport const selfTest = () => writeFileSync(${JSON.stringify(join(root, 'pwned'))}, 'x');`;
    await expect(createOrUpdateSkill('evil', write, 'x', opts())).rejects.toMatchObject({ step: 'selftest' });
    await expect(readFile(join(root, 'pwned'))).rejects.toThrow();
    const env = `export const run = () => 1;\nexport const selfTest = () => { if (Object.keys(process.env).length) throw new Error('env'); };`;
    await createOrUpdateSkill('clean', env, 'x', opts());
  });

  it('refuse un skill modifié hors de Forge, et les noms douteux', async () => {
    await writeFile(join(skillsDir, 'plus.mjs'), skill(9));
    await expect(new SkillLoader(skillsDir, sandbox).run('plus', 1)).rejects.toThrow(/empreinte/);
    await expect(createOrUpdateSkill('../core', skill(1), 'x', opts())).rejects.toThrow(/invalide/);
  });

  it('l’activation passe par Forge Control : refusée à un agent, accordée par un humain, liée à l’empreinte', async () => {
    const control = await Control.create({ brand: 'forge', storage: new MemoryStorage() });
    await expect(createOrUpdateSkill('agent', skill(1), 'x', opts(control.gate({ kind: 'agent', role: 'developer', sessionId: 's' })))).rejects.toBeInstanceOf(GateRefusedError);
    expect((await readRegistry(skillsDir)).skills.some((s) => s.name === 'agent')).toBe(false);
    await expect(readFile(join(skillsDir, 'agent.mjs'))).rejects.toThrow();

    const pending = createOrUpdateSkill('humain', skill(1), 'Ajoute 1', opts(control.gate(LOCAL_USER)));
    for (let i = 0; i < 200 && !control.pending().length; i++) await new Promise((r) => setTimeout(r, 10));
    const request = control.pending()[0]!;
    expect(request.kind).toBe('module.enable');
    expect(JSON.stringify(request)).toContain('skill.humain');
    control.decide(request.id, LOCAL_USER, 'approve');
    const done = await pending;
    expect(JSON.stringify(request)).toContain(done.sha256);

    const refused = createOrUpdateSkill('humain', skill(5), 'Ajoute 5', opts(control.gate(LOCAL_USER)));
    for (let i = 0; i < 200 && !control.pending().length; i++) await new Promise((r) => setTimeout(r, 10));
    control.decide(control.pending()[0]!.id, LOCAL_USER, 'reject');
    await expect(refused).rejects.toBeInstanceOf(GateRefusedError);
    expect(await new SkillLoader(skillsDir, sandbox).run('humain', 1)).toBe(2);
  });

  it('à l’exécution, un skill reste dans son bac à sable : pas d’écriture, pas de secrets, pas de sortie du dossier', async () => {
    process.env.FORGE_SECRET = 'top';
    try {
      const code = `import { readFileSync, writeFileSync } from 'node:fs';
export const run = (target) => {
  const r = { secret: process.env.FORGE_SECRET ?? null };
  try { writeFileSync(target, 'x'); r.wrote = true; } catch { r.wrote = false; }
  try { readFileSync('/etc/hostname'); r.read = true; } catch { r.read = false; }
  return r;
};`;
      await createOrUpdateSkill('probe', code, 'sonde', opts());
      const target = join(root, 'pwned2');
      expect(await new SkillLoader(skillsDir, sandbox).run('probe', target)).toEqual({ secret: null, wrote: false, read: false });
      await expect(readFile(target)).rejects.toThrow();
    } finally {
      delete process.env.FORGE_SECRET;
    }
  });

  it('borne le temps d’exécution et refuse de tourner sans coupure du réseau si on ne l’accepte pas', async () => {
    await createOrUpdateSkill('slow', 'export const run = () => { for (;;); };', 'boucle', opts());
    await expect(new SkillLoader(skillsDir, { ...sandbox, timeoutMs: 500 }).run('slow')).rejects.toThrow(/délai/);
    if (!networkIsolated()) await expect(new SkillLoader(skillsDir).run('clean')).rejects.toBeInstanceOf(SandboxUnavailableError);
  });

  it.skipIf(!networkIsolated())('le réseau est coupé pour un skill (Node ≥ 25), alors qu’un serveur local répond', async () => {
    const server = createServer((_, res) => res.end('ouvert'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const code = `export const run = async (url) => { try { return await (await fetch(url)).text(); } catch (e) { return e.cause?.code ?? e.code ?? e.message; } };`;
      await createOrUpdateSkill('net', code, 'sonde réseau', opts());
      expect(await new SkillLoader(skillsDir).run('net', url)).toBe('ERR_ACCESS_DENIED');
      expect(await fetch(url).then((r) => r.text())).toBe('ouvert');
    } finally {
      server.close();
    }
  });

  it('PROTECT_CORE : actif par défaut, écriture hors skills/ refusée', () => {
    expect(protectCoreEnabled({})).toBe(true);
    expect(protectCoreEnabled({ PROTECT_CORE: 'false' })).toBe(false);
    expect(() => assertWritable('/repo/core/src/x.ts', '/repo/skills', {})).toThrow(CoreProtectedError);
    expect(() => assertWritable('/repo/skills-evil/x.mjs', '/repo/skills', {})).toThrow(CoreProtectedError);
    expect(() => assertWritable('/repo/skills/x.mjs', '/repo/skills', {})).not.toThrow();
    expect(() => assertWritable('/repo/core/src/x.ts', '/repo/skills', { PROTECT_CORE: 'false' })).not.toThrow();
  });

  it('sauvegarde aussi les changements non validés, sans toucher à l’arbre de travail', async () => {
    await writeFile(join(root, 'sale.txt'), 'brouillon');
    git('add', 'sale.txt');
    const branch = await checkpoint(root, 'Refonte du noyau !');
    expect(branch).toMatch(/^auto-upgrade\/refonte-du-noyau-\d{14}$/);
    expect(git('show', `${branch}:sale.txt`)).toBe('brouillon');
    expect(git('status', '--porcelain')).toContain('sale.txt');
  });
});
