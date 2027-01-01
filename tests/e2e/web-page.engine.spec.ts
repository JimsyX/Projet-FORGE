import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { readZip } from '../../packages/engine/src/zip.ts';
import { shapesGame } from '../android/shapes-game.ts';
import { withoutWebgpu } from './android.ts';
import { adventure, openGame, openPublish, resumes, savePage, win } from './web-page.ts';

// Publier en page web (14l-1) : un jeu fait dans Forge devient un seul fichier, qui se joue sans
// Internet et garde la partie. Les autres navigateurs : web-page.browsers.spec.ts.

const BOREAL = 'http://localhost:4175/';

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}
async function photo(page: Page): Promise<Buffer> {
  const download = page.waitForEvent('download', { timeout: 15_000 });
  await page.getByTestId('player-photo').click();
  return readFile(await (await download).path());
}

test('14l-1 · critère de sortie : un jeu publié en page web se joue hors ligne, avec la même image que dans Boreal, et garde la partie', async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  const { name } = await openPublish(page, adventure());
  const path = info.outputPath('jeu.html');
  expect(await savePage(page, 'go', path)).toBe(`${name}.html`);
  // Le moteur est compressé : la page entière est plus légère que le moteur seul.
  expect((await readFile(path)).length).toBeLessThan(4 * 1024 * 1024);
  expect(errors).toEqual([]);

  // Un autre navigateur, vide et sans réseau, ouvre le fichier comme par un double clic.
  const context = await browser.newContext({ offline: true, viewport: { width: 1280, height: 800 } });
  const url = pathToFileURL(path).href;
  const first = await openGame(context, url);
  await expect(first.page).toHaveTitle(name);
  expect(await first.page.evaluate(() => document.querySelector<HTMLLinkElement>('link[rel=icon]')!.href.slice(0, 22))).toBe('data:image/png;base64,');
  const inPage = await photo(first.page);
  // Le bouton 📷 ne garde pas le clavier : les touches vont au jeu.
  await first.page.getByTestId('level-next').click();
  await win(first.page);
  await expect(first.page.getByTestId('play-record')).toHaveText('🏆 Record à battre · Score : 1');
  await first.page.close();
  expect(first.problems).toEqual([]);

  // Rouvert : la partie et le record sont là. Un autre jeu, ouvert de la même façon, n'en voit rien.
  const again = await openGame(context, url);
  await resumes(again.page);
  await again.page.getByTestId('opening-continue').click();
  await expect(again.page.getByTestId('player')).toHaveAttribute('data-player-level', 'cave');
  await again.page.close();
  expect(again.problems).toEqual([]);

  await openPublish(page, adventure());
  const other = info.outputPath('autre.html');
  await savePage(page, 'go', other);
  const second = await openGame(context, pathToFileURL(other).href);
  await expect(second.page.getByTestId('opening')).toHaveCount(0);
  await expect(second.page.getByTestId('level-open')).toHaveText('☰ 1/3');
  expect(second.problems).toEqual([]);
  await context.close();

  // La même image, au pixel près, que le même jeu dans Boreal.
  const boreal = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await withoutWebgpu(boreal);
  await boreal.goto(BOREAL);
  await boreal.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: 'aventure.forgejeu', mimeType: 'application/zip', buffer: Buffer.from(adventure()) });
  await boreal.getByRole('button', { name: /^Jouer/ }).click();
  await expect(boreal.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  expect((await photo(boreal)).equals(inPage)).toBe(true);
  await boreal.close();
});

