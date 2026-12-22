import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { readGame } from '../../packages/engine/src/game.ts';
import { decodePng } from './png.ts';

// Matières vivantes (14k-3) : eau, lave, hologramme et métal. Leur dessin est vérifié point par point
// en Rust (engine-render/tests/matters.rs) ; ici, on vérifie que le navigateur les dessine, que
// l'éditeur les règle, et qu'elles suivent le jeu dans « ▶ Jouer » et dans Boreal.

const withoutWebgpu = () => Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined, configurable: true });

type Shot = ReturnType<typeof decodePng>;
type Rgb = number[];

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

const canvasShot = async (page: Page) => decodePng(await page.locator('canvas.engine-canvas').screenshot());

/** Part des points (un sur deux) qui vérifient `test`. */
function share(image: Shot, test: (p: Rgb) => boolean) {
  let n = 0;
  let all = 0;
  for (let y = 0; y < image.height; y += 2)
    for (let x = 0; x < image.width; x += 2) {
      all++;
      if (test(image.pixel(x, y))) n++;
    }
  return n / all;
}
/** Part des points (un sur neuf) qui changent nettement d'une image à l'autre. */
function changed(a: Shot, b: Shot) {
  let n = 0;
  let all = 0;
  for (let y = 1; y < a.height; y += 3)
    for (let x = 1; x < a.width; x += 3) {
      all++;
      if (a.pixel(x, y).some((v, i) => Math.abs(v - b.pixel(x, y)[i]!) > 10)) n++;
    }
  return n / all;
}
/** Le cœur brûlant de la lave : orange à jaune vif. */
const hot = (p: Rgb) => p[0]! > 225 && p[1]! > 70 && p[2]! < 110;

const BOREAL = 'http://localhost:4175/';
const SCENE_KEY = 'forge.engine.scene.v1';
const savedScene = async (page: Page) => JSON.parse((await page.evaluate((key) => localStorage.getItem(key), SCENE_KEY)) ?? 'null');
const samePixels = (a: Shot, b: Shot) => {
  if (a.width !== b.width || a.height !== b.height) return false;
  for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) if (a.pixel(x, y).join() !== b.pixel(x, y).join()) return false;
  return true;
};
async function playerPhoto(page: Page): Promise<Shot> {
  const download = page.waitForEvent('download');
  await page.getByTestId('player-photo').click();
  return decodePng(await readFile(await (await download).path()));
}
const ready = (page: Page) => expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
async function startEditor(page: Page) {
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(page.getByTestId('editor')).toBeVisible({ timeout: 20_000 });
}
async function openEditor(page: Page) {
  await page.goto('/#/moteur/editeur');
  await startEditor(page);
}

test('Laboratoire : la scène « Matières » bouge toute seule, avec et sans style', async ({ page }) => {
  const errors = watchErrors(page);
  await page.addInitScript(withoutWebgpu);
  await page.goto('/#/moteur');
  await page.getByTestId('engine-scene').selectOption('matieres');
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(page.locator('canvas.engine-canvas')).toHaveAttribute('data-engine-api', 'webgl2', { timeout: 20_000 });
  await expect.poll(async () => share(await canvasShot(page), hot), { timeout: 15_000 }).toBeGreaterThan(0.005);
  const before = await canvasShot(page);
  await expect.poll(async () => changed(before, await canvasShot(page)), { timeout: 15_000 }).toBeGreaterThan(0.01);
  for (const style of ['comics', 'crayonne', 'anime', 'realiste']) {
    await page.getByTestId('engine-effect').selectOption(style);
    await expect.poll(async () => changed(before, await canvasShot(page)), { timeout: 15_000, message: style }).toBeGreaterThan(0.05);
  }
  expect(errors).toEqual([]);
});

test('WebGPU : chaque matière est acceptée par le navigateur et dessinée, hors écran, avec et sans style', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/moteur');
  await page.getByTestId('engine-scene').selectOption('matieres');
  for (const [id, label] of [['aucun', ''], ['comics', ', effet « Comics »'], ['realiste', ', effet « Réaliste »']] as const) {
    await page.getByTestId('engine-effect').selectOption(id);
    await page.getByRole('button', { name: 'Vérifier WebGPU' }).click();
    await expect(page.getByRole('status').filter({ hasText: `WebGPU dessine correctement sur cet appareil (les quatre matières${label}).` })).toBeVisible({ timeout: 30_000 });
  }
  expect(errors).toEqual([]);
});

