import { expect, test, type Browser, type Page } from '@playwright/test';
import { levelsGame } from '../android/levels-game.ts';
import { TAP_GAME, tapGame } from '../android/tap-game.ts';
import { androidBridge, androidEdges, inFrontOfGame, withoutWebgpu } from './android.ts';
import { decodePng } from './png.ts';
import { raceGame } from './race-game.ts';
import { openPublish, adventure } from './web-page.ts';

// 14o-1 · Le jeu remplit l'écran, quelle que soit sa forme, sans couper ce qu'on voit au départ ; et la
// partie continue quand l'écran change de forme (un appareil qu'on tourne ou qu'on déplie).

const BOREAL = 'http://localhost:4175/';
const SCREENS = {
  'pliable ouvert': { width: 640, height: 640 },
  'tablette debout': { width: 600, height: 960 },
  'téléphone debout': { width: 360, height: 740 },
  'moitié d’écran': { width: 457, height: 412 },
  'téléphone couché': { width: 880, height: 396 },
} as const;
type Size = { width: number; height: number };

const player = (page: Page) => page.getByTestId('player');
const ready = (page: Page) => expect(player(page)).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
const at = (page: Page, level: string) => expect(player(page)).toHaveAttribute('data-player-level', level);
const counter = (page: Page, id = 1) => page.locator(`[data-testid="play-counter"][data-counter="${id}"]`);

/** Un jeu publié, seul dans son application. */
async function published(browser: Browser, viewport: Size, game: Uint8Array, edges?: string) {
  const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await withoutWebgpu(page);
  await androidBridge(page, true, edges);
  await page.route('**/jeu.forgejeu', (route) => route.fulfill({ status: 200, contentType: 'application/zip', body: Buffer.from(game) }));
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(BOREAL);
  await ready(page);
  return { page, errors, close: () => context.close() };
}

/** Le jeu seul, sans ce qui est posé dessus, tel qu'il se voit. */
async function picture(page: Page) {
  const hide = await page.addStyleTag({ content: '[data-testid="play-hud"], [data-testid="level-menu"], .player-tools { visibility: hidden !important }' });
  const png = decodePng(await page.screenshot());
  await hide.evaluate((el) => (el as Element).remove());
  return png;
}
type Picture = Awaited<ReturnType<typeof picture>>;
type Color = (r: number, g: number, b: number) => boolean;
const YELLOW: Color = (r, g, b) => r > 120 && g > 90 && g > b * 1.6;
const DARK_RED: Color = (r, g, b) => r > 50 && r < 150 && r > g * 2.5 && r > b * 2.5;
const RED: Color = (r, g, b) => r > 110 && r > g * 2.5 && r > b * 2.5;
const BLUE: Color = (r, g, b) => b > 110 && b > r * 2 && b > g * 2;

