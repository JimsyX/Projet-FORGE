import { expect, test, type Page } from '@playwright/test';
import { flashGame, loveGame, scratchGame } from '../../packages/web-app/test/played.ts';
import { raceGame } from './race-game.ts';
import { outside, playSquares, trialApp, trialResults, zipFile } from './web-app.ts';

// La ludothèque, dans Forge (échange BoréalFX ↔ ludothèque) : le même code que l'application BoréalFX, dont les
// parcours restent ceux d'avant. Ici : ce qui est propre à Forge, dans un navigateur, puis installé.

const PICK = 'Jeu web (.zip, .html), Flash (.swf), LÖVE (.love), Scratch (.sb3), jeu ou archive de Forge';
const card = (page: Page, name: string) => page.getByRole('list', { name: 'Jeux de la ludothèque' }).getByRole('listitem').filter({ hasText: name });

async function add(page: Page, file: Parameters<ReturnType<Page['getByLabel']>['setInputFiles']>[0], name: string) {
  await page.getByLabel(PICK).setInputFiles(file);
  await expect(page.getByRole('status')).toContainText(`« ${name} »`);
  await expect(card(page, name)).toBeVisible();
}

test('dans le menu de Forge : ajouter un jeu de Forge et un jeu web, jouer, garder la partie, annuler un retrait', async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  // Le jeu d'essai tente exprès ce que sa boîte refuse (« sandboxed ») : ce sont ses erreurs, pas celles de Forge.
  page.on('pageerror', (e) => !e.message.includes('sandboxed') && errors.push(e.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'Ouvrir le menu' }).click();
  await page.getByRole('link', { name: 'Ludothèque' }).click();
  await expect(page.getByRole('heading', { name: 'Ludothèque', level: 1 })).toBeVisible();
  await expect(page.getByText('Aucun jeu pour l’instant.')).toBeVisible();
  // L'accueil, lui, cherche l'IA de l'ordinateur (127.0.0.1).
  const asked = outside(page);

  await add(page, zipFile(raceGame(), 'la-course.forgejeu'), 'La course');
  await page.getByRole('button', { name: 'Jouer à « La course »' }).click();
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 30_000 });
  await page.getByRole('button', { name: '← Ludothèque' }).first().click();
  await expect(page.getByTestId('player')).toHaveCount(0);

  await add(page, zipFile((await trialApp()).zip), 'Essai & compagnie');
  await page.screenshot({ path: info.outputPath('ludotheque.png') });
  await page.getByRole('button', { name: 'Jouer à « Essai & compagnie »' }).click();
  const box = page.frameLocator('[data-testid="web-player"] iframe');
  expect(await trialResults(box)).toEqual([]);
  await box.getByRole('button', { name: '0 clic(s)' }).click();
  await page.getByRole('button', { name: '← Ludothèque' }).click();
  await expect(page.getByTestId('web-player')).toHaveCount(0);

  // Retiré, puis remis : avec sa partie.
  await page.getByRole('button', { name: 'Retirer « Essai & compagnie »' }).click();
  await expect(card(page, 'Essai & compagnie')).toHaveCount(0);
  await page.getByRole('button', { name: 'Annuler' }).click();
  await expect(card(page, 'Essai & compagnie')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Jouer à « Essai & compagnie »' }).click();
  await expect(box.getByRole('button', { name: '1 clic(s)' })).toBeVisible({ timeout: 15_000 });

  // Rangé chez Forge, et nulle part ailleurs.
  const places = await page.evaluate(async () => ({ bases: (await indexedDB.databases()).map((d) => d.name!), keys: Object.keys(localStorage) }));
  expect(places.keys.filter((k) => !k.startsWith('eco:forge:'))).toEqual([]);
  expect(places.bases.filter((b) => b.startsWith('eco-boreal'))).toEqual([]);
  expect(asked).toEqual([]);
  expect(errors).toEqual([]);
});

test('Flash, LÖVE et Scratch se jouent dans la page de Forge', async ({ page }) => {
  test.setTimeout(90_000);
  for (const [file, name] of [
    [zipFile(flashGame(), 'Carres.swf'), 'Carres'],
    [zipFile(loveGame(), 'carres.love'), 'Carrés LÖVE'],
    [zipFile(scratchGame(), 'Carres-Scratch.sb3'), 'Carres Scratch'],
  ] as const) {
    await test.step(name, async () => {
      await page.goto('/#/ludotheque');
      await add(page, file, name);
      await page.getByRole('button', { name: `Jouer à « ${name} »` }).click();
      await playSquares(page, 1);
      await page.getByRole('button', { name: '← Ludothèque' }).click();
      await expect(page.getByTestId('web-player')).toHaveCount(0);
    });
  }
});

