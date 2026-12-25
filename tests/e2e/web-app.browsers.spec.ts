import { existsSync } from 'node:fs';
import { brotliCompressSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { packZip } from '../../packages/web-app/test/zip.ts';
import { probe } from './web-app-probe.ts';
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
    // Firefox et WebKit ne se lancent pas toujours là où l'on écrit : en cas d'échec, l'essai dit ce que la page a vu.
    const seen: string[] = [];
    page.on('pageerror', (e) => seen.push(`erreur : ${e}`));
    page.on('console', (m) => m.type() === 'error' && seen.push(`console : ${m.text()}`));
    page.on('request', (r) => !r.url().startsWith('blob:') && seen.push(`demande : ${r.url()}`));
    page.on('requestfinished', (r) => !r.url().startsWith('blob:') && seen.push(`reçu : ${r.url()}`));
    page.on('requestfailed', (r) => !r.url().startsWith('blob:') && seen.push(`refusé : ${r.url()} (${r.failure()?.errorText})`));
    const add = async (zip: Uint8Array, name: string) => {
      await page.goto('http://localhost:4175/');
      await page.getByLabel('Jeu web (.zip, .html), jeu ou archive de Forge').setInputFiles(zipFile(zip));
      await expect(page.getByRole('status')).toContainText(`« ${name} » rejoint la ludothèque`).catch(async (e: Error) => {
        const said = await probe(browser, page, async (p) => {
          await p.getByLabel('Jeu web (.zip, .html), jeu ou archive de Forge').setInputFiles(zipFile(zip));
          return p.getByRole('status').innerText({ timeout: 4_000 });
        });
        throw new Error([e.message, 'La page a vu :', ...seen.slice(-12), 'La sonde dit :', ...said].join('\n'));
      });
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
      // Sa base de données aussi est revenue : l'essai compare ses deux compteurs.
      expect(await trialResults(box)).toEqual([]);
    });

    await test.step('un fichier compressé pour l’hébergeur (Unity)', async () => {
      const code = new Uint8Array(brotliCompressSync('document.querySelector("p").textContent = "moteur prêt"'));
      await add(packZip({ 'index.html': '<title>Compressé</title><p></p><script src="Build/a.loader.js"></script><script src="Build/a.framework.js.br"></script>', 'Build/a.loader.js': '1', 'Build/a.framework.js.br': code }), 'Compressé');
      await expect(box.locator('p')).toHaveText('moteur prêt');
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
