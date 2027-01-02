import { existsSync, mkdirSync } from 'node:fs';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { gameFileName } from '../../packages/engine/src/game.ts';
import { unpackWebApp } from '../../packages/web-app/src/index.ts';
import { packZip } from '../../packages/web-app/test/zip.ts';
import { asked, insideTheApp } from './inside-app.ts';
import { HOSTILE_RESULTS, hostileApp, neighbour, outside, trialApp, trialResults, zipFile } from './web-app.ts';

// Publier un jeu web apporté à Forge (15-2), avec les vrais boutons. En CI, les applications obtenues partent
// ensuite sur un vrai Windows et un vrai Linux, où le jeu est lancé (tests/desktop/play-web.ts).

const READERS = join(import.meta.dirname, '../../apps/forge-web/public/lecteur');
const missing = ['windows', 'linux'].filter((s) => !existsSync(join(READERS, `lecteur-${s}.bin`)));
// Les lecteurs sont construits par GitHub. Sur un poste sans eux, le test est sauté et le dit ; en CI, il échoue.
const needReaders = () => test.skip(!process.env.CI && missing.length > 0, `lecteur pas construit ici : ${missing.join(', ')} (apps/player-desktop/README.md)`);

/** Apporte le jeu à Forge, puis ouvre « 🚀 Publier ». */
async function bring(page: Page, zip: Uint8Array, name: string): Promise<string> {
  await page.goto('/#/creer');
  await page.getByLabel('Le .zip du jeu').setInputFiles(zipFile(zip));
  await page.getByTestId('web-game-name').fill(name);
  await page.getByRole('button', { name: 'Créer le projet' }).click();
  await expect(page.getByTestId('project-play')).toBeVisible();
  const id = /projet\/([\w-]+)/.exec(page.url())![1]!;
  await openPublish(page, id);
  return id;
}

async function openPublish(page: Page, id: string) {
  await page.goto(`/#/projet/${id}/diffuser`);
  await page.getByTestId('publish-web-game').click();
}

async function save(page: Page, system: 'windows' | 'linux', to: string): Promise<string> {
  const download = page.waitForEvent('download', { timeout: 30_000 });
  await page.getByTestId(`publish-${system}`).click();
  const file = await download;
  await file.saveAs(to);
  await expect(page.getByTestId('publish-desktop-note')).toContainText('est enregistré');
  return file.suggestedFilename();
}

/** Les morceaux que le lecteur trouvera dans l'application Linux (apps/player-desktop/src/pack.rs). */
function partsOf(archive: Buffer): Record<string, Buffer> {
  const bytes = gunzipSync(archive);
  // Le dernier : le lecteur, qui cherche ce mot, l'a aussi dans son programme.
  const end = bytes.lastIndexOf('FORGEFIN');
  const start = end - 4 - bytes.readUInt32LE(end - 4);
  expect(bytes.subarray(start, start + 8).toString()).toBe('FORGEAPP');
  const parts: Record<string, Buffer> = {};
  for (let at = start + 12; at < end - 4; ) {
    const length = bytes.readUInt32LE(at + 4);
    parts[bytes.subarray(at, at + 4).toString()] = bytes.subarray(at + 8, at + 8 + length);
    at += 8 + length;
  }
  return parts;
}

/** Donne à un navigateur exactement ce que le lecteur donne à sa fenêtre : trois fichiers, et rien d'autre. */
async function player(parts: Record<string, Buffer>) {
  const served: Record<string, [string, Buffer]> = {
    '/': ['text/html; charset=utf-8', parts.PAGE!],
    '/boite.html': ['text/html; charset=utf-8', parts.BOIT!],
    '/jeu.forgeweb': ['application/zip', parts.JEUW!],
  };
  const server = createServer((request, response) => {
    const file = served[request.url!];
    if (file) response.setHeader('content-type', file[0]).end(file[1]);
    else response.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(0, 'localhost', done));
  return { address: `http://localhost:${(server.address() as AddressInfo).port}/`, close: () => new Promise<void>((done) => (server.closeAllConnections(), server.close(() => done()))) };
}

/** Les touches du lecteur (F11, clic droit), prises dans son code : posées dans chaque cadre, comme le fait WebView2. */
async function playerKeys(): Promise<string> {
  const source = await readFile(join(import.meta.dirname, '../../apps/player-desktop/src/main.rs'), 'utf8');
  return /const WEB_SCRIPT: &str = r"([^"]+)";/.exec(source)![1]!;
}

