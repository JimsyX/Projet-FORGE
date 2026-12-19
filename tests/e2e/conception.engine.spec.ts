import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test, expect, devices, type Browser, type CDPSession, type Page } from '@playwright/test';
import { decodePng } from './png.ts';

// Conception 3D (14f, « ton IA architecte ») : une phrase devient un objet à ses vraies
// dimensions, sans réseau ; on le corrige, on l'exporte en .glb, on le garde dans sa collection
// (appui long → corbeille, avec annulation), et on le pose dans sa scène à sa vraie taille.
// Forge apprend les mots nouveaux et les réglages par défaut (14f-3).
//
// Chromium sans écran ne montre pas les canvas WebGPU dans ses captures (voir engine.spec.ts) :
// la page est ouverte sans WebGPU, le moteur dessine alors en WebGL2, visible à l'écran.

const withoutWebgpu = () => Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined, configurable: true });

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

async function open(page: Page) {
  // Comme Tauri sur ordinateur (freezePrototype) : tout doit fonctionner quand même.
  await page.addInitScript(() => Object.freeze(Object.prototype));
  await page.addInitScript(withoutWebgpu);
  await page.goto('/#/conception');
  await expect(page.getByRole('heading', { name: 'Conception 3D' })).toBeVisible();
}

const view = (page: Page) => page.getByTestId('conception-view');
const shown = (page: Page) => expect(view(page)).toHaveAttribute('data-preview', 'shown', { timeout: 20_000 });
const canvasShot = async (page: Page) => decodePng(await view(page).locator('canvas').screenshot());

/** Points (un sur deux) qui vérifient `test`. */
function countWhere(image: ReturnType<typeof decodePng>, test: (p: number[]) => boolean) {
  let n = 0;
  for (let y = 0; y < image.height; y += 2) for (let x = 0; x < image.width; x += 2) if (test(image.pixel(x, y))) n++;
  return n;
}
/** Le bois (#a87444 éclairé) : rouge > vert > bleu, nettement. */
const wood = (p: number[]) => p[0]! > 90 && p[0]! > p[1]! * 1.2 && p[1]! > p[2]! * 1.25;

/** Le JSON d'un fichier .glb (en-tête de 12 octets, puis le morceau JSON). */
function glbJson(bytes: Buffer): { asset: { extras?: { forgePlan?: { family: string; params: Record<string, number> } } }; nodes: { name: string; translation?: number[]; scale?: number[] }[] } {
  expect(bytes.subarray(0, 4).toString('latin1')).toBe('glTF');
  const length = bytes.readUInt32LE(12);
  return JSON.parse(bytes.subarray(20, 20 + length).toString('utf8'));
}

