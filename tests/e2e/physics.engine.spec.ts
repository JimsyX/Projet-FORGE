import { test, expect, type Page } from '@playwright/test';
import { PHYSICS_GAME, PHYSICS_PRINT, physicsGame } from '../android/physics-game.ts';
import { androidBridge, withoutWebgpu } from './android.ts';

// La physique (14j), jouée par le lecteur universel de Boreal : la scène de référence (une chute,
// une pile, une balle qui rebondit, un héros qui saute et pousse une caisse, un plateau qui avance)
// se joue seule pendant 10 s. Le navigateur, en WebAssembly, doit finir exactement comme le moteur
// natif (engine-scene : physics_tests, REFERENCE_PRINT) : la même empreinte, au bit près.

const BOREAL = 'http://localhost:4175/';

// Une fenêtre plus petite (même forme, 16:9, donc même cadrage) : la carte logicielle de la CI dessine
// moins, et le temps du jeu suit mieux le vrai temps. L'empreinte, elle, n'en dépend pas : sur un
// appareil lent, le moteur abandonne du temps, jamais un pas.
test.use({ viewport: { width: 960, height: 540 } });

function watch(page: Page) {
  const errors: string[] = [];
  const logs: string[] = [];
  page.on('console', (m) => (m.type() === 'error' ? errors.push(m.text()) : logs.push(m.text())));
  page.on('pageerror', (e) => errors.push(String(e)));
  return { errors, logs };
}

test('14j : la scène de référence finit comme dans le moteur natif, au bit près (ordinateur)', async ({ page }) => {
  test.setTimeout(180_000);
  await withoutWebgpu(page);
  const { errors } = watch(page);
  await page.goto(BOREAL);
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: `${PHYSICS_GAME}.forgejeu`, mimeType: 'application/zip', buffer: Buffer.from(physicsGame()) });
  await page.getByRole('button', { name: `Jouer à « ${PHYSICS_GAME} »` }).click();
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  const end = page.getByTestId('play-end');
  await expect(end).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('play-end-text')).toHaveText('Fin');
  await expect(end).toHaveAttribute('data-fingerprint', PHYSICS_PRINT);
  // « Rejouer » rejoue exactement la même partie.
  await page.getByTestId('play-replay').click();
  await expect(end).toBeHidden();
  await expect(end).toBeVisible({ timeout: 60_000 });
  await expect(end).toHaveAttribute('data-fingerprint', PHYSICS_PRINT);
  expect(errors).toEqual([]);
});

test('14j : sur un téléphone Android, la même partie, la même empreinte (et le journal le dit)', async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ viewport: { width: 915, height: 412 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await withoutWebgpu(page);
  await androidBridge(page, true);
  await page.route('**/jeu.forgejeu', (route) => route.fulfill({ status: 200, contentType: 'application/zip', body: Buffer.from(physicsGame()) }));
  const { errors, logs } = watch(page);
  await page.goto(BOREAL);
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  await expect(page.getByTestId('play-end')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('play-end')).toHaveAttribute('data-fingerprint', PHYSICS_PRINT);
  // La ligne que l'émulateur attendra dans le journal d'Android (14j-3).
  await expect.poll(() => logs).toContain(`forge-lecteur: partie : sans compteur · fin : gagné (Fin) · empreinte ${PHYSICS_PRINT}`);
  expect(errors).toEqual([]);
  await context.close();
});