test('14k-3 · critère de sortie : une matière choisie dans l’éditeur se règle, s’annule, et suit le jeu dans ▶ Jouer et Boreal au pixel près', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await page.addInitScript(withoutWebgpu);
  await openEditor(page);
  await page.getByTestId('editor-add-cube').click();
  await expect(page.getByTestId('editor-matter')).toHaveValue('');
  await expect(page.getByTestId('editor-matter-1')).toHaveCount(0);
  const plain = await savedScene(page);
  expect(plain).toMatchObject({ version: 1 });
  expect(plain.objects[0]).not.toHaveProperty('matter');

  // Lave : ses trois barres et sa couleur, en une seule étape ; elle brille.
  await page.getByTestId('editor-matter').selectOption('lava');
  await expect(page.getByTestId('editor-matter-hint')).toContainText('croûte sombre');
  await expect(page.getByTestId('editor-color')).toHaveValue('#ff5414');
  await expect.poll(() => savedScene(page)).toMatchObject({ version: 5, objects: [{ color: '#ff5414', matter: { kind: 'lava', settings: [55, 40, 50] } }] });
  await expect.poll(async () => share(await canvasShot(page), hot), { timeout: 15_000 }).toBeGreaterThan(0.002);
  await page.getByTestId('editor-undo').click();
  await expect(page.getByTestId('editor-matter')).toHaveValue('');
  await expect.poll(() => savedScene(page)).toEqual(plain);
  await page.getByTestId('editor-redo').click();
  await expect(page.getByTestId('editor-matter')).toHaveValue('lava');

  // Chaque barre relâchée est gardée ; le mouvement à 0 fige la lave (la même image partout).
  await page.getByTestId('editor-matter-1').fill('90');
  await page.getByTestId('editor-matter-3').fill('0');
  await expect(page.getByTestId('editor-matter-panel')).toContainText('Chaleur : 90 %');
  await expect.poll(async () => (await savedScene(page)).objects[0].matter).toEqual({ kind: 'lava', settings: [90, 40, 0] });

  // Et de l'eau par-dessus, calme et figée ; le tout revient après un rechargement.
  await page.getByTestId('editor-add-sphere').click();
  await page.getByTestId('editor-matter').selectOption('water');
  await expect(page.getByTestId('editor-matter-hint')).toContainText('Fantôme');
  await page.getByTestId('editor-matter-3').fill('0');
  await expect.poll(async () => (await savedScene(page)).objects[1]?.matter).toEqual({ kind: 'water', settings: [50, 50, 0] });
  const saved = await savedScene(page);
  await page.reload();
  await startEditor(page);
  await expect.poll(async () => share(await canvasShot(page), hot), { timeout: 15_000 }).toBeGreaterThan(0.002);
  expect(await savedScene(page)).toEqual(saved);

  const download = page.waitForEvent('download');
  await page.getByTestId('editor-export-game').click();
  const exported = await download;
  const bytes = await readFile(await exported.path());
  const game = readGame(new Uint8Array(bytes));
  expect(game.scenes[0]?.objects.map((o) => o.matter?.kind)).toEqual(['lava', 'water']);

  await page.getByTestId('editor-play').click();
  await ready(page);
  const inForge = await playerPhoto(page);
  expect(share(inForge, hot)).toBeGreaterThan(0.002);

  const boreal = await page.context().newPage();
  const borealErrors = watchErrors(boreal);
  await boreal.addInitScript(withoutWebgpu);
  await boreal.goto(BOREAL);
  await boreal.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: exported.suggestedFilename(), mimeType: 'application/zip', buffer: bytes });
  await boreal.getByRole('button', { name: `Jouer à « ${game.name} »` }).click();
  await ready(boreal);
  expect(samePixels(inForge, await playerPhoto(boreal))).toBe(true);
  await boreal.close();
  expect(errors).toEqual([]);
  expect(borealErrors).toEqual([]);
});
