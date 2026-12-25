import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { readZip } from '../../packages/engine/src/zip.ts';
import { createSite, field, flatPhoto, PHOTO_SECRET, phonePhoto, siteFrame } from './site.ts';

// Le constructeur de site (15-3a) : un site d'une page, fait dans Forge comme le ferait un débutant, puis
// publié et ouvert loin de Forge, sans Internet et sans programme.

const photo = async (page: Page, name: string, color: string) => ({ name, mimeType: 'image/png', buffer: await flatPhoto(page, color) });

/** Écrit dans la page comme au clavier, après avoir touché le texte. */
async function write(page: Page, path: string, text: string) {
  await field(page, path).click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(text);
}

/** Choisit des photos par le bouton que l'on touche. */
async function give(page: Page, open: () => Promise<void>, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const chooser = page.waitForEvent('filechooser');
  await open();
  await (await chooser).setFiles(files);
}

const kinds = (page: Page) => siteFrame(page).locator('[data-b]').evaluateAll((all) => all.map((b) => b.className.split(' ')[1]));

/** Les photos que Forge garde pour ce projet. */
const keptPhotos = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ key: string; type: string; text: string; size: number }[]>((resolve, reject) => {
        const open = indexedDB.open('forge-site-photos');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('items')) return resolve([]);
          const items = db.transaction('items').objectStore('items');
          const keys = items.getAllKeys();
          const values = items.getAll();
          values.onsuccess = () => {
            db.close();
            resolve(values.result.map((v: { type: string; bytes: Uint8Array }, i) => ({ key: String(keys.result[i]), type: v.type, text: new TextDecoder('latin1').decode(v.bytes), size: v.bytes.length })));
          };
        };
      }),
  );

/** Où Forge garde ses projets. */
const PROJECTS = 'eco:forge:mod:forge.core:projects';
const savedProject = (page: Page, id: string) => page.evaluate(([key, i]) => JSON.parse(localStorage.getItem(key!)!).d[i!], [PROJECTS, id]);

async function download(page: Page, testId: string) {
  const wait = page.waitForEvent('download');
  await page.getByTestId(testId).click();
  const file = await wait;
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}

