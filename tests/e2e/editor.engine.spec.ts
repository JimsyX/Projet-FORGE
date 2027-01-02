import { readFile } from 'node:fs/promises';
import { test, expect, devices, type Browser, type CDPSession, type Page } from '@playwright/test';
import { readGame, writeGame } from '../../packages/engine/src/game.ts';
import { shapesGame as shapesGameBytes } from '../android/shapes-game.ts';
import { androidBack, androidBridge, withoutWebgpu } from './android.ts';
import { decodePng } from './png.ts';
import { createGameProject, keptLevels, modelsReady } from './project.ts';

// Éditeur de scène (phase 14e). Le critère de sortie : une scène faite au doigt (téléphone
// Android émulé, vrais événements tactiles) est identique, au millimètre près, à la même scène
// faite à la souris sur un ordinateur, alors que les deux écrans n'ont pas la même taille.
//
// Les points visés sont calculés depuis la caméra de départ de la scène « Éditeur »
// (engine-scene : demo::EDITOR_EYE, EDITOR_TARGET, 45° de champ vertical). Si ce calcul ne
// correspondait pas au moteur, le premier toucher sur le cube échouerait aussitôt.

const EYE = [4.5, 4.5, 7] as const;
const TARGET = [0, 0.3, 0] as const;
const FOV_Y = (45 * Math.PI) / 180;
const STORAGE_KEY = 'forge.engine.scene.v1';

type V3 = readonly [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Où un point de la scène (en mètres) apparaît sur l'écran normalisé (caméra main droite, comme glam). */
function project(p: V3, aspect: number) {
  const f = unit(sub(TARGET, EYE));
  const s = unit(cross(f, [0, 1, 0]));
  const u = cross(s, f);
  const v = sub(p, EYE);
  const depth = dot(f, v);
  const t = Math.tan(FOV_Y / 2);
  return { x: dot(s, v) / depth / (t * aspect), y: dot(u, v) / depth / t };
}

/** Sur le sol, la direction qui va de gauche à droite de l'écran. */
const SIDE = unit(cross(unit(sub(TARGET, EYE)), [0, 1, 0]));

/** La souris ou le doigt : les mêmes gestes, par deux chemins différents du navigateur. */
interface Hand {
  tap(x: number, y: number): Promise<void>;
  drag(from: { x: number; y: number }, to: { x: number; y: number }): Promise<void>;
  press(testId: string): Promise<void>;
}

const STEPS = 10;

function mouseHand(page: Page): Hand {
  return {
    tap: async (x, y) => page.mouse.click(x, y),
    drag: async (a, b) => {
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      for (let i = 1; i <= STEPS; i++) await page.mouse.move(a.x + ((b.x - a.x) * i) / STEPS, a.y + ((b.y - a.y) * i) / STEPS);
      await page.mouse.up();
    },
    press: async (id) => page.getByTestId(id).click(),
  };
}

/** De vrais événements tactiles (Chromium les transforme en « pointer events » de type touch). */
const touchOf =
  (cdp: CDPSession) =>
  (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, id) => ({ x: p.x, y: p.y, id })) });

/**
 * Un doigt s'arrête un instant avant de se lever. Levé en plein mouvement, il donnerait un élan : Chrome
 * croit alors à un défilement lancé, et le toucher suivant sert à l'arrêter au lieu d'appuyer sur le
 * bouton. Le robot, qui touche « Annuler » 50 ms plus tard, perdait ainsi un appui sur dix ou plus
 * (aucun à partir de 300 ms, le temps d'une vraie main).
 */
const settle = (page: Page) => page.waitForTimeout(100);

function touchHand(page: Page, cdp: CDPSession): Hand {
  const touch = touchOf(cdp);
  return {
    tap: async (x, y) => {
      await touch('touchStart', [{ x, y }]);
      await touch('touchEnd', []);
    },
    drag: async (a, b) => {
      await touch('touchStart', [a]);
      for (let i = 1; i <= STEPS; i++) await touch('touchMove', [{ x: a.x + ((b.x - a.x) * i) / STEPS, y: a.y + ((b.y - a.y) * i) / STEPS }]);
      await settle(page);
      await touch('touchEnd', []);
    },
    press: async (id) => page.getByTestId(id).tap(),
  };
}

const canvasOf = (page: Page) => page.locator('canvas.engine-canvas');

/** Le canvas tout en haut de l'écran (sur téléphone, le panneau des propriétés reste en bas). */
async function screenPoint(page: Page, p: V3) {
  await canvasOf(page).evaluate((c) => c.scrollIntoView({ block: 'start' }));
  const box = (await canvasOf(page).boundingBox())!;
  const ndc = project(p, box.width / box.height);
  return { x: box.x + ((ndc.x + 1) / 2) * box.width, y: box.y + ((1 - ndc.y) / 2) * box.height };
}

