import { readFile } from 'node:fs/promises';
import { devices, expect, test, type Page } from '@playwright/test';
import { readGame } from '../../packages/engine/src/game.ts';
import { writeSceneFile } from '../../packages/engine/src/editor.ts';
import { LEVELS_GAMES, levelsGame } from '../android/levels-game.ts';
import { withoutWebgpu } from './android.ts';
import { createEngineProject, keptLevels } from './project.ts';

// Les niveaux d'un projet, faits dans Forge (14n-1) : ajouter, copier, renommer, ranger, supprimer
// (et annuler), choisir comment on avance et les compteurs qui continuent ; puis jouer le tout.

const SCENE_KEY = 'forge.engine.scene.v1';
const park = LEVELS_GAMES.aventure.scenes[1];

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}
async function openScene(page: Page, id: string, level = '') {
  await page.goto(`/#/moteur/editeur/${encodeURIComponent(id)}${level && `/${level}`}`);
  await expect(page.getByTestId('editor')).toBeVisible({ timeout: 20_000 });
}
const levels = (page: Page) => page.getByTestId('levels');
const tabs = (page: Page) => page.getByTestId('level-tab');
const objects = (page: Page, n: number) => expect(page.getByTestId('editor')).toHaveAttribute('data-editor-objects', String(n));
const counter = (page: Page, id: number) => page.locator(`[data-testid="play-counter"][data-counter="${id}"]`);
const player = (page: Page) => page.getByTestId('player');
const ready = (page: Page) => expect(player(page)).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
async function rename(page: Page, name: string) {
  await page.getByTestId('level-name').fill(name);
  await page.getByTestId('level-name').press('Enter');
}
async function hold(page: Page, key: 'ArrowRight' | 'ArrowLeft') {
  await page.keyboard.down(key);
  await expect(page.getByTestId('play-end')).toBeVisible({ timeout: 10_000 });
  await page.keyboard.up(key);
}

test('14n-1 · critère de sortie : un jeu à trois niveaux fait dans Forge, gardé, joué et exporté', async ({ page }) => {
  test.setTimeout(150_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  const { id, name } = await createEngineProject(page);
  // Le projet a une scène d'avant 14n-1 : elle devient son premier niveau.
  await page.evaluate(([key, text]) => localStorage.setItem(key!, text!), [`${SCENE_KEY}:${id}`, writeSceneFile([...park.objects], park.play)]);
  await openScene(page, id);
  await objects(page, 3);
  await expect(levels(page)).toHaveAttribute('data-levels', '1');
  expect(await page.evaluate((key) => localStorage.getItem(key), `${SCENE_KEY}:${id}`)).toBeNull();
  // Un jeu simple reste simple : ni onglets, ni réglages.
  await expect(tabs(page)).toHaveCount(0);
  await expect(page.getByTestId('levels-order')).toHaveCount(0);

  // Copier : les mêmes objets et les mêmes règles ; modifier la copie ne touche pas l'original.
  await page.getByTestId('level-copy').click();
  await expect(tabs(page)).toHaveText(['1. Niveau 1', '2. Niveau 1 (copie)']);
  await rename(page, 'La cave');
  await objects(page, 3);
  await expect(page.getByTestId('rules')).toHaveAttribute('data-rules', '2');
  await page.getByTestId('editor-add-cube').click();
  await objects(page, 4);
  await tabs(page).nth(0).click();
  await objects(page, 3);
  await expect(page.getByTestId('editor-undo')).toBeDisabled();
  await rename(page, 'Le parc');

  // Un niveau neuf, rangé en premier : une introduction, sans règle.
  await page.getByTestId('level-add').click();
  await objects(page, 0);
  await rename(page, 'Introduction');
  await page.getByTestId('editor-add-sphere').click();
  await page.getByTestId('level-before').click();
  await expect(tabs(page)).toHaveText(['1. Introduction', '2. Le parc', '3. La cave']);
  await expect(page.getByTestId('level-before')).toBeDisabled();

  // Supprimer, puis annuler : le niveau revient à sa place, avec ce qu'il contenait.
  await tabs(page).nth(1).click();
  await page.getByTestId('level-remove').click();
  await expect(tabs(page)).toHaveText(['1. Introduction', '2. La cave']);
  await objects(page, 4);
  await tabs(page).nth(0).click();
  await objects(page, 1);
  await page.getByTestId('level-undo').click();
  await expect(tabs(page)).toHaveText(['1. Introduction', '2. Le parc', '3. La cave']);
  await objects(page, 3);
  await expect(page.getByTestId('rules')).toHaveAttribute('data-rules', '2');

  // Le score continue ; les vies reviennent à leur départ. Le conseil suit le choix.
  await expect(page.getByTestId('levels-order')).toHaveValue('win');
  await expect(page.getByTestId('levels-carry')).toHaveCount(2);
  await page.locator('[data-testid="levels-carry"][data-counter="Score"]').selectOption('keep');
  await page.getByTestId('levels-order').selectOption('free');
  await expect(page.getByTestId('levels-hint')).toContainText('Visite, exposition');
  await page.getByTestId('levels-order').selectOption('win');

  // Tout est encore là après un rechargement, au niveau où l'on était ; plus rien dans la petite armoire.
  await expect.poll(async () => (await keptLevels(page))[id]).toMatchObject({ levels: [{ name: 'Introduction' }, { name: 'Le parc' }, { name: 'La cave' }], flow: { order: 'win', carry: ['Score'] } });
  await page.reload();
  await expect(page.getByTestId('editor')).toBeVisible({ timeout: 20_000 });
  await expect(tabs(page)).toHaveText(['1. Introduction', '2. Le parc', '3. La cave']);
  await expect(tabs(page).nth(1)).toHaveAttribute('aria-pressed', 'true');
  await objects(page, 3);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('forge.engine.levels') || k.startsWith('forge.engine.scene')))).toEqual([]);

  // ▶ Jouer tout le jeu : l'introduction, puis le parc gagné ouvre la cave, avec le score.
  await page.getByTestId('editor-play').click();
  await ready(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`▶ ${name}`);
  await expect(page.getByText('niveau 1 sur 3')).toBeVisible();
  await page.getByTestId('level-next').click();
  await hold(page, 'ArrowRight');
  await page.getByTestId('play-next').click();
  await expect(page.getByText('niveau 3 sur 3')).toBeVisible();
  await expect(counter(page, 1)).toHaveAttribute('data-value', '1');
  await expect(counter(page, 2)).toHaveAttribute('data-value', '3');

  // « Modifier la scène » ouvre le niveau où l'on jouait ; « Jouer ce niveau » y revient tout droit.
  await page.getByRole('link', { name: '✏️ Modifier la scène' }).click();
  await expect(levels(page)).toHaveAttribute('data-level', 'niveau-2', { timeout: 20_000 });
  await objects(page, 4);
  await page.getByTestId('editor-play-level').click();
  await ready(page);
  await expect(player(page)).toHaveAttribute('data-player-level', 'niveau-2');
  await expect(counter(page, 1)).toHaveAttribute('data-value', '0');
  // La pause (14n-3) ramène à la scène, au même niveau.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pause-quit')).toHaveText('← Retour à la scène');
  await page.getByTestId('pause-quit').click();
  await expect(levels(page)).toHaveAttribute('data-level', 'niveau-2', { timeout: 20_000 });
  await objects(page, 4);

  // Le jeu exporté a ses trois niveaux, dans l'ordre.
  const download = page.waitForEvent('download');
  await page.getByTestId('editor-export-game').click();
  const game = readGame(new Uint8Array(await readFile(await (await download).path())));
  expect(game.scenes.map((s) => [s.name, s.objects.length, s.play?.rules.length ?? 0])).toEqual([['Introduction', 1, 0], ['Le parc', 3, 2], ['La cave', 4, 2]]);
  expect(game).toMatchObject({ entry: game.scenes[0]!.id, flow: { order: 'win', carry: ['Score'] } });
  expect(errors).toEqual([]);
});