test('15-3a · un site fait sans coder, publié, puis ouvert loin de Forge', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && !/127\.0\.0\.1:(11434|8080)/.test(m.location().url) && errors.push(m.text()));
  const id = await createSite(page, 'Salon de Léa');

  await test.step('écrire directement dans la page', async () => {
    await field(page, 'b1.title').click();
    // Entrée passe au texte suivant quand il n'y a qu'une ligne…
    await page.keyboard.press('Enter');
    await page.keyboard.type('Coiffure et soins : à Lyon');
    await expect(field(page, 'b1.subtitle')).toHaveText('Coiffure et soins : à Lyon');
    // … et va à la ligne quand le texte en a plusieurs.
    await field(page, 'b2.body').click();
    for (const line of ['Bonjour.', 'Je coiffe depuis dix ans.', '', 'À bientôt']) {
      if (line) await page.keyboard.type(line);
      if (line !== 'À bientôt') await page.keyboard.press('Enter');
    }
    await write(page, 'b3.items.0.name', 'Coupe');
    await write(page, 'b3.items.0.detail', 'Shampoing <b>compris</b>');
    await write(page, 'b3.items.0.price', '35 €');
    await write(page, 'b5.items.1.hours', '9 h – 18 h');
    await write(page, 'b6.phone', '+33 (0)4 12 34 56 78');
    await write(page, 'b6.email', 'bonjour@exemple.fr');
    await write(page, 'b6.address', '3 rue Neuve, Lyon');
    await expect(page.getByTestId('site-kept')).toHaveText('✔ Gardé sur cet appareil');
  });

  await test.step('une ligne de plus, et une de moins', async () => {
    await siteFrame(page).getByRole('button', { name: '＋ Ajouter un service' }).click();
    // Le curseur est déjà dans la nouvelle ligne.
    await page.keyboard.type('Barbe');
    await expect(field(page, 'b3.items.3.name')).toHaveText('Barbe');
    await siteFrame(page).getByRole('button', { name: 'Retirer le service 2' }).click();
    await expect(field(page, 'b3.items.2.name')).toHaveText('Barbe');
    await expect(field(page, 'b3.items.3.name')).toHaveCount(0);
  });

  await test.step('des photos, allégées, redressées et sans données cachées', async () => {
    const phone = { name: 'IMG_1.jpg', mimeType: 'image/jpeg', buffer: await phonePhoto(page) };
    expect(phone.buffer.toString('latin1')).toContain(PHOTO_SECRET);
    await give(page, () => siteFrame(page).getByRole('button', { name: '＋ Ajouter des photos' }).click(), [phone, await photo(page, 'vert.png', '#20a060'), await photo(page, 'or.png', '#e0a020')]);
    await expect(page.getByTestId('site-note')).toContainText('3 photos sont ajoutées');
    const shots = siteFrame(page).locator('.shots img');
    await expect(shots).toHaveCount(3);
    expect(await shots.first().evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight])).toEqual([1067, 1600]);
    // Redressée : rouge en haut, bleue en bas.
    const colours = await shots.first().evaluate((i: HTMLImageElement) => {
      const c = document.createElement('canvas');
      c.width = 10;
      c.height = 10;
      const pen = c.getContext('2d')!;
      pen.drawImage(i, 0, 0, 10, 10);
      return [pen.getImageData(5, 1, 1, 1).data, pen.getImageData(5, 8, 1, 1).data].map(([r, , b]) => (r! > b! ? 'rouge' : 'bleu'));
    });
    expect(colours).toEqual(['rouge', 'bleu']);
    const kept = await keptPhotos(page);
    expect(kept).toHaveLength(3);
    for (const k of kept) {
      expect(k.key.startsWith(`${id}/`)).toBe(true);
      expect(k.type).toBe('image/webp');
      expect(k.text).not.toMatch(new RegExp(`${PHOTO_SECRET}|Exif`));
      expect(k.size).toBeLessThan(phone.buffer.length);
    }
    for (const [i, alt] of ['Le salon, vu de la rue', 'Une plante', 'Un miroir doré'].entries()) await page.getByLabel(`Description de la photo ${i + 1}`).fill(alt);
    await page.getByRole('button', { name: 'Retirer la photo 3' }).click();
    await expect(shots).toHaveCount(2);
    // Une photo pour la bannière.
    await page.getByRole('button', { name: /Bannière/ }).click();
    await give(page, () => page.getByRole('button', { name: /Ajouter une photo/ }).click(), [await photo(page, 'facade.png', '#ffffff')]);
    await expect(siteFrame(page).locator('.banner.over img')).toBeVisible();
    await page.getByLabel('Description de la photo').fill('La devanture');
  });

  await test.step('un fichier qui n’est pas une photo est refusé, avec la raison', async () => {
    await give(page, () => page.getByRole('button', { name: /Changer la photo/ }).first().click(), [{ name: 'notes.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('bonjour') }]);
    await expect(page.getByRole('alert')).toContainText('« notes.jpg » : Forge ne sait pas lire cette image.');
    await page.getByRole('button', { name: 'Fermer ce message' }).click();
  });

  await test.step('les blocs : ajouter, monter, glisser, copier, retirer, annuler', async () => {
    expect(await kinds(page)).toEqual(['banner', 'text', 'services', 'photos', 'hours', 'contact']);
    const bar = page.getByTestId('site-bar');
    await page.getByRole('button', { name: /Horaires/ }).click();
    await bar.getByRole('button', { name: 'Monter ce bloc' }).click();
    expect(await kinds(page)).toEqual(['banner', 'text', 'services', 'hours', 'photos', 'contact']);
    // Glisser « Photos » (4) au-dessus de « Services » (2), par sa poignée.
    const from = (await page.getByTestId('site-grip-b4').boundingBox())!;
    const to = (await page.getByTestId('site-grip-b3').boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
    await page.mouse.up();
    expect(await kinds(page)).toEqual(['banner', 'text', 'photos', 'services', 'hours', 'contact']);
    await page.getByTestId('site-add').click();
    await page.getByRole('group', { name: 'Quel bloc ajouter ?' }).getByRole('button', { name: /Texte/ }).click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('Le salon');
    expect(await kinds(page)).toEqual(['banner', 'text', 'photos', 'text', 'services', 'hours', 'contact']);
    await expect(field(page, 'b7.title')).toHaveText('Le salon');
    await bar.getByRole('button', { name: 'Copier' }).click();
    await expect(field(page, 'b8.title')).toHaveText('Le salon');
    await bar.getByRole('button', { name: 'Retirer' }).click();
    await expect(field(page, 'b8.title')).toHaveCount(0);
    await page.getByTestId('site-note').getByRole('button', { name: 'Annuler' }).click();
    await expect(field(page, 'b8.title')).toHaveText('Le salon');
    // Ctrl+Z, dans la page : la copie s'en va, puis toute la phrase écrite d'un trait.
    await field(page, 'b8.title').click();
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(field(page, 'b8.title')).toHaveCount(0);
    await field(page, 'b7.title').click();
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(field(page, 'b7.title')).toHaveText('À propos');
    await page.getByRole('group', { name: 'Annuler ou refaire' }).getByRole('button', { name: 'Refaire' }).click();
    await expect(field(page, 'b7.title')).toHaveText('Le salon');
  });

  await test.step('le thème, et la page comme les visiteurs la verront', async () => {
    const background = () => siteFrame(page).locator('body').evaluate((b) => getComputedStyle(b).backgroundColor);
    expect(await background()).toBe('rgb(255, 255, 255)');
    await page.getByText('Terre', { exact: true }).click();
    await expect.poll(background).toBe('rgb(251, 246, 238)');
    await page.getByRole('button', { name: 'Téléphone' }).click();
    expect(await siteFrame(page).locator('body').evaluate(() => innerWidth)).toBe(390);
    await page.getByRole('button', { name: 'Ordinateur' }).click();
    expect(await siteFrame(page).locator('body').evaluate(() => innerWidth)).toBe(1280);
    await page.getByRole('button', { name: 'Voir', exact: true }).click();
    await expect(siteFrame(page).locator('[contenteditable], [data-act], [data-f]')).toHaveCount(0);
    await siteFrame(page).getByRole('link', { name: /Appeler/ }).click();
    await expect(page.getByTestId('site-note')).toContainText('Sur le site publié, ce bouton appelle le +33412345678.');
    await page.getByRole('button', { name: 'Modifier', exact: true }).click();
  });

  await test.step('fermer sans prévenir ne perd rien', async () => {
    await write(page, 'b1.title', 'Chez Léa');
    await page.reload();
    await expect(field(page, 'b1.title')).toHaveText('Chez Léa');
    await expect(siteFrame(page).locator('.shots img')).toHaveCount(2);
  });

  let zip!: Uint8Array;
  let html!: string;
  await test.step('publier : quitter l’éditeur enregistre une version, puis deux fichiers', async () => {
    await page.getByTestId('site-publish').click();
    await expect(page.locator('.project-head h1')).toContainText('v0.2.0');
    expect((await savedProject(page, id)).content.site.blocks).toHaveLength(7);
    expect(await page.evaluate((i) => localStorage.getItem(`forge.site.v1:${i}`), id)).toBeNull();
    // La photo retirée n'est plus gardée ; celles du site, si.
    await expect.poll(async () => (await keptPhotos(page)).length).toBe(3);
    await expect(page.getByTestId('site-remarks')).not.toContainText('⛔');
    const one = await download(page, 'publish-site-page');
    expect(one.name).toBe('Salon de Léa.html');
    html = one.bytes.toString('utf8');
    await expect(page.getByTestId('publish-site-note')).toContainText('Salon de Léa.html est enregistré');
    const box = await download(page, 'publish-site-zip');
    expect(box.name).toBe('Salon de Léa - site.zip');
    zip = box.bytes;
  });

  await test.step('la page seule : sans Internet, sans programme, sur téléphone et sur ordinateur', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'forge-site-'));
    await writeFile(join(dir, 'site.html'), html);
    const files = readZip(zip, { maxEntries: 100, maxTotalBytes: 64 * 1024 * 1024, maxPathChars: 100 });
    expect(files.map((f) => f.path)).toEqual(['index.html', 'photos/photo-1.webp', 'photos/photo-2.webp', 'photos/photo-3.webp']);
    for (const f of files) {
      await mkdir(dirname(join(dir, 'zip', f.path)), { recursive: true });
      await writeFile(join(dir, 'zip', f.path), f.bytes);
    }
    for (const [path, width] of [['site.html', 1280], ['site.html', 360], ['zip/index.html', 1280], ['zip/index.html', 360]] as const) {
      const context = await browser.newContext({ javaScriptEnabled: false, offline: true, viewport: { width, height: 800 } });
      const visit = await context.newPage();
      const asked: string[] = [];
      const wrong: string[] = [];
      visit.on('request', (r) => asked.push(r.url()));
      visit.on('console', (m) => wrong.push(m.text()));
      await visit.goto(pathToFileURL(join(dir, path)).href);
      await expect(visit).toHaveTitle('Chez Léa');
      await expect(visit.getByRole('heading', { level: 1 })).toHaveText('Chez Léa');
      await expect(visit.getByRole('heading', { level: 2 })).toHaveText(['À propos', 'En images', 'Mes services', 'Horaires', 'Contact']);
      await expect(visit.locator('.text .body')).toHaveText('Bonjour.\nJe coiffe depuis dix ans.\n\nÀ bientôt');
      // Du code écrit dans un texte reste un texte.
      await expect(visit.locator('.cards li').first()).toContainText('Shampoing <b>compris</b>');
      await expect(visit.locator('.cards li')).toHaveCount(2);
      await expect(visit.getByRole('link', { name: /Appeler/ })).toHaveAttribute('href', 'tel:+33412345678');
      await expect(visit.getByRole('link', { name: /Écrire/ })).toHaveAttribute('href', 'mailto:bonjour@exemple.fr');
      await expect(visit.getByRole('link', { name: /Itinéraire/ })).toHaveAttribute('href', 'https://www.google.com/maps/dir/?api=1&destination=3%20rue%20Neuve%2C%20Lyon');
      for (const alt of ['Le salon, vu de la rue', 'Une plante', 'La devanture']) {
        const image = visit.getByRole('img', { name: alt });
        await image.scrollIntoViewIfNeeded();
        await expect(image).toBeVisible();
        await expect.poll(async () => (await image.screenshot()).length, { message: `${alt} (${path}, ${width})` }).toBeGreaterThan(200);
      }
      expect(await visit.locator('html').evaluate((h) => h.scrollWidth <= h.clientWidth), `${path} tient dans ${width}`).toBe(true);
      expect(asked.filter((u) => !/^(file|data):/.test(u))).toEqual([]);
      expect(wrong).toEqual([]);
      await context.close();
    }
  });
  expect(errors).toEqual([]);
});

