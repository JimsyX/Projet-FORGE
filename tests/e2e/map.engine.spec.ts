import { readFile } from 'node:fs/promises';
import { devices, expect, test, type Locator, type Page } from '@playwright/test';
import { readGame } from '../../packages/engine/src/game.ts';
import { withoutWebgpu } from './android.ts';

// Les cartes fermées : au doigt, sur un plan, une pièce, sa voisine, une porte et une fenêtre ; la 3D suit, chaque
// geste est une étape à annuler, tout est gardé, et le héros s'y promène, arrêté par les murs.

const STORAGE_KEY = 'forge.engine.scene.v1';

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

async function openEditor(page: Page) {
  await page.goto('/#/moteur');
  await page.getByLabel(/Forcer WebGL2/).check();
  await page.getByTestId('engine-scene').selectOption('editeur');
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(page.locator('canvas.engine-canvas')).toHaveAttribute('data-engine-scene', 'editeur', { timeout: 20_000 });
}

/** Où est ce point du plan (en cases) sur l'écran. */
async function spot(plan: Locator, x: number, z: number) {
  await plan.scrollIntoViewIfNeeded();
  const box = (await plan.boundingBox())!;
  const [wx, wz, span] = (await plan.getAttribute('data-window'))!.split(',').map(Number) as [number, number, number];
  return { x: box.x + ((x - wx) / span) * box.width, y: box.y + ((z - wz) / span) * box.height };
}

/** Trace d'une case à l'autre, bouts compris. */
async function trace(page: Page, from: [number, number], to: [number, number]) {
  const plan = page.getByTestId('map-plan');
  const a = await spot(plan, from[0] + 0.5, from[1] + 0.5);
  const b = await spot(plan, to[0] + 0.5, to[1] + 0.5);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
  await page.mouse.move(b.x, b.y);
  await page.mouse.up();
}
async function touchWall(page: Page, x: number, z: number) {
  const p = await spot(page.getByTestId('map-plan'), x, z);
  await page.mouse.click(p.x, p.y);
}
const kept = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null') as { version: number; map?: string; objects: { name: string; set?: number; position: number[] }[] } | null, STORAGE_KEY);

test('une carte au doigt : deux pièces, une porte, un héros, et les murs l’arrêtent', async ({ page }, info) => {
  test.setTimeout(180_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await openEditor(page);
  await page.getByTestId('editor-map').click();
  const panel = page.getByTestId('map-panel');
  await expect(panel).toHaveAttribute('data-map-rooms', '0');

  // Deux pièces de 4 × 4 m côte à côte.
  await trace(page, [28, 30], [31, 33]);
  await expect(panel).toHaveAttribute('data-map-rooms', '1');
  const one = (await kept(page))!;
  expect(one).toMatchObject({ version: 14, objects: [] });
  await trace(page, [32, 30], [35, 33]);
  await expect(panel).toHaveAttribute('data-map-rooms', '2');

  // Un geste, une étape.
  await page.getByTestId('editor-undo').click();
  await expect(panel).toHaveAttribute('data-map-rooms', '1');
  expect((await kept(page))!.map).toBe(one.map);
  await page.getByTestId('editor-redo').click();
  await expect(panel).toHaveAttribute('data-map-rooms', '2');

  // Une fenêtre dehors ; là où il n'y a pas de mur, c'est dit.
  await page.getByTestId('map-brush-window').click();
  await touchWall(page, 29.5, 30.1);
  await expect(panel).toHaveAttribute('data-map-openings', '1');
  await touchWall(page, 24, 24);
  await expect(page.getByTestId('editor-note')).toContainText('pas de mur ici');
  // Une porte entre les deux, à la ligne où sera le héros.
  await page.getByTestId('map-brush-door').click();
  await touchWall(page, 32.05, 31.5);
  await expect(panel).toHaveAttribute('data-map-openings', '2');

  // La couleur de la première pièce.
  await page.getByTestId('map-brush-paint').click();
  await touchWall(page, 29.5, 31.5);
  const before = (await kept(page))!.map;
  await page.getByTestId('map-floor').fill('#2f7d6b');
  await expect.poll(async () => (await kept(page))!.map).not.toBe(before);

  // Le héros, et la gravité avec lui.
  await page.getByTestId('map-hero').click();
  await expect(page.getByTestId('map-play')).toBeVisible();
  await expect(page.getByTestId('rules-gravity')).toHaveValue('9810');
  await page.screenshot({ path: info.outputPath('carte.png'), fullPage: true });

  // Deux pièces d'or pour savoir où il va : dans la pièce voisine, et dehors, derrière le mur de l'ouest.
  await page.evaluate((key) => {
    const scene = JSON.parse(localStorage.getItem(key)!);
    const coin = (id: number, x: number, group: string) => ({ id, name: group, kind: 'sphere', position: [x, 0, -500], yaw: 0, size: [500, 500, 500], color: '#ffd24a', group });
    scene.objects.push(coin(91, 2500, 'Est'), coin(92, -5000, 'Ouest'));
    // Vu de dessus : « droite » est bien l'est.
    scene.play.angle = 'top';
    scene.play.counters = [{ id: 1, name: 'Est', start: 0, shown: true }, { id: 2, name: 'Ouest', start: 0, shown: true }];
    scene.play.rules = [1, 2].map((counter) => ({
      when: { kind: 'touch', a: { kind: 'hero' }, b: { kind: 'group', name: counter === 1 ? 'Est' : 'Ouest' } },
      actions: [{ kind: 'hide', target: { kind: 'it' } }, { kind: 'count', counter, op: 'add', value: 1 }],
    }));
    localStorage.setItem(key, JSON.stringify(scene));
  }, STORAGE_KEY);

  // Rouvrir Forge : la même carte.
  const scene = (await kept(page))!;
  await page.reload();
  await openEditor(page);
  await expect(page.getByTestId('editor-map')).toContainText('Modifier la carte');
  await page.getByTestId('editor-map').click();
  await expect(panel).toHaveAttribute('data-map-openings', '2');
  expect((await kept(page))!.map).toBe(scene.map);

  // Exporter : elle part avec le jeu.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('editor-export-game').click()]);
  expect(readGame(new Uint8Array(await readFile(await download.path()))).scenes[0]!.map).toBe(scene.map);

  // Jouer aussitôt : à l'ouest, le mur l'arrête ; à l'est, il passe la porte.
  await page.getByTestId('map-play').click();
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 30_000 });
  const [east, west] = [0, 1].map((n) => page.getByTestId('play-counter').nth(n)) as [Locator, Locator];
  await page.screenshot({ path: info.outputPath('jeu.png') });
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(5000);
  await page.keyboard.up('ArrowLeft');
  await expect(west).toHaveAttribute('data-value', '0');
  await page.keyboard.down('ArrowRight');
  await expect(east).toHaveAttribute('data-value', '1', { timeout: 20_000 });
  await page.keyboard.up('ArrowRight');
  await expect(west).toHaveAttribute('data-value', '0');
  expect(errors).toEqual([]);
});

