import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { shapesGame } from '../android/shapes-game.ts';
import { withoutWebgpu } from './android.ts';
import { decodePng } from './png.ts';

// Un moteur plus sobre (14m) : une image qui n'a pas changé n'est pas redessinée, le moteur se repose
// quand rien ne bouge, et la finesse baisse seulement si cela rend le mouvement plus fluide. Les ordres
// de dessin sont comptés ici par la page elle-même, pas par le moteur.

const BOREAL = 'http://localhost:4175/';

/** Compte les ordres de dessin reçus par la carte graphique (WebGL2). */
const countDraws = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { draws: number };
    w.draws = 0;
    const gl = WebGL2RenderingContext.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const name of ['drawElementsInstanced', 'drawElements', 'drawArraysInstanced', 'drawArrays']) {
      const draw = gl[name]!;
      gl[name] = function (...args) {
        w.draws++;
        return draw.apply(this, args);
      };
    }
  });
const draws = (page: Page) => page.evaluate(() => (window as unknown as { draws: number }).draws);

/** Combien d'ordres de dessin pendant une seconde. */
async function drawsInOneSecond(page: Page) {
  const before = await draws(page);
  await page.waitForTimeout(1000);
  return (await draws(page)) - before;
}

/** Part des points qui changent nettement d'une image à l'autre, loin des coins arrondis du cadre. */
function changed(a: ReturnType<typeof decodePng>, b: ReturnType<typeof decodePng>) {
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  let n = 0;
  let all = 0;
  for (let y = 20; y < a.height - 20; y += 2)
    for (let x = 20; x < a.width - 20; x += 2) {
      all++;
      if (a.pixel(x, y).some((v, i) => Math.abs(v - b.pixel(x, y)[i]!) > 10)) n++;
    }
  return n / all;
}

test('14m · un jeu immobile ne dessine plus rien, garde son image, et répond au premier geste', async ({ page }) => {
  await withoutWebgpu(page);
  await countDraws(page);
  await page.goto(BOREAL);
  const aurora = () => page.evaluate(() => getComputedStyle(document.querySelector('.aurora')!).animationPlayState);
  expect(await aurora()).toBe('running');
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: 'aurore.forgejeu', mimeType: 'application/zip', buffer: Buffer.from(shapesGame()) });
  await page.getByRole('button', { name: 'Jouer à « Aurore boréale »' }).click();
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  expect(await aurora(), 'le décor derrière le jeu s’arrête aussi').toBe('paused');

  await expect.poll(() => drawsInOneSecond(page), { timeout: 15_000 }).toBe(0);
  expect(await draws(page), 'il a bien dessiné la première image').toBeGreaterThan(0);
  const canvas = page.locator('canvas.player-canvas');
  const still = decodePng(await canvas.screenshot());
  // L'image reste affichée : le cube rouge et la boule bleue sont là, et ne bougent pas.
  const seen = (test: (p: number[]) => boolean) => {
    for (let y = 0; y < still.height; y += 4) for (let x = 0; x < still.width; x += 4) if (test(still.pixel(x, y))) return true;
    return false;
  };
  expect(seen((p) => p[0]! > 140 && p[2]! < 90)).toBe(true);
  expect(seen((p) => p[2]! > 140 && p[0]! < 90)).toBe(true);
  await page.waitForTimeout(600);
  expect(changed(still, decodePng(await canvas.screenshot()))).toBe(0);

  // Un geste : redessiné aussitôt, puis de nouveau au repos.
  const box = (await canvas.boundingBox())!;
  const before = await draws(page);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => draws(page)).toBeGreaterThan(before);
  await expect.poll(() => drawsInOneSecond(page), { timeout: 15_000 }).toBe(0);
  expect(changed(still, decodePng(await canvas.screenshot()))).toBeGreaterThan(0.02);

  // Échap ouvre la pause (14n-3) : elle non plus ne dessine rien. De retour à la ludothèque, l'aurore finit de se poser.
  await page.keyboard.press('Escape');
  expect(await drawsInOneSecond(page)).toBe(0);
  await page.getByTestId('pause-quit').click();
  await expect(canvas).toHaveCount(0);
  expect(await aurora()).toBe('running');
});

test('ADR-154 · l’aurore de Boreal se pose en quelques secondes, puis plus rien ne bouge à l’écran', async ({ page }) => {
  await page.goto(BOREAL);
  const moving = () => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length);
  expect(await moving(), 'elle bouge à l’ouverture').toBe(1);
  await expect.poll(moving, { timeout: 12_000 }).toBe(0);
  // À sa place naturelle : la même que pour une personne qui a demandé moins d'animations.
  const place = () => page.evaluate(() => getComputedStyle(document.querySelector('.aurora')!).transform);
  expect(await place()).toBe('none');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  expect(await moving()).toBe(0);
  expect(await place()).toBe('none');
});

