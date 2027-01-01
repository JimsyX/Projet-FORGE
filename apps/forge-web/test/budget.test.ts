import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../scripts/budget.mjs', import.meta.url));
const run = promisify(execFile);
const folders: string[] = [];

/** Un faux dossier de construction : des fichiers incompressibles de la taille voulue (en Ko). */
async function build(files: Record<string, number>): Promise<string> {
  const dist = await mkdtemp(path.join(tmpdir(), 'budget-'));
  folders.push(dist);
  await mkdir(path.join(dist, 'assets'));
  await writeFile(path.join(dist, 'index.html'), '<script type="module" src="/assets/index-a.js"></script><link rel="stylesheet" href="/assets/index-a.css">');
  for (const [name, size] of Object.entries(files)) await writeFile(path.join(dist, 'assets', name), randomBytes(size * 1024));
  return dist;
}
const check = (dist: string) => run(process.execPath, [script, dist]).then(() => 0, (e: { code: number; stderr: string }) => ({ code: e.code, stderr: e.stderr }));

afterEach(async () => {
  await Promise.all(folders.splice(0).map((f) => rm(f, { recursive: true, force: true })));
});

describe('budget de poids du web', () => {
  it('accepte une construction dans le budget, avec un Monaco lourd', async () => {
    expect(await check(await build({ 'index-a.js': 40, 'index-a.css': 10, 'page-a.js': 100, 'monaco-a.js': 900 }))).toBe(0);
  });

  it('refuse un premier affichage trop lourd', async () => {
    const result = await check(await build({ 'index-a.js': 200, 'index-a.css': 10 }));
    expect(result).toMatchObject({ code: 1, stderr: expect.stringContaining('premier affichage') });
  });

  it('refuse un morceau trop lourd, mais pas Monaco qui a son propre plafond', async () => {
    expect(await check(await build({ 'index-a.js': 40, 'index-a.css': 10, 'monaco-a.js': 1200 }))).toBe(0);
    const result = await check(await build({ 'index-a.js': 40, 'index-a.css': 10, 'page-a.js': 400 }));
    expect(result).toMatchObject({ code: 1, stderr: expect.stringContaining('page-a.js') });
  });
});
