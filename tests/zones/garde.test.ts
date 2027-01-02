// La Garde du noyau, lancée pour de vrai contre un faux GitHub. Sur GitHub, elle ne s'exécute qu'avec la version
// de main : une erreur n'apparaîtrait qu'après la fusion, et bloquerait alors toutes les demandes.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const SHA = 'a'.repeat(40);

interface Listed {
  filename: string;
  status: string;
  patch?: string;
}

async function judge(branch: string, files: Listed[], repo = 'moi/forge') {
  const statuses: { state: string; description: string }[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const url = req.url!;
      if (req.method === 'POST') statuses.push(JSON.parse(body));
      const pr = { number: 7, state: 'open', changed_files: files.length, user: { login: 'moi' }, head: { ref: branch, sha: SHA, repo: { full_name: repo } }, base: { repo: { full_name: 'moi/forge' } } };
      res.end(JSON.stringify(req.method === 'POST' ? {} : url.includes('/files') ? files : pr));
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const dir = mkdtempSync(join(tmpdir(), 'garde-'));
  try {
    writeFileSync(join(dir, 'event.json'), JSON.stringify({ workflow_run: { event: 'pull_request', head_sha: SHA, pull_requests: [{ number: 7 }] } }));
    writeFileSync(join(dir, 'resume.md'), '');
    const { HTTPS_PROXY: _a, HTTP_PROXY: _b, https_proxy: _c, http_proxy: _d, NODE_USE_ENV_PROXY: _e, ...clean } = process.env;
    const child = spawn(process.execPath, ['.github/scripts/core-guard.ts'], {
      cwd: ROOT,
      env: { ...clean, GITHUB_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, GITHUB_REPOSITORY: 'moi/forge', GITHUB_TOKEN: 'faux', GITHUB_EVENT_PATH: join(dir, 'event.json'), GITHUB_STEP_SUMMARY: join(dir, 'resume.md') },
    });
    let log = '';
    child.stdout.on('data', (d) => (log += d));
    child.stderr.on('data', (d) => (log += d));
    const code = await new Promise<number | null>((ok) => child.on('close', ok));
    return { code, log, last: statuses.at(-1), summary: readFileSync(join(dir, 'resume.md'), 'utf8') };
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
const edit = (filename: string, patch = '@@ -1 +1 @@\n-a\n+b'): Listed => ({ filename, status: 'modified', patch });

describe('La Garde du noyau, lancée pour de vrai', () => {
  it('une demande de Forge : Core ouvert accepté, coffre refusé, test du Core retiré refusé', async () => {
    const [open, vault, weak] = await Promise.all([
      judge('forge/lab/x', [edit('core/src/cache.ts'), edit('apps/forge-web/src/views/Projects.tsx')]),
      judge('forge/lab/x', [edit('core/src/gate.ts')]),
      judge('forge/lab/x', [edit('core/test/saves.test.ts', "@@ -1 +0,0 @@\n-  it('a', f);")]),
    ]);
    expect(open, open.log).toMatchObject({ code: 0, last: { state: 'success', description: 'Acceptée : 1 du Core ouvert à relire attentivement.' } });
    expect(open.summary).toContain('core/src/cache.ts');
    expect(vault, vault.log).toMatchObject({ code: 1, last: { state: 'failure', description: expect.stringMatching(/coffre/) } });
    expect(weak, weak.log).toMatchObject({ code: 1, last: { state: 'failure', description: expect.stringMatching(/test\(s\) du Core supprimé/) } });
    expect(vault.log).not.toContain('gate.ts'); // jamais un nom de fichier dans le journal
  });

  it('la voie habituelle peut toucher au coffre ; une copie du dépôt, pas même au Core ouvert', async () => {
    const [usual, fork] = await Promise.all([judge('claude/x', [edit('core/src/gate.ts')]), judge('main', [edit('core/src/cache.ts')], 'autre/forge')]);
    expect(usual, usual.log).toMatchObject({ code: 0, last: { state: 'success', description: expect.stringMatching(/1 fichier\(s\) du coffre à relire/) } });
    expect(fork, fork.log).toMatchObject({ code: 1, last: { state: 'failure', description: expect.stringMatching(/copie du dépôt/) } });
  });
});