/** La place d'une couleur dans l'image : ses bords et son milieu. */
function find(shot: Picture, is: Color) {
  const box = { left: shot.width, right: -1, top: shot.height, bottom: -1, points: 0 };
  for (let y = 0; y < shot.height; y++)
    for (let x = 0; x < shot.width; x++) {
      if (!is(...shot.pixel(x, y))) continue;
      box.left = Math.min(box.left, x);
      box.right = Math.max(box.right, x);
      box.top = Math.min(box.top, y);
      box.bottom = Math.max(box.bottom, y);
      box.points++;
    }
  return { ...box, x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
}

test('14o-1 : le jeu remplit chaque forme d’écran, et aucun objet du départ n’est coupé', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, errors, close } = await published(browser, SCREENS['téléphone couché'], levelsGame('minijeux'));
  for (const [name, size] of Object.entries(SCREENS)) {
    await page.setViewportSize(size);
    await expect.poll(() => player(page).boundingBox(), name).toEqual({ x: 0, y: 0, ...size });
    await expect.poll(async () => find(await picture(page), YELLOW).points, name).toBeGreaterThan(200);
    const shot = await picture(page);
    // Plus de noir : le fond du jeu (bleu nuit) jusque dans les coins.
    for (const x of [1, size.width - 2]) expect(shot.pixel(x, 1)[2], `${name} : le coin`).toBeGreaterThan(15);
    // La pièce (à droite) et le piège (à gauche) sont entiers, avec un peu d'air.
    const [coin, trap] = [find(shot, YELLOW), find(shot, DARK_RED)];
    expect(coin.right, `${name} : la pièce`).toBeLessThan(size.width * 0.985);
    expect(coin.right, `${name} : la pièce`).toBeGreaterThan(size.width * 0.6);
    expect(trap.left, `${name} : le piège`).toBeGreaterThan(size.width * 0.015);
    // Les commandes restent dans l'écran, sans se couvrir.
    const box = async (id: string) => (await page.getByTestId(id).boundingBox())!;
    const [pad, photo, pause] = [await box('play-pad'), await box('player-photo'), await box('play-pause')];
    for (const b of [pad, photo, pause]) expect(b.x >= 0 && b.y >= 0 && b.x + b.width <= size.width && b.y + b.height <= size.height, name).toBe(true);
    expect(pad.x + pad.width).toBeLessThan(photo.x);
    expect(pause.y + pause.height).toBeLessThan(pad.y);
  }
  expect(errors).toEqual([]);
  await close();
});

test('14o-3 : un héros qui part d’un côté : ce que l’écran 16:9 montre au départ se voit aussi sur un écran étroit', async ({ browser }) => {
  test.setTimeout(60_000);
  const { page, errors, close } = await published(browser, { width: 704, height: 396 }, raceGame());
  for (const [name, size] of Object.entries({ '16:9': { width: 704, height: 396 }, 'pliable ouvert': SCREENS['pliable ouvert'], 'tablette debout': SCREENS['tablette debout'] })) {
    await page.setViewportSize(size);
    await expect.poll(() => player(page).boundingBox(), name).toEqual({ x: 0, y: 0, ...size });
    await expect.poll(async () => find(await picture(page), YELLOW).points, name).toBeGreaterThan(100);
    // L'arrivée (jaune) est entière : elle ne touche pas le bord.
    expect(find(await picture(page), YELLOW).right, name).toBeLessThan(size.width * 0.985);
  }
  expect(errors).toEqual([]);
  await close();
});

test('14o-1 : sur un écran plus large que 16:9, l’image ne change pas ; le jeu continue sur les côtés', async ({ browser }) => {
  test.setTimeout(60_000);
  const { page, close } = await published(browser, { width: 704, height: 396 }, levelsGame('minijeux'));
  const before = await picture(page);
  await page.setViewportSize(SCREENS['téléphone couché']);
  await expect.poll(() => player(page).boundingBox()).toEqual({ x: 0, y: 0, width: 880, height: 396 });
  await expect.poll(async () => find(await picture(page), YELLOW).points).toBeGreaterThan(200);
  const after = await picture(page);
  let different = 0;
  for (let y = 0; y < 396; y++) for (let x = 0; x < 704; x++) if (before.pixel(x, y).some((v, i) => Math.abs(v - after.pixel(x + 88, y)[i]!) > 24)) different++;
  // Quelques points au bord des formes : le lissage n'y tombe pas toujours pareil.
  expect(different / (704 * 396)).toBeLessThan(0.002);
  await close();
});