test('15-3a · sur un téléphone : écrire du doigt, voir ses réglages, rien ne déborde', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: 'http://localhost:4173/' });
  const page = await context.newPage();
  await createSite(page, 'Chez Zoé');
  await field(page, 'b1.subtitle').tap();
  await page.keyboard.type('Pâtisserie');
  await expect(field(page, 'b1.subtitle')).toHaveText('Pâtisserie');
  // Les boutons du bloc choisi et le haut de la page se voient ensemble, au-dessus des onglets.
  const tabs = (await page.getByRole('navigation', { name: 'Navigation (téléphone)' }).boundingBox())!;
  const bar = (await page.getByTestId('site-bar').boundingBox())!;
  const stage = (await page.getByTestId('site-stage').boundingBox())!;
  expect(bar.y + bar.height).toBeLessThanOrEqual(stage.y);
  expect(stage.height).toBeGreaterThan(300);
  // Rien de la page ne passe sous les onglets : un toucher en bas ne change pas d'écran.
  expect(stage.y + stage.height).toBeLessThanOrEqual(tabs.y);
  // Glisser un bloc du doigt.
  const list = page.locator('.site-blocks');
  await list.scrollIntoViewIfNeeded();
  await list.getByRole('button', { name: /Contact/ }).tap();
  await expect(page.getByTestId('site-bar')).toContainText('Contact');
  await page.getByTestId('site-bar').getByRole('button', { name: 'Monter ce bloc' }).tap();
  expect((await kinds(page)).slice(-2)).toEqual(['contact', 'hours']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect(await siteFrame(page).locator('html').evaluate((h) => h.scrollWidth - h.clientWidth)).toBeLessThanOrEqual(0);
  await context.close();
});

