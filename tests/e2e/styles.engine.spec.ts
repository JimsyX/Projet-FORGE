import { test, expect, type Page } from '@playwright/test';
import { decodePng } from './png.ts';

// Styles graphiques (14k-1) : animé, crayonné, comics et réaliste, avec leur intensité, dans le
// Laboratoire (WebGL2 à l'écran et en photo, WebGPU hors écran) et dans la Conception 3D.
// Les détails de chaque style sont vérifiés point par point en Rust (engine-render/tests/styles.rs) ;
// ici, on vérifie que le navigateur dessine bien la même chose.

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

  // Comics : trait noir et couleurs vives.
  await effect.selectOption('comics');
  await expect.poll(async () => share(await canvasShot(page), ink), { timeout: 15_000 }).toBeGreaterThan(0.006);
  expect(share(await canvasShot(page), vividYellow)).toBeGreaterThan(0.01);

  // Animé et réaliste : pas de papier, une image différente de la normale et l'une de l'autre.
  const differ = (a: Shot, b: Shot) => {
    let n = 0;
    for (let y = 1; y < a.height; y += 3) for (let x = 1; x < a.width; x += 3) if (a.pixel(x, y).some((v, i) => Math.abs(v - b.pixel(x, y)[i]!) > 12)) n++;
    return (n * 9) / (a.width * a.height);
  };
  await effect.selectOption('anime');
  await expect.poll(async () => share(await canvasShot(page), ink), { timeout: 15_000 }).toBeLessThan(0.006);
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