test('14o-1 : l’appareil se déplie en pleine partie : le score reste, et la même partie se gagne au doigt', async ({ browser }) => {
  test.setTimeout(90_000);
  const { page, errors, close } = await published(browser, SCREENS['téléphone couché'], levelsGame('minijeux'));
  // Perdu d'abord : une vie de moins, l'écran de fin est là.
  await page.keyboard.down('ArrowLeft');
  await expect(page.getByTestId('play-end')).toHaveAttribute('data-win', 'false', { timeout: 15_000 });
  await page.keyboard.up('ArrowLeft');
  await expect(counter(page, 2)).toHaveAttribute('data-value', '2');
  const fits = async (id: string) => {
    const [b, size] = [(await page.getByTestId(id).boundingBox())!, page.viewportSize()!];
    expect(b.x >= 0 && b.y >= 0 && b.x + b.width <= size.width && b.y + b.height <= size.height, `${id} dans ${size.width}×${size.height}`).toBe(true);
  };
  // Les boutons de la fin se resserrent sur un écran très bas, puis reprennent leur place.
  const height = async () => (await page.getByTestId('play-replay').boundingBox())!.height;
  const usual = await height();
  await page.setViewportSize({ width: 440, height: 220 });
  await expect.poll(height).toBeLessThan(usual);
  await fits('play-replay');
  await page.setViewportSize(SCREENS['téléphone couché']);
  await expect.poll(height).toBe(usual);
  // L'écriture suit la taille de l'écran : sur un pliable ouvert, le bouton est plus grand.
  await page.setViewportSize(SCREENS['pliable ouvert']);
  await expect.poll(height).toBeGreaterThan(usual);
  await fits('play-replay');
  await expect(counter(page, 2)).toHaveAttribute('data-value', '2');
  await expect(page.getByTestId('play-end')).toHaveAttribute('data-win', 'false');

  // On rejoue, on tourne l'appareil, et la croix mène le héros à la pièce sur le nouvel écran.
  await page.getByTestId('play-replay').tap();
  await expect(page.getByTestId('play-end')).toBeHidden();
  await page.setViewportSize(SCREENS['téléphone debout']);
  const pad = (await page.getByTestId('play-pad').boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pad.x + pad.width * 0.95, y: pad.y + pad.height / 2, id: 1 }] });
  await expect(page.getByTestId('play-end')).toHaveAttribute('data-win', 'true', { timeout: 15_000 });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(counter(page)).toHaveAttribute('data-value', '1');
  // Le jeu suivant du même fichier remplit aussi l'écran.
  await page.getByTestId('play-next').tap();
  await at(page, 'deux');
  expect(await player(page).boundingBox()).toEqual({ x: 0, y: 0, ...SCREENS['téléphone debout'] });
  expect(errors).toEqual([]);
  await close();
});

test('14o-1 : sur un écran étroit, un toucher vise toujours l’objet que l’on voit ; « Suivant » laisse la croix libre', async ({ browser }) => {
  test.setTimeout(60_000);
  const first = await published(browser, SCREENS['téléphone debout'], tapGame());
  const shot = await picture(first.page);
  const [red, blue] = [find(shot, RED), find(shot, BLUE)];
  for (const b of [red, blue]) expect(b.left > 5 && b.right < 355, 'les deux cibles entières').toBe(true);
  await first.page.touchscreen.tap(red.x, red.y);
  await expect(counter(first.page)).toHaveAttribute('data-value', '1');
  // Juste à côté : rien.
  await first.page.touchscreen.tap(red.x, red.top - 12);
  await first.page.waitForTimeout(200);
  await expect(counter(first.page)).toHaveAttribute('data-value', '1');
  await first.page.touchscreen.tap(blue.x, blue.y);
  await expect(first.page.getByTestId('play-end-text')).toHaveText('Dans le mille !');
  await first.close();

  // L'introduction (sans croix), puis un niveau avec la croix : les boutons du milieu passent au-dessus d'elle.
  const second = await published(browser, SCREENS['téléphone debout'], levelsGame('aventure'));
  const next = (await second.page.getByTestId('level-next').boundingBox())!;
  await second.page.getByTestId('level-next').tap();
  await at(second.page, 'parc');
  expect(next.y + next.height).toBeLessThanOrEqual((await second.page.getByTestId('play-pad').boundingBox())!.y);
  await second.close();
});