test('Conception 3D : « une chaise en bois » à ses vraies dimensions, corrigée, stylée, exportée et gardée', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.getByTestId('conception-phrase').fill('une chaise en bois');
  await page.getByTestId('conception-go').click();
  const object = page.getByTestId('conception-object');
  await expect(object).toHaveAttribute('data-family', 'chaise');
  await expect(page.getByTestId('conception-size')).toHaveText('44 × 44 × 85 cm');
  await expect(page.getByTestId('dim-largeur')).toHaveText('44 cm');
  await expect(page.getByTestId('dim-hauteur')).toHaveText('85 cm');
  await expect(page.getByTestId('param-hauteurAssise-value')).toHaveValue('45');
  // Le moteur montre la chaise en bois (WebGL2 ici).
  await shown(page);
  await expect(view(page).locator('canvas')).toHaveAttribute('data-engine-api', 'webgl2');
  await expect.poll(async () => countWhere(await canvasShot(page), wood), { timeout: 10_000 }).toBeGreaterThan(200);

  // Une correction au clavier : la hauteur totale passe à 95 cm, l'objet est reconstruit.
  await page.getByTestId('param-hauteur-value').fill('95');
  await page.getByTestId('param-hauteur-value').press('Enter');
  await expect(page.getByTestId('conception-size')).toHaveText('44 × 44 × 95 cm');
  // Hors limites : la cote est ramenée dans ses limites (140 cm au plus).
  await page.getByTestId('param-hauteur-value').fill('400');
  await page.getByTestId('param-hauteur-value').press('Enter');
  await expect(page.getByTestId('param-hauteur-value')).toHaveValue('140');
  await page.getByTestId('param-hauteur-value').fill('95');
  await page.getByTestId('param-hauteur-value').press('Enter');
  await expect(page.getByTestId('param-hauteur-value')).toHaveValue('95');

  // Le style « noir et blanc » change l'image (plus de brun), pas l'objet.
  await page.locator('summary', { hasText: 'Style' }).click();
  await page.getByTestId('conception-style').selectOption('noir-et-blanc');
  await expect.poll(async () => countWhere(await canvasShot(page), wood), { timeout: 10_000 }).toBeLessThan(20);
  await page.getByTestId('conception-style').selectOption('aucun');

  // Une matière par partie : l'assise en verre.
  await page.locator('summary', { hasText: 'Matières et couleurs' }).click();
  await page.getByTestId('material-assise').selectOption('verre');
  await expect(page.getByTestId('material-assise')).toHaveValue('verre');

  // Exporter : un vrai fichier .glb, qui garde le plan de l'objet.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('conception-export').click()]);
  expect(download.suggestedFilename()).toBe('Chaise.glb');
  const plan = glbJson(await readFile((await download.path())!)).asset.extras!.forgePlan!;
  expect(plan.family).toBe('chaise');
  expect(plan.params.hauteur).toBe(95);

  // La création est gardée sur l'appareil : après un rechargement, elle est toujours là, corrigée.
  await expect(page.getByTestId('creation')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('forge.conception.collection.v1') ?? '')).toContain('"verre"');
  await page.reload();
  await expect(page.getByTestId('conception-size')).toHaveText('44 × 44 × 95 cm');
  await expect(page.getByTestId('material-assise')).toHaveValue('verre');
  await expect(page.getByTestId('creation')).toHaveCount(1);
  await expect(page.getByTestId('creation')).toContainText('44 × 44 × 95 cm');
  expect(errors).toEqual([]);
});