async function openEditor(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/#/moteur');
  await expect(page.getByRole('heading', { name: 'BoréalFX' })).toBeVisible();
  // WebGL2 : Chromium sans écran montre ses canvas dans les captures (voir engine.spec.ts).
  await page.getByLabel(/Forcer WebGL2/).check();
  await page.getByTestId('engine-scene').selectOption('editeur');
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(canvasOf(page)).toHaveAttribute('data-engine-scene', 'editeur', { timeout: 20_000 });
  await expect.poll(async () => Number(await canvasOf(page).getAttribute('data-engine-frames')), { timeout: 20_000 }).toBeGreaterThan(5);
  await expect(page.getByTestId('editor')).toBeVisible();
  return errors;
}

const editor = (page: Page) => page.getByTestId('editor');
const expectSelection = (page: Page, id: number | '') => expect(editor(page)).toHaveAttribute('data-editor-selection', String(id));
const saved = (page: Page) => page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY);

/** Toute la scène d'essai, faite avec une main (souris ou doigt). Renvoie le document gardé. */
async function buildScene(page: Page, hand: Hand) {
  const at = (p: V3) => screenPoint(page, p);

  // Un cube, posé au sol sous le milieu de la vue (aimanté à 10 cm).
  await hand.press('editor-add-cube');
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '1');
  await expectSelection(page, 0);
  await expect(page.getByTestId('editor-pos-x')).toHaveValue('-30');
  await expect(page.getByTestId('editor-pos-z')).toHaveValue('-50');

  // Toucher le vide : plus rien n'est choisi ; toucher le cube : il est choisi.
  let p = await at([-2.5, 0, 2]);
  await hand.tap(p.x, p.y);
  await expectSelection(page, '');
  p = await at([-0.3, 0.5, -0.5]);
  await hand.tap(p.x, p.y);
  await expectSelection(page, 0);

  // Déplacer : de 1,5 m vers la droite et 1 m vers l'avant, en un seul geste (une étape).
  await hand.press('editor-tool-move');
  await hand.drag(await at([-0.3, 0, -0.2]), await at([1.2, 0, 0.8]));
  await expect(page.getByTestId('editor-pos-x')).toHaveValue('120');
  await expect(page.getByTestId('editor-pos-z')).toHaveValue('50');

  // Tourner d'un quart de tour (aimanté à 15°).
  await hand.press('editor-tool-turn');
  await hand.drag(await at([1.6, 0, 0.5]), await at([1.2, 0, -0.5]));
  await expect(page.getByTestId('editor-yaw')).toHaveValue('90');

  // Tripler la taille : de 0,4 m à 1,2 m du centre, en travers de l'écran.
  await hand.press('editor-tool-resize');
  const across = (d: number): V3 => [1.2 + SIDE[0] * d, 0, 0.5 + SIDE[2] * d];
  await hand.drag(await at(across(0.4)), await at(across(1.2)));
  await expect(page.getByTestId('editor-size-x')).toHaveValue('300');
  await expect(page.getByTestId('editor-size-y')).toHaveValue('300');

  // Une sphère, puis retour au cube, dupliqué ; la copie est supprimée puis revient (annuler).
  await hand.press('editor-add-sphere');
  await expectSelection(page, 1);
  p = await at([1.2, 1.5, 0.5]);
  await hand.tap(p.x, p.y);
  await expectSelection(page, 0);
  await hand.press('editor-duplicate');
  await expectSelection(page, 2);
  await expect(page.getByTestId('editor-pos-x')).toHaveValue('170');
  await hand.press('editor-delete');
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '2');
  await hand.press('editor-undo');
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '3');

  await expect.poll(() => saved(page)).toContain('"id": 2');
  return (await saved(page))!;
}

/** Les pixels orange du contour de sélection (engine-render : OUTLINE_COLOR). */
async function outlinePixels(page: Page) {
  const image = decodePng(await canvasOf(page).screenshot());
  let n = 0;
  for (let y = 0; y < image.height; y++)
    for (let x = 0; x < image.width; x++) {
      const [r, g, b] = image.pixel(x, y);
      if (r! > 220 && g! > 140 && g! < 200 && b! < 90) n++;
    }
  return n;
}

/**
 * Arrête le moteur d'une page dont on n'a plus besoin (en quittant la page du moteur). Avec la carte
 * logicielle, chaque moteur allumé prend du calcul à l'ordinateur des tests, et les autres tests (dont
 * les mesures de temps) en pâtiraient.
 */
const stopEngine = (page: Page) => page.goto('/#/projets');

async function phone(browser: Browser) {
  const context = await browser.newContext({ ...devices['Pixel 7'], baseURL: 'http://localhost:4173/' });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  return { context, page, cdp };
}

