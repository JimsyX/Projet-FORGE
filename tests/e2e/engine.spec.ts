import { test, expect, type Page } from '@playwright/test';
import { decodePng, encodePng } from './png.ts';

// BoréalFX (phases 14a à 14d) : le moteur Rust + wgpu, compilé en WebAssembly, dessine
// vraiment ; sa scène (ECS) met à jour jusqu'à 10 000 objets dans le budget d'une image ; les
// scènes « Objets 3D » (caméra en orbite) et « Plan 2D » (sprites, texte) s'affichent, la passe
// d'effets applique son effet avec l'intensité choisie, et les fichiers importés (modèle, image,
// son) sont décodés sans figer l'image, dans leurs limites.
// Ce fichier tourne dans le projet Playwright « engine » : Chromium y a WebGPU grâce au rendu
// logiciel SwiftShader (voir playwright.config.ts). WebGL2 y est aussi disponible.
//
// Limite connue de Chromium sans écran : dès qu'un canvas WebGPU est configuré, la carte graphique
// est « détruite » (aucun compositeur pour l'afficher). Le moteur continue de tourner sans rien
// dessiner. On vérifie donc les pixels de WebGPU par le diagnostic hors écran (« Vérifier
// WebGPU »), ceux de WebGL2 à l'écran et en photo, et le rendu natif par les tests cargo.

/** Le fond de la scène, en sRGB (engine-render : BACKGROUND_SRGB). */
const BACKGROUND = [15, 18, 28];

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

const close = (a: number[], b: number[], tolerance: number) => a.every((v, i) => Math.abs(v - b[i]!) <= tolerance);
const frames = async (page: Page) => Number(await page.locator('canvas.engine-canvas').getAttribute('data-engine-frames'));

/** Comme Tauri sur ordinateur (freezePrototype) : le module WebAssembly doit fonctionner. */
async function open(page: Page, init?: () => void) {
  await page.addInitScript(() => Object.freeze(Object.prototype));
  if (init) await page.addInitScript(init);
  await page.goto('/#/moteur');
  await expect(page.getByRole('heading', { name: 'BoréalFX' })).toBeVisible();
}

/** Vérifie qu'une image montre le fond dans un coin et le cube au centre. */
function expectScene(pixel: (x: number, y: number) => number[], width: number, height: number) {
  // Un peu à l'intérieur : le cadre arrondi de la page peut recouvrir le tout premier pixel.
  const corner = pixel(12, 12);
  const center = pixel(Math.floor(width / 2), Math.floor(height / 2));
  expect(close(corner, BACKGROUND, 6), `coin : ${corner}`).toBe(true);
  expect(close(center, BACKGROUND, 30), `centre : ${center}`).toBe(false);
}

/**
 * Le moteur a dessiné plusieurs images, et sa photo (rendu hors écran relu par le moteur) montre
 * la scène. `onScreen` vérifie aussi la capture d'écran du canvas : Chromium sans écran ne montre
 * pas les canvas WebGPU dans ses captures, mais montre bien les canvas WebGL2.
 */
async function expectCube(page: Page, onScreen: boolean) {
  await expect.poll(() => frames(page), { timeout: 20_000 }).toBeGreaterThan(5);
  await page.getByRole('button', { name: /Photo/ }).click();
  const photo = page.getByLabel('Photo de la scène');
  await expect(photo).toBeVisible();
  const shot = await photo.evaluate((c: HTMLCanvasElement) => ({ width: c.width, height: c.height, data: Array.from(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data) }));
  expectScene((x, y) => shot.data.slice((y * shot.width + x) * 4, (y * shot.width + x) * 4 + 3), shot.width, shot.height);
  if (onScreen) {
    const image = decodePng(await page.locator('canvas.engine-canvas').screenshot());
    expectScene(image.pixel, image.width, image.height);
  }
}

test('le moteur démarre en WebGPU, se met en pause, reprend et s’arrête', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  const device = page.getByRole('heading', { name: 'Cet appareil' }).locator('..').locator('..');
  await expect(device).toContainText(/WebGPU\s*disponible/);
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(page.locator('canvas.engine-canvas')).toHaveAttribute('data-engine-api', 'webgpu', { timeout: 20_000 });
  await expect(page.getByTestId('engine-api')).toHaveText('WebGPU');
  // Rendu logiciel : la qualité légère est choisie d'office.
  await expect(page.getByLabel('État du moteur')).toContainText(/Légère/);
  await expect.poll(() => frames(page), { timeout: 20_000 }).toBeGreaterThan(5);

  await page.getByRole('button', { name: 'Pause' }).click();
  await page.waitForTimeout(700);
  const paused = await frames(page);
  await page.waitForTimeout(1200);
  expect(await frames(page)).toBe(paused);
  await page.getByRole('button', { name: 'Reprendre' }).click();
  await expect.poll(() => frames(page), { timeout: 10_000 }).toBeGreaterThan(paused);

  await page.getByRole('button', { name: 'Arrêter' }).click();
  await expect(page.getByText('Moteur arrêté')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Démarrer le moteur' })).toBeEnabled();
  expect(errors).toEqual([]);
});

