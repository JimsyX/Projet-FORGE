import { test, expect, type Page } from '@playwright/test';
import { coinsGame } from '../android/coins-game.ts';
import { androidBridge, withoutWebgpu } from './android.ts';

// Les règles de jeu (14i), jouées par le lecteur universel de Boreal. Le jeu de référence est fait
// sans code : trois pièces à ramasser, « Gagné ! » à la troisième (tests/android/coins-game.ts).
// Au clavier sur un ordinateur, à la croix tactile sur un téléphone : la même partie, la même fin.

const BOREAL = 'http://localhost:4175/';
const GAME = 'Les trois pièces';

function watch(page: Page) {
  const errors: string[] = [];
  const logs: string[] = [];
  page.on('console', (m) => (m.type() === 'error' ? errors.push(m.text()) : logs.push(m.text())));
  page.on('pageerror', (e) => errors.push(String(e)));
  return { errors, logs };
}

const counter = (page: Page) => page.locator('[data-testid="play-counter"][data-counter="1"]');

test('14i : le jeu des trois pièces se gagne au clavier, et se rejoue', async ({ page }) => {
  test.setTimeout(90_000);
  await withoutWebgpu(page);
  const { errors } = watch(page);
  await page.goto(BOREAL);
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: `${GAME}.forgejeu`, mimeType: 'application/zip', buffer: Buffer.from(coinsGame()) });
  await page.getByRole('button', { name: `Jouer à « ${GAME} »` }).click();
  const player = page.getByTestId('player');
  await expect(player).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  await expect(page.getByTestId('player-help')).toContainText('Flèches ou ZQSD');

  // L'écran de jeu : le score, le texte de départ ; la croix (il y a un héros), pas de bouton A.
  await expect(counter(page)).toHaveText(/^Score : 0$/);
  await expect(page.getByTestId('play-message')).toHaveText('Ramasse les 3 pièces !');
  await expect(page.getByTestId('play-pad')).toBeVisible();
  await expect(page.getByTestId('play-action')).toHaveCount(0);
  await expect(page.getByTestId('play-end')).toBeHidden();

  // La caméra suit le héros : il est au milieu de l'image. Le toucher déclenche sa règle.
  const box = (await page.locator('canvas.player-canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByTestId('play-message')).toHaveText('Hop !');

  // « Droite » enfoncée : le héros ramasse les trois pièces, une par une.
  await page.keyboard.down('ArrowRight');
  await expect(counter(page)).toHaveAttribute('data-value', '1', { timeout: 10_000 });
  await expect(page.getByTestId('play-end')).toBeVisible({ timeout: 10_000 });
  await page.keyboard.up('ArrowRight');
  await expect(page.getByTestId('play-end')).toHaveAttribute('data-win', 'true');
  await expect(page.getByTestId('play-end-text')).toHaveText('Gagné !');
  await expect(counter(page)).toHaveText(/^Score : 3$/);

  // Une partie finie ne bouge plus ; « Rejouer » repart du début.
  await page.getByTestId('play-replay').click();
  await expect(page.getByTestId('play-end')).toBeHidden();
  await expect(counter(page)).toHaveText(/^Score : 0$/);
  await expect(page.getByTestId('play-message')).toHaveText('Ramasse les 3 pièces !');
  // ZQSD (ici D, la même touche sur un clavier AZERTY) marche aussi.
  await page.keyboard.down('KeyD');
  await expect(page.getByTestId('play-end')).toBeVisible({ timeout: 10_000 });
  await page.keyboard.up('KeyD');
  await expect(counter(page)).toHaveText(/^Score : 3$/);
  expect(errors).toEqual([]);
});

test('14i : sur un téléphone Android, la croix tactile gagne la même partie (et le journal le dit)', async ({ browser }) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({ viewport: { width: 915, height: 412 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await withoutWebgpu(page);
  await androidBridge(page, true);
  await page.route('**/jeu.forgejeu', (route) => route.fulfill({ status: 200, contentType: 'application/zip', body: Buffer.from(coinsGame()) }));
  const { errors, logs } = watch(page);
  await page.goto(BOREAL);
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  expect(logs).toContain('forge-lecteur: prêt (webgl2), 0 modèle(s), 0 illisible(s)');
  await expect.poll(() => logs).toContain('forge-lecteur: partie : Score=0');

  // Le bouton 📷 reste libre : la croix est en bas à gauche, rien ne le recouvre.
  const pad = (await page.getByTestId('play-pad').boundingBox())!;
  const photo = (await page.getByTestId('player-photo').boundingBox())!;
  expect(pad.x + pad.width).toBeLessThan(photo.x);

  // Un vrai doigt (événements tactiles) posé à droite sur la croix, et gardé. Le point est calculé
  // comme sur l'émulateur, qui ne voit pas la page (tests/android/emulator.sh, « pad_point ») :
  // l'image 16:9 au centre de l'écran, la croix à 16 px du coin bas gauche, 90 % du rayon à droite.
  const cdp = await context.newCDPSession(page);
  const screen = { width: 915, height: 412 };
  const vw = Math.min(screen.width, (screen.height * 16) / 9);
  const vh = (vw * 9) / 16;
  const [x0, y0] = [(screen.width - vw) / 2, (screen.height - vh) / 2];
  const at = { x: x0 + 16 + 66 + 0.9 * 66, y: y0 + vh - 16 - 66 };
  expect(at.x).toBeGreaterThan(pad.x + pad.width * 0.75);
  expect(at.x).toBeLessThan(pad.x + pad.width);
  expect(Math.abs(at.y - (pad.y + pad.height / 2))).toBeLessThan(2);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...at, id: 1 }] });
  await expect(page.getByTestId('play-end')).toBeVisible({ timeout: 10_000 });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.getByTestId('play-end-text')).toHaveText('Gagné !');
  // La ligne que l'émulateur attend dans le journal d'Android (14i-3).
  await expect.poll(() => logs).toContain('forge-lecteur: partie : Score=3 · fin : gagné (Gagné !)');
  expect(errors).toEqual([]);
  await context.close();
});
