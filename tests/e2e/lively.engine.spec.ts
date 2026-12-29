import { readFile } from 'node:fs/promises';
import { devices, expect, test, type Locator, type Page } from '@playwright/test';
import { readGame } from '../../packages/engine/src/game.ts';
import { COINS_OBJECTS, COINS_PLAY } from '../android/coins-game.ts';
import { LIVELY_COUNTS, LIVELY_GAME, LIVELY_PRINT, livelyGame } from '../android/lively-game.ts';
import { withoutWebgpu } from './android.ts';

// Les personnages bougent (14p-4) : la parade de référence finit dans le navigateur comme dans le moteur
// natif ; dans Forge, une forme montre comment elle bouge, une pièce choisit son mouvement, un jeu neuf
// s'anime et un jeu déjà fait reste comme il était.

const BOREAL = 'http://localhost:4175/';
// Même raison que pour la physique (physics.engine.spec.ts) : la CI dessine sans carte graphique.
test.use({ viewport: { width: 960, height: 540 } });

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}
const playing = (page: Page) => expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
const shown = (page: Page) => expect(page.getByTestId('conception-view')).toHaveAttribute('data-preview', 'shown', { timeout: 20_000 });
const photo = (canvas: Locator) => canvas.screenshot();

test('14p-4 : la parade de référence finit comme dans le moteur natif, au bit près', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto(BOREAL);
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: 'parade.forgejeu', mimeType: 'application/zip', buffer: Buffer.from(livelyGame()) });
  await page.getByRole('button', { name: `Jouer à « ${LIVELY_GAME} »` }).click();
  await playing(page);
  const end = page.getByTestId('play-end');
  await expect(end).toBeVisible({ timeout: 80_000 });
  await expect(end).toHaveAttribute('data-fingerprint', LIVELY_PRINT);
  await expect(page.getByTestId('play-counter')).toHaveCount(LIVELY_COUNTS.length);
  for (const [i, count] of LIVELY_COUNTS.entries()) await expect(page.getByTestId('play-counter').nth(i)).toHaveAttribute('data-value', String(count));
  expect(errors).toEqual([]);
});

test('14p-4 : « Voir bouger » anime le chien puis le remet au repos ; posé dans la scène, il salue et saute de joie', async ({ page }) => {
  test.setTimeout(150_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto('/#/conception');
  await page.getByTestId('conception-phrase').fill('une chaise');
  await page.getByTestId('conception-go').click();
  await shown(page);
  // Rien ne bouge dans une chaise : pas de bouton.
  await expect(page.getByTestId('conception-move')).toHaveCount(0);
  await page.getByTestId('conception-phrase').fill('un chien');
  await page.getByTestId('conception-go').click();
  await expect(page.getByTestId('conception-object')).toHaveAttribute('data-family', 'jeu-chien');
  await shown(page);
  const move = page.getByTestId('conception-move');
  await expect(move).toBeVisible();
  const canvas = page.getByTestId('conception-view').locator('canvas');
  // Au repos, l'image ne change pas : rien n'est redessiné pour rien.
  // Au repos, l'image a toute sa finesse : avant, elle peut encore s'affiner (ADR-177).
  await expect(canvas).toHaveAttribute('data-resting', 'true', { timeout: 30_000 });
  let still = await photo(canvas);
  await expect.poll(async () => { const before = still; still = await photo(canvas); return before.equals(still); }).toBe(true);
  await move.click();
  // Le bouton est posé sur l'image : sans la souris dessus, il est comme au départ.
  await page.mouse.move(5, 5);
  await move.evaluate((b) => (b as HTMLElement).blur());
  await expect.poll(async () => (await photo(canvas)).equals(still)).toBe(false);
  // L'essai fini, il est exactement comme avant.
  await expect.poll(async () => (await photo(canvas)).equals(still), { timeout: 40_000 }).toBe(true);

  await page.getByTestId('conception-place').click();
  await expect(page.getByTestId('editor-name')).toHaveValue(/Chien/, { timeout: 20_000 });
  await page.getByTestId('rules-hero').selectOption({ label: 'Chien' });
  // Une scène neuve s'anime sans rien demander.
  await expect(page.getByTestId('rules-lively')).toBeChecked();
  await page.getByTestId('rules-add').click();
  const rule = page.getByTestId('rule').first();
  await rule.getByTestId('rule-when').selectOption('button');
  await rule.getByTestId('action-kind').selectOption('gesture');
  await expect(rule.getByTestId('action-gesture')).toHaveValue('cheer');
  await rule.getByTestId('rule-add-action').click();
  await rule.getByTestId('rule-action').nth(1).getByTestId('action-kind').selectOption('end');
  await expect(rule.getByTestId('rule-sentence')).toContainText('le héros saute de joie');
  await expect(page.getByTestId('rules')).toHaveAttribute('data-problems', '0');

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('editor-export-game').click()]);
  const play = readGame(new Uint8Array(await readFile(await download.path()))).scenes[0]!.play!;
  expect(play).toMatchObject({ lively: true, rules: [{ actions: [{ kind: 'gesture', gesture: 'cheer' }, { kind: 'end' }] }] });

  // ▶ Jouer : l'écran de fin attend que le saut de joie soit fini.
  await page.getByTestId('editor-play').click();
  await playing(page);
  const pressed = Date.now();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('play-end')).toBeVisible({ timeout: 40_000 });
  expect(Date.now() - pressed).toBeGreaterThan(700);
  expect(errors).toEqual([]);
});