test('14o-1 : dans Forge, ▶ Jouer essaie chaque forme d’écran sans relancer le jeu, puis tout l’écran', async ({ page }) => {
  test.setTimeout(90_000);
  await withoutWebgpu(page);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const project = await openPublish(page, adventure());
  await page.goto(`/#/jouer/${encodeURIComponent(project.id)}/parc`);
  await ready(page);
  const ratio = async () => {
    const b = (await player(page).boundingBox())!;
    return b.width / b.height;
  };
  await expect(page.getByTestId('shape-ordinateur')).toHaveAttribute('aria-pressed', 'true');
  expect(await ratio()).toBeCloseTo(16 / 9, 1);
  // Une vie perdue : elle le reste d'une forme à l'autre, la partie est la même.
  await page.keyboard.down('ArrowLeft');
  await expect(page.getByTestId('play-end')).toHaveAttribute('data-win', 'false', { timeout: 15_000 });
  await page.keyboard.up('ArrowLeft');
  for (const [id, want] of [['telephone', 20 / 9], ['telephone-debout', 9 / 20], ['tablette', 16 / 10], ['tablette-debout', 10 / 16], ['pliable', 1]] as const) {
    await page.getByTestId(`shape-${id}`).click();
    await expect(page.getByTestId(`shape-${id}`)).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => Math.abs((await ratio()) / want - 1), id).toBeLessThan(0.02);
    expect((await player(page).boundingBox())!.height, `${id} : tout se voit sans défiler`).toBeLessThanOrEqual(Math.max(0.7 * 900, 320) + 2);
    await expect(counter(page, 2)).toHaveAttribute('data-value', '2');
  }
  // Tout l'écran, puis retour : la forme choisie est retrouvée.
  await page.getByTestId('player-fill').click();
  await expect.poll(async () => (await player(page).boundingBox())!.width).toBe(page.viewportSize()!.width);
  expect((await player(page).boundingBox())!.height).toBe(page.viewportSize()!.height);
  await page.getByTestId('player-full').click();
  await expect.poll(ratio).toBeCloseTo(1, 1);
  await expect(page.getByTestId('player-full')).toHaveCount(0);
  await expect(counter(page, 2)).toHaveAttribute('data-value', '2');
  // L'application Forge sur Android et l'iPhone ne savent pas donner tout l'écran : le jeu prend toute la page.
  await page.evaluate(() => Object.defineProperty(document, 'fullscreenEnabled', { value: false }));
  await page.getByTestId('player-fill').click();
  for (const size of [page.viewportSize()!, SCREENS['téléphone debout']]) {
    await page.setViewportSize(size);
    await expect.poll(() => player(page).boundingBox()).toEqual({ x: 0, y: 0, ...size });
    expect(await inFrontOfGame(page)).toEqual([]);
  }
  expect(errors).toEqual([]);
});

test('14o-1 : dans l’application Boreal, un jeu de la ludothèque prend toute la page, et ⛶ la rend', async ({ browser }) => {
  test.setTimeout(60_000);
  const size = SCREENS['téléphone debout'];
  const context = await browser.newContext({ viewport: size, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await withoutWebgpu(page);
  await androidBridge(page, false);
  await page.goto(BOREAL);
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: 'jeu.forgejeu', mimeType: 'application/zip', buffer: Buffer.from(tapGame()) });
  await page.getByRole('button', { name: `Jouer à « ${TAP_GAME} »` }).tap();
  await ready(page);
  expect(await player(page).boundingBox()).toEqual({ x: 0, y: 0, ...size });
  expect(await inFrontOfGame(page)).toEqual([]);
  await page.getByTestId('player-full').tap();
  await expect.poll(async () => (await player(page).boundingBox())!.height).toBeLessThan(260);
  await expect(page.getByTestId('player-help')).toBeVisible();
  await page.getByTestId('player-fill').tap();
  await expect.poll(() => player(page).boundingBox()).toEqual({ x: 0, y: 0, ...size });
  // Depuis la pause, on quitte le jeu : la ludothèque revient, et elle défile de nouveau.
  await page.getByTestId('play-pause').tap();
  await page.getByTestId('pause-quit').tap();
  await expect(player(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: `Jouer à « ${TAP_GAME} »` })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe('');
  await context.close();
});