test('14n-1 : un jeu à plusieurs niveaux s’ouvre dans un projet ; un niveau pas prêt est nommé', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  const { id } = await createEngineProject(page);
  await openScene(page, id);
  const open = (kind: 'aventure' | 'musee') => page.getByTestId('editor-open-input').setInputFiles({ name: `${kind}.forgejeu`, mimeType: 'application/zip', buffer: Buffer.from(levelsGame(kind)) });
  // Le projet est vide : il devient ce jeu, avec sa façon d'avancer.
  await open('musee');
  await expect(tabs(page)).toHaveText(['1. Salle rouge', '2. Salle verte', '3. Salle bleue']);
  await expect(page.getByTestId('levels-order')).toHaveValue('free');
  await objects(page, 1);
  // Un deuxième jeu s'ajoute à la suite : rien n'est perdu.
  await open('aventure');
  await expect(tabs(page)).toHaveCount(6);
  await expect(tabs(page).nth(3)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('levels-order')).toHaveValue('free');
  await expect(page.locator('[data-testid="levels-carry"][data-counter="Score"]')).toHaveValue('keep');

  // Un niveau vide : le jeu entier attend, et dit lequel ; un autre niveau s'essaie quand même.
  await page.getByTestId('level-add').click();
  await expect(tabs(page)).toHaveCount(7);
  await page.getByTestId('editor-export-game').click();
  await expect(page.getByTestId('editor-note')).toContainText('un niveau n’est pas prêt. « Niveau 7 » : la scène est vide');
  await page.getByTestId('editor-play').click();
  await expect(page.getByTestId('player-blocked')).toContainText('« Niveau 7 », la scène est vide');
  await page.getByRole('link', { name: 'Ouvrir la scène' }).click();
  await expect(tabs(page).nth(4)).toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 });
  await tabs(page).nth(5).click();
  await objects(page, 3);
  await page.getByTestId('editor-play-level').click();
  await ready(page);
  await expect(page.getByTestId('player-left')).toContainText('Niveau 7');

  // Le Laboratoire n'a qu'une scène : il ouvre la première, et le dit.
  await page.goto('/#/moteur');
  await page.getByTestId('engine-scene').selectOption('editeur');
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(page.getByTestId('editor')).toBeVisible({ timeout: 20_000 });
  await expect(levels(page)).toHaveCount(0);
  await open('musee');
  await expect(page.getByTestId('editor-note')).toContainText('Il a 3 niveaux ; le Laboratoire n’ouvre que le premier');
  expect(errors).toEqual([]);
});

