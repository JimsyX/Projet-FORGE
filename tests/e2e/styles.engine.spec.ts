import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { readGame } from '../../packages/engine/src/game.ts';
import { shapesGame } from '../android/shapes-game.ts';
import { androidBridge } from './android.ts';
import { decodePng } from './png.ts';

// Styles graphiques (14k-1) : animé, crayonné, comics et réaliste, avec leur intensité, dans le
// Laboratoire (WebGL2 à l'écran et en photo, WebGPU hors écran) et dans la Conception 3D.
// Les détails de chaque style sont vérifiés point par point en Rust (engine-render/tests/styles.rs) ;
// ici, on vérifie que le navigateur dessine bien la même chose.
//
// Puis le style d'un jeu (14k-2) : choisi dans l'éditeur, gardé avec la scène, il suit le jeu dans
// « ▶ Jouer », dans Boreal et dans le lecteur Android.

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

/** Le papier du crayonné : clair et un peu chaud. */
const paper = (p: Rgb) => p[0]! > 225 && p[1]! > 218 && p[2]! > 200 && p[0]! >= p[2]! + 6;
/** Le même papier à 90 % d'intensité : un dixième du fond sombre s'y mélange. */
const palePaper = (p: Rgb) => p[0]! > 195 && p[1]! > 188 && p[2]! > 175 && p[0]! >= p[2]! + 5;
/** L'encre du comics : presque noire (le fond de la scène, lui, est bleu nuit). */
const ink = (p: Rgb) => Math.max(...p) < 13;
/** Du jaune ou de l'orange vif : le grand cube de la scène « Objets 3D ». */
const vividYellow = (p: Rgb) => p[0]! > 235 && p[1]! > 170 && p[2]! < 40;

test('Laboratoire (WebGL2) : chaque style se voit à l’écran et en photo, suit son intensité, et l’image normale revient', async ({ page }) => {
  const errors = watchErrors(page);
  await page.addInitScript(() => Object.freeze(Object.prototype));
  await page.addInitScript(withoutWebgpu);
  await page.goto('/#/moteur');
  await page.getByTestId('engine-scene').selectOption('objets');
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(page.locator('canvas.engine-canvas')).toHaveAttribute('data-engine-api', 'webgl2', { timeout: 20_000 });
  const effect = page.getByTestId('engine-effect');
  const normal = await canvasShot(page);
  expect(share(normal, paper)).toBe(0);
  expect(share(normal, ink)).toBeLessThan(0.002);

  // Crayonné : le fond devient du papier ; la photo (un second moteur, d'une autre taille) aussi.
  await effect.selectOption('crayonne');
  await expect(page.getByTestId('engine-effect-hint')).toContainText('papier');
  await expect.poll(async () => share(await canvasShot(page), paper), { timeout: 15_000 }).toBeGreaterThan(0.2);
  await page.getByRole('button', { name: /Photo/ }).click();
  const photo = page.getByLabel('Photo de la scène');
  await expect(photo).toBeVisible();
  const corner = () => photo.evaluate((c: HTMLCanvasElement) => Array.from(c.getContext('2d')!.getImageData(6, 6, 1, 1).data));
  await expect.poll(async () => paper(await corner())).toBe(true);
  // À 0 % : plus de papier, l'image normale.
  await page.getByTestId('engine-intensity').fill('0');
  await expect.poll(async () => share(await canvasShot(page), paper), { timeout: 15_000 }).toBe(0);
  await page.getByTestId('engine-intensity').fill('1');

  // Comics : trait noir et couleurs vives. Sur un appareil lent, l'image du mouvement est moins fine (14m)
  // et le trait un peu moins noir : 0,5 % des points au moins, contre 0,03 % en animé.
  await effect.selectOption('comics');
  await expect.poll(async () => share(await canvasShot(page), ink), { timeout: 15_000 }).toBeGreaterThan(0.003);
  expect(share(await canvasShot(page), vividYellow)).toBeGreaterThan(0.01);

  // Animé et réaliste : pas de papier, une image différente de la normale et l'une de l'autre.
  const differ = (a: Shot, b: Shot) => {
    let n = 0;
    for (let y = 1; y < a.height; y += 3) for (let x = 1; x < a.width; x += 3) if (a.pixel(x, y).some((v, i) => Math.abs(v - b.pixel(x, y)[i]!) > 12)) n++;
    return (n * 9) / (a.width * a.height);
  };
  await effect.selectOption('anime');
  await expect.poll(async () => share(await canvasShot(page), ink), { timeout: 15_000 }).toBeLessThan(0.003);
  const anime = await canvasShot(page);
  expect(differ(anime, normal)).toBeGreaterThan(0.05);
  await effect.selectOption('realiste');
  await expect.poll(async () => differ(await canvasShot(page), anime), { timeout: 15_000 }).toBeGreaterThan(0.1);
  expect(differ(await canvasShot(page), normal)).toBeGreaterThan(0.1);

  // Sans effet, l'image normale revient (le cube jaune tourne : on compare le fond et le sol).
  await effect.selectOption('aucun');
  const at = (image: Shot, fx: number, fy: number) => image.pixel(Math.floor(image.width * fx), Math.floor(image.height * fy));
  await expect
    .poll(async () => {
      const now = await canvasShot(page);
      return [[0.05, 0.1], [0.5, 0.95], [0.2, 0.9], [0.8, 0.9]].every(([x, y]) => at(now, x!, y!).every((v, i) => Math.abs(v - at(normal, x!, y!)[i]!) <= 2));
    }, { timeout: 15_000 })
    .toBe(true);
  expect(errors).toEqual([]);
});