test('Vérifier WebGPU : la scène d’essai est dessinée juste, hors écran', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.getByRole('button', { name: 'Vérifier WebGPU' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'WebGPU dessine correctement' })).toBeVisible({ timeout: 20_000 });
  const image = page.getByLabel('Image de vérification WebGPU');
  await expect(image).toBeVisible();
  const shot = await image.evaluate((c: HTMLCanvasElement) => ({ width: c.width, height: c.height, data: Array.from(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data) }));
  expectScene((x, y) => shot.data.slice((y * shot.width + x) * 4, (y * shot.width + x) * 4 + 3), shot.width, shot.height);
  expect(errors).toEqual([]);
});

test('WebGL2 forcé : le mode de secours dessine la même scène', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.getByLabel(/Forcer WebGL2/).check();
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(page.locator('canvas.engine-canvas')).toHaveAttribute('data-engine-api', 'webgl2', { timeout: 20_000 });
  await expect(page.getByTestId('engine-api')).toHaveText('WebGL2 (secours)');
  await expectCube(page, true);
  expect(errors).toEqual([]);
});

// @budget : une mesure de temps ; elle tourne seule, après les autres tests (voir playwright.config.ts).
test('10 000 objets : la scène (ECS) se met à jour dans le budget et tout est dessiné', { tag: '@budget' }, async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.getByLabel(/Forcer WebGL2/).check();
  await page.getByLabel('Objets dans la scène').selectOption('10000');
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(page.locator('canvas.engine-canvas')).toHaveAttribute('data-engine-api', 'webgl2', { timeout: 20_000 });
  await expect(page.getByTestId('engine-entities')).toHaveText(/^10\s000$/, { timeout: 10_000 });
  await expect.poll(() => frames(page), { timeout: 20_000 }).toBeGreaterThan(30);
  // Temps de mise à jour de la scène (WebAssembly optimisé, ordinateur de la CI) : bien sous le
  // budget de 4 ms, lui-même une petite part des 16,7 ms d'une image.
  const updateMs = async () => Number(await page.getByTestId('engine-update').getAttribute('data-update-ms'));
  await expect.poll(updateMs, { timeout: 10_000 }).toBeGreaterThan(0);
  expect(await updateMs()).toBeLessThan(4);

  // À l'écran : des cubes dans les quatre quarts de l'image, et du fond entre eux.
  const image = decodePng(await page.locator('canvas.engine-canvas').screenshot());
  const quarter = (fx: number, fy: number) => {
    let cubes = 0;
    for (let y = Math.floor(image.height * fy); y < image.height * (fy + 0.25); y += 2)
      for (let x = Math.floor(image.width * fx); x < image.width * (fx + 0.25); x += 2) if (!close(image.pixel(x, y), BACKGROUND, 20)) cubes++;
    return cubes;
  };
  for (const [fx, fy] of [[0.25, 0.15], [0.5, 0.15], [0.25, 0.6], [0.5, 0.6]] as const) expect(quarter(fx, fy), `quart (${fx}, ${fy})`).toBeGreaterThan(20);
  expect(close(image.pixel(12, 12), BACKGROUND, 6)).toBe(true);

  // Retour à un seul cube, sans redémarrer.
  await page.getByLabel('Objets dans la scène').selectOption('1');
  await expect(page.getByTestId('engine-entities')).toHaveText('1');
  await expectCube(page, true);
  expect(errors).toEqual([]);
});

test('sans WebGPU (Linux, anciens téléphones), le moteur passe tout seul à WebGL2', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page, () => Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined, configurable: true }));
  await expect(page.getByText(/Le moteur utilisera WebGL2/)).toBeVisible();
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(page.locator('canvas.engine-canvas')).toHaveAttribute('data-engine-api', 'webgl2', { timeout: 20_000 });
  await expectCube(page, true);
  expect(errors).toEqual([]);
});

const canvasShot = async (page: Page) => decodePng(await page.locator('canvas.engine-canvas').screenshot());
type Shot = ReturnType<typeof decodePng>;

/** Nombre de points (un sur deux dans chaque sens) qui vérifient `test` dans la zone donnée (fractions de l'image). */
function countWhere(image: Shot, test: (p: number[]) => boolean, [x0, y0, x1, y1] = [0, 0, 1, 1]) {
  let n = 0;
  for (let y = Math.floor(image.height * y0); y < image.height * y1; y += 2)
    for (let x = Math.floor(image.width * x0); x < image.width * x1; x += 2) if (test(image.pixel(x, y))) n++;
  return n;
}