test('Conception 3D : un mot inconnu est appris, et des réglages deviennent ceux de la famille', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  const missed = page.getByTestId('conception-missed');
  // Des familles proches sont proposées ; « Autre objet… » les montre toutes.
  await page.getByTestId('conception-phrase').fill('un meuble');
  await page.getByTestId('conception-go').click();
  await expect(missed).toContainText('Voulais-tu dire');
  await expect(missed.locator('[data-testid^="suggestion-"]')).toHaveText(['📚 Étagère', '🏠 Maison', 'Autre objet…']);
  await missed.getByTestId('suggestion-all').click();
  await expect(missed.locator('[data-testid^="suggestion-"]')).toHaveCount(12);

  await page.getByTestId('conception-phrase').fill('un pouf en cuir');
  await page.getByTestId('conception-go').click();
  await expect(missed).toContainText('Je ne sais pas encore dessiner « un pouf en cuir »');
  await expect(missed.getByTestId('conception-new-word')).toHaveText('pouf');
  await missed.getByTestId('suggestion-tabouret').click();
  await expect(page.getByTestId('conception-object')).toHaveAttribute('data-family', 'tabouret');
  await expect(missed).toHaveCount(0);
  await expect(page.getByTestId('conception-notes')).toContainText('J’ai retenu que « pouf » est une sorte de « tabouret »');
  // « en cuir » a été compris : l'assise est en cuir.
  await page.locator('summary', { hasText: 'Matières et couleurs' }).click();
  await expect(page.getByTestId('material-assise')).toHaveValue('cuir');
  await shown(page);

  // Le mot est retenu, même après un rechargement : « des poufs rouges » est compris tout de suite.
  await page.reload();
  await expect(page.getByTestId('conception-memory').locator('[data-word="pouf"]')).toContainText('Tabouret');
  await page.getByTestId('conception-phrase').fill('des poufs rouges');
  await page.getByTestId('conception-go').click();
  await expect(page.getByTestId('conception-object')).toHaveAttribute('data-family', 'tabouret');
  await expect(missed).toHaveCount(0);

  // Réglages par défaut : une chaise de 95 cm, gardée ; la chaise suivante commence à 95 cm.
  await page.getByTestId('conception-phrase').fill('une chaise en bois');
  await page.getByTestId('conception-go').click();
  await expect(page.getByTestId('conception-is-default')).toContainText('réglages d’origine');
  await page.getByTestId('param-hauteur-value').fill('95');
  await page.getByTestId('param-hauteur-value').press('Enter');
  await expect(page.getByTestId('dim-hauteur')).toHaveText('95 cm');
  await page.getByTestId('conception-keep').click();
  await expect(page.getByTestId('conception-is-default')).toContainText('tes réglages par défaut');
  await page.getByTestId('conception-phrase').fill('une chaise');
  await page.getByTestId('conception-go').click();
  await expect(page.getByTestId('dim-hauteur')).toHaveText('95 cm');
  // La phrase garde le dernier mot.
  await page.getByTestId('conception-phrase').fill('une chaise de 80 cm de haut');
  await page.getByTestId('conception-go').click();
  await expect(page.getByTestId('dim-hauteur')).toHaveText('80 cm');
  // Réglages d'origine, et oublier le mot.
  await page.getByTestId('conception-memory').locator('[data-prefs="chaise"]').getByTestId('forget-prefs').click();
  await page.getByTestId('conception-phrase').fill('une chaise');
  await page.getByTestId('conception-go').click();
  await expect(page.getByTestId('dim-hauteur')).toHaveText('85 cm');
  await page.getByTestId('conception-memory').locator('[data-word="pouf"]').getByTestId('forget-word').click();
  await expect(page.getByTestId('conception-memory')).toHaveCount(0);
  await page.getByTestId('conception-phrase').fill('un pouf');
  await page.getByTestId('conception-go').click();
  await expect(missed).toBeVisible();
  expect(errors).toEqual([]);
});

