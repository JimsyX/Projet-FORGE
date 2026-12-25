import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { readZip } from '../../packages/engine/src/zip.ts';
import { createSite, field, flatPhoto, PHOTO_SECRET, phonePhoto, siteFrame } from './site.ts';

// Un site fait dans Forge, puis publié (15-3a), dans les trois familles de navigateurs : Chromium (Chrome, Edge),
// Firefox et WebKit (Safari). Chacun écrit à sa façon dans une page, et prépare les photos à sa façon.
// Comme pour les jeux (web-page.browsers.spec.ts) : la CI les a tous les trois ; ailleurs, ceux qui manquent
// sont sautés, et le test le dit.

const ENGINES = ['chromium', 'firefox', 'webkit'] as const;

for (const engine of ENGINES) {
  test(`15-3a · ${engine} : écrire dans la page, donner des photos, publier, ouvrir le site`, async ({ playwright }, info) => {
    test.setTimeout(120_000);
    test.skip(!process.env.CI && !existsSync(playwright[engine].executablePath()), `${engine} n’est pas installé ici`);
    const browser = await playwright[engine].launch({ headless: engine === 'chromium', args: [] });
    const context = await browser.newContext({ baseURL: 'http://localhost:4173/', viewport: { width: 1360, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await createSite(page, 'Salon de Léa');

    // En vue « Ordinateur », la page est réduite pour tenir : un vrai clic de souris tombe quand même sur le bon texte.
    const spot = await page.getByTestId('site-frame').evaluate((frame: HTMLIFrameElement) => {
      const [f, t] = [frame.getBoundingClientRect(), frame.contentDocument!.querySelector('[data-f="b1.subtitle"]')!.getBoundingClientRect()];
      const scale = f.width / frame.offsetWidth;
      return { x: f.x + (t.x + 20) * scale, y: f.y + (t.y + t.height / 2) * scale, scale };
    });
    expect(spot.scale).toBeLessThan(1);
    await page.mouse.click(spot.x, spot.y);
    await expect(field(page, 'b1.subtitle')).toBeFocused();
    await page.getByRole('button', { name: 'Téléphone' }).click();

    // Le Firefox de Playwright (155, modifié pour être piloté) donne la main au cadre, pas au texte, quand un bouton
    // de Forge l'avait : il lui faut un second clic. Le vrai Firefox (155 et 162, souris et clavier du système)
    // écrit dès le premier, comme les deux autres doivent le faire ici.
    const openText = async (path: string) => {
      await field(page, path).click();
      if (engine === 'firefox' && !(await field(page, path).evaluate((el) => el === el.ownerDocument.activeElement))) await field(page, path).click();
      await expect(field(page, path)).toBeFocused();
    };
    // Une ligne : Entrée passe au texte suivant. Plusieurs lignes : Entrée va à la ligne.
    await openText('b1.title');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Coiffure à Lyon');
    await expect(field(page, 'b1.subtitle')).toHaveText('Coiffure à Lyon');
    await openText('b2.body');
    await page.keyboard.type('Bonjour.');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('À bientôt');
    const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith('forge.site.v1:'))!)!).site.blocks[1].body);
    expect(await kept()).toBe('Bonjour.\n\nÀ bientôt');
    // Mettre en gras ne fait rien : le texte reste du texte.
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.press('ControlOrMeta+B');
    await expect(field(page, 'b2.body').locator('b, strong, span[style]')).toHaveCount(0);
    expect(await kept()).toBe('Bonjour.\n\nÀ bientôt');
    // Vidée, une zone montre de nouveau son aide.
    await page.keyboard.press('Backspace');
    expect(await field(page, 'b2.body').evaluate((el) => el.childNodes.length)).toBe(0);
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(field(page, 'b2.body')).toContainText('À bientôt');

    const chooser = page.waitForEvent('filechooser');
    await siteFrame(page).getByRole('button', { name: '＋ Ajouter des photos' }).click();
    await (await chooser).setFiles([
      { name: 'IMG_1.jpg', mimeType: 'image/jpeg', buffer: await phonePhoto(page) },
      { name: 'vert.png', mimeType: 'image/png', buffer: await flatPhoto(page, '#20a060') },
    ]);
    const shots = siteFrame(page).locator('.shots img');
    await expect(shots).toHaveCount(2);
    // Redressée, et réduite.
    await expect.poll(() => shots.first().evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight])).toEqual([1067, 1600]);
    await page.getByLabel('Description de la photo 1').fill('Le salon');
    await page.getByLabel('Description de la photo 2').fill('Une plante');

    await page.getByTestId('site-publish').click();
    const paths: string[] = [];
    for (const form of ['page', 'zip']) {
      const wait = page.waitForEvent('download');
      await page.getByTestId(`publish-site-${form}`).click();
      const bytes = await readFile(await (await wait).path());
      expect(bytes.toString('latin1')).not.toContain(PHOTO_SECRET);
      const files = form === 'zip' ? readZip(bytes, { maxEntries: 10, maxTotalBytes: 64 * 1024 * 1024, maxPathChars: 100 }) : [{ path: 'index.html', bytes }];
      if (form === 'zip') expect(files.map((f) => f.path.replace(/webp|jpg/, '…'))).toEqual(['index.html', 'photos/photo-1.…', 'photos/photo-2.…']);
      for (const f of files) {
        const to = info.outputPath(form, f.path);
        await mkdir(dirname(to), { recursive: true });
        await writeFile(to, f.bytes);
      }
      paths.push(info.outputPath(form, 'index.html'));
    }

    for (const path of paths) {
      const visit = await context.newPage();
      const asked: string[] = [];
      visit.on('request', (r) => asked.push(r.url()));
      await visit.goto(pathToFileURL(path).href);
      await expect(visit.getByRole('heading', { level: 1 })).toHaveText('Salon de Léa');
      await expect(visit.locator('.text .body')).toHaveText('Bonjour.\n\nÀ bientôt');
      for (const alt of ['Le salon', 'Une plante']) {
        const image = visit.getByRole('img', { name: alt });
        await image.scrollIntoViewIfNeeded();
        await expect.poll(() => image.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0), { message: `${alt} (${path})` }).toBe(true);
      }
      expect(asked.filter((u) => !/^(file|data):/.test(u))).toEqual([]);
      await visit.close();
    }
    expect(errors).toEqual([]);
    await browser.close();
  });
}