test('WebGPU : chaque style est accepté par le navigateur et dessiné juste, hors écran', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/moteur');
  for (const [id, label] of [['anime', 'Animé'], ['crayonne', 'Crayonné'], ['comics', 'Comics'], ['realiste', 'Réaliste']] as const) {
    await page.getByTestId('engine-effect').selectOption(id);
    await page.getByRole('button', { name: 'Vérifier WebGPU' }).click();
    await expect(page.getByRole('status').filter({ hasText: `WebGPU dessine correctement sur cet appareil (effet « ${label} »)` })).toBeVisible({ timeout: 20_000 });
  }
  expect(errors).toEqual([]);
});

test('Conception 3D : l’objet passe en crayonné puis en comics, l’export reste le même', async ({ page }) => {
  const errors = watchErrors(page);
  await page.addInitScript(withoutWebgpu);
  await page.goto('/#/conception');
  await page.getByTestId('conception-phrase').fill('une chaise en bois');
  await page.getByTestId('conception-go').click();
  await expect(page.getByTestId('conception-view')).toHaveAttribute('data-preview', 'shown', { timeout: 20_000 });
  const size = await page.getByTestId('conception-size').textContent();
  await page.locator('summary', { hasText: 'Style' }).click();
  await page.getByTestId('conception-style').selectOption('crayonne');
  await expect(page.getByText('crayon de couleur, hachures dans l’ombre')).toBeVisible();
  await expect.poll(async () => share(await canvasShot(page), paper), { timeout: 15_000 }).toBeGreaterThan(0.15);
  // La barre d'intensité mélange le style à l'image normale.
  await page.getByTestId('conception-intensity').fill('0.3');
  await expect.poll(async () => share(await canvasShot(page), paper), { timeout: 15_000 }).toBe(0);
  await page.getByTestId('conception-intensity').fill('1');
  await page.getByTestId('conception-style').selectOption('comics');
  await expect.poll(async () => share(await canvasShot(page), ink), { timeout: 15_000 }).toBeGreaterThan(0.004);
  await expect(page.getByTestId('conception-size')).toHaveText(size!);
  expect(errors).toEqual([]);
});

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