test('14p-4 : une forme à soi : on choisit ce qui bouge, et on le voit bouger', async ({ page }) => {
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto('/#/conception/formes');
  await page.getByTestId('shape-built-in').locator('[data-family="tabouret"]').getByTestId('shape-duplicate').click();
  await page.getByTestId('shape-new-name').fill('Tabouret qui marche');
  await page.getByTestId('shape-create').click();
  await shown(page);
  await expect(page.getByTestId('conception-move')).toHaveCount(0);
  const moves = page.getByTestId('part-move');
  await expect(moves.first()).toHaveValue('');
  for (let i = 0; i < (await moves.count()); i++) await moves.nth(i).selectOption('leg');
  await expect(page.getByTestId('shape-issues')).toHaveCount(0);
  await expect(page.getByTestId('conception-move')).toBeVisible({ timeout: 20_000 });
  // Gardé : au retour, le choix est toujours là.
  await expect(page.getByTestId('shape-status')).toContainText('Gardée');
  await page.reload();
  await expect(moves.first()).toHaveValue('leg');
  expect(errors).toEqual([]);
});

test('14p-4 : un jeu déjà fait reste comme il était ; au téléphone, un seul toucher l’anime', async ({ browser }) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({ ...devices['Pixel 7'], baseURL: 'http://localhost:4173/' });
  const page = await context.newPage();
  await withoutWebgpu(page);
  const errors = watch(page);
  const [key, text] = ['forge.engine.scene.v1', JSON.stringify({ format: 'forge-scene', version: 2, objects: COINS_OBJECTS, play: COINS_PLAY })];
  await page.addInitScript(([k, v]) => localStorage.getItem(k) ?? localStorage.setItem(k, v), [key, text] as const);
  const saved = async () => JSON.parse((await page.evaluate((k) => localStorage.getItem(k), key))!);
  await page.goto('/#/moteur');
  await page.getByLabel(/Forcer WebGL2/).check();
  await page.getByTestId('engine-scene').selectOption('editeur');
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(page.getByTestId('rule')).toHaveCount(4, { timeout: 20_000 });
  const lively = page.getByTestId('rules-lively');
  await expect(lively).not.toBeChecked();
  // Une modification ne l'anime pas à son insu.
  await page.getByTestId('rule').nth(3).getByTestId('rule-up').tap();
  await expect.poll(async () => (await saved()).play.rules[2].when.kind).toBe(COINS_PLAY.rules[3]!.when.kind);
  expect((await saved()).play.lively).toBeUndefined();
  await lively.tap();
  await expect(lively).toBeChecked();
  await expect.poll(async () => (await saved()).play.lively).toBe(true);
  expect((await saved()).version).toBe(10);
  // Un geste se choisit au doigt, sans que la page déborde.
  await page.getByTestId('rule').first().getByTestId('rule-add-action').tap();
  const action = page.getByTestId('rule').first().getByTestId('rule-action').last();
  await action.getByTestId('action-kind').selectOption('gesture');
  await action.getByTestId('action-gesture').selectOption('wave');
  await expect(page.getByTestId('rules')).toHaveAttribute('data-problems', '0');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(412);
  await context.close();
  expect(errors).toEqual([]);
});
