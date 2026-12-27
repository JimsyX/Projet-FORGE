import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readGame } from '../../packages/engine/src/game.ts';
import { STEER_CAUGHT, STEER_GAME, STEER_PRINT, steerGame } from '../android/steer-game.ts';
import { withoutWebgpu } from './android.ts';

// Poursuivre, fuir, aller et venir, se tourner vers où l'on va (14p-1) : la scène de référence finit dans le
// navigateur comme dans le moteur natif, au bit près ; et ces actions se règlent dans Forge, dans des listes.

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

test('14p-1 : la meute de référence finit comme dans le moteur natif, au bit près', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto(BOREAL);
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: 'meute.forgejeu', mimeType: 'application/zip', buffer: Buffer.from(steerGame()) });
  await page.getByRole('button', { name: `Jouer à « ${STEER_GAME} »` }).click();
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  const end = page.getByTestId('play-end');
  await expect(end).toBeVisible({ timeout: 60_000 });
  await expect(end).toHaveAttribute('data-fingerprint', STEER_PRINT);
  await expect(page.getByTestId('play-counter')).toHaveText(`Touché : ${STEER_CAUGHT}`);
  expect(errors).toEqual([]);
});

test('14p-1 : dans Forge, sans code, un loup poursuit et un garde fait sa ronde ; joué, puis exporté', async ({ page }) => {
  test.setTimeout(90_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto('/#/moteur');
  await page.getByLabel(/Forcer WebGL2/).check();
  await page.getByTestId('engine-scene').selectOption('editeur');
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(page.locator('canvas.engine-canvas')).toHaveAttribute('data-engine-scene', 'editeur', { timeout: 20_000 });
  const add = async (name: string, x: string, z: string) => {
    await page.getByTestId('editor-add-cube').click();
    await type(page.getByTestId('editor-name'), name);
    await type(page.getByTestId('editor-pos-x'), x);
    await type(page.getByTestId('editor-pos-z'), z);
  };
  await add('Héros', '0', '0');
  await add('Loup', '300', '0');
  await add('Garde', '-300', '-300');
  await page.getByTestId('rules-hero').selectOption({ label: 'Héros' });
  await page.getByTestId('rules-hero-turn').check();

  // Au départ : le loup poursuit le héros, le garde va et vient sur 2 m vers la droite.
  await page.getByTestId('rules-add').click();
  const first = page.getByTestId('rule').nth(0);
  const [wolf, guard] = [first.getByTestId('rule-action').nth(0), first.getByTestId('rule-action').nth(1)];
  await wolf.getByTestId('action-kind').selectOption('chase');
  // Le héros n'est pas proposé (c'est le joueur qui le conduit), et on poursuit une seule chose.
  await expect(wolf.getByTestId('action-target').locator('option', { hasText: 'héros' })).toHaveCount(0);
  await wolf.getByTestId('action-target').selectOption(named('Loup'));
  await expect(wolf.getByTestId('action-goal')).toHaveValue('hero');
  await type(wolf.getByTestId('action-range'), '8');
  await type(wolf.getByTestId('action-speed'), '1,2');
  await expect(wolf.getByTestId('action-turn')).toBeChecked();
  await first.getByTestId('rule-add-action').click();
  await guard.getByTestId('action-kind').selectOption('patrol');
  await guard.getByTestId('action-target').selectOption(named('Garde'));
  await type(guard.getByTestId('action-path'), '2');
  await type(guard.getByTestId('action-speed'), '1');
  // Attrapé par le loup : perdu.
  await page.getByTestId('rules-add').click();
  const second = page.getByTestId('rule').nth(1);
  await second.getByTestId('rule-when').selectOption('touch');
  await second.getByTestId('rule-when-b').selectOption(named('Loup'));
  await second.getByTestId('action-kind').selectOption('end');
  await second.getByTestId('action-win').selectOption({ label: 'perdu' });
  await expect(page.getByTestId('rules')).toHaveAttribute('data-problems', '0');
  await expect(page.getByTestId('rule-sentence').nth(0)).toContainText('à la poursuite du héros (à 1,2 m/s, à moins de 8 m)');
  await expect(page.getByTestId('rule-sentence').nth(0)).toContainText('sur 2 m (à 1 m/s)');
  // Forge dit que, sans physique, les murs n'arrêtent personne ; avec, qu'il ne sait pas les contourner.
  await expect(page.getByTestId('rules-steering-hint')).toContainText('traverse les murs');
  await page.getByTestId('rules-gravity').selectOption({ label: 'Terre' });
  await expect(page.getByTestId('rules-steering-hint')).toContainText('il ne sait pas les contourner');
  await page.getByTestId('rules-gravity').selectOption({ index: 0 });

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('editor-export-game').click()]);
  const play = readGame(new Uint8Array(await readFile(await download.path()))).scenes[0]!.play!;
  expect(play.hero).toMatchObject({ turn: true });
  expect(play.rules[0]!.actions).toMatchObject([
    { kind: 'chase', goal: { kind: 'hero' }, speed: 1200, range: 8000, turn: true },
    { kind: 'patrol', by: [2000, 0, 0], speed: 1000, turn: true },
  ]);

  // ▶ Jouer, sans toucher à rien : le loup arrive, c'est perdu.
  await page.getByTestId('editor-play').click();
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  await expect(page.getByTestId('play-end')).toHaveAttribute('data-win', 'false', { timeout: 30_000 });
  expect(errors).toEqual([]);
});
