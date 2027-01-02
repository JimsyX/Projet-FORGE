import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { readGame } from '../../packages/engine/src/game.ts';
import { withoutWebgpu } from './android.ts';
import { createGameProject, keptLevels } from './project.ts';

// « Mes personnages » (14q-3b) : au téléphone, on en crée un au doigt ; il va dans le jeu de son choix, où il garde
// sa version tant qu'on ne demande pas la mise à jour.

test.use({ viewport: { width: 390, height: 844 } });

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}
const kept = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('forge.characters.v1') ?? '[]') as { id: string; name: string; recipe: Record<string, any> }[]);
/** Les versions de personnages gardées dans des jeux : leur empreinte. */
const versions = (page: Page) => page.evaluate(() => (JSON.parse(localStorage.getItem('forge.engine.models.v1') ?? '[]') as { key: string; character?: { print: string } }[]).filter((e) => e.character));
const view = (page: Page) => page.getByTestId('character-view');
const ready = (page: Page) => expect(view(page)).toHaveAttribute('data-ready', 'true', { timeout: 40_000 });
/** Pousse un curseur jusqu'à cette valeur, comme au clavier. */
const push = async (page: Page, id: string, value: number) => page.getByTestId(id).fill(String(value));

test('14q-3b : on modèle son visage du doigt, on voit son corps en direct, tout est gardé', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto('/#/personnages');
  // Les sept départs ont leur photo.
  const photos = page.locator('.character-start img');
  await expect(photos).toHaveCount(7);
  await expect.poll(() => photos.evaluateAll((all) => all.every((i) => (i as HTMLImageElement).naturalWidth === 256))).toBe(true);
  await page.getByTestId('start-Inès').click();
  await ready(page);
  await page.getByTestId('character-controls-toggle').click();
  await expect(page.getByTestId('character-controls-toggle')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('character-controls')).toBeHidden();
  await page.getByTestId('character-controls-toggle').click();
  await expect(page.getByTestId('character-controls')).toBeVisible();
  await page.getByTestId('character-controls-close').click();
  await expect(page.getByTestId('character-controls')).toBeHidden();
  await page.getByTestId('character-controls-toggle').click();
  await expect(page.getByTestId('character-controls')).toBeVisible();
  // Ici, aucune carte graphique : la page le dit, et explique comment en activer une.
  const drawnBy = page.getByTestId('drawn-by');
  await expect(drawnBy).toHaveAttribute('data-by', 'processeur');
  await expect(drawnBy.getByText('accélération graphique')).toBeHidden();
  await drawnBy.locator('summary').click();
  await expect(drawnBy.getByText('accélération graphique')).toBeVisible();
  await drawnBy.locator('summary').click();

  // Un doigt sur son visage, vers l'extérieur : la partie touchée s'élargit. Un seul geste, une seule étape à annuler.
  const box = (await view(page).locator('canvas').boundingBox())!;
  const middle = { x: box.x + box.width / 2, y: box.y + box.height * 0.58 };
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  for (const dx of [12, 24]) await page.mouse.move(middle.x + dx, middle.y);
  // Le doigt hésite en chemin : c'est toujours le même geste.
  await page.waitForTimeout(1500);
  await page.mouse.move(middle.x + 40, middle.y);
  await page.mouse.up();
  await expect.poll(async () => Object.keys((await kept(page))[0]!.recipe.fine).length).toBeGreaterThan(0);
  const shaped = (await kept(page))[0]!.recipe;
  await expect(page.locator('.chip[aria-pressed=true]')).not.toHaveText('Forme');
  await page.getByTestId('character-undo').click();
  expect((await kept(page))[0]!.recipe.fine).toEqual({});
  await expect(page.getByTestId('character-undo')).toBeDisabled();
  await page.getByTestId('character-redo').click();
  expect((await kept(page))[0]!.recipe).toEqual(shaped);

  // Son corps, en maillot de bain : les mesures changent sous les yeux, sans jamais tout recharger.
  await page.getByTestId('tab-corps').click();
  await expect(page.getByTestId('character-height')).toHaveText('1,63 m');
  // Sans ses chaussures, il a un morceau de moins : il est rechargé une fois, puis plus jamais.
  await expect(view(page)).toHaveAttribute('data-full', '2');
  await push(page, 'body-height', 0.9);
  await expect(page.getByTestId('character-height')).toHaveText(/^1,[78]\d m$/);
  await push(page, 'body-weight', 1);
  await expect.poll(async () => (await kept(page))[0]!.recipe.weight).toBe(1);
  await expect(view(page)).toHaveAttribute('data-full', '2');
  expect(Number(await view(page).getAttribute('data-light'))).toBeGreaterThan(2);
  // En tenue de sport, puis habillé, puis de nouveau en maillot : ses réglages et sa vraie tenue ne changent pas.
  await expect(page.getByTestId('body-slip')).toHaveAttribute('aria-pressed', 'true');
  const seen = async () => view(page).locator('canvas').screenshot();
  const swim = await seen();
  for (const way of ['body-short', 'body-habille', 'body-slip']) {
    await page.getByTestId(way).click();
    await expect(page.getByTestId(way)).toHaveAttribute('aria-pressed', 'true');
    if (way !== 'body-slip') await expect.poll(async () => swim.equals(await seen()), { timeout: 20_000 }).toBe(false);
  }
  // Sa vraie tenue n'a pas changé.
  expect((await kept(page))[0]!.recipe.outfit).toBe('female_casualsuit01');

  await page.getByTestId('tab-tenue').click();
  for (const viewport of [{ width: 390, height: 844 }, { width: 1360, height: 900 }]) {
    await page.setViewportSize(viewport);
    const lastShoe = page.getByTestId('shoes-none');
    await lastShoe.scrollIntoViewIfNeeded();
    const [shoe, side] = await Promise.all([lastShoe.boundingBox(), page.getByTestId('character-controls').boundingBox()]);
    expect(shoe).not.toBeNull();
    expect(side).not.toBeNull();
    expect(shoe!.y).toBeGreaterThanOrEqual(side!.y);
    expect(shoe!.y + shoe!.height).toBeLessThanOrEqual(side!.y + side!.height);
    await lastShoe.click({ trial: true });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('topWear-bikini').click();
  await page.getByTestId('bottomWear-slip').click();
  await expect.poll(async () => (await kept(page))[0]!.recipe.topWear).toBe('bikini');
  await expect.poll(async () => (await kept(page))[0]!.recipe.bottomWear).toBe('slip');
  await page.getByTestId('tab-anatomie').click();
  await push(page, 'fine-breast-volume-vert-up', 0.8);
  await expect.poll(async () => (await kept(page))[0]!.recipe.fine['breast-volume-vert-up']).toBe(0.8);
  await page.getByTestId('character-undress').click();
  await expect.poll(async () => (await kept(page))[0]!.recipe.topWear).toBe('');
  await expect.poll(async () => (await kept(page))[0]!.recipe.bottomWear).toBe('');
  await page.getByTestId('tab-tenue').click();
  await page.getByTestId('topWear-female_sportsuit01').click();
  await page.getByTestId('tab-jeu').click();
  await page.getByTestId('character-name').fill('Athéna');
  await page.getByTestId('character-name').press('Enter');
  await expect(page.getByTestId('character-title')).toHaveText('Athéna');
  await expect(page.getByTestId('character-uses')).toHaveCount(0);

  // Exporté : un vrai fichier 3D, avec son squelette et son visage.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('character-export').click()]);
  expect(download.suggestedFilename()).toBe('Athéna.glb');
  const bytes = await readFile(await download.path());
  expect(bytes.toString('latin1', 0, 4)).toBe('glTF');
  const about = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  expect(about.skins).toHaveLength(1);
  expect(about.meshes.some((m: { primitives: { targets?: unknown[] }[] }) => m.primitives[0]!.targets?.length)).toBe(true);

  // Rien ne déborde, même au téléphone ; il revient tel quel, avec sa photo.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const last = (await kept(page))[0]!;
  await page.getByTestId('characters-back').click();
  await expect(page.getByTestId('character-card')).toContainText('Athéna');
  // Android a fermé Forge avant d'écrire localStorage sur le disque : la base de l'appareil a tout gardé.
  await page.evaluate(() => ['forge.characters.v1', 'forge.characters.at.v1'].forEach((k) => localStorage.removeItem(k)));
  await page.reload();
  await page.getByTestId('character-card').click();
  await ready(page);
  expect((await kept(page))[0]).toMatchObject({ id: last.id, name: 'Athéna', recipe: last.recipe });
  expect(errors).toEqual([]);
});