test('14m · au Laboratoire, le moteur dit quand il se repose, et ce qui bouge seul reste dessiné', async ({ page }) => {
  await withoutWebgpu(page);
  await countDraws(page);
  await page.goto('/#/moteur');
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  const drawn = page.getByTestId('engine-drawn');
  // Le cube tourne : il est toujours dessiné.
  await expect(drawn).toHaveAttribute('data-resting', 'false', { timeout: 20_000 });
  expect(await drawsInOneSecond(page)).toBeGreaterThan(4);

  // Le plan 2D ne bouge pas : le moteur se repose.
  await page.getByTestId('engine-scene').selectOption('plan');
  await expect(drawn).toHaveAttribute('data-resting', 'true', { timeout: 10_000 });
  await expect(page.getByTestId('engine-fps')).toHaveText('au repos (rien ne bouge)');
  const count = await drawn.getAttribute('data-drawn');
  expect(await drawsInOneSecond(page)).toBe(0);
  await expect(drawn).toHaveAttribute('data-drawn', count!);

  // Un réglage le réveille ; il redessine, puis se repose encore.
  const before = await draws(page);
  await page.getByTestId('engine-effect').selectOption('noir-et-blanc');
  await expect.poll(() => draws(page)).toBeGreaterThan(before);
  await expect.poll(async () => Number(await drawn.getAttribute('data-drawn'))).toBeGreaterThan(Number(count));
  await expect(drawn).toHaveAttribute('data-resting', 'true', { timeout: 10_000 });
});

test('14m · quand l’appareil peine, la finesse baisse ; si cela n’aide pas, elle revient', async ({ page }) => {
  await withoutWebgpu(page);
  // Un écran très lent : une image sur douze (5 par seconde). L'attente pèse bien plus que le dessin,
  // même sur une machine de vérification sans carte graphique : dessiner moins fin ne peut rien gagner.
  await page.addInitScript(() => {
    const real = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) => {
      const wait = (left: number) => real((t) => (left ? wait(left - 1) : callback(t)));
      return wait(11) as unknown as number;
    };
  });
  test.setTimeout(90_000);
  await page.goto('/#/moteur');
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  const size = page.getByTestId('engine-size');
  await expect(size).toHaveAttribute('data-sharpness', '1', { timeout: 20_000 });
  const full = Number((await size.innerText()).split(' ')[0]);
  await expect.poll(async () => Number(await size.getAttribute('data-sharpness')), { timeout: 25_000, intervals: [100] }).toBeLessThan(1);
  await expect(size).toContainText('pour rester fluide');
  const light = Number((await size.innerText()).split(' ')[0]);
  expect(light).toBeLessThan(full);
  // Le rythme ne vient pas du dessin : inutile de garder une image moins fine.
  await expect(size).toHaveAttribute('data-sharpness', '1', { timeout: 25_000 });
  expect(Number((await size.innerText()).split(' ')[0])).toBe(full);
});

test('14m · une carte graphique très lente rend quand même la photo du jeu', async ({ page }) => {
  test.setTimeout(60_000);
  await withoutWebgpu(page);
  await page.goto(BOREAL);
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: 'aurore.forgejeu', mimeType: 'application/zip', buffer: Buffer.from(shapesGame()) });
  await page.getByRole('button', { name: 'Jouer à « Aurore boréale »' }).click();
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });

  // Pendant 8 secondes, la carte répond « pas encore fini », comme sur l'émulateur Android où la photo de
  // la lave en a demandé plus de 5.
  await page.evaluate(() => {
    const until = performance.now() + 8000;
    const gl = WebGL2RenderingContext.prototype;
    const read = gl.getSyncParameter;
    gl.getSyncParameter = function (sync, name) {
      return performance.now() < until ? gl.UNSIGNALED : read.call(this, sync, name);
    };
  });
  const asked = Date.now();
  const download = page.waitForEvent('download', { timeout: 30_000 });
  await page.getByTestId('player-photo').click();
  const photo = decodePng(await readFile(await (await download).path()));
  expect(Date.now() - asked, 'la carte a bien été lente').toBeGreaterThan(7000);
  expect([photo.width, photo.height]).toEqual([960, 540]);
  await expect(page.getByText('Photo enregistrée.')).toBeVisible();
});
