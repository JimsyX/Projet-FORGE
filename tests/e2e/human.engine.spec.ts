import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readGame } from '../../packages/engine/src/game.ts';
import { HUMAN_COUNTS, HUMAN_GAME, HUMAN_PRINT, humanGame, LEA, MANNEQUIN } from '../android/human-game.ts';
import { withoutWebgpu } from './android.ts';

// Les vrais corps (14q) : la balade de référence finit dans le navigateur comme dans le moteur natif ; dans
// Forge, un personnage à squelette s'importe, se voit bouger, choisit ses mouvements et part dans un jeu.

const BOREAL = 'http://localhost:4175/';
// Même raison que pour la physique (physics.engine.spec.ts) : la CI dessine sans carte graphique.
test.use({ viewport: { width: 960, height: 540 } });

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}
const playing = (page: Page) => expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
/** Le milieu de l'image : ses coins arrondis laissent voir la page, qui défile. */
async function photo(canvas: Locator): Promise<Buffer> {
  // Toujours au milieu de l'écran : la barre du haut, collée et un peu transparente, passerait sinon dessus (ADR-187).
  await canvas.evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const box = (await canvas.boundingBox())!;
  return canvas.page().screenshot({ clip: { x: Math.ceil(box.x) + 20, y: Math.ceil(box.y) + 20, width: Math.floor(box.width) - 42, height: Math.floor(box.height) - 42 } });
}
/** Attend que l'image ne change plus, et la rend. */
async function still(canvas: Locator): Promise<Buffer> {
  // Au repos, l'image a toute sa finesse : avant, elle peut encore s'affiner (ADR-177).
  await expect(canvas).toHaveAttribute('data-resting', 'true', { timeout: 30_000 });
  let last = await photo(canvas);
  await expect.poll(async () => { const before = last; last = await photo(canvas); return before.equals(last); }).toBe(true);
  return last;
}
const glb = (name: string, buffer: Buffer) => ({ name, mimeType: 'model/gltf-binary', buffer });

async function engine(page: Page, scene: string) {
  await withoutWebgpu(page);
  await page.goto('/#/moteur');
  await page.getByLabel(/Forcer WebGL2/).check();
  await page.getByTestId('engine-scene').selectOption(scene);
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
}

test('14q-1 : la balade des vrais corps finit comme dans le moteur natif, au bit près', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto(BOREAL);
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: 'balade.forgejeu', mimeType: 'application/zip', buffer: Buffer.from(humanGame()) });
  await page.getByRole('button', { name: `Jouer à « ${HUMAN_GAME} »` }).click();
  await playing(page);
  const end = page.getByTestId('play-end');
  await expect(end).toBeVisible({ timeout: 80_000 });
  await expect(end).toHaveAttribute('data-fingerprint', HUMAN_PRINT);
  for (const [i, count] of HUMAN_COUNTS.entries()) await expect(page.getByTestId('play-counter').nth(i)).toHaveAttribute('data-value', String(count));
  expect(errors).toEqual([]);
});

test('14q-1 : au Laboratoire, Léa marche, court, salue et revient au repos ; un fichier montre ses propres mouvements', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watch(page);
  await engine(page, 'ressources');
  const canvas = page.getByLabel('Scène 3D du moteur');
  await page.getByTestId('engine-human-lea').click();
  const list = page.getByTestId('engine-assets').locator('li');
  await expect(list.first()).toContainText('squelette de 68 os, corps humain · aucun mouvement dans le fichier', { timeout: 20_000 });
  await expect(page.getByTestId('engine-move-clip')).toHaveCount(0);
  const rest = await still(canvas);
  await page.getByTestId('engine-move').click();
  await expect.poll(async () => (await photo(canvas)).equals(rest)).toBe(false);
  await expect.poll(async () => (await photo(canvas)).equals(rest), { timeout: 60_000 }).toBe(true);

  // Un personnage de Blender : ses mouvements se choisissent un par un.
  await page.getByTestId('engine-import').setInputFiles(glb('danseur.glb', readFileSync(MANNEQUIN)));
  await expect(list.nth(1)).toContainText('corps humain · 3 mouvements', { timeout: 20_000 });
  const clips = page.getByTestId('engine-move-clip');
  await expect(clips.locator('option')).toHaveText(['Marcher, courir, saluer', 'Idle', 'Walk', 'Danse']);
  await clips.selectOption('Danse');
  const standing = await still(canvas);
  await page.getByTestId('engine-move').click();
  await expect.poll(async () => (await photo(canvas)).equals(standing)).toBe(false);
  await expect.poll(async () => (await photo(canvas)).equals(standing), { timeout: 40_000 }).toBe(true);
  expect(errors).toEqual([]);
});