test('Bibliothèque de formes : dupliquer la chaise, la modifier avec l’aperçu, la demander, l’exporter, la supprimer, la réimporter', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.getByTestId('conception-library').click();
  await expect(page.getByRole('heading', { name: 'Bibliothèque de formes' })).toBeVisible();
  await expect(page.getByTestId('shape-built-in').getByTestId('shape-card')).toHaveCount(12);

  // Dupliquer : le nom sert aussi de mot pour la demander.
  await page.getByTestId('shape-built-in').locator('[data-family="chaise"]').getByTestId('shape-duplicate').click();
  await page.getByTestId('shape-new-name').fill('Chaise de comptoir');
  await page.getByTestId('shape-create').click();
  await expect(page).toHaveURL(/#\/conception\/formes\/chaise-de-comptoir$/);
  await expect(page.getByTestId('shape-words')).toHaveValue('chaise de comptoir');
  await expect(page.getByTestId('shape-status')).toContainText('Gardée');
  await expect(page.getByTestId('shape-size')).toHaveText('44 × 44 × 85 cm', { timeout: 20_000 });

  // Les cotes : l'aperçu suit en direct.
  const param = (id: string) => page.locator(`[data-testid="param-row"][data-param="${id}"]`).getByLabel('Par défaut');
  await param('hauteur').fill('105');
  await param('hauteurAssise').fill('75');
  await expect(page.getByTestId('shape-size')).toHaveText('44 × 44 × 105 cm');
  // Une formule fautive est signalée, et la famille n'est pas gardée tant qu'elle n'est pas corrigée.
  const assise = page.getByTestId('part-row').nth(1);
  await assise.getByLabel('Taille Y').fill('epaisseur * deux');
  await expect(page.getByTestId('shape-issues')).toContainText('« deux » n’est pas une cote connue');
  await expect(page.getByTestId('shape-status')).toContainText('Pas encore gardé');
  await assise.getByLabel('Taille Y').fill('epaisseur * 2');
  await expect(page.getByTestId('shape-issues')).toHaveCount(0);
  await expect(page.getByTestId('shape-status')).toContainText('Gardée');
  await expect(view(page)).toHaveAttribute('data-preview', 'shown', { timeout: 20_000 });

  // Une famille de départ se regarde, mais ne se modifie pas.
  await page.goto('/#/conception/formes/chaise');
  await expect(page.getByTestId('shape-name')).toBeDisabled();
  await expect(page.getByTestId('shape-duplicate-this')).toBeVisible();

  // Dans la Conception 3D, on la demande par son nom.
  await page.goto('/#/conception');
  await page.getByTestId('conception-phrase').fill('une chaise de comptoir en métal');
  await page.getByTestId('conception-go').click();
  await expect(page.getByTestId('conception-object')).toHaveAttribute('data-family', 'chaise-de-comptoir');
  await expect(page.getByTestId('dim-hauteur')).toHaveText('105 cm');
  await expect(page.getByTestId('param-hauteurAssise-value')).toHaveValue('75');
  await expect(page.getByTestId('creation')).toHaveCount(1);

  // Exporter mes familles : un fichier JSON relisible.
  await page.getByTestId('conception-library').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('shape-export-all').click()]);
  expect(download.suggestedFilename()).toBe('mes-familles.forge-formes.json');
  const file = (await download.path())!;
  const exported = JSON.parse(await readFile(file, 'utf8')) as { format: string; families: { id: string; params: { id: string; default: number }[]; parts: { size: unknown[] }[] }[] };
  expect(exported.format).toBe('forge-shape-library');
  expect(exported.families.map((f) => f.id)).toEqual(['chaise-de-comptoir']);
  expect(exported.families[0]!.params.find((p) => p.id === 'hauteur')!.default).toBe(105);
  expect(exported.families[0]!.parts[1]!.size[1]).toBe('epaisseur * 2');

  // Supprimer la famille : sa création part avec elle, après confirmation.
  const mine = page.getByTestId('shape-mine');
  await mine.locator('[data-family="chaise-de-comptoir"]').getByTestId('shape-delete').click();
  await expect(page.getByTestId('shape-delete-warning')).toContainText('et la création qui l’utilise');
  await page.getByTestId('shape-confirm-delete').click();
  await expect(page.getByTestId('shape-note')).toContainText('« Chaise de comptoir » est supprimée.');
  await expect(mine).toHaveCount(0);

  // La réimporter.
  await page.getByTestId('shape-import-file').setInputFiles(file);
  await expect(page.getByTestId('shape-note')).toContainText('1 famille importée : Chaise de comptoir.');
  await expect(mine.locator('[data-family="chaise-de-comptoir"]')).toBeVisible();
  // Un fichier qui n'est pas une bibliothèque est refusé, sans rien changer.
  await page.getByTestId('shape-import-file').setInputFiles({ name: 'faux.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"autre"}') });
  await expect(page.getByTestId('shape-note')).toContainText('Ce fichier n’a pas été importé');
  await expect(mine.getByTestId('shape-card')).toHaveCount(1);
  await page.goto('/#/conception');
  await expect(page.getByTestId('creation')).toHaveCount(0);
  expect(errors).toEqual([]);
});

/** Une photo dessinée dans la page (PNG) : fond clair, un objet rouge deux fois plus haut que large. */
async function drawnPhoto(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 600;
    canvas.height = 800;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#f4f2ec';
    g.fillRect(0, 0, 600, 800);
    g.fillStyle = '#c81e28';
    g.fillRect(200, 150, 200, 400);
    return canvas.toDataURL('image/png').split(',')[1]!;
  });
  return Buffer.from(base64, 'base64');
}