test('14k-2 · critère de sortie : le style choisi dans l’éditeur suit le jeu dans ▶ Jouer et dans Boreal, au pixel près', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await page.addInitScript(withoutWebgpu);
  await openEditor(page);
  await page.getByTestId('editor-add-cube').click();
  await page.getByTestId('editor-add-sphere').click();
  // Dans l'éditeur, un seul réglage : celui du jeu (pas « Effet d'image » du Laboratoire).
  await expect(page.getByTestId('engine-effect')).toHaveCount(0);
  await expect(page.getByTestId('editor-style')).toHaveValue('aucun');
  await expect(page.getByTestId('editor-style-intensity')).toHaveCount(0);
  const plainScene = await savedScene(page);
  expect(plainScene).toMatchObject({ version: 1 });
  expect(plainScene).not.toHaveProperty('look');

  // Sans style, l'image de toujours.
  await page.getByTestId('editor-play').click();
  await ready(page);
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-style', '');
  const plain = await playerPhoto(page);
  expect(share(plain, palePaper)).toBe(0);
  await page.getByRole('link', { name: '← Retour à la scène' }).click();
  await startEditor(page);

  // Crayonné à 90 % : la vue de l'éditeur devient du papier, la scène garde le style.
  await page.getByTestId('editor-style').selectOption('crayonne');
  await expect(page.getByTestId('editor-style-hint')).toContainText('Gardé avec la scène');
  await page.getByTestId('editor-style-intensity').fill('90');
  await expect(page.getByTestId('editor-look')).toContainText('Intensité : 90 %');
  await expect.poll(() => savedScene(page)).toEqual({ ...plainScene, version: 4, look: { style: 'crayonne', intensity: 90 } });
  await expect.poll(async () => share(await canvasShot(page), palePaper), { timeout: 15_000 }).toBeGreaterThan(0.1);

  // Il revient après un rechargement. L'annuler n'est pas l'affaire de l'historique des objets.
  await page.reload();
  await startEditor(page);
  await expect(page.getByTestId('editor-style')).toHaveValue('crayonne', { timeout: 20_000 });
  await expect(page.getByTestId('editor-look')).toContainText('Intensité : 90 %');
  await expect.poll(async () => share(await canvasShot(page), palePaper), { timeout: 15_000 }).toBeGreaterThan(0.1);

  // Le jeu exporté l'emporte (version 5).
  const download = page.waitForEvent('download');
  await page.getByTestId('editor-export-game').click();
  const exported = await download;
  const bytes = await readFile(await exported.path());
  const game = readGame(new Uint8Array(bytes));
  expect(game.scenes[0]?.look).toEqual({ style: 'crayonne', intensity: 90 });
  // La couverture du jeu a le même style.
  expect(share(decodePng(Buffer.from(game.cover!)), palePaper)).toBeGreaterThan(0.1);

  await page.getByTestId('editor-play').click();
  await ready(page);
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-style', 'crayonne');
  await expect(page.getByText('visite · Crayonné 90 %')).toBeVisible();
  const inForge = await playerPhoto(page);
  expect(share(inForge, palePaper)).toBeGreaterThan(0.05);

  // Dans Boreal : la même image, au pixel près ; un jeu sans style n'en prend pas.
  const boreal = await page.context().newPage();
  const borealErrors = watchErrors(boreal);
  await boreal.addInitScript(withoutWebgpu);
  await boreal.goto(BOREAL);
  await boreal.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: exported.suggestedFilename(), mimeType: 'application/zip', buffer: bytes });
  await boreal.getByRole('button', { name: `Jouer à « ${game.name} »` }).click();
  await ready(boreal);
  await expect(boreal.getByTestId('player')).toHaveAttribute('data-player-style', 'crayonne');
  expect(samePixels(inForge, await playerPhoto(boreal))).toBe(true);
  await boreal.getByRole('button', { name: '← Ludothèque' }).click();
  await boreal.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: 'Aurore.forgejeu', mimeType: 'application/zip', buffer: Buffer.from(shapesGame()) });
  await boreal.getByRole('button', { name: 'Jouer à « Aurore boréale »' }).click();
  await ready(boreal);
  await expect(boreal.getByTestId('player')).toHaveAttribute('data-player-style', '');
  expect(share(await playerPhoto(boreal), palePaper)).toBe(0);
  await boreal.close();

  // Style retiré : la scène et l'image d'avant, exactement.
  await openEditor(page);
  await page.getByTestId('editor-style').selectOption('aucun');
  await expect.poll(() => savedScene(page)).toEqual(plainScene);
  await page.getByTestId('editor-play').click();
  await ready(page);
  expect(samePixels(plain, await playerPhoto(page))).toBe(true);

  // Le jeu rouvert dans l'éditeur rend son style ; « Nouvelle scène » n'en a plus.
  await openEditor(page);
  page.on('dialog', (d) => void d.accept());
  await page.getByTestId('editor-open-input').setInputFiles({ name: 'jeu.forgejeu', mimeType: 'application/zip', buffer: bytes });
  await expect(page.getByTestId('editor-style')).toHaveValue('crayonne');
  await expect.poll(async () => (await savedScene(page))?.look).toEqual({ style: 'crayonne', intensity: 90 });
  await page.getByTestId('editor-new').click();
  await expect(page.getByTestId('editor-style')).toHaveValue('aucun');
  await expect.poll(() => savedScene(page)).toBeNull();
  expect(errors).toEqual([]);
  expect(borealErrors).toEqual([]);
});

