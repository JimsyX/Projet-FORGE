import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

// Forge dans un navigateur, sans connexion (ADR-179) : servi ici avec la politique de sécurité de l'application
// installée, et le prototype des objets gelé, comme elle.

test.use({ serviceWorkers: 'allow' });

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' };

/** Un petit site : un dossier, la même politique que l'application. `down` : il ne répond plus. */
async function site(folder: string) {
  const conf = JSON.parse(await readFile('apps/forge-desktop/src-tauri/tauri.conf.json', 'utf8')) as { app: { security: { csp: Record<string, string> } } };
  // Dans un navigateur, l'accueil demande lui-même si une IA locale répond ; l'application installée passe par Rust.
  const local = ' http://127.0.0.1:11434 http://127.0.0.1:8080';
  const policy = Object.entries(conf.app.security.csp).map(([k, v]) => `${k} ${v}${k === 'connect-src' ? local : ''}`).join('; ');
  const asked: string[] = [];
  const state = { down: false };
  const server: Server = createServer((q, r) => {
    const path = decodeURIComponent(q.url!.split('?')[0]!).slice(1) || 'index.html';
    asked.push(path);
    if (state.down) return void q.socket.destroy();
    readFile(join(folder, path)).then(
      (bytes) => r.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream', 'Content-Security-Policy': policy, 'Cache-Control': 'no-cache' }).end(bytes),
      () => r.writeHead(404).end(),
    );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, asked, state, close: () => new Promise((done) => (server.closeAllConnections(), server.close(done))) };
}

/** Une nouvelle version, comme une vraie construction : chaque programme change de nom, et tous s'appellent ainsi. */
async function nextVersion(folder: string): Promise<string> {
  const names = (await readdir(join(folder, 'assets'))).filter((n) => /\.(js|css)$/.test(n));
  const next = new Map(names.map((n) => [n, n.replace(/\.(js|css)$/, '2.$1')]));
  const renamed = (text: string) => text.replace(/[\w.-]+\.(?:js|css)\b/g, (n) => next.get(n) ?? n);
  const html = await readFile(join(folder, 'index.html'), 'utf8');
  await Promise.all(
    names.map(async (n) => {
      await writeFile(join(folder, 'assets', next.get(n)!), renamed(await readFile(join(folder, 'assets', n), 'utf8')));
      await rm(join(folder, 'assets', n));
    }),
  );
  await writeFile(join(folder, 'index.html'), renamed(html).replace('<title>Forge</title>', '<title>Forge 2</title>'));
  await writeFile(join(folder, 'service-worker.js'), renamed(await readFile(join(folder, 'service-worker.js'), 'utf8')));
  return /assets\/index-[\w-]+\.js/.exec(html)![0];
}

function watch(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  return errors;
}
const home = (page: Page) => expect(page.getByRole('heading', { name: /Que veux-tu créer/ })).toBeVisible({ timeout: 20_000 });

test('Forge s’ouvre sans connexion, et une nouvelle version s’ouvre dès qu’elle est publiée', async ({ page }) => {
  test.setTimeout(120_000);
  const folder = await mkdtemp(join(tmpdir(), 'forge-hors-'));
  await cp('apps/forge-web/dist', folder, { recursive: true });
  const web = await site(folder);
  try {
    await page.addInitScript(() => Object.freeze(Object.prototype));
    const errors = watch(page);
    await page.goto(web.url);
    await home(page);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 20_000 });

    // La page des mises à jour le dit, et garde tout à la demande.
    await page.goto(`${web.url}#/mises-a-jour`);
    await expect(page.getByText('prêt hors connexion')).toBeVisible();
    await page.getByTestId('offline-keep').click();
    await expect(page.getByTestId('offline-note')).toContainText('Tout Forge est gardé', { timeout: 60_000 });
    await page.getByTestId('offline-check').click();
    await expect(page.getByTestId('offline-note')).toContainText('Forge est à jour');

    // Plus de connexion : l'accueil, et un écran jamais ouvert.
    web.state.down = true;
    await page.goto(web.url);
    await page.reload();
    await home(page);
    await page.goto(`${web.url}#/personnages`);
    await expect(page.getByTestId('start-Inès')).toBeVisible({ timeout: 20_000 });

    // La connexion revient avec une nouvelle version : un simple rechargement l'ouvre, sans attendre le worker.
    const entry = await nextVersion(folder);
    web.state.down = false;
    await page.goto(web.url);
    await page.reload();
    await expect(page).toHaveTitle('Forge 2');
    await home(page);

    // Et la nouvelle version s'ouvre à son tour sans connexion ; l'ancien programme est parti une fois sa page fermée.
    await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting), { timeout: 20_000 }).toBe(true);
    const context = page.context();
    await page.close();
    const again = await context.newPage();
    await again.goto(web.url);
    await expect.poll(() => again.evaluate(async (old) => !(await (await caches.open('forge-hors-connexion')).match(`/${old}`)), entry), { timeout: 20_000 }).toBe(true);
    web.state.down = true;
    await again.reload();
    await expect(again).toHaveTitle('Forge 2');
    await home(again);
    expect(errors).toEqual([]);
  } finally {
    await page.context().close();
    await web.close();
    await rm(folder, { recursive: true, force: true });
  }
});