/** Part des points qui diffèrent nettement entre deux images de même taille. */
function changed(a: Shot, b: Shot) {
  let n = 0;
  let total = 0;
  for (let y = 0; y < a.height; y += 2)
    for (let x = 0; x < a.width; x += 2) {
      total++;
      if (!close(a.pixel(x, y), b.pixel(x, y), 24)) n++;
    }
  return n / total;
}

async function startOn(page: Page, scene: string) {
  await page.getByLabel(/Forcer WebGL2/).check();
  await page.getByTestId('engine-scene').selectOption(scene);
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(page.locator('canvas.engine-canvas')).toHaveAttribute('data-engine-scene', scene, { timeout: 20_000 });
  await expect.poll(() => frames(page), { timeout: 20_000 }).toBeGreaterThan(5);
}

const redSphere = (p: number[]) => p[0]! > 120 && p[1]! < 90 && p[2]! < 90;

test('Objets 3D : formes éclairées, caméra en orbite à la souris et zoom à la molette', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await startOn(page, 'objets');
  await expect(page.getByTestId('engine-entities')).toHaveText('7');
  const before = await canvasShot(page);
  // La sphère rouge brillante est visible, sur un sol plus clair que le fond.
  expect(countWhere(before, redSphere)).toBeGreaterThan(40);
  expect(close(before.pixel(12, 12), BACKGROUND, 8)).toBe(true);
  expect(close(before.pixel(before.width >> 1, Math.floor(before.height * 0.9)), BACKGROUND, 10)).toBe(false);

  // Glisser vers la droite : la caméra tourne autour des objets.
  const box = (await page.locator('canvas.engine-canvas').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + box.width * (0.3 + i * 0.03), box.y + box.height * 0.5);
  await page.mouse.up();
  await expect.poll(async () => changed(before, await canvasShot(page)), { timeout: 10_000 }).toBeGreaterThan(0.05);
  const turned = await canvasShot(page);
  expect(countWhere(turned, redSphere)).toBeGreaterThan(20);

  // Molette : la caméra s'approche (les objets grossissent, la sphère rouge aussi).
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -200);
  await expect.poll(async () => countWhere(await canvasShot(page), redSphere), { timeout: 10_000 }).toBeGreaterThan(countWhere(turned, redSphere) * 1.3);
  expect(errors).toEqual([]);
});

test('Plan 2D : sprites, calques et texte ; l’effet noir et blanc suit son intensité', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await startOn(page, 'plan');
  await expect(page.getByTestId('engine-entities')).toHaveText('11');
  const image = await canvasShot(page);
  const at = (fx: number, fy: number) => image.pixel(Math.floor(image.width * fx), Math.floor(image.height * fy));
  // Sol vert en bas, soleil jaune à droite, texte blanc en haut à gauche, fond ailleurs.
  expect(close(at(0.5, 0.95), [70, 160, 90], 12), `sol : ${at(0.5, 0.95)}`).toBe(true);
  expect(close(at(0.8125, 0.45), [250, 210, 80], 12), `soleil : ${at(0.8125, 0.45)}`).toBe(true);
  expect(countWhere(image, (p) => close(p, [255, 255, 255], 30), [0.02, 0.02, 0.5, 0.08])).toBeGreaterThan(30);
  // Le fond, loin du texte : à (0,6 ; 0,15), un demi-pixel de décalage de la page suffisait à tomber sur une lettre.
  expect(close(at(0.6, 0.3), BACKGROUND, 8), `fond : ${at(0.6, 0.3)}`).toBe(true);

  // Noir et blanc à 100 % : plus aucune couleur. À 0 % : les couleurs reviennent.
  const colourful = (p: number[]) => Math.max(...p) - Math.min(...p) > 30;
  await page.getByTestId('engine-effect').selectOption('noir-et-blanc');
  await expect.poll(async () => countWhere(await canvasShot(page), colourful), { timeout: 10_000 }).toBe(0);
  await page.getByTestId('engine-intensity').fill('0');
  await expect.poll(async () => countWhere(await canvasShot(page), colourful), { timeout: 10_000 }).toBeGreaterThan(200);

  // Retour aux cubes : la scène d'essai d'origine.
  await page.getByTestId('engine-effect').selectOption('aucun');
  await page.getByTestId('engine-scene').selectOption('cubes');
  await expect(page.getByTestId('engine-entities')).toHaveText('1');
  await expectCube(page, true);
  expect(errors).toEqual([]);
});

/** Des briques (rouge orangé) : les murs de la maison d'exemple. */
const brick = (p: number[]) => p[0]! > 110 && p[0]! > p[1]! * 1.5 && p[0]! > p[2]! * 1.6;