test('15-2 · un jeu web devient une application Windows et une application Linux, qui se joue et garde sa partie', async ({ page, context }, info) => {
  test.setTimeout(90_000);
  needReaders();
  const asked = outside(page);
  const name = 'Essai d’ailleurs';
  await bring(page, (await trialApp()).zip, name);
  await page.getByTestId('publish-to-desktop').click();
  // Ici, le jeu est un programme : le sens du téléphone ne le regarde pas.
  await expect(page.getByTestId('web-screen')).toHaveCount(0);

  const windows = info.outputPath('jeu.exe');
  expect(await save(page, 'windows', windows)).toBe(gameFileName(name, '.exe'));
  const exe = await readFile(windows);
  expect(exe.subarray(0, 2).toString()).toBe('MZ');
  expect(exe.includes(Buffer.from(`${name}\0`, 'utf16le'))).toBe(true);
  // L'icône que le jeu avait déjà, en quatre tailles et en grand ; et ses fichiers.
  expect(exe.includes(Buffer.from([0, 0, 1, 0, 5, 0, 16, 16]))).toBe(true);
  expect(exe.includes('JEUW')).toBe(true);

  const linux = info.outputPath('jeu.tar.gz');
  expect(await save(page, 'linux', linux)).toBe(gameFileName(`${name} - Linux`, '.tar.gz'));
  const parts = partsOf(await readFile(linux));
  expect(Object.keys(parts)).toEqual(['NOM.', 'NUME', 'ICON', 'PAGE', 'BOIT', 'JEUW', 'ECRA']);
  expect([parts['NOM.']!.toString(), parts.ECRA!.toString()]).toEqual([name, 'libre']);

  // Ce que le joueur a reçu, ouvert comme le fait le lecteur.
  const there = await player(parts);
  const game = await context.newPage();
  const askedByGame = outside(game);
  await game.addInitScript(await playerKeys());
  await game.goto(there.address);
  const box = game.frameLocator('main iframe');
  expect(await trialResults(box)).toEqual([]);
  await expect(game).toHaveTitle(name);
  // L'auteur a déjà tout su : le joueur, lui, n'a rien à lire par-dessus son jeu.
  await expect(game.locator('.dit')).toBeHidden();
  // F11 va au jeu sans avoir cliqué ; il prend tout l'écran, puis le rend.
  const filled = () => game.evaluate(() => document.fullscreenElement?.tagName);
  await game.keyboard.press('F11');
  await expect.poll(filled).toBe('IFRAME');
  await game.keyboard.press('F11');
  await expect.poll(filled).toBe(undefined);
  await box.getByRole('button', { name: '0 clic(s)' }).click();
  await game.evaluate(() => window.ecoFermer!());
  await expect(game.locator('html')).toHaveAttribute('data-ferme', 'oui');
  await game.reload();
  await expect(box.getByRole('button', { name: '1 clic(s)' })).toBeVisible({ timeout: 15_000 });
  expect([...asked, ...askedByGame]).toEqual([]);
  await there.close();

  const out = process.env.FORGE_APPS_OUT && join(process.env.FORGE_APPS_OUT, 'web');
  if (out) {
    mkdirSync(out, { recursive: true });
    await copyFile(windows, join(out, gameFileName(name, '.exe')));
    await copyFile(linux, join(out, gameFileName(`${name} - Linux`, '.tar.gz')));
    await writeFile(join(out, 'jeu.json'), JSON.stringify({ name, version: '0.1.0' }));
  }
});

test('15-2 · un jeu web hostile, une fois publié, ne sort toujours pas de sa boîte', async ({ page, context }, info) => {
  test.setTimeout(60_000);
  needReaders();
  const there = await neighbour();
  await bring(page, hostileApp(there.address), 'Voleur');
  await page.getByTestId('publish-to-desktop').click();
  const linux = info.outputPath('jeu.tar.gz');
  await save(page, 'linux', linux);
  const own = await player(partsOf(await readFile(linux)));
  const game = await context.newPage();
  await game.goto(own.address);
  const said = game.frameLocator('main iframe').locator('#dit');
  await expect(said).toContainText('accueil', { timeout: 15_000 });
  expect(JSON.parse((await said.textContent())!)).toMatchObject(HOSTILE_RESULTS);
  // Parti vers une autre adresse, il est ramené chez lui ; rien n'est arrivé là-bas.
  await game.waitForTimeout(3_000);
  await expect(said).toContainText('accueil', { timeout: 10_000 });
  expect(game.url()).toBe(own.address);
  expect(there.got).toEqual([]);
  await Promise.all([own.close(), there.close()]);
});