test('15-3a · le site change ailleurs : rien n’est écrasé, on choisit', async ({ page }) => {
  const id = await createSite(page, 'Atelier');
  await write(page, 'b1.title', 'Écrit ici');
  // Une version arrive d'un autre appareil pendant que l'éditeur est fermé (écrite comme le ferait la synchronisation).
  const change = (title: string) =>
    page.evaluate(
      ([key, i, t]) => {
        const stored = JSON.parse(localStorage.getItem(key!)!);
        const draft = JSON.parse(localStorage.getItem(`forge.site.v1:${i}`)!).site;
        stored.d[i!].content.site = { ...draft, blocks: draft.blocks.map((b: { kind: string }) => (b.kind === 'banner' ? { ...b, title: t } : b)) };
        localStorage.setItem(key!, JSON.stringify(stored));
      },
      [PROJECTS, id, title],
    );
  await change('Venu d’ailleurs');
  await page.reload();
  await expect(field(page, 'b1.title')).toHaveText('Venu d’ailleurs');
  const ask = page.getByTestId('site-aside');
  await expect(ask).toContainText('n’est pas perdu');
  // Même en écrivant sans choisir, puis en revenant plus tard.
  await write(page, 'b1.subtitle', 'suite');
  await page.reload();
  await ask.getByRole('button', { name: /Reprendre/ }).click();
  await expect(field(page, 'b1.title')).toHaveText('Écrit ici');
  await expect(ask).toHaveCount(0);
  // Annuler ramène l'autre.
  await page.getByRole('group', { name: 'Annuler ou refaire' }).getByRole('button', { name: 'Annuler' }).click();
  await expect(field(page, 'b1.title')).toHaveText('Venu d’ailleurs');
});

