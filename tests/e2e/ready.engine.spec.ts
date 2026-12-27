import { readFile } from 'node:fs/promises';
import { devices, expect, test, type Page } from '@playwright/test';
import { readGame } from '../../packages/engine/src/game.ts';
import { withoutWebgpu } from './android.ts';
import { keptLevels } from './project.ts';

// Un jeu prêt à modifier (14p-1) : « La chasse au trésor », créée d'un geste, jouée pour de vrai, modifiée,
// exportée, et rouverte dans Boreal. Ses fantômes vont et viennent, poursuivent, et un coffre s'enfuit.

const BOREAL = 'http://localhost:4175/';
const [COINS, LIVES, TIME] = [1, 2, 3];

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}
const counter = (page: Page, id: number) => page.locator(`[data-testid="play-counter"][data-counter="${id}"]`);
const value = async (page: Page, id: number) => Number(await counter(page, id).getAttribute('data-value'));
const editor = (page: Page) => page.getByTestId('editor');
const playing = (page: Page) => expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });

/** « Créer ce jeu » : renvoie le numéro du projet, sa scène ouverte dans l'éditeur. */
async function create(page: Page): Promise<string> {
  await page.goto('/#/creer');
  await page.locator('[data-ready="chasse-au-tresor"]').getByTestId('ready-create').click();
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '29', { timeout: 20_000 });
  return decodeURIComponent(/#\/moteur\/editeur\/([^/]+)/.exec(page.url())![1]!);
}
/** Garde ces flèches enfoncées jusqu'à ce que ce compteur atteigne cette valeur. */
async function go(page: Page, keys: string[], id: number, atLeast: number) {
  for (const k of keys) await page.keyboard.down(k);
  await expect.poll(() => value(page, id), { timeout: 20_000 }).toBeGreaterThanOrEqual(atLeast);
  for (const k of keys) await page.keyboard.up(k);
}