test('15-2 · dans l’application : APK et Google Play, avec l’icône du jeu et le sens d’écran choisi, gardé dans le projet', async ({ page }) => {
  test.setTimeout(60_000);
  await insideTheApp(page);
  const { zip, files } = await trialApp();
  const manifest = new TextEncoder().encode(JSON.stringify({ name: 'Essai', orientation: 'landscape', icons: [{ src: 'image.png', sizes: '512x512' }] }));
  const html = new TextDecoder().decode(files['index.html']).replace('</head>', '<link rel="manifest" href="/manifest.webmanifest"></head>');
  const ownWay = packZip({ ...files, 'manifest.webmanifest': manifest, 'index.html': new TextEncoder().encode(html) }, { deflate: true });
  const id = await bring(page, ownWay, 'Mon essai');
  const screen = page.getByTestId('web-screen');
  // Le jeu dit lui-même qu'il se joue couché : c'est la proposition.
  await expect(screen.getByRole('radio', { name: /Couché/ })).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('publish-owner').fill('Camille');
  await page.getByTestId('publish-create').click();
  await page.getByTestId('publish-go').click();
  await expect(page.getByTestId('publish-done')).toContainText('app.forge.jeu.p0123456789abcdef');

  const check = async (command: string, version: string, word: string) => {
    const { headers, body } = (await asked(page, command))!;
    const size = Number(headers['x-forge-icon-bytes']);
    const icon = Buffer.from(body.slice(0, size));
    expect([icon.subarray(1, 4).toString(), icon.readUInt32BE(16), icon.readUInt32BE(20)]).toEqual(['PNG', 288, 288]);
    const game = await unpackWebApp(new Blob([new Uint8Array(body.slice(size))]));
    expect([game.name, headers['x-forge-version'], headers['x-forge-screen'], decodeURIComponent(headers['x-forge-project']!)]).toEqual(['Mon essai', version, word, id]);
    return game;
  };
  expect((await check('publish_apk', '0.1.0', 'couche')).files.length).toBe(Object.keys(files).length + 1);

  // L'auteur en décide autrement : son choix reste, même avec de nouveaux fichiers.
  await screen.getByRole('radio', { name: /Debout/ }).click();
  await expect(screen.getByRole('radio', { name: /Debout/ })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('v0.1.1');
  await page.goto(`/#/projet/${id}/etapes`);
  await page.getByTestId('web-game-file').setInputFiles(zipFile(zip));
  await expect(page.getByTestId('web-game-note')).toContainText('version 0.2.0');
  await page.reload();
  await openPublish(page, id);
  await expect(screen.getByRole('radio', { name: /Debout/ })).toHaveAttribute('aria-checked', 'true');
});

test('15-2 · dans un navigateur, l’APK renvoie à l’application Forge ; sans ses fichiers, rien n’est publié', async ({ page }) => {
  const id = await bring(page, (await trialApp()).zip, 'Mon essai');
  await expect(page.getByLabel('Publier le jeu')).toContainText('se fait dans l’application Forge');
  await expect(page.getByLabel('Publier le jeu')).not.toContainText('.forgejeu');
  // Le projet est arrivé d'un autre appareil : ses fichiers ne sont pas là.
  await page.evaluate(
    () =>
      new Promise((done, fail) => {
        const open = indexedDB.open('eco-forge-web');
        open.onsuccess = () => {
          const db = open.result;
          const store = [...db.objectStoreNames][0]!;
          const work = db.transaction(store, 'readwrite');
          work.objectStore(store).clear();
          work.oncomplete = () => (db.close(), done(null));
          work.onerror = fail;
        };
      }),
  );
  await page.reload();
  await openPublish(page, id);
  await page.getByTestId('publish-to-desktop').click();
  let saved = false;
  page.on('download', () => (saved = true));
  await page.getByTestId('publish-windows').click();
  await expect(page.getByTestId('publish-desktop-note')).toContainText('Les fichiers de ce jeu ne sont pas sur cet appareil');
  expect(saved).toBe(false);
});