test('14n-1 : les modèles d’un niveau ne prennent plus de mémoire dans le suivant', async ({ page }) => {
  test.setTimeout(150_000);
  await withoutWebgpu(page);
  // Compte ce que la carte graphique garde vraiment : chaque tampon et chaque image créés, moins ceux rendus.
  await page.addInitScript(() => {
    const live = { buffers: 0, textures: 0 };
    (window as unknown as { gpu: typeof live }).gpu = live;
    const gl = WebGL2RenderingContext.prototype;
    const { createBuffer, deleteBuffer, createTexture, deleteTexture } = gl;
    gl.createBuffer = function () {
      live.buffers++;
      return createBuffer.call(this);
    };
    gl.deleteBuffer = function (b) {
      if (b) live.buffers--;
      return deleteBuffer.call(this, b);
    };
    gl.createTexture = function () {
      live.textures++;
      return createTexture.call(this);
    };
    gl.deleteTexture = function (t) {
      if (t) live.textures--;
      return deleteTexture.call(this, t);
    };
  });
  const errors = watch(page);
  const { id } = await createEngineProject(page);
  await openScene(page, id);
  // La maison dans un niveau, une chaise dans l'autre.
  await page.getByTestId('editor-sample').click();
  await objects(page, 1);
  await expect(page.getByTestId('editor-shelf')).toHaveAttribute('data-shelf-count', '1');
  await page.getByTestId('level-add').click();
  await objects(page, 0);
  // Un modèle gardé sur l'appareil se place dans tous les niveaux, sans le réimporter.
  await expect(page.getByTestId('editor-model')).toContainText('maison.glb');
  await page.getByTestId('editor-model-input').setInputFiles({ name: 'chaise.glb', mimeType: 'model/gltf-binary', buffer: await readFile('engine/crates/engine-assets/tests/data/architecte-chaise.glb') });
  await objects(page, 1);
  await expect(page.getByTestId('editor-shelf')).toHaveAttribute('data-shelf-count', '2');
  await page.getByTestId('level-add').click();
  await page.getByTestId('editor-model').selectOption({ label: 'maison.glb' });
  await page.getByTestId('editor-add-model').click();
  await objects(page, 1);
  await expect(page.getByTestId('editor-missing')).toHaveCount(0);
  // Rien à retirer : chaque modèle sert dans un niveau, même fermé.
  page.on('dialog', (d) => void d.accept());
  await page.getByTestId('editor-shelf-tidy').click();
  await expect(page.getByTestId('editor-note')).toContainText('servent encore');
  await page.getByTestId('levels-order').selectOption('free');

  await page.getByTestId('editor-play').click();
  await ready(page);
  const go = async (level: string) => {
    await page.getByTestId('level-open').click();
    await page.locator(`[data-testid="level-choice"][data-level="${level}"]`).click();
    await expect(player(page)).toHaveAttribute('data-player-level', level);
    await ready(page);
    await expect(player(page)).toHaveAttribute('data-player-models', '1');
    await page.waitForTimeout(300);
    return page.evaluate(() => ({ ...(window as unknown as { gpu: { buffers: number; textures: number } }).gpu }));
  };
  const first = { house: await go('main'), chair: await go('niveau-2') };
  let last = first;
  for (let i = 0; i < 6; i++) last = { house: await go('main'), chair: await go('niveau-2') };
  expect(Math.min(first.house.buffers, first.house.textures)).toBeGreaterThan(0);
  expect(last).toEqual(first);
  expect(errors).toEqual([]);
});

test('14n-1 : sur un téléphone, la barre des niveaux tient dans l’écran et se règle au doigt', async ({ browser }) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({ ...devices['Pixel 7'], baseURL: 'http://localhost:4173/' });
  const page = await context.newPage();
  await withoutWebgpu(page);
  const errors = watch(page);
  const { id } = await createEngineProject(page);
  await openScene(page, id);
  await page.getByTestId('editor-add-cube').tap();
  await page.getByTestId('level-copy').tap();
  await rename(page, 'Un niveau au nom vraiment très long, pour voir s’il déborde');
  await page.getByTestId('level-add').tap();
  await expect(tabs(page)).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(412);
  // … et rien ne sort de son cadre.
  expect(await levels(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  // Des gestes très rapides : aucun n'est perdu.
  await levels(page).evaluate((el) => {
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('[data-testid="level-tab"]')];
    buttons[2]!.click();
    el.querySelector<HTMLButtonElement>('[data-testid="level-add"]')!.click();
    buttons[0]!.click();
  });
  await expect(tabs(page)).toHaveCount(4);
  await expect(tabs(page).nth(0)).toHaveAttribute('aria-pressed', 'true');
  await objects(page, 1);
  expect(errors).toEqual([]);
  await context.close();
});
