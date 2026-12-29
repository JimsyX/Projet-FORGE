import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readGame } from '../../packages/engine/src/game.ts';
import { APPEAR_COUNTS, APPEAR_GAME, APPEAR_PRINT, appearGame } from '../android/appear-game.ts';
import { withoutWebgpu } from './android.ts';
import { modelsReady } from './project.ts';

// Faire apparaître, tirer au sort, « seulement si… », une caméra qui reste fixe (14p-2) : la scène de référence
// finit dans le navigateur comme dans le moteur natif ; tout se règle dans Forge, dans des listes ; et le jeu
// prêt « La pluie de fruits » se joue jusqu'au record.

const BOREAL = 'http://localhost:4175/';
/** L'écriture d'un objet dans les listes de règles. */
const named = (name: string) => ({ label: `« ${name} »` });
// Même raison que pour la physique (physics.engine.spec.ts) : la CI dessine sans carte graphique.
test.use({ viewport: { width: 960, height: 540 } });

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}
async function type(field: Locator, text: string) {
  await field.fill(text);
  await field.press('Enter');
}
const playing = (page: Page) => expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
const counter = (page: Page, id: number) => page.locator(`[data-testid="play-counter"][data-counter="${id}"]`);
const value = async (page: Page, id: number) => Number(await counter(page, id).getAttribute('data-value'));

test('14p-2 : l’averse de référence finit comme dans le moteur natif, au bit près', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto(BOREAL);
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: 'averse.forgejeu', mimeType: 'application/zip', buffer: Buffer.from(appearGame()) });
  await page.getByRole('button', { name: `Jouer à « ${APPEAR_GAME} »` }).click();
  await playing(page);
  const end = page.getByTestId('play-end');
  await expect(end).toBeVisible({ timeout: 80_000 });
  await expect(end).toHaveAttribute('data-fingerprint', APPEAR_PRINT);
  await expect(page.getByTestId('play-counter')).toHaveText([`Attrapés : ${APPEAR_COUNTS[0]}`, `Loups : ${APPEAR_COUNTS[1]}`]);
  expect(errors).toEqual([]);
});