test('Éditeur : la même scène au doigt (téléphone) et à la souris (ordinateur), au millimètre près', async ({ page, browser }) => {
  test.setTimeout(120_000);
  // À la souris, sur l'écran d'ordinateur.
  const desktopErrors = await openEditor(page);
  const withMouse = await buildScene(page, mouseHand(page));

  // Au doigt, sur un téléphone Android (écran étroit, densité ×2,6, événements tactiles).
  const { context, page: mobile, cdp } = await phone(browser);
  const mobileErrors = await openEditor(mobile);
  expect(await mobile.evaluate(() => navigator.maxTouchPoints)).toBeGreaterThan(0);
  const withFinger = await buildScene(mobile, touchHand(mobile, cdp));

  expect(withFinger).toBe(withMouse);
  const doc = JSON.parse(withMouse) as { objects: { id: number; kind: string; position: number[]; yaw: number; size: number[] }[] };
  expect(doc.objects.map((o) => [o.id, o.kind, o.position, o.yaw, o.size])).toEqual([
    [0, 'cube', [1200, 0, 500], 90, [3000, 3000, 3000]],
    // La sphère, posée sous le milieu de la vue, s'est mise à côté du grand cube.
    [1, 'sphere', [-1500, 0, -500], 0, [1000, 1000, 1000]],
    [2, 'cube', [1700, 0, 500], 90, [3000, 3000, 3000]],
  ]);

  // Pincer la copie du cube (deux doigts qui s'écartent) l'agrandit, en une seule étape.
  // Un point de la copie qui dépasse du cube d'origine (x de 2,7 à 3,2 m).
  const center = await screenPoint(mobile, [3.0, 1.5, 0.5]);
  const touch = touchOf(cdp);
  await touch('touchStart', [center]);
  // Le second doigt, au-dessus du premier, s'écarte de 40 à 60 points : ×1,5.
  await touch('touchStart', [center, { x: center.x, y: center.y - 40 }]);
  for (let i = 1; i <= STEPS; i++) await touch('touchMove', [center, { x: center.x, y: center.y - 40 - i * 2 }]);
  await settle(mobile);
  await touch('touchEnd', [center]);
  await touch('touchEnd', []);
  await expectSelection(mobile, 2);
  await expect(mobile.getByTestId('editor-size-x')).toHaveValue('450');
  await mobile.getByTestId('editor-undo').tap();
  await expect(mobile.getByTestId('editor-size-x')).toHaveValue('300');

  // La scène est retrouvée après un rechargement de la page (gardée sur l'appareil).
  await mobile.reload();
  await openEditor(mobile);
  await expect(editor(mobile)).toHaveAttribute('data-editor-objects', '3');
  expect(await saved(mobile)).toBe(withMouse);

  await context.close();
  expect(desktopErrors).toEqual([]);
  expect(mobileErrors).toEqual([]);
});

test('Éditeur : contour de sélection, raccourcis clavier, propriétés et fichier de scène', async ({ page }) => {
  const errors = await openEditor(page);
  await page.getByTestId('editor-add-cube').click();
  await expectSelection(page, 0);
  // Échap ne choisit plus rien ; choisi à nouveau (dans la liste), le cube a son contour orange.
  await page.keyboard.press('Escape');
  await expectSelection(page, '');
  await page.waitForTimeout(500);
  const plain = await outlinePixels(page);
  await page.getByTestId('editor-objects').getByRole('option', { name: 'Cube' }).click();
  await expectSelection(page, 0);
  await expect.poll(() => outlinePixels(page), { timeout: 10_000 }).toBeGreaterThan(plain + 150);

  // Le panneau des propriétés : en centimètres et en degrés ; une valeur refusée est expliquée.
  await page.getByTestId('editor-name').fill('Table');
  await page.getByTestId('editor-name').press('Enter');
  await expect(page.getByTestId('editor-objects').getByRole('option', { name: 'Table' })).toBeVisible();
  await page.getByTestId('editor-pos-y').fill('25,5');
  await page.getByTestId('editor-pos-y').press('Enter');
  await expect(page.getByTestId('editor-pos-y')).toHaveValue('25,5');
  await page.getByTestId('editor-size-x').fill('0');
  await page.getByTestId('editor-size-x').press('Enter');
  await expect(page.getByTestId('editor-note')).toContainText('Les dimensions vont de 1 cm à 100 m.');
  await expect(page.getByTestId('editor-size-x')).toHaveValue('100');

  // Raccourcis (hors des champs) : Ctrl+Z annule la hauteur, Ctrl+Y la rétablit, Ctrl+D duplique, Suppr supprime.
  await page.getByTestId('editor-size-x').blur();
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('editor-pos-y')).toHaveValue('0');
  await page.keyboard.press('Control+y');
  await expect(page.getByTestId('editor-pos-y')).toHaveValue('25,5');
  await page.keyboard.press('Control+d');
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '2');
  await page.keyboard.press('Delete');
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '1');

  // Enregistrer : un fichier de scène ; l'ouvrir (après « Nouvelle scène ») redonne la même scène.
  const download = page.waitForEvent('download');
  await page.getByTestId('editor-save').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('scene.forge-scene.json');
  const text = await readFile(await file.path(), 'utf8');
  expect(JSON.parse(text)).toMatchObject({ format: 'forge-scene', version: 1, objects: [{ id: 0, name: 'Table', position: [-300, 255, -500] }] });
  page.on('dialog', (d) => void d.accept());
  await page.getByTestId('editor-new').click();
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '0');
  await page.getByTestId('editor-open-input').setInputFiles({ name: 'scene.forge-scene.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '1');
  await expect(page.getByTestId('editor-note')).toContainText('1 objet(s) ouvert(s)');
  // Un fichier abîmé est refusé, sans toucher à la scène.
  await page.getByTestId('editor-open-input').setInputFiles({ name: 'faux.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"autre"}') });
  await expect(page.getByTestId('editor-note')).toContainText('n’est pas une scène de Forge');
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '1');
  expect(errors).toEqual([]);
});