test('Ressources : la maison d’exemple (GLB) s’affiche avec ses briques, à l’écran et en photo', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await startOn(page, 'ressources');
  // La scène vide : un sol et une lampe.
  await expect(page.getByTestId('engine-entities')).toHaveText('2');
  await page.getByTestId('engine-sample').click();
  const list = page.getByTestId('engine-assets');
  await expect(list.locator('li[data-asset-status="ready"]')).toContainText('maison.glb', { timeout: 15_000 });
  await expect(list).toContainText(/3 partie\(s\)/);
  await expect(list).toContainText('affichée');
  // Murs, toit et porte s'ajoutent à la scène.
  await expect(page.getByTestId('engine-entities')).toHaveText('5');
  await expect.poll(async () => countWhere(await canvasShot(page), brick), { timeout: 10_000 }).toBeGreaterThan(150);
  // La photo (un second moteur de rendu qui partage les formes chargées) montre aussi la maison.
  await page.getByRole('button', { name: /Photo/ }).click();
  const photo = page.getByLabel('Photo de la scène');
  await expect(photo).toBeVisible();
  const bricks = await photo.evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i]! > 110 && d[i]! > d[i + 1]! * 1.5 && d[i]! > d[i + 2]! * 1.6) n++;
    return n;
  });
  expect(bricks).toBeGreaterThan(300);
  // Oublier la maison la retire de la scène.
  await list.getByRole('button', { name: 'Oublier' }).click();
  await expect(page.getByTestId('engine-entities')).toHaveText('2');
  await expect(list).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Ressources : import d’une grande image sans figer l’image, refus clairs des fichiers trop lourds ou abîmés', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await startOn(page, 'ressources');
  const input = page.getByTestId('engine-import');
  const note = page.getByTestId('engine-asset-note');
  const list = page.getByTestId('engine-assets');

  // Une grande image (2048 × 2048, la limite de la qualité légère) : décodée par petites étapes.
  const big = encodePng(2048, 2048, (x, y) => [(x * 7 + y * 3) & 255, 40 + ((x ^ y) & 63), 200]);
  const before = await frames(page);
  await input.setInputFiles({ name: 'grande.png', mimeType: 'image/png', buffer: big });
  await expect(list.locator('li[data-asset-status="ready"]')).toContainText('grande.png', { timeout: 30_000 });
  // Pendant le chargement, l'image a continué d'avancer, et chaque image n'a donné que
  // quelques millisecondes au décodage.
  expect((await frames(page)) - before).toBeGreaterThan(5);
  const assetMs = Number(await page.getByTestId('engine-asset-stats').getAttribute('data-asset-ms'));
  expect(assetMs).toBeLessThan(25);
  await expect(list).toContainText('2048 × 2048 points');
  await expect(page.getByTestId('engine-entities')).toHaveText('3');
  // Le panneau montre l'image (bleue, très saturée), au centre.
  await expect.poll(async () => countWhere(await canvasShot(page), (p) => p[2]! > 150 && p[0]! + p[1]! < 330 && p[2]! > p[1]! + 60), { timeout: 10_000 }).toBeGreaterThan(200);

  // Trop lourd : refusé tout de suite, sans rien décoder.
  await input.setInputFiles({ name: 'enorme.glb', mimeType: 'model/gltf-binary', buffer: Buffer.alloc(33 * 1024 * 1024, 1) });
  await expect(note).toContainText('fichier trop lourd');
  // Un faux nom ne trompe pas le moteur.
  await input.setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('ceci est du texte') });
  await expect(note).toContainText('format inconnu');
  // Un modèle abîmé : refusé pendant le décodage, avec la raison.
  await input.setInputFiles({ name: 'abime.glb', mimeType: 'model/gltf-binary', buffer: Buffer.concat([Buffer.from('glTF'), Buffer.alloc(40, 7)]) });
  await expect(list.locator('li[data-asset-status="failed"]')).toContainText('abime.glb', { timeout: 15_000 });
  await expect(list.locator('li[data-asset-status="failed"]')).toContainText('abîmé');
  // L'image reste affichée, et le moteur tourne toujours.
  await expect(page.getByTestId('engine-entities')).toHaveText('3');
  const now = await frames(page);
  await expect.poll(() => frames(page), { timeout: 10_000 }).toBeGreaterThan(now + 5);
  expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([]);
});

test('BoréalFX se trouve dans la navigation et la palette d’actions', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Que veux-tu forger/ })).toBeVisible();
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Palette d’actions' });
  await expect(palette).toBeVisible();
  await page.keyboard.type('webgpu');
  await expect(palette.getByRole('option').first()).toContainText('BoréalFX');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'BoréalFX' })).toBeVisible();
  await expect(page).toHaveURL(/#\/moteur$/);
});