test('14o-1 : un jeu qui ne peut pas démarrer rend la page, et son message se lit', async ({ browser }) => {
  const context = await browser.newContext({ viewport: SCREENS['téléphone debout'], isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await withoutWebgpu(page);
  await androidBridge(page, false);
  // Un appareil sans carte graphique utilisable.
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    const fake = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind === 'webgl2' ? null : (real as (...args: unknown[]) => unknown).call(this, kind, ...rest);
    };
    HTMLCanvasElement.prototype.getContext = fake as typeof real;
    if (typeof OffscreenCanvas !== 'undefined') OffscreenCanvas.prototype.getContext = fake as never;
  });
  await page.goto(BOREAL);
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: 'jeu.forgejeu', mimeType: 'application/zip', buffer: Buffer.from(tapGame()) });
  await page.getByRole('button', { name: `Jouer à « ${TAP_GAME} »` }).tap();
  const error = page.getByTestId('player-error');
  await expect(error).toBeVisible({ timeout: 20_000 });
  expect((await player(page).boundingBox())!.height).toBeLessThan(260);
  // Rien n'est posé dessus : c'est bien lui que l'on touche.
  await error.scrollIntoViewIfNeeded();
  expect(await error.evaluate((el) => { const b = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)); })).toBe(true);
  await context.close();
});

test('14o-2 : le jeu va jusque sous la caméra, et ses boutons s’en écartent, même quand l’appareil se tourne', async ({ browser }) => {
  test.setTimeout(60_000);
  const size = SCREENS['téléphone couché'];
  // La caméra à gauche, large de 48 px (un téléphone couché).
  const { page, errors, close } = await published(browser, size, levelsGame('minijeux'), '0.0 0.0 0.0 48.5');
  const box = async (id: string) => (await page.getByTestId(id).boundingBox())!;
  const score = async () => (await counter(page).boundingBox())!;
  // L'image, elle, va d'un bord à l'autre.
  expect(await player(page).boundingBox()).toEqual({ x: 0, y: 0, ...size });
  expect((await picture(page)).pixel(4, 4)[2]).toBeGreaterThan(15);
  expect((await box('play-pad')).x).toBeCloseTo(48.5 + 16, 0);
  expect((await score()).x).toBeCloseTo(48.5 + 10, 0);
  const right = async (id: string) => { const b = await box(id); return size.width - b.x - b.width; };
  expect(await right('play-pause')).toBeCloseTo(10, 0);

  // Tourné d'un demi-tour : la caméra passe à droite, sans que la taille change.
  await androidEdges(page, '0.0 48.5 0.0 0.0');
  expect((await box('play-pad')).x).toBeCloseTo(16, 0);
  expect(await right('play-pause')).toBeCloseTo(48.5 + 10, 0);
  expect(await right('player-photo')).toBeCloseTo(48.5 + 9.6, 0);
  // Le doigt trouve toujours la croix, et la partie se joue.
  const pad = await box('play-pad');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pad.x + pad.width * 0.95, y: pad.y + pad.height / 2, id: 1 }] });
  await expect(page.getByTestId('play-end')).toHaveAttribute('data-win', 'true', { timeout: 15_000 });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

  // Un pliable ouvert, tenu droit : la caméra est en haut, le score passe dessous.
  await page.setViewportSize(SCREENS['pliable ouvert']);
  await androidEdges(page, '32.0 0.0 24.0 0.0');
  expect((await score()).y).toBeCloseTo(42, 0);
  // Ce qui n'est pas une distance ne casse rien.
  await androidEdges(page, 'NaN -4 rien');
  expect((await score()).y).toBeCloseTo(10, 0);
  expect(errors).toEqual([]);
  await close();
});
