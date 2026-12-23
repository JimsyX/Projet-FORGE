import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { expect, test, type BrowserContextOptions, type Page } from '@playwright/test';
import { readZip } from '../../packages/engine/src/zip.ts';
import { levelsGame } from '../android/levels-game.ts';
import { withoutWebgpu } from './android.ts';
import { decodePng } from './png.ts';
import { adventure, openGame, openPublish, savePage } from './web-page.ts';

// La fiche du jeu (14l-3b) : ce qu'un magasin demande pour le présenter, dans un dossier fait sur
// l'appareil ; et la phrase de confidentialité dans la pause de tout jeu publié.

/** Largeur et hauteur d'un JPEG, lues dans son en-tête (les trois couleurs, sans transparence). */
function jpegSize(bytes: Uint8Array): { width: number; height: number; channels: number } {
  const b = Buffer.from(bytes);
  expect(b.readUInt16BE(0)).toBe(0xffd8);
  for (let at = 2; at < b.length; at += 2 + b.readUInt16BE(at + 2)) {
    const marker = b.readUInt16BE(at);
    if (marker >= 0xffc0 && marker <= 0xffc2) return { height: b.readUInt16BE(at + 5), width: b.readUInt16BE(at + 7), channels: b[at + 9]! };
  }
  throw new Error('JPEG sans taille');
}
const MiB = 1024 * 1024;

async function keepPhotos(page: Page, count: number, from = 0) {
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 30_000 });
  for (let i = from + 1; i <= from + count; i++) {
    await page.getByTestId('player-keep-photo').click();
    await expect(page.getByTestId('player-note')).toContainText(`(${i} sur 8)`, { timeout: 20_000 });
  }
}

/** Le bouton du dossier : le fichier proposé, et ce qu'il contient. */
async function prepare(page: Page, to: string) {
  const download = page.waitForEvent('download', { timeout: 30_000 });
  await page.getByTestId('listing-go').click();
  const file = await download;
  await file.saveAs(to);
  await expect(page.getByTestId('listing-note')).toContainText('est enregistré');
  const entries = readZip(new Uint8Array(await readFile(to)), { maxEntries: 32, maxTotalBytes: 64 * MiB, maxPathChars: 80 });
  return { name: file.suggestedFilename(), files: new Map(entries.map((e) => [e.path, e.bytes])) };
}
const text = (files: Map<string, Uint8Array>, path: string) => new TextDecoder().decode(files.get(path));