test('14l-1 : le ZIP pour un site contient la même page ; dans un cadre sans stockage (comme sur certains sites), le jeu se joue quand même', async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const { id, name } = await openPublish(page, adventure());
  const path = info.outputPath('site.zip');
  expect(await savePage(page, 'zip', path)).toBe(`${name} - site.zip`);
  await expect(page.getByTestId('publish-page-note')).toContainText('itch.io');
  const entries = readZip(new Uint8Array(await readFile(path)), { maxEntries: 1, maxTotalBytes: 64 * 1024 * 1024, maxPathChars: 20 });
  expect(entries.map((e) => e.path)).toEqual(['index.html']);

  // « allow » : pour bloquer les service workers, Playwright ajoute un script qui plante dans un cadre isolé. Le jeu n'en a pas.
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 }, serviceWorkers: 'allow' });
  await context.route('https://jeux.exemple/**', (route) => {
    const inside = new URL(route.request().url()).pathname === '/jeu/index.html';
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: inside ? Buffer.from(entries[0]!.bytes) : '<!DOCTYPE html><title>Un site de jeux</title><iframe src="/jeu/index.html" sandbox="allow-scripts" width="960" height="540"></iframe>' });
  });
  const site = await context.newPage();
  const errors = watch(site);
  await site.goto('https://jeux.exemple/');
  const game = site.frameLocator('iframe');
  await expect(game.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 30_000 });
  // Un clic dans le jeu lui donne le clavier.
  await game.getByTestId('level-next').click();
  await expect(game.getByTestId('player')).toHaveAttribute('data-player-level', 'parc');
  await game.locator('canvas.player-canvas').click();
  await site.keyboard.down('ArrowRight');
  await expect(game.getByTestId('play-end')).toBeVisible({ timeout: 20_000 });
  await site.keyboard.up('ArrowRight');
  await expect(game.getByTestId('play-end')).toHaveAttribute('data-win', 'true');
  expect(errors).toEqual([]);
  await context.close();

  // L'onglet « Publier » du projet mène au même endroit.
  await page.goto(`/#/projet/${encodeURIComponent(id)}/diffuser`);
  await page.getByTestId('publish-game').click();
  await expect(page.getByTestId('editor-publish')).toBeEnabled({ timeout: 20_000 });
});

/** La politique de sécurité de l'application Forge (ordinateur et Android), telle qu'elle est livrée. */
const appPolicy = () => {
  const { app } = JSON.parse(readFileSync(new URL('../../apps/forge-desktop/src-tauri/tauri.conf.json', import.meta.url), 'utf8')) as { app: { security: { csp: Record<string, string> } } };
  return Object.entries(app.security.csp).map(([k, v]) => `${k} ${v}`).join('; ');
};

test('14l-1 : sous la politique de sécurité de l’application Forge, le moteur démarre, la page web se publie et la fiche se prépare', async ({ page }, info) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  await page.addInitScript(() => {
    // Comme Tauri (freezePrototype).
    Object.freeze(Object.prototype);
    document.addEventListener('securitypolicyviolation', (e) => console.error(`refusé : ${e.violatedDirective} ${e.blockedURI}`));
  });
  await page.route('http://localhost:4173/', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': appPolicy() } });
  });
  const errors = watch(page);
  // La politique est bien appliquée : une adresse d'Internet est refusée, un fichier de Forge ne l'est pas.
  await page.goto('/');
  const reach = (url: string) => page.evaluate((u) => fetch(u).then((r) => r.ok, () => false), url);
  expect(await reach('https://example.com/')).toBe(false);
  await expect.poll(() => errors.join()).toContain('refusé : connect-src https://example.com/');
  expect(await reach('/favicon.svg')).toBe(true);
  // `eval` reste interdit : une bibliothèque (zod) l'essaie une fois, puis s'en passe.
  const normal = (e: string) => e === 'refusé : script-src eval' || e.includes('example.com');

  await openPublish(page, shapesGame());
  await savePage(page, 'go', info.outputPath('jeu.html'));
  // La fiche (14l-3b) : ses images passent par le navigateur, qui pourrait les refuser ici.
  await page.getByTestId('publish-to-listing').click();
  const folder = page.waitForEvent('download', { timeout: 30_000 });
  await page.getByTestId('listing-go').click();
  await folder;
  await expect(page.getByTestId('listing-made').locator('img')).toHaveCount(3);
  await expect.poll(() => page.getByTestId('listing-made').locator('img').evaluateAll((all) => all.every((i) => (i as HTMLImageElement).naturalWidth > 0))).toBe(true);
  expect(errors.filter((e) => !normal(e))).toEqual([]);
});
