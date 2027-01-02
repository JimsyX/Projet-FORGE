import { readFile } from 'node:fs/promises';
import { expect, type FrameLocator, type Page } from '@playwright/test';

/** Le site, dans le cadre de l'éditeur. */
export const siteFrame = (page: Page): FrameLocator => page.frameLocator('[data-testid="site-frame"]');

/** Un texte de la page, par son adresse (`b1.title`, `b3.items.0.name`). */
export const field = (page: Page, path: string) => siteFrame(page).locator(`[data-f="${path}"]`);

/** Crée un projet « Site web » depuis le modèle, comme un débutant, et ouvre son éditeur ; renvoie le numéro du projet. */
export async function createSite(page: Page, name: string): Promise<string> {
  await page.goto('/#/creer');
  await page.getByRole('button', { name: /Vitrine élégante/ }).click();
  while (await page.getByText(/Question \d sur 3 au plus/).isVisible()) await page.locator('.question').getByRole('button', { name: /Continuer/ }).click();
  await page.getByLabel(/Nom du projet/).fill(name);
  await page.getByRole('button', { name: /^Forger/ }).click();
  await page.getByRole('link', { name: /Ouvrir mon projet/ }).click();
  await page.getByTestId('project-site').click();
  await expect(field(page, 'b1.title')).toHaveText(name);
  return decodeURIComponent(/#\/site\/([^/]+)/.exec(page.url())![1]!);
}

/** Ce que porte la photo d'essai, et qui ne doit jamais se retrouver dans un site. */
export const PHOTO_SECRET = 'TELEPHONE-DE-LEA';

/**
 * Une vraie photo de téléphone, en petit résumé : 3000 × 2000 points, prise de côté (à redresser d'un
 * quart de tour), avec le nom de l'appareil et la position GPS dans ses données cachées. Une fois
 * redressée, sa moitié haute est rouge et sa moitié basse est bleue.
 */
export async function phonePhoto(page: Page): Promise<Buffer> {
  const plain = Buffer.from(
    await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 3000;
      canvas.height = 2000;
      const pen = canvas.getContext('2d')!;
      pen.fillStyle = '#d01010';
      pen.fillRect(0, 0, 1500, 2000);
      pen.fillStyle = '#1010d0';
      pen.fillRect(1500, 0, 1500, 2000);
      return canvas.toDataURL('image/jpeg', 0.9).split(',')[1]!;
    }),
    'base64',
  );
  const make = Buffer.from(`${PHOTO_SECRET}\0`);
  const tiff = Buffer.alloc(8 + 2 + 3 * 12 + 4 + make.length + 1 + 2 + 2 * 12 + 4 + 24);
  const ifd = 8;
  const makeAt = ifd + 2 + 36 + 4;
  const gps = makeAt + make.length + (make.length % 2);
  const latAt = gps + 2 + 24 + 4;
  tiff.write('II*\0', 0, 'latin1');
  tiff.writeUInt32LE(ifd, 4);
  const entry = (at: number, tag: number, type: number, count: number, value: number) => {
    tiff.writeUInt16LE(tag, at);
    tiff.writeUInt16LE(type, at + 2);
    tiff.writeUInt32LE(count, at + 4);
    tiff.writeUInt32LE(value, at + 8);
  };
  tiff.writeUInt16LE(3, ifd);
  entry(ifd + 2, 0x010f, 2, make.length, makeAt); // l'appareil
  entry(ifd + 14, 0x0112, 3, 1, 6); // à tourner d'un quart de tour
  entry(ifd + 26, 0x8825, 4, 1, gps); // où elle a été prise
  make.copy(tiff, makeAt);
  tiff.writeUInt16LE(2, gps);
  entry(gps + 2, 1, 2, 2, 'N'.charCodeAt(0));
  entry(gps + 14, 2, 5, 3, latAt);
  [45, 1, 45, 1, 50, 1].forEach((n, i) => tiff.writeUInt32LE(n, latAt + i * 4));
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([plain.subarray(0, 2), head, body, plain.subarray(2)]);
}

/** Une image unie, pour une deuxième et une troisième photo. */
export const flatPhoto = async (page: Page, color: string): Promise<Buffer> =>
  Buffer.from(
    await page.evaluate((c) => {
      const canvas = document.createElement('canvas');
      canvas.width = 800;
      canvas.height = 600;
      const pen = canvas.getContext('2d')!;
      pen.fillStyle = c;
      pen.fillRect(0, 0, 800, 600);
      return canvas.toDataURL('image/png').split(',')[1]!;
    }, color),
    'base64',
  );

/** Une photo unie, à donner au sélecteur de fichiers. */
export const photo = async (page: Page, name: string, color: string) => ({ name, mimeType: 'image/png', buffer: await flatPhoto(page, color) });

/** Écrit dans la page comme au clavier, après avoir touché le texte. */
export async function write(page: Page, path: string, text: string) {
  await field(page, path).click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(text);
}

/** Choisit des photos par le bouton que l'on touche. */
export async function give(page: Page, open: () => Promise<void>, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const chooser = page.waitForEvent('filechooser');
  await open();
  await (await chooser).setFiles(files);
}

/** Où Forge garde ses projets. */
export const PROJECTS = 'eco:forge:mod:forge.core:projects';
export const savedProject = (page: Page, id: string) => page.evaluate(([key, i]) => JSON.parse(localStorage.getItem(key!)!).d[i!], [PROJECTS, id]);

/** Le fichier qu'un bouton fait enregistrer. */
export async function download(page: Page, testId: string) {
  const wait = page.waitForEvent('download');
  await page.getByTestId(testId).click();
  const file = await wait;
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}
