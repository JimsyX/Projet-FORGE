import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect, type Page } from '@playwright/test';

const HOPE = 'http://localhost:4174/';
const BOREAL = 'http://localhost:4175/';

/** Relève toute requête qui sort de l'application (CDN, polices, images, API externes). */
function watchExternal(page: Page, origin: string): string[] {
  const out: string[] = [];
  page.on('request', (r) => {
    const url = r.url();
    if (!url.startsWith(origin) && !url.startsWith('data:') && !url.startsWith('blob:')) out.push(url);
  });
  return out;
}

test('Hope : fonctionne sans aucune ressource externe et reprend les anciennes données sans les effacer', async ({ page }) => {
  const external = watchExternal(page, HOPE);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('frigosmart_inventory', JSON.stringify([{ id: '9', name: 'Fromage de chèvre', location: 'Frigo', quantity: 2, unit: 'pcs', expiryDate: '2099-12-18', addedDate: '2026-12-01', userId: '1' }]));
  });
  await page.goto(HOPE);
  await expect(page.getByText('Bonjour, Famille')).toBeVisible();
  await expect(page.locator('img[alt="Avatar"]').first()).toHaveAttribute('src', /^data:image\/svg\+xml/);
  await page.getByText('Frigo').last().click();
  await expect(page.getByText('Fromage de chèvre')).toBeVisible();
  const keys = await page.evaluate(() => Object.keys(localStorage).sort());
  expect(keys).toEqual(expect.arrayContaining(['eco:hope:home:inventory', 'frigosmart_inventory']));
  expect(keys.filter((k) => k.startsWith('eco:') && !k.startsWith('eco:hope:'))).toEqual([]);
  // Les anciennes données sont toujours là, intactes.
  expect(await page.evaluate(() => localStorage.getItem('frigosmart_inventory'))).toContain('Fromage de chèvre');
  await page.reload();
  await page.getByText('Frigo').last().click();
  await expect(page.getByText('Fromage de chèvre')).toBeVisible();
  expect(await page.evaluate(() => document.fonts.check('16px "Plus Jakarta Sans"'))).toBe(true);
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test('Boreal : ludothèque des jeux de Forge, données isolées, aucune ressource externe', async ({ page }) => {
  const external = watchExternal(page, BOREAL);
  const dir = mkdtempSync(join(tmpdir(), 'boreal-'));
  const bundle = (name: string, type: string, version = '0.1.0') =>
    JSON.stringify({ $forgeBundle: 1, files: [{ path: 'forge.json', content: JSON.stringify({ $forge: 1, name, version, type, technologies: ['pixijs'] }) }, { path: 'README.md', content: `# ${name}\n\nUn jeu sous les aurores.\n` }] });
  const game = join(dir, 'aurore.forge.json');
  const music = join(dir, 'album.forge.json');
  const newer = join(dir, 'aurore-0.2.0.forge.json');
  writeFileSync(game, bundle('Aurore', 'game'));
  writeFileSync(music, bundle('Album', 'music'));
  writeFileSync(newer, bundle('Aurore', 'game', '0.2.0'));

  // Une donnée de Hope sur le même appareil : Boreal ne doit ni la lire ni la modifier.
  await page.addInitScript(() => {
    if (!localStorage.getItem('eco:hope:home:inventory')) localStorage.setItem('eco:hope:home:inventory', '{"v":1,"d":[]}');
  });
  await page.goto(BOREAL);
  await expect(page.getByText('Aucun jeu pour l’instant.')).toBeVisible();
  const input = page.getByLabel('Jeu ou archive de Forge');
  await input.setInputFiles(music);
  await expect(page.getByRole('status')).toContainText('n’est pas un jeu');
  await input.setInputFiles(game);
  await expect(page.getByRole('status')).toContainText('« Aurore » 0.1.0 rejoint la ludothèque');
  await input.setInputFiles(newer);
  await expect(page.getByRole('status')).toContainText('passe en version 0.2.0 (avant : 0.1.0)');
  await expect(page.getByRole('list', { name: 'Jeux de la ludothèque' }).getByRole('listitem')).toHaveCount(1);
  await expect(page.getByText('Un jeu sous les aurores.')).toBeVisible();

  await page.getByRole('button', { name: 'Retirer « Aurore »' }).click();
  await expect(page.getByText('Aucun jeu pour l’instant.')).toBeVisible();
  await page.getByRole('button', { name: 'Annuler' }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: /Aurore/ })).toBeVisible();

  const keys = await page.evaluate(() => Object.keys(localStorage).sort());
  expect(keys).toEqual(['eco:boreal:library:games', 'eco:hope:home:inventory']);
  expect(await page.evaluate(() => localStorage.getItem('eco:hope:home:inventory'))).toBe('{"v":1,"d":[]}');
  expect(external).toEqual([]);
});