test('14g : le modèle placé revient après un rechargement, et la scène devient un jeu .forgejeu', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const errors = await openEditor(page);
  await expect(page.getByTestId('editor-shelf')).toHaveAttribute('data-shelf-count', '0');
  // La maison d'exemple est posée, et gardée sur l'appareil avec la scène.
  await page.getByTestId('editor-sample').click();
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '1');
  await expect(page.getByTestId('editor-shelf')).toHaveAttribute('data-shelf-count', '1');

  // Après un rechargement, la maison revient d'elle-même : plus de boîte grise (avant 14g, il fallait la réimporter).
  await page.reload();
  await openEditor(page);
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '1');
  await expect.poll(async () => (await page.getByTestId('editor-missing').count()) === 0, { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(1500);
  await modelsReady(page);

  // « Exporter le jeu » : un .forgejeu qui contient la scène, la maison et une image de couverture.
  const download = page.waitForEvent('download');
  await page.getByTestId('editor-export-game').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Ma scène.forgejeu');
  const bytes = new Uint8Array(await readFile(await file.path()));
  const game = readGame(bytes);
  expect(game).toMatchObject({ name: 'Ma scène', version: '0.1.0', madeWith: 'Forge', entry: 'main' });
  expect(game.scenes[0]?.objects).toHaveLength(1);
  expect(game.assets).toHaveLength(1);
  expect(game.assets[0]?.files[0]?.name).toBe('maison.glb');
  expect(game.scenes[0]?.objects[0]?.asset).toBe(game.assets[0]?.key);
  expect(game.cover && Array.from(game.cover.slice(1, 4))).toEqual([0x50, 0x4e, 0x47]);
  await expect(page.getByTestId('editor-note')).toContainText('Jeu enregistré dans Ma scène.forgejeu');

  // Sur un autre appareil qui n'a que la scène, sans le fichier de la maison : une fois cherchée, Forge la dit introuvable.
  const scene = (await saved(page))!;
  await stopEngine(page);
  const context = await browser.newContext({ ...devices['Pixel 7'], baseURL: 'http://localhost:4173/' });
  const bare = await context.newPage();
  await bare.goto('/#/projets');
  await bare.evaluate(([key, text]) => localStorage.setItem(key!, text!), [STORAGE_KEY, scene]);
  const bareErrors = await openEditor(bare);
  await expect(editor(bare)).toHaveAttribute('data-editor-objects', '1');
  await expect(bare.getByTestId('editor-missing')).toContainText('Un modèle de la scène est introuvable', { timeout: 15_000 });
  await expect(bare.getByTestId('editor-loading')).toHaveCount(0);
  expect(bareErrors).toEqual([]);
  await bare.close();

  // Avec le jeu entier : il s'ouvre avec sa maison, sans boîte grise.
  const other = await context.newPage();
  await other.goto('/#/projets');
  await other.evaluate((key) => localStorage.removeItem(key), STORAGE_KEY);
  const otherErrors = await openEditor(other);
  await other.getByTestId('editor-open-input').setInputFiles({ name: 'Ma scène.forgejeu', mimeType: 'application/zip', buffer: Buffer.from(bytes) });
  await expect(editor(other)).toHaveAttribute('data-editor-objects', '1');
  await expect(other.getByTestId('editor-note')).toContainText('Jeu « Ma scène » ouvert');
  await expect(other.getByTestId('editor-shelf')).toHaveAttribute('data-shelf-count', '1');
  await other.waitForTimeout(1500);
  await modelsReady(other);
  // Un jeu abîmé est refusé, sans toucher à la scène.
  const broken = Buffer.from(bytes);
  broken[broken.length - 30] = broken[broken.length - 30]! ^ 0xff;
  await other.getByTestId('editor-open-input').setInputFiles({ name: 'abime.forgejeu', mimeType: 'application/zip', buffer: broken });
  await expect(other.getByTestId('editor-note')).toHaveAttribute('role', 'alert');
  await expect(editor(other)).toHaveAttribute('data-editor-objects', '1');
  await context.close();

  // Une scène de projet inconnue le dit, au lieu d'ouvrir une scène vide.
  await page.goto('/#/moteur/editeur/prj_inconnu');
  await expect(page.getByText('Ce projet n’existe pas (ou plus) sur cet appareil.')).toBeVisible();
  expect(errors).toEqual([]);
  expect(otherErrors).toEqual([]);
});