test('14p-1 : créé d’un geste, le jeu se joue ; le niveau 1 se gagne et ouvre le suivant', async ({ page }) => {
  test.setTimeout(150_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  const id = await create(page);
  // Tout est là : trois niveaux, aucun modèle qui manque, aucune règle à reprendre.
  await expect(page.getByTestId('level-tab')).toHaveText(['1. La clairière', '2. La forêt', '3. Les ruines']);
  await expect(page.getByTestId('editor-missing')).toHaveCount(0);
  await expect(page.getByTestId('rules')).toHaveAttribute('data-rules', '6');
  await expect(page.getByTestId('rules')).toHaveAttribute('data-problems', '0');
  await expect(page.getByTestId('ready-ideas')).toContainText('Fais-en ton jeu');

  await page.getByTestId('ready-play').click();
  await expect(page).toHaveURL(new RegExp(`#/jouer/${id}$`));
  await playing(page);
  await expect(counter(page, COINS)).toHaveText('Trésors : 0');
  await expect(counter(page, LIVES)).toHaveText('Vies : 3');

  // Le long des haies, aucun fantôme ne passe : quatre pièces.
  await go(page, ['ArrowUp'], COINS, 1);
  await go(page, ['ArrowRight'], COINS, 3);
  await go(page, ['ArrowDown'], COINS, 4);
  await expect(counter(page, LIVES)).toHaveText('Vies : 3');
  // La cinquième est au milieu, derrière un fantôme qui va et vient. Attrapé : le héros revient à sa place
  // (avec ses pièces), les fantômes aussi ; tout droit, le chemin est alors libre.
  const end = page.getByTestId('play-end');
  for (let tries = 0; tries < 3 && !(await end.isVisible()); tries++) {
    const lives = await value(page, LIVES);
    const keys = lives === 3 ? ['ArrowLeft'] : ['ArrowRight'];
    for (const k of keys) await page.keyboard.down(k);
    await expect.poll(async () => (await end.isVisible()) || (await value(page, LIVES)) < lives, { timeout: 6_000 }).toBe(true).catch(() => undefined);
    for (const k of keys) await page.keyboard.up(k);
    if (lives < 3 || (await value(page, LIVES)) < lives) continue;
    await page.keyboard.down('ArrowUp');
    await page.keyboard.down('ArrowRight');
    await expect.poll(async () => (await end.isVisible()) || (await value(page, LIVES)) < lives, { timeout: 6_000 }).toBe(true).catch(() => undefined);
    await page.keyboard.up('ArrowUp');
    await page.keyboard.up('ArrowRight');
  }
  await expect(end).toHaveAttribute('data-win', 'true');
  await expect(page.getByTestId('play-end-text')).toHaveText('Tous les trésors sont à toi !');
  expect(await value(page, COINS)).toBe(5);

  // Le niveau 2 : les trésors et les vies repartent, le temps continue.
  const time = await value(page, TIME);
  await page.getByTestId('play-next').click();
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-level', 'niveau-2', { timeout: 20_000 });
  await expect(counter(page, COINS)).toHaveText('Trésors : 0');
  await expect(counter(page, LIVES)).toHaveText('Vies : 3');
  expect(await value(page, TIME)).toBeGreaterThanOrEqual(time);
  expect(errors).toEqual([]);
});

test('14p-1 : le jeu se modifie comme une scène faite à la main, et Boreal le joue', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  const id = await create(page);

  // « Ajoute une pièce » : la copie est encore une pièce (même groupe), et le but passe à 6.
  await page.getByTestId('editor-objects').getByRole('option', { name: 'Pièce 5' }).click();
  await page.getByTestId('editor-duplicate').click();
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '30');
  const goal = page.getByTestId('rule').nth(3);
  await expect(goal).toContainText('Quand Trésors atteint au moins 5');
  await goal.getByTestId('rule-when-value').fill('6');
  await goal.getByTestId('rule-when-value').press('Enter');
  await expect(goal).toContainText('Quand Trésors atteint au moins 6');
  // « Rends les fantômes plus rapides ».
  const start = page.getByTestId('rule').nth(0);
  await start.getByTestId('action-speed').nth(1).fill('2');
  await start.getByTestId('action-speed').nth(1).press('Enter');
  await expect(start).toContainText('à 2 m/s');

  // Les idées se cachent pour de bon.
  await page.getByTestId('ready-ideas-hide').click();
  await expect(page.getByTestId('ready-ideas')).toHaveCount(0);
  await expect.poll(async () => (await keptLevels(page))[id]?.ready).toBeUndefined();
  await page.reload();
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '30', { timeout: 20_000 });
  await expect(page.getByTestId('ready-ideas')).toHaveCount(0);

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('editor-export-game').click()]);
  const bytes = await readFile(await download.path());
  const game = readGame(new Uint8Array(bytes));
  expect(game.scenes.map((s) => s.name)).toEqual(['La clairière', 'La forêt', 'Les ruines']);
  const added = game.scenes[0]!.objects.at(-1)!;
  expect(added).toMatchObject({ group: 'Pièce', body: 'ghost', kind: 'asset' });
  expect(game.record).toEqual({ counter: 'Secondes', best: 'low' });

  // Dans Boreal : le même jeu, avec ses modèles, ses sons et sa sauvegarde.
  await page.goto(BOREAL);
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: 'chasse.forgejeu', mimeType: 'application/zip', buffer: bytes });
  await page.getByRole('button', { name: 'Jouer à « Ma chasse au trésor »' }).click();
  await playing(page);
  await go(page, ['ArrowUp'], COINS, 1);
  await expect(counter(page, LIVES)).toHaveText('Vies : 3');
  expect(errors).toEqual([]);
});

test('14p-1 : dans les ruines, un fantôme rouge vient chercher le héros', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  const id = await create(page);
  await page.goto(`/#/jouer/${id}/niveau-3`);
  await playing(page);
  await expect(page.getByTestId('play-message')).toHaveText('Attrape aussi le coffre… il court !');
  // Par petits pas, en attendant à chaque arrêt : dès que le héros est assez près, c'est le fantôme qui vient.
  await expect
    .poll(
      async () => {
        await page.keyboard.press('ArrowUp', { delay: 200 });
        await page.waitForTimeout(600);
        return value(page, LIVES);
      },
      { timeout: 60_000, intervals: [0] },
    )
    .toBe(2);
  await expect(page.getByTestId('play-message')).toHaveText('Attrapé !');
  expect(errors).toEqual([]);
});

test('14p-1 : la carte du jeu et ses idées tiennent sur un téléphone', async ({ browser }) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await context.newPage();
  await withoutWebgpu(page);
  const errors = watch(page);
  await create(page);
  await expect(page.getByTestId('ready-ideas')).toBeVisible();
  await page.goto('/#/creer');
  await expect(page.getByTestId('ready-game')).toHaveCount(3);
  for (const card of await page.getByTestId('ready-game').all()) await expect(card.getByTestId('ready-create')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
  await context.close();
});