test('14p-2 : dans Forge, sans code, des pommes tombent du ciel au hasard ; joué, puis exporté', async ({ page }) => {
  test.setTimeout(90_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto('/#/moteur');
  await page.getByLabel(/Forcer WebGL2/).check();
  await page.getByTestId('engine-scene').selectOption('editeur');
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(page.locator('canvas.engine-canvas')).toHaveAttribute('data-engine-scene', 'editeur', { timeout: 20_000 });
  const add = async (kind: 'cube' | 'sphere', name: string, x: string, y: string) => {
    await page.getByTestId(`editor-add-${kind}`).click();
    await type(page.getByTestId('editor-name'), name);
    await type(page.getByTestId('editor-pos-x'), x);
    await type(page.getByTestId('editor-pos-y'), y);
  };
  await add('cube', 'Panier', '0', '0');
  await add('cube', 'Ciel', '0', '250');
  await add('sphere', 'Pomme', '300', '0');
  await page.getByTestId('rules-hero').selectOption({ label: 'Panier' });
  // La caméra suit le héros, comme toujours ; ici, elle restera fixe.
  await expect(page.getByTestId('rules-view')).toHaveValue('');
  await page.getByTestId('rules-view').selectOption({ label: 'elle reste fixe et montre toute la scène' });
  await page.getByTestId('rules-add-counter').click();

  // Toutes les 0,3 à 0,6 s, une pomme tombe du ciel ; « seulement si » il en manque encore.
  await page.getByTestId('rules-add').click();
  const rain = page.getByTestId('rule').nth(0);
  await rain.getByTestId('rule-when').selectOption('every');
  await rain.getByTestId('rule-when-random').check();
  await type(rain.getByTestId('rule-when-ms'), '0,3');
  await type(rain.getByTestId('rule-when-to'), '0,6');
  await rain.getByTestId('action-kind').selectOption('spawn');
  // Le héros ne se copie pas : il n'est pas proposé.
  await expect(rain.getByTestId('action-what').locator('option', { hasText: 'héros' })).toHaveCount(0);
  await rain.getByTestId('action-what').selectOption(named('Pomme'));
  await rain.getByTestId('action-at').selectOption(named('Ciel'));
  await rain.getByTestId('action-direction').selectOption({ label: 'vers le bas' });
  await type(rain.getByTestId('action-speed'), '3');
  await type(rain.getByTestId('action-most'), '4');
  await rain.getByTestId('rule-add-condition').click();
  await rain.getByTestId('condition-cmp').selectOption('atMost');
  await type(rain.getByTestId('condition-value'), '2');
  await expect(rain.getByTestId('rule-sentence')).toContainText('Quand toutes les 0,3 à 0,6 s, au hasard, seulement si');
  await expect(rain.getByTestId('rule-sentence')).toContainText('faire apparaître « Pomme » quelque part sur « Ciel », vers le bas à 3 m/s (4 à la fois au plus)');
  await expect(page.getByTestId('rules-models-hint')).toContainText('« Pomme » sert de modèle');

  // Attrapée : un point ; à trois, gagné.
  await page.getByTestId('rules-add').click();
  const caught = page.getByTestId('rule').nth(1);
  await caught.getByTestId('rule-when').selectOption('touch');
  await caught.getByTestId('rule-when-b').selectOption(named('Pomme'));
  await caught.getByTestId('action-kind').selectOption('hide');
  await caught.getByTestId('action-target').selectOption('it');
  await caught.getByTestId('rule-add-action').click();
  await caught.getByTestId('action-kind').nth(1).selectOption('count');
  await page.getByTestId('rules-add').click();
  const won = page.getByTestId('rule').nth(2);
  await won.getByTestId('rule-when').selectOption('counter');
  await type(won.getByTestId('rule-when-value'), '3');
  await won.getByTestId('action-kind').selectOption('end');
  await expect(page.getByTestId('rules')).toHaveAttribute('data-problems', '0');

  // Le même tirage à chaque partie, pour un défi.
  await expect(page.getByTestId('rules-seed-number')).toHaveCount(0);
  await page.getByTestId('rules-seed').check();
  await type(page.getByTestId('rules-seed-number'), '77');

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('editor-export-game').click()]);
  const play = readGame(new Uint8Array(await readFile(await download.path()))).scenes[0]!.play!;
  expect(play).toMatchObject({ seed: 77, view: 'scene' });
  expect(play.rules[0]).toMatchObject({
    when: { kind: 'every', ms: 300, to: 600 },
    if: [{ kind: 'counter', cmp: 'atMost', value: 2 }],
    actions: [{ kind: 'spawn', spread: true, velocity: [0, -3000, 0], most: 4 }],
  });

  // ▶ Jouer, sans toucher à rien : les pommes tombent sur le panier. Deux parties, le même tirage, la même fin.
  const prints: (string | null)[] = [];
  await page.getByTestId('editor-play').click();
  await playing(page);
  const end = page.getByTestId('play-end');
  for (let i = 0; i < 2; i++) {
    await expect(end).toHaveAttribute('data-win', 'true', { timeout: 30_000 });
    await expect(page.getByTestId('play-counter')).toHaveAttribute('data-value', '3');
    prints.push(await end.getAttribute('data-fingerprint'));
    await page.getByTestId('play-replay').click();
    await expect(end).toBeHidden();
  }
  expect(prints[0]).toMatch(/^[0-9a-f]{16}$/);
  expect(prints[1]).toBe(prints[0]);
  expect(errors).toEqual([]);
});

test('14p-2 : « La pluie de fruits », créée d’un geste, se joue jusqu’au record', async ({ page }) => {
  test.setTimeout(150_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto('/#/creer');
  await page.locator('[data-ready="pluie-de-fruits"]').getByTestId('ready-create').click();
  await expect(page.getByTestId('editor')).toHaveAttribute('data-editor-objects', '19', { timeout: 20_000 });
  await modelsReady(page);
  await expect(page.getByTestId('rules')).toHaveAttribute('data-rules', '19');
  await expect(page.getByTestId('rules')).toHaveAttribute('data-problems', '0');
  await expect(page.getByTestId('ready-ideas')).toContainText('Fais-en ton jeu');
  await expect(page.getByTestId('rules-view')).toHaveValue('scene');
  await expect(page.getByTestId('rules-seed')).not.toBeChecked();
  // On n'aura qu'une vie, pour finir plus vite.
  await type(page.getByTestId('rules-counter-start').nth(1), '1');

  await page.getByTestId('ready-play').click();
  await playing(page);
  await expect(counter(page, 1)).toHaveText('Points : 0');
  await expect(counter(page, 2)).toHaveText('Vies : 1');
  // Le panier va et vient : il attrape des fruits, puis, tôt ou tard, une bombe.
  const end = page.getByTestId('play-end');
  await expect
    .poll(
      async () => {
        for (const key of ['ArrowLeft', 'ArrowRight']) await page.keyboard.press(key, { delay: 700 });
        return end.isVisible();
      },
      { timeout: 120_000, intervals: [0] },
    )
    .toBe(true);
  await expect(end).toHaveAttribute('data-win', 'false');
  await expect(counter(page, 2)).toHaveText('Vies : 0');
  // Perdue, la partie compte quand même : c'est le score qui fait le record.
  const points = await value(page, 1);
  expect(points).toBeGreaterThanOrEqual(3);
  await expect(page.getByTestId('play-record')).toHaveText(`🏆 Record à battre · Points : ${points}`);
  expect(errors).toEqual([]);
});