test('Concevoir depuis une photo : la famille choisie prend les proportions et la couleur de l’objet cadré', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.getByTestId('conception-photo-file').setInputFiles({ name: 'chaise.png', mimeType: 'image/png', buffer: await drawnPhoto(page) });
  const panel = page.getByTestId('conception-photo');
  await expect(panel).toBeVisible();
  // Le cadre proposé entoure l'objet rouge (x 1/3, y 3/16, 1/3 × 1/2 de l'image).
  await expect(page.getByTestId('photo-stage')).toHaveAttribute('data-frame', '0.333 0.188 0.333 0.500');
  await expect(page.getByTestId('photo-family')).toHaveValue('chaise');
  // Redessiner le cadre à la souris, puis revenir au cadre proposé.
  const box = (await page.getByTestId('photo-stage').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.5, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId('photo-stage')).toHaveAttribute('data-frame', /^0\.10\d 0\.10\d 0\.(79|80)\d 0\.(39|40)\d$/);
  await page.getByTestId('photo-auto').click();
  await expect(page.getByTestId('photo-stage')).toHaveAttribute('data-frame', '0.333 0.188 0.333 0.500');

  await page.getByTestId('photo-go').click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId('conception-object')).toHaveAttribute('data-family', 'chaise');
  // Une chaise de 85 cm de haut, à moitié aussi large que haute.
  await expect(page.getByTestId('dim-hauteur')).toHaveText('85 cm');
  await expect(page.getByTestId('dim-largeur')).toHaveText('42,5 cm');
  await expect(page.getByTestId('conception-notes')).toContainText('La profondeur ne se voit pas');
  await page.locator('summary', { hasText: 'Matières et couleurs' }).click();
  await expect(page.getByTestId('color-assise')).toHaveValue('#c81e28');
  await expect(page.getByTestId('color-structure')).toHaveValue('#c81e28');

  // Une vraie hauteur donnée : 100 cm ; et une autre famille.
  await page.getByTestId('conception-photo-file').setInputFiles({ name: 'objet.png', mimeType: 'image/png', buffer: await drawnPhoto(page) });
  await expect(page.getByTestId('photo-family')).toHaveValue('chaise');
  await page.getByTestId('photo-family').selectOption('armoire');
  await page.getByTestId('photo-height').fill('180');
  await page.getByTestId('photo-go').click();
  await expect(page.getByTestId('conception-object')).toHaveAttribute('data-family', 'armoire');
  await expect(page.getByTestId('dim-hauteur')).toHaveText('180 cm');
  await expect(page.getByTestId('dim-largeur')).toHaveText('90 cm');
  await shown(page);
  // Seuls les objets sont gardés, pas la photo.
  await expect(page.getByTestId('creation')).toHaveCount(2);
  expect(await page.evaluate(() => Object.keys(localStorage).join(' '))).not.toMatch(/photo/);
  expect(errors).toEqual([]);
});

const touchOf =
  (cdp: CDPSession) =>
  (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, id) => ({ x: p.x, y: p.y, id })) });

async function phone(browser: Browser) {
  const context = await browser.newContext({ ...devices['Pixel 7'], baseURL: 'http://localhost:4173/' });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  return { context, page, cdp };
}

/**
 * « une chaise en bois », dite au clavier sur ordinateur ou au doigt sur téléphone : ses mesures
 * affichées, son fichier .glb, et la hauteur du dessus de l'assise lue dans ce fichier.
 */
