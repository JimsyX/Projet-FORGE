import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { readZip } from '../../packages/engine/src/zip.ts';
import { createSite, download, field, give, photo, PROJECTS, savedProject, siteFrame, write } from './site.ts';

// Un site à plusieurs pages (15-3b) : un menu, une galerie qui s'agrandit, et ce que montre le lien partagé.
// Le site publié est ouvert loin de Forge, sans Internet et sans aucun programme.

const tabs = (page: Page) => page.getByTestId('site-tabs');
async function addPage(page: Page, name: string) {
  await page.getByTestId('site-page-add').click();
  await page.getByRole('group', { name: 'Quelle page ajouter ?' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect(tabs(page).getByRole('button', { name })).toHaveAttribute('aria-current', 'page');
}

test('15-3b · plusieurs pages, un menu, une galerie et un lien à partager, sans coder', async ({ page, browser }, info) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const id = await createSite(page, 'Salon de Léa');
  const frame = siteFrame(page);

  await test.step('une seule page : ni menu, ni réglages de pages', async () => {
    await expect(frame.getByRole('navigation')).toHaveCount(0);
    await expect(page.getByTestId('site-pages')).toHaveCount(0);
    await write(page, 'b1.subtitle', 'Coiffure à Lyon');
    await write(page, 'b1.button', 'Me contacter');
    await write(page, 'b2.body', 'Bonjour');
    await write(page, 'b6.phone', '04 12 34 56 78');
  });

  await test.step('sans photo, l’image du lien est dessinée : même un long nom y tient', async () => {
    const image = page.getByTestId('site-share').getByRole('img');
    const before = await image.getAttribute('src');
    await page.getByTestId('site-name').fill('Atelier de céramique et de poterie du Vieux Moulin de Lyon');
    await page.getByTestId('site-about').fill('Cours pour débutants, pièces uniques faites à la main et cuisson de vos créations, tous les samedis de l’année au village');
    await expect.poll(() => image.getAttribute('src')).not.toBe(before);
    // Du texte au milieu, et rien d'autre que le fond sur les bords.
    const spread = await image.evaluate(async (i: HTMLImageElement) => {
      await i.decode();
      const c = new OffscreenCanvas(1200, 630).getContext('2d')!;
      c.drawImage(i, 0, 0);
      const range = (x: number, y: number, w: number, h: number) => {
        const red = c.getImageData(x, y, w, h).data.filter((_, n) => n % 4 === 0);
        return red.reduce((a, b) => Math.max(a, b), 0) - red.reduce((a, b) => Math.min(a, b), 255);
      };
      return { middle: range(100, 200, 900, 230), edges: [range(0, 0, 1200, 40), range(0, 590, 1200, 40), range(1110, 0, 90, 630)] };
    });
    expect(spread.middle).toBeGreaterThan(150);
    for (const edge of spread.edges) expect(edge).toBeLessThan(60);
    for (const id of ['site-name', 'site-about']) await page.getByTestId(id).fill('');
  });

  await test.step('une page Galerie, avec ses photos', async () => {
    await addPage(page, 'Galerie');
    await expect(field(page, 'b7.title')).toHaveText('Galerie');
    // Encore vide, elle ne sera pas publiée, et cela se dit.
    await expect(page.getByTestId('site-remarks')).toContainText('La page « Galerie » n’a encore rien à montrer');
    await give(page, () => frame.getByRole('button', { name: '＋ Ajouter des photos' }).click(), [await photo(page, 'a.png', '#20a060'), await photo(page, 'b.png', '#a02060'), await photo(page, 'c.png', '#2060a0')]);
    await expect(frame.locator('.shots img')).toHaveCount(3);
    for (const [i, alt] of ['Une coupe', 'Un chignon', 'Une tresse'].entries()) await page.getByLabel(`Description de la photo ${i + 1}`).fill(alt);
    await expect(page.getByTestId('site-remarks')).not.toContainText('« Galerie »');
    await page.getByRole('button', { name: 'Photos entières' }).click();
    await expect(frame.locator('.shots.whole')).toBeVisible();
    await page.getByRole('button', { name: 'Vignettes égales' }).click();
    await expect(frame.locator('.shots.whole')).toHaveCount(0);
  });

  await test.step('envoyer un bloc sur une autre page, renommer, ranger, retirer, annuler', async () => {
    await addPage(page, 'Contact');
    await tabs(page).getByRole('button', { name: 'Accueil' }).click();
    await page.getByTestId('site-blocks').getByRole('button', { name: /Contact/ }).click();
    await page.getByTestId('site-send').selectOption({ label: 'Contact' });
    await expect(tabs(page).getByRole('button', { name: 'Contact' })).toHaveAttribute('aria-current', 'page');
    await expect(field(page, 'b6.phone')).toHaveText('04 12 34 56 78');
    // Le modèle de la page avait déjà un bloc Contact : le vide s'en va.
    await page.getByTestId('site-blocks').getByRole('button', { name: /Contact/ }).first().click();
    await page.getByTestId('site-bar').getByRole('button', { name: 'Retirer' }).click();
    await page.getByTestId('site-page-name').fill('Venir au salon');
    await expect(frame.getByRole('navigation', { name: 'Menu' }).getByRole('button')).toHaveText(['Accueil', 'Galerie', 'Venir au salon']);
    // Glisser cette page au-dessus de « Galerie », par sa poignée.
    await page.getByTestId('site-grip-p2').scrollIntoViewIfNeeded();
    const from = (await page.getByTestId('site-grip-p3').boundingBox())!;
    const to = (await page.getByTestId('site-grip-p2').boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect(tabs(page).getByRole('button')).toHaveText(['Accueil', 'Venir au salon', 'Galerie', '＋ Page']);
    // Retirer une page se défait, et la montre de nouveau.
    await tabs(page).getByRole('button', { name: 'Galerie' }).click();
    await page.getByTestId('site-page-remove').click();
    await expect(tabs(page).getByRole('button')).toHaveText(['Accueil', 'Venir au salon', '＋ Page']);
    await page.getByTestId('site-note').getByRole('button', { name: 'Annuler' }).click();
    await expect(tabs(page).getByRole('button', { name: 'Galerie' })).toHaveAttribute('aria-current', 'page');
    await expect(frame.locator('.shots img')).toHaveCount(3);
    await addPage(page, 'Mentions légales');
    await write(page, 'b13.body', 'Léa Martin, Lyon');
  });

  await test.step('« Voir » : le menu mène aux pages, sans quitter Forge', async () => {
    await page.getByRole('button', { name: 'Voir', exact: true }).click();
    await frame.getByRole('link', { name: 'Accueil' }).click();
    await expect(tabs(page).getByRole('button', { name: 'Accueil' })).toHaveAttribute('aria-current', 'page');
    // Le bouton de la bannière a suivi le bloc Contact sur sa nouvelle page.
    await frame.getByRole('link', { name: 'Me contacter' }).click();
    await expect(tabs(page).getByRole('button', { name: 'Venir au salon' })).toHaveAttribute('aria-current', 'page');
    await frame.getByRole('link', { name: 'Galerie' }).click();
    await frame.getByRole('button', { name: 'Agrandir la photo 1 : Une coupe' }).click();
    await expect(frame.locator('.shot:popover-open')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(frame.locator('.shot:popover-open')).toHaveCount(0);
    await page.getByRole('button', { name: 'Modifier', exact: true }).click();
  });

  await test.step('le lien partagé : un nom, une phrase, une image et l’adresse', async () => {
    const share = page.getByTestId('site-share');
    await expect(share).toContainText('Salon de Léa');
    await expect(page.getByTestId('site-address-note')).toContainText('mais pas l’image');
    await page.getByTestId('site-name').fill('Chez Léa');
    await page.getByTestId('site-about').fill('Le salon de la rue Neuve');
    await expect(share).toContainText('Chez Léa');
    await expect(share).toContainText('Le salon de la rue Neuve');
    await page.getByTestId('site-address').fill('mon site');
    await expect(page.getByTestId('site-address-note')).toContainText('ne ressemble pas à l’adresse d’un site');
    await page.getByTestId('site-address').fill('chez-lea.fr');
    await expect(page.getByTestId('site-address-note')).toContainText('Le lien montrera aussi l’image');
    const middle = () => share.getByRole('img').evaluate(async (i: HTMLImageElement) => {
      // Forge remplace l'image pendant qu'on la lit : le navigateur arrête la lecture, on relira la nouvelle.
      if (!(await i.decode().then(() => true, () => false))) return 'image en train de changer';
      const c = new OffscreenCanvas(1, 1).getContext('2d')!;
      c.drawImage(i, i.naturalWidth / 2, i.naturalHeight / 2, 1, 1, 0, 0, 1, 1);
      const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
      return [i.naturalWidth, i.naturalHeight, r! > g! && r! > b! ? 'rouge' : g! > b! ? 'vert' : 'bleu'].join(' ');
    });
    // Sans rien choisir : la première photo du site. Puis celle que l'on donne, puis de nouveau la première.
    await expect.poll(middle).toBe('1200 630 vert');
    await give(page, () => page.getByRole('button', { name: /Choisir l’image/ }).click(), [await photo(page, 'lien.png', '#d03010')]);
    await expect.poll(middle).toBe('1200 630 rouge');
    await page.getByRole('button', { name: 'Laisser Forge choisir' }).click();
    await expect.poll(middle).toBe('1200 630 vert');
    await page.getByRole('group', { name: 'Annuler ou refaire' }).getByRole('button', { name: 'Annuler' }).click();
    await expect.poll(middle).toBe('1200 630 rouge');
  });

  const files: Record<string, string> = {};
  await test.step('publier : un fichier par page, ou toutes dans un seul', async () => {
    await page.getByTestId('site-publish').click();
    await expect(page.getByTestId('site-remarks')).not.toContainText('⛔');
    const box = await download(page, 'publish-site-zip');
    const all = readZip(box.bytes, { maxEntries: 100, maxTotalBytes: 64 * 1024 * 1024, maxPathChars: 100 });
    expect(all.map((f) => f.path.replace(/partage-[0-9a-f]{8}/, 'partage-…'))).toEqual([
      'index.html', 'venir-au-salon.html', 'galerie.html', 'mentions-legales.html', 'photos/photo-1.webp', 'photos/photo-2.webp', 'photos/photo-3.webp', 'partage-….jpg',
    ]);
    const one = await download(page, 'publish-site-page');
    for (const [path, bytes] of [...all.map((f) => [`zip/${f.path}`, f.bytes] as const), ['seul/index.html', one.bytes] as const]) {
      const to = info.outputPath(path);
      await mkdir(dirname(to), { recursive: true });
      await writeFile(to, bytes);
      files[path] = to;
    }
    // L'image du lien : celle que l'on a choisie, à la bonne taille, assez légère, et nommée dans chaque page.
    const image = all.at(-1)!;
    expect(image.bytes.length).toBeLessThan(300 * 1024);
    for (const f of all.filter((x) => x.path.endsWith('.html'))) {
      const html = Buffer.from(f.bytes).toString('utf8');
      expect(html).toContain(`<meta property="og:image" content="https://chez-lea.fr/${image.path}">`);
      expect(html).not.toMatch(/<script|onclick/i);
    }
    expect((await savedProject(page, id)).content.site.pages.map((p: { name: string }) => p.name)).toEqual(['Accueil', 'Venir au salon', 'Galerie', 'Mentions légales']);
  });

  for (const [path, width] of [['zip/index.html', 1280], ['zip/index.html', 360], ['seul/index.html', 1280], ['seul/index.html', 360]] as const) {
    await test.step(`${path}, ${width} points de large : sans Internet, sans programme`, async () => {
      const context = await browser.newContext({ javaScriptEnabled: false, offline: true, viewport: { width, height: 800 } });
      const visit = await context.newPage();
      const asked: string[] = [];
      visit.on('request', (r) => asked.push(r.url()));
      await visit.goto(pathToFileURL(files[path]!).href);
      const title = visit.getByRole('heading', { level: 1 });
      const fits = async () => expect(await visit.locator('html').evaluate((h) => h.scrollWidth <= h.clientWidth)).toBe(true);
      const menu = async (name: string) => {
        // Sur un téléphone, ce menu est trop long pour une ligne : il se déplie.
        if (width < 760) await visit.locator('summary').filter({ visible: true }).click();
        await visit.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name }).filter({ visible: true }).click();
      };
      await expect(title).toHaveText('Salon de Léa');
      await fits();
      await visit.evaluate(() => scrollTo(0, 400));
      await menu('Galerie');
      await expect(title).toHaveText('Galerie');
      expect(await visit.evaluate(() => scrollY), 'une nouvelle page commence en haut').toBe(0);
      await fits();
      // Agrandir, suivante, fermer : sans programme.
      const open = visit.locator('.shot:popover-open');
      await expect(open).toHaveCount(0);
      await visit.getByRole('button', { name: 'Agrandir la photo 1 : Une coupe' }).click();
      await expect(open.getByRole('img')).toHaveAttribute('alt', 'Une coupe');
      expect(await open.evaluate((e) => [e.clientWidth, e.clientHeight])).toEqual([width, 800]);
      await open.locator('.next').click();
      await expect(open.getByRole('img')).toHaveAttribute('alt', 'Un chignon');
      await open.locator('.next').click();
      await expect(open.getByRole('img')).toHaveAttribute('alt', 'Une tresse');
      await expect(open.locator('.next')).toHaveCount(0);
      await open.locator('.prev').click();
      await expect(open.getByRole('img')).toHaveAttribute('alt', 'Un chignon');
      await open.getByRole('button', { name: 'Fermer' }).click();
      await expect(open).toHaveCount(0);
      // Du bas de la page aux mentions, puis retour à l'accueil par le nom du site.
      await visit.getByRole('link', { name: 'Mentions légales' }).filter({ visible: true }).click();
      await expect(title).toHaveText('Mentions légales');
      await visit.getByRole('link', { name: 'Chez Léa' }).filter({ visible: true }).click();
      await expect(title).toHaveText('Salon de Léa');
      // Le bouton de l'accueil mène au bloc Contact, sur sa page.
      await visit.getByRole('link', { name: 'Me contacter' }).click();
      await expect(visit.getByRole('link', { name: /Appeler/ })).toBeInViewport();
      await visit.goBack();
      await expect(title).toHaveText('Salon de Léa');
      expect(asked.filter((u) => !/^(file|data):/.test(u))).toEqual([]);
      await context.close();
    });
  }
  expect(errors).toEqual([]);
});

test('15-3b · sur un téléphone : pages et réglages à portée du doigt', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: 'http://localhost:4173/' });
  const page = await context.newPage();
  await createSite(page, 'Chez Zoé');
  for (const name of ['Galerie', 'Services', 'À propos', 'Contact']) await addPage(page, name);
  // La page ouverte se voit dans la rangée, même quand elle déborde.
  await expect(tabs(page).getByRole('button', { name: 'Contact' })).toBeInViewport();
  const nav = (await page.getByRole('navigation', { name: 'Navigation (téléphone)' }).boundingBox())!;
  const stage = (await page.getByTestId('site-stage').boundingBox())!;
  expect(stage.height).toBeGreaterThan(300);
  expect(stage.y + stage.height).toBeLessThanOrEqual(nav.y);
  // Le menu du site se déplie, comme il le fera sur le site publié, et mène aux pages.
  await siteFrame(page).locator('summary').tap();
  await siteFrame(page).locator('details').getByRole('button', { name: 'Services' }).tap();
  await expect(tabs(page).getByRole('button', { name: 'Services' })).toHaveAttribute('aria-current', 'page');
  await expect(field(page, 'b9.title')).toHaveText('Services');
  await page.getByRole('button', { name: 'En bas de page' }).tap();
  await expect(siteFrame(page).getByRole('navigation', { name: 'Bas de page' }).getByRole('button')).toHaveText(['Services']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect(await siteFrame(page).locator('html').evaluate((h) => h.scrollWidth - h.clientWidth)).toBeLessThanOrEqual(0);
  await context.close();
});