const DEVICES: [string, BrowserContextOptions][] = [
  ['sur ordinateur', { viewport: { width: 1280, height: 900 } }],
  ['sur un téléphone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }],
];

for (const [device, options] of DEVICES) {
  test(`14l-3b · critère de sortie, ${device} : trois photos prises en jouant, les textes relus, et le dossier complet`, async ({ browser }, info) => {
    test.setTimeout(150_000);
    const context = await browser.newContext(options);
    const page = await context.newPage();
    await withoutWebgpu(page);
    const errors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('dialog', (d) => void d.accept());
    const outside: string[] = [];
    page.on('request', (r) => !/^(http:\/\/localhost:4173\/|data:|blob:)/.test(r.url()) && outside.push(r.url()));

    const project = await openPublish(page, adventure());
    await page.getByTestId('publish-to-listing').click();
    // Le brouillon vient du jeu, et la fiche dit ce qui manque.
    await expect(page.getByTestId('listing-short')).toHaveValue('Un jeu en 3D en 3 niveaux, à jouer même sans Internet.', { timeout: 20_000 });
    await expect(page.getByTestId('listing-full')).toHaveValue(/Ta partie et ton record sont gardés sur ton appareil\./);
    await expect(page.getByTestId('listing-missing')).toContainText('au moins 2 photos');
    // Le texte trop long se voit tout de suite.
    await page.getByTestId('listing-title').fill('La cave aux pièces, un long nom');
    await expect(page.getByTestId('listing-title-count')).toHaveText('31 / 30');
    await expect(page.getByTestId('listing-missing')).toContainText('Le nom est trop long');
    await page.getByTestId('listing-title').fill('La cave aux pièces');
    await page.getByTestId('listing-full').fill('Camille a perdu ses pièces. Aide-la à les retrouver !');
    await page.getByTestId('listing-author').fill('Studio Camille');
    await page.getByTestId('listing-email').fill('jeux@exemple.org');

    // Les photos, en jouant ; la fiche est restée comme on l'a laissée.
    await page.getByRole('link', { name: '▶ Jouer et prendre des photos' }).click();
    await keepPhotos(page, 2);
    await page.getByTestId('level-next').click();
    await expect(page.getByTestId('player')).toHaveAttribute('data-player-level', 'parc');
    await keepPhotos(page, 1, 2);
    await page.goto(`/#/moteur/editeur/${encodeURIComponent(project.id)}`);
    await page.getByTestId('editor-publish').click();
    await page.getByTestId('publish-to-listing').click();
    await expect(page.getByTestId('listing-photos').locator('img')).toHaveCount(3);
    await expect(page.getByTestId('listing-author')).toHaveValue('Studio Camille');
    await expect(page.getByTestId('listing-complete')).toBeVisible();
    // La troisième photo fait la bannière ; rien ne dépasse de l'écran.
    await page.getByTestId('listing-main').nth(2).click();
    await expect(page.getByTestId('listing-main').nth(2)).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

    const { name, files } = await prepare(page, info.outputPath('fiche.zip'));
    expect(name).toBe('La cave aux pièces - fiche.zip');
    // L'icône : 512 × 512, 1 Mo au plus.
    const icon = Buffer.from(files.get('images/icone-512.png')!);
    const pixels = decodePng(icon);
    expect([pixels.width, pixels.height]).toEqual([512, 512]);
    expect(icon.length).toBeLessThanOrEqual(MiB);
    // Les autres images : la bonne taille, sans transparence, 8 Mo au plus.
    for (const [path, width, height] of [['banniere-1024x500', 1024, 500], ['itch-630x500', 630, 500], ['photo-1', 1920, 1080], ['photo-2', 1920, 1080], ['photo-3', 1920, 1080]] as const) {
      const bytes = files.get(`images/${path}.jpg`)!;
      expect(jpegSize(bytes), path).toEqual({ width, height, channels: 3 });
      expect(bytes.length, path).toBeLessThan(8 * MiB);
      expect(bytes.length, path).toBeGreaterThan(5_000);
    }
    expect(text(files, 'textes.txt')).toContain('Camille a perdu ses pièces.');
    expect(text(files, 'LISEZ-MOI.txt')).not.toContain('À COMPLÉTER');
    expect(outside).toEqual([]);
    expect(errors).toEqual([]);

    // La page de confidentialité s'ouvre seule, sans réseau.
    const policy = await browser.newContext({ offline: true });
    const doc = await policy.newPage();
    const path = info.outputPath('confidentialite.html');
    await writeFile(path, files.get('confidentialite.html')!);
    await doc.goto(pathToFileURL(path).href);
    await expect(doc).toHaveTitle(/Politique de confidentialité · Privacy policy – La cave aux pièces/);
    await expect(doc.getByRole('heading', { name: 'Privacy policy for “La cave aux pièces”' })).toBeVisible();
    await expect(doc.getByRole('link', { name: 'jeux@exemple.org' }).first()).toHaveAttribute('href', 'mailto:jeux@exemple.org');
    await policy.close();

    // Une photo retirée ne revient pas.
    await page.getByRole('button', { name: 'Retirer la photo 1' }).click();
    await expect(page.getByTestId('listing-photos').locator('img')).toHaveCount(2);
    await page.getByTestId('publish-to-page').click();
    await page.getByTestId('publish-to-listing').click();
    await expect(page.getByTestId('listing-photos').locator('img')).toHaveCount(2);
    await expect(page.getByTestId('listing-advice')).toContainText('Avec 3 photos');
    await context.close();
  });
}

test('14l-3b · un jeu publié dit dans sa pause ce qu’il fait des données ; dans Boreal et dans Forge, la pause reste comme avant', async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  await withoutWebgpu(page);
  const PRIVACY = 'Confidentialité : ce jeu n’envoie rien et ne collecte rien. Ta partie reste sur cet appareil.';
  for (const [kind, game] of [['aventure', adventure()], ['musee', levelsGame('musee')]] as const) {
    await openPublish(page, game);
    const path = info.outputPath(`${kind}.html`);
    await savePage(page, 'go', path);
    // Un téléphone tenu droit : l'image est basse, et la phrase y tient quand même.
    const phone = await browser.newContext({ offline: true, viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
    const { page: single, problems } = await openGame(phone, pathToFileURL(path).href);
    // Une visite n'a pas d'écran de jeu : son bouton ⏸ est là aussi.
    const box = async (id: string) => (await single.getByTestId(id).boundingBox())!;
    const [pause, menu] = [await box('play-pause'), await box('level-open')];
    expect(pause.x >= menu.x + menu.width || menu.x >= pause.x + pause.width || pause.y >= menu.y + menu.height || menu.y >= pause.y + pause.height).toBe(true);
    await single.getByTestId('play-pause').tap();
    await expect(single.getByTestId('pause-privacy')).toHaveText(PRIVACY);
    const [line, frame] = [await box('pause-privacy'), await box('player')];
    expect(line.y >= frame.y && line.y + line.height <= frame.y + frame.height).toBe(true);
    await single.getByTestId('pause-resume').tap();
    await expect(single.getByTestId('pause')).toHaveCount(0);
    // Le bouton ⏸ reste au niveau suivant, une seule fois.
    await single.getByTestId('level-next').tap();
    await expect(single.getByTestId('play-pause')).toHaveCount(1);
    expect(problems).toEqual([]);
    await phone.close();
  }

  const boreal = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await withoutWebgpu(boreal);
  await boreal.goto('http://localhost:4175/');
  await boreal.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: 'musee.forgejeu', mimeType: 'application/zip', buffer: Buffer.from(levelsGame('musee')) });
  await boreal.getByRole('button', { name: /^Jouer/ }).click();
  await expect(boreal.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  await expect(boreal.getByTestId('play-pause')).toHaveCount(0);
  await boreal.keyboard.press('Escape');
  await expect(boreal.getByTestId('pause-help')).toBeVisible();
  await expect(boreal.getByTestId('pause-privacy')).toBeHidden();
  await boreal.close();
});