test('14q-3c : sa peau se règle de près, sans jamais le recharger, et tout est gardé', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto('/#/personnages');
  await page.getByTestId('start-Tom').click();
  await ready(page);
  await page.getByTestId('tab-peau').click();
  // En maillot de bain, sans ses chaussures : rechargé une fois, puis plus jamais.
  await expect(view(page)).toHaveAttribute('data-full', '2', { timeout: 20_000 });
  const light = async () => Number(await view(page).getAttribute('data-light'));
  // Le milieu de l'image seulement : ni ses bords arrondis, ni ses boutons.
  const middle = async () => {
    const box = (await view(page).locator('canvas').boundingBox())!;
    return page.screenshot({ clip: { x: box.x + 60, y: box.y + 60, width: box.width - 160, height: box.height - 160 } });
  };
  /** L'image une fois posée : deux fois la même de suite. */
  const settled = async () => {
    // Au repos, l'image a toute sa finesse : avant, elle peut encore s'affiner (ADR-177).
    await expect(view(page).locator('canvas')).toHaveAttribute('data-resting', 'true', { timeout: 30_000 });
    for (let before = await middle(); ; ) {
      await page.waitForTimeout(250);
      const now = await middle();
      if (now.equals(before)) return now;
      before = now;
    }
  };

  // Chaque endroit a sa vue, et seulement les réglages qui s'y voient.
  await expect(page.getByTestId('skin-visage')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('skin-lines')).toBeVisible();
  await expect(page.getByTestId('skin-veins')).toHaveCount(0);
  // Des valeurs que Tom n'a pas déjà : un réglage qui ne change rien n'est pas redessiné.
  for (const [key, value] of [['lines', 0.9], ['freckles', 0.8], ['blush', 0.2]] as const) {
    expect((await kept(page))[0]!.recipe[key]).not.toBe(value);
    const before = await light();
    await push(page, `skin-${key}`, value);
    await expect.poll(async () => (await kept(page))[0]!.recipe[key]).toBe(value);
    await expect.poll(light).toBeGreaterThan(before);
  }
  await page.getByTestId('skin-mains').click();
  await expect(page.getByTestId('skin-lines')).toHaveCount(0);
  await push(page, 'skin-veins', 0.9);
  await push(page, 'skin-fuzz', 0.3);
  await expect.poll(async () => (await kept(page))[0]!.recipe.fuzz).toBe(0.3);

  // Un vernis se voit, et « naturels » le retire vraiment.
  await page.getByTestId('skin-pieds').click();
  const natural = await settled();
  await page.locator('[data-testid^="nails-"]:not([data-testid="nails-none"]):not([data-testid="nails-own"])').first().click();
  await expect.poll(async () => (await kept(page))[0]!.recipe.nails).toMatch(/^#[0-9a-f]{6}$/);
  const varnished = await settled();
  expect(varnished.equals(natural)).toBe(false);
  await page.getByTestId('nails-none').click();
  await expect.poll(async () => (await kept(page))[0]!.recipe.nails).toBe('');
  await expect.poll(async () => (await settled()).equals(natural), { timeout: 15_000 }).toBe(true);

  // Sa vraie tenue et ses chaussures reviennent : il est rechargé une dernière fois.
  await page.getByTestId('tab-cheveux').click();
  await expect(view(page)).toHaveAttribute('data-full', '3', { timeout: 20_000 });
  const before = await light();
  await page.getByTestId('beard-pleine').click();
  await expect.poll(async () => (await kept(page))[0]!.recipe.beard).toBe('pleine');
  await expect.poll(light).toBeGreaterThan(before);
  // 14q-3c-2 : des boucles en volume remplacent ses cheveux ras.
  const [straight, shorter] = [await settled(), await light()];
  await page.getByTestId('hair-crepus').click();
  await expect.poll(async () => (await kept(page))[0]!.recipe.hair).toBe('crepus');
  await expect.poll(light).toBeGreaterThan(shorter);
  expect((await settled()).equals(straight)).toBe(false);
  await expect(view(page)).toHaveAttribute('data-full', '3');

  // Les sept onglets tiennent sur un téléphone étroit.
  await page.setViewportSize({ width: 360, height: 740 });
  const tabs = page.locator('.character-tabs');
  expect(await tabs.evaluate((t) => t.scrollWidth <= t.clientWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(tabs.getByRole('tab')).toHaveCount(7);
  for (const tab of await tabs.getByRole('tab').all()) {
    await expect(tab).toBeInViewport({ ratio: 1 });
    expect((await tab.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await page.getByTestId('tab-jeu').click();

  // Son fichier emporte sa peau et son relief.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('character-export').click()]);
  const bytes = await readFile(await download.path());
  const about = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  expect(about.materials.some((m: { normalTexture?: unknown }) => m.normalTexture)).toBe(true);
  // Ses poils disent qu'ils brillent peu ; son poids reste raisonnable.
  expect(about.materials.filter((m: { extensions?: unknown }) => m.extensions).map((m: { name: string }) => m.name)).toEqual(['Cheveux', 'Barbe', 'Sourcils', 'Cils']);
  expect(bytes.length).toBeLessThan(2.5 * 1024 * 1024);
  test.info().annotations.push({ type: 'fichier', description: `${(bytes.length / 1e6).toFixed(2)} Mo` });

  const last = (await kept(page))[0]!;
  await page.reload();
  await ready(page);
  expect((await kept(page))[0]!.recipe).toEqual(last.recipe);
  expect(errors).toEqual([]);
});

test('sa peau est calculée à côté de l’écran ; sa vitesse se mesure sur l’appareil, et changer la qualité garde l’écran', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto('/#/personnages');
  await page.getByTestId('start-Tom').click();
  await ready(page);
  await page.getByTestId('tab-peau').click();
  await expect(view(page)).toHaveAttribute('data-full', '2', { timeout: 20_000 });

  await page.getByTestId('skin-measure').click();
  const speed = page.getByTestId('skin-speed');
  await expect(speed).toBeVisible({ timeout: 60_000 });
  await expect(speed).toHaveAttribute('data-aside', 'true');
  await expect(speed).toContainText('Calculé à côté de l’écran');
  const [low, high] = (await speed.getAttribute('data-ms'))!.split(' ').map(Number) as [number, number];
  expect(low).toBeGreaterThan(0);
  expect(high).toBeGreaterThan(low);
  test.info().annotations.push({ type: 'peau', description: (await speed.textContent())! });
  console.log(`peau : ${await speed.textContent()}`);

  // Une autre qualité : le personnage est montré de nouveau, et ses réglages marchent toujours.
  const next = (await page.getByTestId('quality-leger').getAttribute('aria-pressed')) === 'true' ? 'standard' : 'leger';
  await page.getByTestId(`quality-${next}`).click();
  await expect(page.getByTestId(`quality-${next}`)).toHaveAttribute('aria-pressed', 'true');
  await expect(view(page)).toHaveAttribute('data-full', '1', { timeout: 20_000 });
  await push(page, 'skin-freckles', 0.8);
  await expect.poll(async () => Number(await view(page).getAttribute('data-light')), { timeout: 20_000 }).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('14q-3c-3 : un seul toucher met la tenue de 1944 entière, un autre la retire', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto('/#/personnages');
  await page.getByTestId('start-Ken').click();
  await ready(page);
  await page.getByTestId('tab-tenue').click();
  const worn = async () => (({ outfit, hat, shoes }) => [outfit, hat, shoes])((await kept(page))[0]!.recipe as Record<string, string>);
  const own = await worn();
  const before = await view(page).screenshot();
  await page.getByTestId('outfit-soldat1944').click();
  await expect.poll(worn).toEqual(['soldat1944', 'casque1944', 'brodequins1944']);
  await expect.poll(async () => (await view(page).screenshot()).equals(before)).toBe(false);
  await ready(page);

  await page.getByTestId('tab-jeu').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('character-export').click()]);
  const bytes = await readFile(await download.path());
  const about = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  const gear = about.materials.find((m: { name: string }) => m.name === 'Équipement');
  // Son équipement a sa propre image, jamais teintée par la couleur du haut ou du bas.
  expect(gear.pbrMetallicRoughness.baseColorTexture).toBeTruthy();
  expect(gear.pbrMetallicRoughness.baseColorFactor ?? [1, 1, 1, 1]).toEqual([1, 1, 1, 1]);
  expect(bytes.length).toBeLessThan(2.5 * 1024 * 1024);
  test.info().annotations.push({ type: 'fichier', description: `${(bytes.length / 1e6).toFixed(2)} Mo` });

  // Une autre tenue retire le casque ; « Annuler » le remet d'un coup.
  await page.getByTestId('tab-tenue').click();
  await page.getByTestId(`outfit-${own[0]}`).click();
  await expect.poll(worn).toEqual([own[0], '', 'brodequins1944']);
  await page.getByTestId('character-undo').click();
  await expect.poll(worn).toEqual(['soldat1944', 'casque1944', 'brodequins1944']);
  expect(errors).toEqual([]);
});

test('14q-3b : il va dans le jeu choisi, qui garde sa version jusqu’à la mise à jour demandée', async ({ page }) => {
  test.setTimeout(150_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  const { id: project, name } = await createGameProject(page);
  await page.goto('/#/personnages');
  await page.getByTestId('start-Tom').click();
  await ready(page);
  await page.getByTestId('tab-jeu').click();
  await expect(page.getByTestId('character-project').locator('option:checked')).toHaveText(name);
  await page.getByTestId('character-place').click();

  // Il est posé dans la scène du projet, à sa vraie taille, et il vit.
  await expect(page.getByTestId('editor-name')).toHaveValue('Tom', { timeout: 40_000 });
  await expect(page.getByTestId('editor-alive')).toBeChecked();
  const own = async () => ((await keptLevels(page))[`${project}/main`]?.objects ?? []).find((o: { name: string }) => o.name === 'Tom');
  await expect.poll(async () => (await own())?.asset).toBeTruthy();
  const before = await own();
  expect(before.size[1]).toBeGreaterThan(1600);
  expect(before.size[1]).toBeLessThan(1900);

  // Un modèle ajouté pendant que l'image est en pause arrive quand même : elle reprend toute seule.
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByTestId('editor-human-malik').click();
  await expect(page.getByRole('heading', { name: 'Objets 2' })).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '↶ Annuler' }).click();
  await expect(page.getByRole('heading', { name: 'Objets 1' })).toBeVisible();

  // Le jeu exporté l'emporte avec lui : Boreal le joue.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('editor-export-game').click()]);
  const file = await readFile(await download.path());
  const game = readGame(new Uint8Array(file));
  expect(game.assets.map((a) => [a.key, a.files[0]!.name])).toEqual([[before.asset, 'Tom.glb']]);
  const boreal = await page.context().newPage();
  await withoutWebgpu(boreal);
  const theirs = watch(boreal);
  await boreal.goto('http://localhost:4175/');
  await boreal.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: 'tom.forgejeu', mimeType: 'application/zip', buffer: file });
  await boreal.getByRole('button', { name: `Jouer à « ${game.name} »` }).click();
  await expect(boreal.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 30_000 });
  await boreal.screenshot({ path: test.info().outputPath('boreal.png') });
  expect(theirs).toEqual([]);
  await boreal.close();

  // On y joue aussi dans Forge.
  await page.getByTestId('editor-play').click();
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 30_000 });
  await page.keyboard.press('Escape');

  // Le modifier ne change pas le jeu tout seul.
  await page.goto(`/#/personnages/${(await kept(page))[0]!.id}`);
  await ready(page);
  await page.getByTestId('tab-corps').click();
  await push(page, 'body-height', 1);
  await expect.poll(async () => (await kept(page))[0]!.recipe.height).toBe(1);
  await page.getByTestId('tab-jeu').click();
  await expect(page.getByTestId('character-uses')).toContainText(name);
  expect((await own()).asset).toBe(before.asset);

  await page.getByTestId('character-update').click();
  await expect(page.getByTestId('character-note')).toContainText(`est à jour dans « ${name} »`, { timeout: 30_000 });
  await expect(page.getByTestId('character-uses')).toContainText('à jour');
  await expect(page.getByTestId('character-update')).toHaveCount(0);
  const after = await own();
  expect(after.asset).not.toBe(before.asset);
  expect(after.position).toEqual(before.position);
  expect(after.size[1]).toBeGreaterThan(before.size[1] + 100);
  // L'ancienne version ne sert plus nulle part : elle a rendu sa place.
  expect((await versions(page)).map((v) => v.key)).toEqual([after.asset]);

  // Supprimé d'un appui long (ici, la touche Suppr), puis remis ; le jeu garde le sien.
  await page.getByTestId('characters-back').click();
  await page.getByTestId('character-card').focus();
  await page.keyboard.press('Delete');
  await page.getByTestId('character-trash').click();
  await expect(page.getByTestId('character-card')).toHaveCount(0);
  expect((await own()).asset).toBe(after.asset);
  await page.getByTestId('character-undo-remove').getByRole('button').click();
  await expect(page.getByTestId('character-card')).toContainText('Tom');
  expect(errors).toEqual([]);
});