test('15-3b · un site fait avant les pages s’ouvre tel quel ; un site d’une Forge plus récente n’est pas touché', async ({ page }) => {
  const id = await createSite(page, 'Atelier');
  await write(page, 'b2.body', 'Écrit en 15-3a');
  await page.getByTestId('site-publish').click();
  await expect(page.locator('.project-head h1')).toContainText('v0.2.0');
  const put = (change: string) =>
    page.evaluate(
      ([key, i, how]) => {
        const stored = JSON.parse(localStorage.getItem(key!)!);
        const { content } = stored.d[i!];
        if (how === 'avant') content.site = { format: 1, theme: 'terre', blocks: content.site.pages[0].blocks };
        else content.site = { format: 3, tout: 'autre chose' };
        localStorage.setItem(key!, JSON.stringify(stored));
      },
      [PROJECTS, id, change],
    );
  await put('avant');
  await page.reload();
  await expect(page.getByTestId('publish-site-zip')).toBeEnabled();
  await page.getByTestId('project-site').click();
  await expect(field(page, 'b2.body')).toHaveText('Écrit en 15-3a');
  await expect(siteFrame(page).locator('[data-b]')).toHaveCount(6);
  await expect(page.getByTestId('site-aside')).toHaveCount(0);
  await expect(tabs(page).getByRole('button')).toHaveText(['Accueil', '＋ Page']);

  await put('après');
  await page.reload();
  await expect(page.getByText('Ce site a été fait avec une version plus récente de Forge.')).toBeVisible();
  await page.getByRole('link', { name: 'Retour au projet' }).click();
  await expect(page.getByTestId('project-site')).toBeVisible();
  expect((await savedProject(page, id)).content.site).toEqual({ format: 3, tout: 'autre chose' });
});