test('15-3a · une photo absente de l’appareil arrête la publication, et un projet supprimé emporte tout', async ({ page }) => {
  const id = await createSite(page, 'Atelier');
  await write(page, 'b2.body', 'Bonjour');
  await give(page, () => siteFrame(page).getByRole('button', { name: '＋ Ajouter des photos' }).click(), [await photo(page, 'un.png', '#20a060'), await photo(page, 'deux.png', '#a02060')]);
  await expect(siteFrame(page).locator('.shots img')).toHaveCount(2);
  await page.getByLabel('Description de la photo 1').fill('Un pot vert');
  // Comme sur un autre appareil : le site est là, une de ses photos non.
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const open = indexedDB.open('forge-site-photos');
        open.onsuccess = () => {
          const items = open.result.transaction('items', 'readwrite').objectStore('items');
          items.getAllKeys().onsuccess = (e) => {
            const first = document.querySelector<HTMLIFrameElement>('[data-testid="site-frame"]') && (e.target as IDBRequest<IDBValidKey[]>).result[0]!;
            items.delete(first as IDBValidKey).onsuccess = () => (open.result.close(), done());
          };
        };
      }),
  );
  await page.reload();
  await expect(siteFrame(page).getByText('Cette photo n’est pas sur cet appareil')).toBeVisible();
  await page.getByTestId('site-publish').click();
  await expect(page.getByTestId('site-remarks')).toContainText('une photo n’est pas sur cet appareil');
  await expect(page.getByTestId('publish-site-zip')).toBeDisabled();
  await expect(page.getByTestId('publish-site-page')).toBeDisabled();
  // La redonner suffit ; sa description est gardée.
  await page.getByTestId('project-site').click();
  await page.locator('.site-blocks').getByRole('button', { name: /Photos/ }).click();
  await give(page, () => page.getByRole('button', { name: /^Redonner la photo/ }).click(), [await photo(page, 'un.png', '#30b070')]);
  await expect(siteFrame(page).locator('.shots img')).toHaveCount(2);
  await expect(page.getByLabel('Description de la photo 1')).toHaveValue('Un pot vert');
  await page.getByTestId('site-publish').click();
  await expect(page.getByTestId('publish-site-zip')).toBeEnabled();

  await page.getByTestId('project-page-trash').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Approuver' }).click();
  await expect(page).toHaveURL(/#\/projets/);
  await expect.poll(() => keptPhotos(page)).toEqual([]);
  expect(await page.evaluate((i) => Object.keys(localStorage).filter((k) => k.startsWith('forge.site') && k.includes(i)), id)).toEqual([]);
});

