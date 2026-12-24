import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { HOSTILE_RESULTS, hostileApp, neighbour, trialApp, trialResults, zipFile } from './web-app.ts';

// La boîte des jeux web (15-1) dans les trois familles de navigateurs : Chromium, Firefox et WebKit (Safari,
// donc aussi tous les navigateurs d'un iPhone). Les mêmes essais de technologies, et le même jeu hostile : la
// boîte est tenue par le navigateur, elle doit donc être éprouvée dans chacun.
//
// Comme web-page.browsers.spec.ts : sauté, en le disant, si un navigateur n'est pas installé ; jamais en CI.

const ENGINES = ['chromium', 'firefox', 'webkit'] as const;

for (const engine of ENGINES) {
  test(`15-1 · ${engine} : un jeu web se joue, garde sa progression, et ne sort pas de sa boîte`, async ({ playwright }) => {
    test.setTimeout(120_000);
    test.skip(!process.env.CI && !existsSync(playwright[engine].executablePath()), `pas installé ici : ${engine}`);
    const browser = await playwright[engine].launch({
      headless: engine === 'chromium',
      args: engine === 'chromium' ? ['--enable-unsafe-swiftshader'] : [],
      ...(engine === 'firefox' ? { firefoxUserPrefs: { 'webgl.force-enabled': true } } : {}),
    });
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    const add = async (zip: Uint8Array, name: string) => {
      await page.goto('http://localhost:4175/');
      await page.getByLabel('Jeu web (.zip), jeu ou archive de Forge').setInputFiles(zipFile(zip));
      await expect(page.getByRole('status')).toContainText(`« ${name} » rejoint la ludothèque`);
      await page.getByRole('button', { name: `Jouer à « ${name} »` }).click();
    };
    const box = page.frameLocator('[data-testid="web-player"] iframe');

    await test.step('le projet d’essai', async () => {
      await add((await trialApp()).zip, 'Essai & compagnie');
      expect(await trialResults(box)).toEqual([]);
      await box.getByRole('button', { name: '0 clic(s)' }).click();
      await page.getByRole('button', { name: '← Ludothèque' }).click();
      await expect(page.getByTestId('web-player')).toHaveCount(0);
      await page.reload();
      await page.getByRole('button', { name: /^Jouer à/ }).click();
      await expect(box.getByRole('button', { name: '1 clic(s)' })).toBeVisible({ timeout: 15_000 });
    });

    await test.step('le jeu hostile', async () => {
      const there = await neighbour();
      await add(hostileApp(there.address), 'Voleur');
      const said = box.locator('#dit');
      await expect(said).toContainText('accueil', { timeout: 15_000 });
      expect(JSON.parse((await said.textContent())!)).toMatchObject(HOSTILE_RESULTS);
      // Parti vers le serveur voisin, il est ramené chez lui ; et le serveur n'a rien reçu.
      await expect(page.getByTestId('web-remark')).toContainText(new URL(there.address).host);
      await page.waitForTimeout(4_000);
      await expect(said).toContainText('accueil', { timeout: 10_000 });
      expect(page.url()).toBe('http://localhost:4175/');
      expect(there.got).toEqual([]);
      await there.close();
    });
    await browser.close();
  });
}
