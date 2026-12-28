import { devices, expect, test, type Page } from '@playwright/test';
import { COINS_OBJECTS, COINS_PLAY } from '../android/coins-game.ts';
import { GAIT_COUNTS, GAIT_GAME, GAIT_PRINT, gaitGame } from '../android/gait-game.ts';
import { withoutWebgpu } from './android.ts';

// Marcher juste (14q-4) : la montée de référence finit dans le navigateur comme dans le moteur natif ; dans Forge,
// la pente et l'escalier se posent d'un toucher, un jeu neuf marche juste et un jeu d'avant garde sa marche.

const BOREAL = 'http://localhost:4175/';
const SCENE = 'forge.engine.scene.v1';
// Même raison que pour la physique (physics.engine.spec.ts) : la CI dessine sans carte graphique.
test.use({ viewport: { width: 960, height: 540 } });

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}
async function openEditor(page: Page) {
  await withoutWebgpu(page);
  await page.goto('/#/moteur');
  await page.getByLabel(/Forcer WebGL2/).check();
  await page.getByTestId('engine-scene').selectOption('editeur');
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(page.getByTestId('editor')).toBeVisible({ timeout: 20_000 });
}
const saved = async (page: Page) => JSON.parse((await page.evaluate((k) => localStorage.getItem(k), SCENE)) ?? '{}');

test('14q-4 : la montée finit comme dans le moteur natif, au bit près', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto(BOREAL);
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: 'montee.forgejeu', mimeType: 'application/zip', buffer: Buffer.from(gaitGame()) });
  await page.getByRole('button', { name: `Jouer à « ${GAIT_GAME} »` }).click();
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  const end = page.getByTestId('play-end');
  await expect(end).toBeVisible({ timeout: 80_000 });
  await expect(end).toHaveAttribute('data-fingerprint', GAIT_PRINT);
  for (const [i, count] of GAIT_COUNTS.entries()) await expect(page.getByTestId('play-counter').nth(i)).toHaveAttribute('data-value', String(count));
  expect(errors).toEqual([]);
});

test('14q-4 : au téléphone, une pente et un escalier se posent d’un toucher ; un jeu neuf marche juste', async ({ browser }) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({ ...devices['Pixel 7'], baseURL: 'http://localhost:4173/' });
  const page = await context.newPage();
  const errors = watch(page);
  await openEditor(page);
  await page.getByTestId('editor-add-ramp').tap();
  await page.getByTestId('editor-add-stairs').tap();
  await expect(page.getByTestId('editor')).toHaveAttribute('data-editor-objects', '2');
  await expect.poll(async () => (await saved(page)).objects?.map((o: { kind: string; name: string }) => [o.kind, o.name])).toEqual([
    ['ramp', 'Pente'],
    ['stairs', 'Escalier'],
  ]);
  expect((await saved(page)).version).toBe(13);
  // Un jeu neuf : la marche naturelle, sans parler de « comme avant ».
  const gait = page.getByTestId('rules-gait');
  await expect(gait).toHaveValue('smooth');
  await expect(gait.locator('option')).toHaveCount(2);
  await expect(page.getByTestId('rules-gait-hint')).toHaveCount(0);
  await page.getByTestId('rules-hero').selectOption({ label: 'Pente' });
  await gait.selectOption('quick');
  await expect.poll(async () => (await saved(page)).play?.gait).toBe('quick');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(412);
  await context.close();
  expect(errors).toEqual([]);
});

test('14q-4 : un jeu déjà fait garde sa marche ; il peut en changer, et revenir', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = watch(page);
  const text = JSON.stringify({ format: 'forge-scene', version: 2, objects: COINS_OBJECTS, play: COINS_PLAY });
  await page.addInitScript(([k, v]) => localStorage.getItem(k) ?? localStorage.setItem(k, v), [SCENE, text] as const);
  await openEditor(page);
  await expect(page.getByTestId('rule')).toHaveCount(4, { timeout: 20_000 });
  const gait = page.getByTestId('rules-gait');
  await expect(gait).toHaveValue('before');
  await expect(gait.locator('option')).toHaveCount(3);
  // Un escalier posé dans ce jeu : Forge dit quoi choisir, sans rien changer tout seul.
  await page.getByTestId('editor-add-stairs').click();
  await expect(page.getByTestId('rules-gait-hint')).toContainText('naturelle');
  expect((await saved(page)).play.gait).toBeUndefined();
  await gait.selectOption('smooth');
  await expect(page.getByTestId('rules-gait-hint')).toHaveCount(0);
  await expect.poll(async () => (await saved(page)).play.gait).toBe('smooth');
  await page.getByTestId('editor-undo').click();
  await gait.selectOption('before');
  await expect.poll(async () => (await saved(page)).play.gait).toBeUndefined();
  expect((await saved(page)).version).toBe(2);
  expect(errors).toEqual([]);
});
