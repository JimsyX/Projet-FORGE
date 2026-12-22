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
    await expect(page.getByRole('status').filter({ hasText: `WebGPU dessine correctement sur cet appareil (les quatre matières et les quatre recettes${label}).` })).toBeVisible({ timeout: 30_000 });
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

test('14k-3b · critère de sortie : une matière faite en reliant des boîtes se voit, s’annule, et suit le jeu dans ▶ Jouer et Boreal au pixel près', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = watchErrors(page);
  await page.addInitScript(withoutWebgpu);
  await openEditor(page);
  await page.getByTestId('editor-add-cube').click();

  // En mode Débutant, fabriquer une matière n'est que proposé ; le mode Expert l'ouvre.
  await expect(page.getByTestId('editor-matter-new')).toHaveCount(0);
  await page.getByTestId('editor-matter-expert').click();
  await page.getByTestId('editor-matter-new').click();
  await page.getByTestId('editor-matter-from-energy').click();
  const graph = page.getByTestId('matter-graph');
  await expect(graph).toHaveAttribute('data-matter-nodes', '5');
  await expect.poll(() => savedScene(page)).toMatchObject({ version: 6, objects: [{ color: '#28e6be', matter: { kind: 'custom', recipe: 1 } }], matters: [{ id: 1, name: 'Veines d’énergie' }] });
  const glow = (p: Rgb) => p[1]! > 170 && p[0]! < 110 && p[2]! > 120;
  await expect.poll(async () => share(await canvasShot(page), glow), { timeout: 15_000 }).toBeGreaterThan(0.002);

  // Une couleur posée puis reliée au doigt (toucher la sortie, puis l'entrée) : la lumière devient rouge.
  await page.getByTestId('matter-add-color').click();
  await expect(graph).toHaveAttribute('data-matter-nodes', '6');
  await page.getByTestId('matter-value-0').fill('#ff2010');
  const added = page.getByTestId('matter-box-6');
  await page.getByRole('button', { name: 'Tout afficher' }).click();
  await added.locator('.react-flow__handle.source').click();
  await page.getByTestId('matter-box-1').locator('.react-flow__handle.target').nth(1).click();
  await expect.poll(async () => (await savedScene(page)).matters[0].nodes[0].links[1]).toBe(6);
  const red = (p: Rgb) => p[0]! > 200 && p[1]! < 110 && p[2]! < 110;
  await expect.poll(async () => share(await canvasShot(page), red), { timeout: 15_000 }).toBeGreaterThan(0.002);

  // Annuler, dans l'atelier, ne touche pas aux objets ; Suppr non plus.
  await page.getByTestId('matter-undo').click();
  await expect.poll(async () => (await savedScene(page)).matters[0].nodes[0].links[1]).toBe(2);
  await added.click();
  await page.keyboard.press('Delete');
  await expect(graph).toHaveAttribute('data-matter-nodes', '5');
  await expect(page.getByTestId('editor')).toHaveAttribute('data-editor-objects', '1');

  // Sans glisser : la liste d'une entrée dit d'où vient sa valeur. Une boucle n'y est pas proposée.
  await page.getByTestId('matter-chosen').selectOption({ label: '✂️ Seuil' });
  await expect(page.getByTestId('matter-link-1').locator('option')).toHaveText(['Réglé ici', '← Couleur de l’objet', '← Bandes']);
  await page.getByTestId('matter-chosen').selectOption({ label: '🦓 Bandes' });
  await page.getByTestId('matter-value-1').fill('0');
  await page.getByTestId('matter-name').fill('Circuit');
  await page.getByTestId('matter-name').press('Enter');
  await expect.poll(async () => (await savedScene(page)).matters[0]).toMatchObject({ name: 'Circuit', nodes: [{}, {}, {}, { kind: 'bands', values: [45, 0, 70] }, {}] });
  await page.getByTestId('matter-close').click();
  await expect(graph).toHaveCount(0);

  // Figée, elle n'a plus de barre. Un autre objet la reprend ; le tout revient après un rechargement.
  await expect(page.getByTestId('editor-matter-3')).toHaveCount(0);
  await page.getByTestId('editor-add-sphere').click();
  await page.getByTestId('editor-matter').selectOption({ label: '🧪 Circuit' });
  await expect.poll(async () => (await savedScene(page)).objects[1]?.matter).toEqual({ kind: 'custom', recipe: 1, settings: [50, 50, 50] });
  const saved = await savedScene(page);
  await page.reload();
  await startEditor(page);
  await expect.poll(async () => share(await canvasShot(page), glow), { timeout: 15_000 }).toBeGreaterThan(0.002);
  expect(await savedScene(page)).toEqual(saved);

  const download = page.waitForEvent('download');
  await page.getByTestId('editor-export-game').click();
  const exported = await download;
  const bytes = await readFile(await exported.path());
  const game = readGame(new Uint8Array(bytes));
  expect(game.scenes[0]?.matters?.map((m) => m.name)).toEqual(['Circuit']);

  await page.getByTestId('editor-play').click();
  await ready(page);
  const onScreen = share(decodePng(await page.getByTestId('player').locator('canvas').screenshot({ timeout: 10_000 })), glow);
  const inForge = await playerPhoto(page);
  // La photo montre les veines comme l'écran : en couleur unie, tout l'objet serait de cette couleur.
  expect(onScreen).toBeGreaterThan(0.002);
  expect(share(inForge, glow) / onScreen).toBeGreaterThan(0.8);
  expect(share(inForge, glow) / onScreen).toBeLessThan(1.25);

  const boreal = await page.context().newPage();
  const borealErrors = watchErrors(boreal);
  await boreal.addInitScript(withoutWebgpu);
  await boreal.goto(BOREAL);
  await boreal.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: exported.suggestedFilename(), mimeType: 'application/zip', buffer: bytes });
  await boreal.getByRole('button', { name: `Jouer à « ${game.name} »` }).click();
  await ready(boreal);
  expect(samePixels(inForge, await playerPhoto(boreal))).toBe(true);
  await boreal.close();

  // La supprimer rend les objets simples, après confirmation.
  await page.goto('/#/moteur/editeur');
  await startEditor(page);
  await page.locator('[data-testid="editor-objects"] li').first().click();
  await page.getByTestId('editor-matter-edit').click();
  page.once('dialog', (d) => {
    expect(d.message()).toContain('2 objets redeviendront simples');
    void d.accept();
  });
  await page.getByTestId('matter-remove').click();
  await expect(page.getByTestId('editor-matter')).toHaveValue('');
  await expect.poll(async () => (await savedScene(page)).version).toBe(1);
  expect(errors).toEqual([]);
  expect(borealErrors).toEqual([]);
});