test('plusieurs objets se choisissent, se groupent et bougent ensemble', async ({ page }) => {
  await withoutWebgpu(page);
  const errors = watch(page);
  await openEditor(page);
  for (const shape of ['cube', 'sphere', 'cylinder']) await page.getByTestId(`editor-add-${shape}`).click();
  const objects = page.getByTestId('editor-objects').locator('li');
  await objects.nth(0).click();
  await page.getByTestId('editor-several').click();
  await objects.nth(1).click();
  await expect(page.getByTestId('editor')).toHaveAttribute('data-editor-chosen', '2');
  await page.getByTestId('editor-bind').click();
  await page.getByTestId('editor-several').click();
  expect((await kept(page))!.objects.map((o) => o.set !== undefined)).toEqual([true, true, false]);

  // Choisir l'un choisit l'autre ; copier copie les deux, liés entre eux mais pas au premier ensemble.
  await objects.nth(2).click();
  await objects.nth(1).click();
  await expect(page.getByTestId('editor')).toHaveAttribute('data-editor-chosen', '2');
  await page.getByTestId('editor-duplicate').click();
  await expect(objects).toHaveCount(5);
  expect(new Set((await kept(page))!.objects.flatMap((o) => (o.set === undefined ? [] : [o.set]))).size).toBe(2);
  await page.getByTestId('editor-delete').click();
  await expect(objects).toHaveCount(3);
  await page.getByTestId('editor-undo').click();
  await expect(objects).toHaveCount(5);
  expect(errors).toEqual([]);
});

test('au téléphone : un logement d’un toucher, un tracé du doigt, et tout tient dans l’écran', async ({ browser }, info) => {
  const context = await browser.newContext({ ...devices['Pixel 7'], baseURL: 'http://localhost:4173/' });
  const page = await context.newPage();
  await withoutWebgpu(page);
  const errors = watch(page);
  await openEditor(page);
  await page.getByTestId('editor-map').tap();
  await page.getByTestId('map-start-home').tap();
  const panel = page.getByTestId('map-panel');
  await expect.poll(async () => Number(await panel.getAttribute('data-map-rooms'))).toBeGreaterThan(2);
  const rooms = Number(await panel.getAttribute('data-map-rooms'));

  // Un vrai doigt : le plan suit, la page ne défile pas.
  const plan = page.getByTestId('map-plan');
  await plan.evaluate((el) => el.scrollIntoView({ block: 'end' }));
  const scrolled = await page.evaluate(() => scrollY);
  const box = (await plan.boundingBox())!;
  const cdp = await context.newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', box.x + 6, box.y + 6);
  for (let i = 1; i <= 4; i++) await touch('touchMove', box.x + 6 + i * 2, box.y + 6 + i * 30);
  await touch('touchEnd');
  await expect(panel).toHaveAttribute('data-map-rooms', String(rooms + 1));
  expect(await page.evaluate(() => scrollY)).toBe(scrolled);
  await page.screenshot({ path: info.outputPath('telephone.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(412);
  await context.close();
  expect(errors).toEqual([]);
});