test('14k-2 : dans le Laboratoire, l’effet des scènes d’essai et le style du jeu ne se mélangent pas', async ({ page }) => {
  test.setTimeout(60_000);
  const errors = watchErrors(page);
  await page.addInitScript(withoutWebgpu);
  await page.goto('/#/moteur');
  await page.getByTestId('engine-scene').selectOption('objets');
  await page.getByTestId('engine-effect').selectOption('crayonne');
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect.poll(async () => share(await canvasShot(page), paper), { timeout: 20_000 }).toBeGreaterThan(0.2);
  // L'éditeur montre le style de sa scène (aucun ici), pas celui choisi pour les essais…
  await page.getByTestId('engine-scene').selectOption('editeur');
  await expect(page.getByTestId('editor-style')).toHaveValue('aucun');
  await expect.poll(async () => share(await canvasShot(page), paper), { timeout: 15_000 }).toBe(0);
  await page.getByTestId('editor-style').selectOption('comics');
  // … et l'effet des essais revient en quittant l'éditeur.
  await page.getByTestId('engine-scene').selectOption('objets');
  await expect(page.getByTestId('engine-effect')).toHaveValue('crayonne');
  await expect.poll(async () => share(await canvasShot(page), paper), { timeout: 15_000 }).toBeGreaterThan(0.2);
  await page.getByTestId('engine-scene').selectOption('editeur');
  await expect(page.getByTestId('editor-style')).toHaveValue('comics');
  await expect.poll(async () => share(await canvasShot(page), paper), { timeout: 15_000 }).toBe(0);
  expect(errors).toEqual([]);
});

test('14k-2 : sur un téléphone Android, le jeu en crayonné est dessiné sur du papier ; le réglage tient dans l’écran', async ({ browser }, info) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({ viewport: { width: 915, height: 412 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.addInitScript(withoutWebgpu);
  await androidBridge(page, true);
  await page.route('**/jeu.forgejeu', (route) => route.fulfill({ status: 200, contentType: 'application/zip', body: Buffer.from(shapesGame({ style: 'crayonne', intensity: 100 })) }));
  const errors = watchErrors(page);
  const logs: string[] = [];
  page.on('console', (m) => logs.push(m.text()));
  await page.goto(BOREAL);
  await ready(page);
  // La ligne et l'image que l'émulateur attend (tests/android/emulator.sh, étape 8).
  expect(logs).toContain('forge-lecteur: prêt (webgl2), 0 modèle(s), 0 illisible(s), style Crayonné 100 %');
  const screen = info.outputPath('crayonne.png');
  await writeFile(screen, await page.screenshot());
  const check = (...options: string[]) => execFileSync('node', ['--experimental-transform-types', 'tests/android/check-screen.ts', screen, ...options], { encoding: 'utf8', stdio: 'pipe' });
  expect(check('--papier')).toContain('PPPP');
  expect(() => check()).toThrow(/n’a pas de style/);
  expect(errors).toEqual([]);
  await context.close();

  const phone = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });
  const editorPage = await phone.newPage();
  await editorPage.addInitScript(withoutWebgpu);
  await openEditor(editorPage);
  await editorPage.getByTestId('editor-style').selectOption('comics');
  await expect(editorPage.getByTestId('editor-style-intensity')).toBeVisible();
  expect((await editorPage.getByTestId('editor-style-intensity').boundingBox())!.height).toBeGreaterThanOrEqual(36);
  expect(await editorPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(412);
  await phone.close();
});