async function chairOn(page: Page, finger: boolean) {
  await open(page);
  await page.getByTestId('conception-phrase').fill('une chaise en bois');
  if (finger) await page.getByTestId('conception-go').tap();
  else await page.getByTestId('conception-phrase').press('Enter');
  await expect(page.getByTestId('conception-object')).toHaveAttribute('data-family', 'chaise');
  await shown(page);
  const dims = await Promise.all(['dim-largeur', 'dim-profondeur', 'dim-hauteur', 'conception-size'].map((id) => page.getByTestId(id).textContent()));
  const exportButton = page.getByTestId('conception-export');
  const [download] = await Promise.all([page.waitForEvent('download'), finger ? exportButton.tap() : exportButton.click()]);
  const bytes = await readFile((await download.path())!);
  const seat = glbJson(bytes).nodes.find((n) => n.name === 'Assise')!;
  return { dims, sha: createHash('sha256').update(bytes).digest('hex'), seatTop: (seat.translation![1]! + seat.scale![1]! / 2) * 100, api: await view(page).locator('canvas').getAttribute('data-engine-api') };
}

test('Ordinateur = téléphone : « une chaise en bois » est la même chaise, assise à 45 cm, sans réseau', async ({ page, browser }) => {
  const errors = watchErrors(page);
  // Aucun accès au réseau : tout est calculé sur l'appareil (seules les pages de Forge sont servies).
  const offline = (url: URL) => url.hostname !== 'localhost';
  await page.route(offline, (route) => route.abort());
  const desktop = await chairOn(page, false);
  const { context, page: mobile } = await phone(browser);
  await mobile.route(offline, (route) => route.abort());
  const mobileErrors = watchErrors(mobile);
  const onPhone = await chairOn(mobile, true);
  await context.close();

  expect(desktop.dims).toEqual(['44 cm', '44 cm', '85 cm', '44 × 44 × 85 cm']);
  expect(onPhone.dims).toEqual(desktop.dims);
  expect(desktop.seatTop).toBeCloseTo(45, 1);
  expect(onPhone.sha).toBe(desktop.sha);
  expect(desktop.api).toBe('webgl2');
  expect(onPhone.api).toBe('webgl2');
  expect([...errors, ...mobileErrors]).toEqual([]);
});

