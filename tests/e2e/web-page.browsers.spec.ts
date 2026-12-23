import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { withoutWebgpu } from './android.ts';
import { adventure, openGame, openPublish, resumes, savePage, win } from './web-page.ts';

// Le même fichier, publié par Forge, s'ouvre dans les trois familles de navigateurs (14l-1) :
// Chromium (Chrome, Edge, Opera…), Firefox et WebKit (Safari), hors ligne, et la partie est gardée.
//
// Firefox et WebKit demandent un écran pour dessiner en 3D sans carte graphique : la CI lance ce
// projet avec « xvfb-run ». Sur un poste où ils ne sont pas installés, le test est sauté et le dit ;
// en CI, il échoue.
//
// Hors ligne : Chromium et Firefox simulent un réseau coupé. Dans WebKit, cette simulation de Playwright
// refuse aussi les fichiers de l'appareil (« WebKit encountered an internal error ») ; là, la preuve est
// que la page ne demande rien : une seule demande au réseau, et `openGame` la note comme un problème.

const ENGINES = ['chromium', 'firefox', 'webkit'] as const;

test('14l-1 · trois navigateurs : la page publiée se joue hors ligne et garde la partie', async ({ page, playwright }, info) => {
  test.setTimeout(240_000);
  await withoutWebgpu(page);
  await openPublish(page, adventure());
  const path = info.outputPath('jeu.html');
  await savePage(page, 'go', path);
  const url = pathToFileURL(path).href;

  const missing: string[] = [];
  for (const engine of ENGINES) {
    if (!process.env.CI && !existsSync(playwright[engine].executablePath())) {
      missing.push(engine);
      continue;
    }
    await test.step(engine, async () => {
      const browser = await playwright[engine].launch({
        headless: engine === 'chromium',
        args: engine === 'chromium' ? ['--enable-unsafe-swiftshader'] : [],
        // Firefox refuse la 3D sur une carte logicielle, comme celle de la CI, sauf si on le lui demande.
        ...(engine === 'firefox' ? { firefoxUserPrefs: { 'webgl.force-enabled': true } } : {}),
      });
      const context = await browser.newContext({ offline: engine !== 'webkit', viewport: { width: 1000, height: 700 } });
      const first = await openGame(context, url);
      await expect(first.page.getByTestId('player')).toHaveAttribute('data-player-api', 'webgl2');
      await first.page.getByTestId('level-next').click();
      await win(first.page);
      await first.page.close();
      const again = await openGame(context, url);
      await resumes(again.page);
      expect([...first.problems, ...again.problems], engine).toEqual([]);
      await browser.close();
    });
  }
  test.skip(missing.length > 0, `pas installés ici : ${missing.join(', ')}`);
});