test('14q-1 : Léa se place à sa vraie taille, marche en héroïne, et part dans un jeu ; ses mouvements se choisissent', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = watch(page);
  await engine(page, 'editeur');
  await page.getByTestId('editor-human-lea').click();
  await expect(page.getByTestId('editor-name')).toHaveValue('Léa', { timeout: 20_000 });
  await expect(page.getByTestId('editor-note')).toContainText('a un squelette et marchera en avançant');
  await expect(page.getByTestId('editor-size-y')).toHaveValue('159,9');
  const motion = page.getByTestId('editor-motion');
  await expect(motion).toHaveValue('auto');
  await expect(motion.locator('option')).toHaveCount(3);
  await expect(page.getByTestId('editor-motion-hint')).toContainText('Forge s’en charge');
  // Un choix est une étape : il s'annule.
  await motion.selectOption('');
  await expect(page.getByTestId('editor-motion-hint')).toContainText('sans bouger');
  await page.getByTestId('editor-undo').click();
  await expect(motion).toHaveValue('auto');

  await page.getByTestId('editor-model-input').setInputFiles(glb('danseur.glb', readFileSync(MANNEQUIN)));
  await expect(page.getByTestId('editor-name')).toHaveValue('danseur', { timeout: 20_000 });
  await motion.selectOption({ label: 'Danse (1,5 s)' });
  await expect(page.getByTestId('editor-motion-hint')).toContainText('« Danse » se répète');

  await page.getByTestId('rules-hero').selectOption({ label: 'Léa' });
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('editor-export-game').click()]);
  const bytes = new Uint8Array(await readFile(await download.path()));
  const game = readGame(bytes);
  expect(game.scenes[0]!.objects.map((o) => [o.name, o.motion])).toEqual([['Léa', 'auto'], ['danseur', 'clip:Danse']]);
  // Le jeu contient le personnage tel quel, et rien d'autre que ce qui sert.
  expect(game.assets).toHaveLength(2);
  expect(game.assets.some((a) => Buffer.from(a.files[0]!.bytes).equals(readFileSync(LEA)))).toBe(true);

  // Rouverte, la scène retrouve ses choix.
  await page.reload();
  await engine(page, 'editeur');
  await page.getByTestId('editor-objects').getByText('danseur').click();
  await expect(motion).toHaveValue('clip:Danse', { timeout: 20_000 });

  await page.getByTestId('editor-play').click();
  await playing(page);
  const canvas = page.getByTestId('player').locator('canvas').first();
  const before = await photo(canvas);
  await page.keyboard.down('ArrowRight');
  await expect.poll(async () => (await photo(canvas)).equals(before)).toBe(false);
  await page.keyboard.up('ArrowRight');
  expect(errors).toEqual([]);
});

test('14q-1 : un squelette que Forge ne comprend pas : une statue, et la raison en clair', async ({ page }) => {
  const errors = watch(page);
  await engine(page, 'editeur');
  // Les os de la peau, dits dans une sorte de nombre interdite ici.
  const file = readFileSync(MANNEQUIN);
  file.write('"componentType":5120', file.indexOf('"componentType":5121'));
  await page.getByTestId('editor-model-input').setInputFiles(glb('statue.glb', file));
  await expect(page.getByTestId('editor-name')).toHaveValue('statue', { timeout: 20_000 });
  await expect(page.getByTestId('editor-motion')).toHaveCount(0);
  await expect(page.getByTestId('editor-motion-stiff')).toContainText('Forge ne sait pas le faire bouger');
  expect(errors).toEqual([]);
});