test('15-3a · partir vers « Publier » pendant qu’une photo se prépare ne la perd pas', async ({ page }) => {
  const id = await createSite(page, 'Atelier');
  const big = { name: 'IMG_1.jpg', mimeType: 'image/jpeg', buffer: await phonePhoto(page) };
  const chooser = page.waitForEvent('filechooser');
  await siteFrame(page).getByRole('button', { name: '＋ Ajouter des photos' }).click();
  const given = await chooser;
  // La photo est donnée et la page quittée dans le même geste : la préparation n'a pas pu finir.
  await page.evaluate(() => document.querySelector('[data-testid="site-files"]')!.addEventListener('change', () => setTimeout(() => document.querySelector<HTMLElement>('[data-testid="site-publish"]')!.click())));
  await given.setFiles([big]);
  await expect(page.locator('.project-head h1')).toContainText('v0.2.0');
  expect((await savedProject(page, id)).content.site.blocks[3].photos).toHaveLength(1);
  await expect(page.getByTestId('publish-site-zip')).toBeEnabled();
  await page.getByTestId('project-site').click();
  await expect(siteFrame(page).locator('.shots img')).toHaveCount(1);
  await expect(page.getByTestId('site-aside')).toHaveCount(0);
});

test('15-3a · un site piégé, venu d’ailleurs, reste du texte dans l’éditeur', async ({ page }) => {
  const id = await createSite(page, 'Atelier');
  await write(page, 'b2.body', 'x');
  page.on('dialog', (d) => {
    throw new Error(`Un programme s’est lancé : ${d.message()}`);
  });
  await page.evaluate((i) => {
    const nasty = `<img src=x onerror="parent.alert('piège')"><script>parent.alert('piège')</script>`;
    const note = JSON.parse(localStorage.getItem(`forge.site.v1:${i}`)!);
    note.site.theme = '</style><script>parent.alert(1)</script>';
    for (const b of note.site.blocks) for (const k of Object.keys(b)) if (typeof b[k] === 'string' && k !== 'id' && k !== 'kind') b[k] = nasty;
    note.site.blocks.push({ id: 'b9"><script>parent.alert(1)</script>', kind: 'text', title: 'x', body: 'x' });
    localStorage.setItem(`forge.site.v1:${i}`, JSON.stringify(note));
  }, id);
  await page.reload();
  await expect(field(page, 'b1.title')).toContainText('<img src=x');
  await expect(siteFrame(page).locator('script, img, iframe')).toHaveCount(0);
  await expect(siteFrame(page).locator('[data-b]')).toHaveCount(6);
  await page.getByRole('button', { name: 'Voir', exact: true }).click();
  await expect(siteFrame(page).locator('h1')).toContainText('<img src=x');
  await expect(siteFrame(page).locator('script, img, iframe')).toHaveCount(0);
});