test('Forge installé, sur un téléphone : le jeu s’ouvre dans sa fenêtre, avec son lecteur et ses touches à l’écran', async ({ browser }, info) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  // Un faux backend, comme dans web-app.engine.spec.ts ; la vraie fenêtre est essayée par le test de fumée.
  await page.addInitScript(() => {
    const asked: unknown[] = [];
    const store = (key: string) => `base:${key}`;
    const commands: Record<string, (args: any) => unknown> = {
      storage_get: ({ key }) => localStorage.getItem(store(key)),
      storage_set: ({ key, value }) => localStorage.setItem(store(key), value),
      storage_delete: ({ key }) => localStorage.removeItem(store(key)),
      storage_keys: ({ prefix }) => Object.keys(localStorage).filter((k) => k.startsWith(store(prefix))).map((k) => k.slice(5)),
      control_authorize: () => null,
      app_ready: () => null,
      ai_cloud_list: () => [],
      web_game_open: (args) => void asked.push(args),
    };
    const invoke = async (command: string, args: unknown) => {
      if (!commands[command]) throw { code: 'invalid', message: `commande inconnue : ${command}` };
      return commands[command](args ?? {});
    };
    Object.assign(window, { askedToBackend: asked, __TAURI_INTERNALS__: { invoke } });
  });
  const asked = () => page.evaluate(() => (window as unknown as { askedToBackend: unknown[] }).askedToBackend);

  for (const [turn, [file, name, project]] of (
    [
      [zipFile(loveGame(), 'carres.love'), 'Carrés LÖVE', 'game_carre-s-lo-ve'],
      [zipFile(flashGame(), 'Carres.swf'), 'Carres', 'game_carres'],
      [zipFile(scratchGame(), 'Carres-Scratch.sb3'), 'Carres Scratch', 'game_carres-scratch'],
    ] as const
  ).entries()) {
    await test.step(name, async () => {
      await page.goto('/#/ludotheque');
      await page.reload();
      await add(page, file, name);
      if (!turn) await page.screenshot({ path: info.outputPath('telephone.png'), fullPage: true });
      await page.getByRole('button', { name: `Jouer à « ${name} »` }).tap();
      await expect.poll(asked).toEqual([{ project, name }]);
      await expect(page.locator('iframe')).toHaveCount(0);

      const own = await context.newPage();
      const sent = outside(own);
      await own.goto(`/jeu.html?projet=${project}`);
      const box = own.frameLocator('main iframe');
      const space = box.getByRole('button', { name: 'Espace', exact: true });
      if (name === 'Carres') await box.getByRole('button', { name: 'Montrer les touches' }).tap({ timeout: 20_000 });
      await expect(space).toBeVisible({ timeout: 20_000 });
      if (!turn) await own.screenshot({ path: info.outputPath('fenetre.png') });
      await playSquares(own, 1, { view: own.locator('main'), space: () => space.tap() });
      // Les touches se cachent, et ce choix se retrouve à la prochaine ouverture.
      await box.getByRole('button', { name: 'Cacher les touches' }).tap();
      await expect(space).toBeHidden();
      await own.evaluate(() => window.ecoFermer!());
      await expect(own.locator('html')).toHaveAttribute('data-ferme', 'oui');
      await own.close();
      expect(sent).toEqual([]);

      await page.getByRole('button', { name: `Jouer à « ${name} »` }).tap();
      await expect.poll(asked).toHaveLength(2);
      const again = await context.newPage();
      await again.goto(`/jeu.html?projet=${project}`);
      await expect(again.frameLocator('main iframe').getByRole('button', { name: 'Montrer les touches' })).toBeVisible({ timeout: 20_000 });
      await expect(again.frameLocator('main iframe').getByRole('button', { name: 'Espace', exact: true })).toBeHidden();
      await again.close();
    });
  }

  // D'autres touches, choisies sur la carte du jeu.
  await page.getByRole('button', { name: 'Choisir les touches à l’écran de « Carres Scratch »' }).tap();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'X', exact: true }).tap();
  await sheet.getByRole('button', { name: 'C’est bon' }).tap();
  await page.reload();
  await page.getByRole('button', { name: 'Choisir les touches à l’écran de « Carres Scratch »' }).tap();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'X', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await context.close();
});