/** Le milieu d'une création de la collection, à l'écran. */
async function middle(page: Page, name: string) {
  const card = page.getByTestId('creation').filter({ hasText: name });
  // Au milieu de l'écran : ni sous la barre d'onglets, ni sous le message d'annulation.
  await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const box = (await card.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test('Collection sur téléphone : maintenir le doigt fait apparaître la corbeille, et la suppression s’annule', async ({ browser }) => {
  const { context, page, cdp } = await phone(browser);
  const errors = watchErrors(page);
  await open(page);
  for (const example of ['une chaise en bois', 'un sapin de Noël', 'une étagère à 5 tablettes']) {
    await page.getByRole('button', { name: example }).tap();
    await expect(page.getByTestId('conception-object')).toBeVisible();
  }
  const cards = page.getByTestId('creation');
  await expect(cards).toHaveCount(3);
  const trash = page.getByTestId('creation-trash');
  const touch = touchOf(cdp);

  // Un doigt qui fait défiler la page n'est pas un appui long.
  let at = await middle(page, 'Sapin');
  await touch('touchStart', [at]);
  await touch('touchMove', [{ x: at.x, y: at.y - 40 }]);
  await page.waitForTimeout(900);
  await touch('touchEnd', []);
  await expect(trash).toHaveCount(0);

  // Maintenir le doigt : la corbeille apparaît, et la création ne s'ouvre pas.
  const before = await page.evaluate(() => location.hash);
  at = await middle(page, 'Sapin');
  await touch('touchStart', [at]);
  await page.waitForTimeout(900);
  await touch('touchEnd', []);
  await expect(trash).toHaveCount(1);
  await expect(trash).toHaveAccessibleName('Supprimer « Sapin de Noël »');
  expect(await page.evaluate(() => location.hash)).toBe(before);

  // La corbeille supprime ; « Annuler » la remet à sa place.
  await trash.tap();
  await expect(cards).toHaveCount(2);
  await expect(cards.filter({ hasText: 'Sapin' })).toHaveCount(0);
  const undo = page.getByTestId('conception-undo');
  await expect(undo).toContainText('« Sapin de Noël » supprimé.');
  await undo.getByRole('button', { name: 'Annuler' }).tap();
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(1)).toContainText('Sapin de Noël');

  // Toucher ailleurs range la corbeille ; un toucher bref ouvre la création.
  at = await middle(page, 'Chaise');
  await touch('touchStart', [at]);
  await page.waitForTimeout(900);
  await touch('touchEnd', []);
  await expect(trash).toHaveCount(1);
  await page.getByRole('heading', { name: 'Conception 3D' }).tap();
  await expect(trash).toHaveCount(0);
  await cards.filter({ hasText: 'Chaise' }).tap();
  await expect(page.getByTestId('conception-object')).toHaveAttribute('data-family', 'chaise');

  // Supprimer pour de bon : après le délai d'annulation, la suppression est gardée.
  at = await middle(page, 'Étagère');
  await touch('touchStart', [at]);
  await page.waitForTimeout(900);
  await touch('touchEnd', []);
  await trash.tap();
  await expect(cards).toHaveCount(2);
  await expect(page.getByTestId('conception-undo')).toHaveCount(0, { timeout: 10_000 });
  await page.reload();
  await expect(page.getByTestId('creation')).toHaveCount(2);
  // Rien ne dépasse en largeur sur le téléphone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await context.close();
  expect(errors).toEqual([]);
});

test('Collection au clavier : Suppr fait apparaître la corbeille, Échap la range', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.getByRole('button', { name: 'une chaise en bois' }).click();
  await page.getByRole('button', { name: 'un sapin de Noël' }).click();
  const cards = page.getByTestId('creation');
  await expect(cards).toHaveCount(2);
  await cards.filter({ hasText: 'Chaise' }).focus();
  await page.keyboard.press('Delete');
  const trash = page.getByTestId('creation-trash');
  await expect(trash).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trash).toHaveCount(0);
  await cards.filter({ hasText: 'Chaise' }).focus();
  await page.keyboard.press('Delete');
  await page.keyboard.press('Enter');
  await expect(cards).toHaveCount(1);
  // Le focus passe à la création voisine.
  await expect(cards.first()).toBeFocused();
  // Le clic droit (menu contextuel) fait aussi apparaître la corbeille.
  await cards.first().click({ button: 'right' });
  await expect(trash).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('Placer dans ma scène : la chaise est posée à sa vraie taille, et retrouvée après un rechargement', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.getByRole('button', { name: 'une chaise en bois' }).click();
  await expect(page.getByTestId('conception-size')).toHaveText('44 × 44 × 85 cm');
  await page.getByTestId('conception-place').click();

  // Le Laboratoire s'ouvre sur l'éditeur de scène, moteur démarré, et la chaise y est posée.
  await expect(page.getByRole('heading', { name: 'Laboratoire moteur' })).toBeVisible();
  const editor = page.getByTestId('editor');
  await expect(editor).toHaveAttribute('data-editor-objects', '1', { timeout: 20_000 });
  await expect(page.getByTestId('editor-note')).toContainText('« Chaise » est posé dans la scène à sa vraie taille (44 × 44 × 85 cm)');
  // Ses mesures dans la scène sont les vraies, en centimètres (et non 1,6 m comme un modèle importé).
  await expect(page.getByTestId('editor-size-x')).toHaveValue('44');
  await expect(page.getByTestId('editor-size-y')).toHaveValue('85');
  await expect(page.getByTestId('editor-size-z')).toHaveValue('44');
  await expect(page.getByTestId('editor-name')).toHaveValue('Chaise');

  // Rechargé, le Laboratoire ne redémarre pas tout seul ; la chaise est reconstruite d'après son plan.
  await page.reload();
  await page.getByTestId('engine-scene').selectOption('editeur');
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(editor).toHaveAttribute('data-editor-objects', '1', { timeout: 20_000 });
  await expect(page.getByTestId('editor-model')).toContainText('Chaise.glb', { timeout: 10_000 });
  await expect(page.getByTestId('editor-missing')).toHaveCount(0);
  expect(errors).toEqual([]);
});