/** La photo du jeu (📷), lue pixel par pixel. */
async function playerPhoto(page: Page) {
  const download = page.waitForEvent('download');
  await page.getByTestId('player-photo').click();
  return decodePng(await readFile(await (await download).path()));
}
const bricks = (shot: ReturnType<typeof decodePng>) => {
  let n = 0;
  for (let y = 0; y < shot.height; y += 2)
    for (let x = 0; x < shot.width; x += 2) {
      const [r, g, b] = shot.pixel(x, y);
      if (r > 110 && r > g * 1.5 && r > b * 1.6) n++;
    }
  return n;
};
const samePixels = (a: ReturnType<typeof decodePng>, b: ReturnType<typeof decodePng>) => {
  if (a.width !== b.width || a.height !== b.height) return false;
  for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) if (a.pixel(x, y).join() !== b.pixel(x, y).join()) return false;
  return true;
};

// Sans WebGPU (`withoutWebgpu`) : le lecteur passe tout seul à WebGL2 (Chromium sans écran ne relit
// pas un canvas WebGPU, voir engine.spec.ts).

test('14g : ▶ Jouer lance la scène dans le lecteur universel, la même image à chaque fois, la caméra seule répond', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors = await openEditor(page);
  await expect(page.getByTestId('editor-play')).toHaveCount(0);
  await page.getByTestId('editor-sample').click();
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '1');
  await page.getByTestId('editor-play').click();
  await expect(page).toHaveURL(/#\/jouer$/);
  const player = page.getByTestId('player');
  await expect(player).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  await expect(player).toHaveAttribute('data-player-models', '1');
  await expect(player).toHaveAttribute('data-player-api', 'webgl2');
  await expect(page.getByTestId('player-missing')).toHaveCount(0);

  // La maison est là, cadrée ; et la même scène donne la même image, au pixel près.
  const first = await playerPhoto(page);
  expect(first.width).toBe(960);
  expect(bricks(first)).toBeGreaterThan(400);
  await page.reload();
  await expect(player).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  expect(samePixels(first, await playerPhoto(page))).toBe(true);

  // Glisser tourne autour de la maison ; rien n'est choisi ni déplacé.
  const box = (await page.locator('canvas.player-canvas').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + box.width / 2 + i * 12, box.y + box.height / 2);
  await page.mouse.up();
  const turned = await playerPhoto(page);
  expect(samePixels(first, turned)).toBe(false);
  expect(bricks(turned)).toBeGreaterThan(400);
  const doc = await saved(page);
  await page.getByRole('link', { name: '← Retour à la scène' }).click();
  await expect(page).toHaveURL(/#\/moteur\/editeur$/);
  expect(await saved(page)).toBe(doc);
  await stopEngine(page);

  // Sur un téléphone : une scène faite au doigt se joue aussi (repli WebGL2 si besoin).
  const { context, page: mobile } = await phone(browser);
  await withoutWebgpu(mobile);
  const mobileErrors = await openEditor(mobile);
  await mobile.getByTestId('editor-add-cube').tap();
  await mobile.getByTestId('editor-play').tap();
  await expect(mobile.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  const view = (await mobile.getByTestId('player').boundingBox())!;
  expect(Math.round((view.width / view.height) * 100)).toBe(178);
  expect(await mobile.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(412);
  await context.close();

  // Une scène vide le dit, avec le chemin pour la remplir.
  await page.evaluate((key) => localStorage.removeItem(key), STORAGE_KEY);
  await page.goto('/#/jouer');
  await expect(page.getByTestId('player-blocked')).toContainText('La scène est vide');
  expect(errors).toEqual([]);
  expect(mobileErrors).toEqual([]);
});

test('14g : un projet a sa scène ; ▶ Jouer la lance sous le nom du projet, depuis la scène et depuis le projet', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  const { id, name } = await createGameProject(page);
  // Pas encore de scène : pas de ▶ Jouer sur la page du projet.
  await expect(page.getByTestId('project-play')).toHaveCount(0);

  // La scène du projet s'ouvre, moteur démarré ; elle est gardée à part de celle du Laboratoire.
  await page.goto(`/#/moteur/editeur/${encodeURIComponent(id)}`);
  await expect(page.getByTestId('engine-project').locator('h1')).toHaveText(`Scène du projet « ${name} »`);
  await expect(page.getByTestId('editor')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('editor-sample').click();
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '1');
  // (14n-1 : dans la grande armoire de l'appareil, un niveau par scène.)
  const kinds = async () => (await keptLevels(page))[`${id}/main`]?.objects.map((o: { kind: string }) => o.kind);
  await expect.poll(kinds).toEqual(['asset']);
  expect(await saved(page)).toBeNull();

  // ▶ Jouer depuis la scène : le jeu porte le nom du projet.
  await page.getByTestId('editor-play').click();
  await expect(page).toHaveURL(new RegExp(`#/jouer/${encodeURIComponent(id)}$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`▶ ${name}`);
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  expect(bricks(await playerPhoto(page))).toBeGreaterThan(400);

  // … et depuis la page du projet.
  await page.goto(`/#/projet/${encodeURIComponent(id)}`);
  await page.getByTestId('project-play').click();
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  expect(errors).toEqual([]);
});

test('14h : « 📦 Publier en APK » est proposé pour la scène d’un projet ; dans un navigateur, Forge explique pourquoi il faut l’application', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  // Le Laboratoire n'est pas un projet : pas d'application à publier.
  const errors = await openEditor(page);
  await expect(page.getByTestId('editor-publish')).toHaveCount(0);

  const { id } = await createGameProject(page);
  await page.goto(`/#/moteur/editeur/${encodeURIComponent(id)}`);
  await expect(page.getByTestId('editor')).toBeVisible({ timeout: 20_000 });
  // Scène vide : rien à publier.
  await expect(page.getByTestId('editor-publish')).toBeDisabled();
  await page.getByTestId('editor-sample').click();
  await page.getByTestId('editor-publish').click();
  await expect(page.getByTestId('editor-publish')).toHaveAttribute('aria-expanded', 'true');
  // D'abord la page web, qui marche partout (14l-1) ; l'application Android est juste à côté.
  await expect(page.getByTestId('publish-page')).toBeVisible();
  await page.getByTestId('publish-to-apk').click();
  // Dans un navigateur : ni clé, ni publication ; l'explication, et l'autre chemin (.forgejeu).
  await expect(page.getByTestId('publish-web')).toContainText('application Forge');
  await expect(page.getByTestId('publish-web')).toContainText('coffre-fort');
  await expect(page.getByTestId('publish-apk')).toHaveCount(0);
  // La nouvelle règle d'Android pour les applications hors du magasin, expliquée simplement (14l-1).
  await page.getByTestId('publish-rule').locator('summary').click();
  await expect(page.getByTestId('publish-rule')).toContainText('50 appareils au plus');
  // Google Play (14l-3) : la même explication, avec ce que Google demande et ce qui reste gratuit.
  await page.getByTestId('publish-to-google').click();
  await expect(page.getByTestId('publish-google-web')).toContainText('application Forge');
  await expect(page.getByTestId('publish-google')).toHaveCount(0);
  await page.getByTestId('publish-google-rule').locator('summary').click();
  await expect(page.getByTestId('publish-google-rule')).toContainText('une seule fois');
  await expect(page.getByTestId('publish-google-rule')).toContainText('Sans rien payer');
  await page.getByRole('button', { name: 'Fermer' }).click();
  await expect(page.getByTestId('publish-google-web')).toHaveCount(0);
  expect(errors).toEqual([]);
});

const BOREAL = 'http://localhost:4175/';

/** Ajoute un fichier .forgejeu dans Boreal, puis lance le jeu ; renvoie la photo du jeu. */
async function playInBoreal(boreal: Page, file: { name: string; bytes: Buffer }, gameName: string) {
  await boreal.goto(BOREAL);
  await boreal.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: file.name, mimeType: 'application/zip', buffer: file.bytes });
  await expect(boreal.getByRole('status').first()).toContainText(`« ${gameName} »`);
  await expect(boreal.getByRole('status').first()).toContainText('Il est prêt à jouer.');
  // La couverture : l'image de la scène, faite par Forge à l'export.
  const cover = boreal.getByTestId('game-cover');
  await expect(cover).toBeVisible();
  expect(await cover.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(480);
  // Toujours là après un rechargement (gardé sur l'appareil, dans l'espace de Boreal).
  await boreal.reload();
  await boreal.getByRole('button', { name: `Jouer à « ${gameName} »` }).click();
  const player = boreal.getByTestId('player');
  await expect(player).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  await expect(player).toHaveAttribute('data-player-api', 'webgl2');
  return playerPhoto(boreal);
}

test('14g · critère de sortie : un jeu créé dans Forge se lance dans Boreal, la même image au pixel près (ordinateur et téléphone)', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await withoutWebgpu(page);
  const errors: string[] = [];
  const watch = (p: Page) => {
    p.on('console', (m) => m.type() === 'error' && errors.push(`${p.url()} ${m.text()}`));
    p.on('pageerror', (e) => errors.push(String(e)));
  };
  watch(page);

  // Dans Forge : un projet, sa scène (la maison et une sphère), le jeu exporté.
  const { id, name } = await createGameProject(page);
  await page.goto(`/#/moteur/editeur/${encodeURIComponent(id)}`);
  await expect(page.getByTestId('editor')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('editor-sample').click();
  await page.getByTestId('editor-add-sphere').click();
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '2');
  const download = page.waitForEvent('download');
  await page.getByTestId('editor-export-game').click();
  const exported = await download;
  expect(exported.suggestedFilename()).toMatch(/\.forgejeu$/);
  const file = { name: exported.suggestedFilename(), bytes: await readFile(await exported.path()) };
  expect(readGame(new Uint8Array(file.bytes))).toMatchObject({ name, scenes: [{ objects: [{}, {}] }] });

  // ▶ Jouer dans Forge…
  await page.getByTestId('editor-play').click();
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  const inForge = await playerPhoto(page);
  expect(bricks(inForge)).toBeGreaterThan(400);
  await stopEngine(page);

  // … et dans Boreal : la même image, au pixel près.
  const boreal = await page.context().newPage();
  await withoutWebgpu(boreal);
  watch(boreal);
  const inBoreal = await playInBoreal(boreal, file, name);
  expect(samePixels(inForge, inBoreal)).toBe(true);
  await boreal.close();

  // Sur un téléphone (autre appareil) : le jeu ouvert dans Forge et lancé dans Boreal, même image aussi.
  const { context, page: mobile } = await phone(browser);
  await withoutWebgpu(mobile);
  watch(mobile);
  await openEditor(mobile);
  await mobile.getByTestId('editor-open-input').setInputFiles({ name: file.name, mimeType: 'application/zip', buffer: file.bytes });
  await expect(editor(mobile)).toHaveAttribute('data-editor-objects', '2');
  await mobile.getByTestId('editor-play').tap();
  await expect(mobile.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  const forgePhone = await playerPhoto(mobile);
  expect(bricks(forgePhone)).toBeGreaterThan(400);
  await stopEngine(mobile);
  const borealPhone = await context.newPage();
  await withoutWebgpu(borealPhone);
  watch(borealPhone);
  expect(samePixels(forgePhone, await playInBoreal(borealPhone, file, name))).toBe(true);
  expect(await borealPhone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(412);
  await context.close();
  expect(errors).toEqual([]);
});

/** Le petit jeu de formes simples des vérifications Android (le même que sur l'émulateur). */
const shapesGame = () => Buffer.from(shapesGameBytes());

test('14h : un jeu rangé dans l’application Android se lance tout de suite, en plein écran, sans ludothèque', async ({ browser }) => {
  test.setTimeout(90_000);
  // Un téléphone tenu à l'horizontale (le lecteur se met en paysage).
  const context = await browser.newContext({ viewport: { width: 915, height: 412 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await withoutWebgpu(page);
  await androidBridge(page, true);
  const game = shapesGame();
  await page.route('**/jeu.forgejeu', (route) => route.fulfill({ status: 200, contentType: 'application/zip', body: game }));
  const errors: string[] = [];
  const logs: string[] = [];
  page.on('console', (m) => (m.type() === 'error' ? errors.push(m.text()) : logs.push(m.text())));
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(BOREAL);
  const player = page.getByTestId('player');
  await expect(player).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  await expect(player).toHaveAttribute('data-player-api', 'webgl2');
  // Un jeu sans règle (format v2) se visite : pas d'écran de jeu, pas de croix (14i).
  await expect(page.getByTestId('play-hud')).toHaveCount(0);
  // Ni ludothèque ni bouton « ← Ludothèque » : le jeu seul.
  await expect(page.getByRole('heading', { name: 'Ludothèque' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '← Ludothèque' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Aurore boréale 1.2.3' })).toBeVisible();
  // Le jeu remplit l'écran (14o), sans bande noire.
  expect(await player.boundingBox()).toEqual({ x: 0, y: 0, width: 915, height: 412 });
  // La ligne attendue dans le journal d'Android (vérifiée sur émulateur en 14h-3).
  expect(logs).toContain('forge-lecteur: prêt (webgl2), 0 modèle(s), 0 illisible(s)');

  // La photo passe par le pont : rangée dans les images de l'appareil, pas téléchargée.
  await page.getByRole('button', { name: 'Prendre une photo du jeu' }).tap();
  await expect(page.getByRole('status')).toHaveText('Photo rangée dans Images/BoréalFX.');
  const saved = await page.evaluate(() => (window as unknown as { __savedPhoto: { base64: string; name: string } }).__savedPhoto);
  expect(saved.name).toBe('Aurore boréale - photo.png');
  const shot = decodePng(Buffer.from(saved.base64, 'base64'));
  expect([shot.width, shot.height]).toEqual([960, 540]);
  expect(bricks(shot)).toBeGreaterThan(400);

  // « Retour » d'Android : rien à fermer dans la page, l'application se ferme.
  expect(await androidBack(page)).toBe(false);
  // Un jeu seul ne crée pas de ludothèque sur l'appareil.
  expect(await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).not.toContain('eco-boreal-games');
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('eco:')))).toEqual([]);
  expect(errors).toEqual([]);
  await context.close();
});

// Vu sur l'émulateur Android de la CI (14n-1) : au moment de la photo, la carte graphique refuse la zone de
// dessin (« framebuffer incomplete »). La photo était noire, et pourtant annoncée comme enregistrée.
test('📷 : une carte graphique qui refuse la photo : elle est refaite, et jamais enregistrée noire', async ({ page }) => {
  await withoutWebgpu(page);
  await androidBridge(page, true);
  await page.addInitScript(() => {
    const w = window as unknown as { refusals: number };
    w.refusals = 0;
    const gl = WebGL2RenderingContext.prototype;
    const { framebufferRenderbuffer, framebufferTexture2D, readPixels } = gl;
    // Refuser, c'est ne rien attacher : sans cela, la zone de l'image d'avant resterait en place, et servirait.
    gl.framebufferRenderbuffer = function (target, point, kind, buffer) {
      framebufferRenderbuffer.call(this, target, point, kind, w.refusals === 0 ? buffer : null);
    };
    gl.framebufferTexture2D = function (target, point, kind, texture, level) {
      framebufferTexture2D.call(this, target, point, kind, w.refusals === 0 ? texture : null, level);
    };
    // La lecture des pixels finit une photo : la suivante a droit à un refus de moins.
    gl.readPixels = function (...args: unknown[]) {
      (readPixels as (...a: unknown[]) => void).apply(this, args);
      if (w.refusals > 0) w.refusals--;
    };
  });
  const game = shapesGame();
  await page.route('**/jeu.forgejeu', (route) => route.fulfill({ status: 200, contentType: 'application/zip', body: game }));
  await page.goto(BOREAL);
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  const refuse = (times: number) => page.evaluate((n) => Object.assign(window, { refusals: n, __savedPhoto: undefined }), times).then(() => undefined);
  const saved = () => page.evaluate(() => (window as unknown as { __savedPhoto?: { base64: string } }).__savedPhoto?.base64);
  const photo = page.getByRole('button', { name: 'Prendre une photo du jeu' });

  // Refusée une fois : la deuxième est la bonne.
  await refuse(1);
  await photo.click();
  await expect(page.getByRole('status')).toHaveText('Photo rangée dans Images/BoréalFX.');
  expect(bricks(decodePng(Buffer.from((await saved())!, 'base64')))).toBeGreaterThan(400);

  // Refusée à chaque fois : c'est dit, et rien n'est enregistré.
  await refuse(100);
  await photo.click();
  await expect(page.getByRole('status')).toHaveText('La photo n’a pas pu être prise : La carte graphique n’a pas pu dessiner cette image.');
  expect(await saved()).toBeUndefined();

  // La carte graphique remise, la photo aussi.
  await refuse(0);
  await photo.click();
  await expect(page.getByRole('status')).toHaveText('Photo rangée dans Images/BoréalFX.');
  expect(bricks(decodePng(Buffer.from((await saved())!, 'base64')))).toBeGreaterThan(400);
});

test('14h : Boreal pour Android garde sa ludothèque ; « retour » ferme d’abord le jeu', async ({ browser }) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await withoutWebgpu(page);
  await androidBridge(page, false);
  const logs: string[] = [];
  page.on('console', (m) => logs.push(m.text()));
  await page.goto(BOREAL);
  await expect(page.getByRole('heading', { name: 'Ludothèque' })).toBeVisible();
  // La ligne que l'émulateur attend dans le journal d'Android (14h-3).
  await expect.poll(() => logs).toContain('forge-lecteur: ludothèque prête');
  expect(await androidBack(page)).toBe(false);
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: 'Aurore boréale.forgejeu', mimeType: 'application/zip', buffer: shapesGame() });
  await page.getByRole('button', { name: 'Jouer à « Aurore boréale »' }).tap();
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  expect(await androidBack(page)).toBe(true);
  await expect(page.getByTestId('player')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Ludothèque' })).toBeVisible();
  expect(await androidBack(page)).toBe(false);
  await context.close();
});
