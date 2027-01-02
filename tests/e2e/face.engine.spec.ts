import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readGame } from '../../packages/engine/src/game.ts';
import { FACE_COUNTS, FACE_GAME, FACE_PRINT, faceGame, laughter, MALIK } from '../android/face-game.ts';
import { MANNEQUIN } from '../android/human-game.ts';
import { withoutWebgpu } from './android.ts';

// Le visage (14q-2) : la rencontre de référence finit dans le navigateur comme dans le moteur natif, chacun
// parle dans sa bulle ; dans Forge, une émotion et une phrase se voient, se choisissent et partent dans un jeu.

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
/** Attend que l'image ne change plus pendant tout ce temps, et la rend. */
async function still(canvas: Locator, ms = 0): Promise<Buffer> {
  // Au repos, l'image a toute sa finesse : avant, elle peut encore s'affiner (ADR-177).
  await expect(canvas).toHaveAttribute('data-resting', 'true', { timeout: 30_000 });
  let last = await photo(canvas);
  let since = Date.now();
  await expect.poll(async () => {
    const before = last;
    last = await photo(canvas);
    if (!before.equals(last)) since = Date.now();
    return before.equals(last) && Date.now() - since >= ms;
  }, { timeout: 40_000 }).toBe(true);
  return last;
}
/** Un objet dans une liste de cibles : son nom entre guillemets (espaces insécables). */
const named = (name: string) => ({ label: `«\u00a0${name}\u00a0»` });

async function engine(page: Page, scene: string) {
  await withoutWebgpu(page);
  await page.goto('/#/moteur');
  await page.getByLabel(/Forcer WebGL2/).check();
  await page.getByTestId('engine-scene').selectOption(scene);
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
}

test('14q-2 : la rencontre finit comme dans le moteur natif, au bit près ; chacun parle dans sa bulle', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto(BOREAL);
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: 'rencontre.forgejeu', mimeType: 'application/zip', buffer: Buffer.from(faceGame()) });
  await page.getByRole('button', { name: `Jouer à « ${FACE_GAME} »` }).click();
  const bubble = page.getByTestId('play-message');
  await expect(bubble).toHaveAttribute('data-speaker', 'Malik', { timeout: 20_000 });
  await expect(bubble).toHaveText('Bonjour Léa ! Comment vas-tu ?');
  // La bulle est au-dessus de sa tête, dans l'image.
  const [at, view] = [(await bubble.boundingBox())!, (await page.getByTestId('player').locator('canvas').first().boundingBox())!];
  expect(at.x).toBeGreaterThanOrEqual(view.x);
  expect(at.x + at.width).toBeLessThanOrEqual(view.x + view.width);
  expect(at.y).toBeGreaterThan(view.y);
  await expect(bubble).toHaveAttribute('data-speaker', 'La gardienne', { timeout: 60_000 });
  await expect(bubble).toHaveText('Ah ah ah !');
  const end = page.getByTestId('play-end');
  await expect(end).toBeVisible({ timeout: 80_000 });
  await expect(end).toHaveAttribute('data-fingerprint', FACE_PRINT);
  for (const [i, count] of FACE_COUNTS.entries()) await expect(page.getByTestId('play-counter').nth(i)).toHaveAttribute('data-value', String(count));
  expect(errors).toEqual([]);
});

test('14q-2 : au Laboratoire, la caméra s’approche ; Malik sourit, parle, puis revient au repos', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watch(page);
  await engine(page, 'ressources');
  const canvas = page.getByLabel('Scène 3D du moteur');
  await page.getByTestId('engine-human-malik').click();
  await expect(page.getByTestId('engine-assets').locator('li').first()).toContainText('visage expressif', { timeout: 20_000 });
  const far = await still(canvas);
  await page.getByTestId('engine-mood-joy').click();
  await expect.poll(async () => (await photo(canvas)).equals(far)).toBe(false);
  // Le sourire passé (il le garde deux secondes et demie), son visage est au repos.
  const rest = await still(canvas, 4000);
  expect(rest.equals(far)).toBe(false);
  await page.getByTestId('engine-face-text').fill('Oh ! Bonjour !');
  await page.getByTestId('engine-talk').click();
  await expect.poll(async () => (await photo(canvas)).equals(rest)).toBe(false);
  await expect.poll(async () => (await photo(canvas)).equals(rest), { timeout: 40_000 }).toBe(true);
  // « Voir bouger » le montre de nouveau en entier.
  await page.getByTestId('engine-move').click();
  await expect.poll(async () => (await photo(canvas)).equals(far), { timeout: 60_000 }).toBe(true);
  // Rien à dire : rien à lancer.
  await page.getByTestId('engine-face-text').fill('  ');
  await expect(page.getByTestId('engine-talk')).toBeDisabled();
  expect(errors).toEqual([]);
});

test('14q-2 : une expression de départ, une émotion et une voix se choisissent, et partent dans le jeu', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = watch(page);
  await engine(page, 'editeur');
  await page.getByTestId('editor-human-malik').click();
  await expect(page.getByTestId('editor-name')).toHaveValue('Malik', { timeout: 20_000 });
  await expect(page.getByTestId('editor-size-y')).toHaveValue(/^17\d(,\d)?$/);
  // Un nouveau personnage a le visage vivant ; il est calme.
  await expect(page.getByTestId('editor-alive')).toBeChecked();
  await expect(page.getByTestId('editor-mood')).toHaveValue('');
  await page.getByTestId('editor-mood').selectOption('angry');
  await page.getByTestId('editor-undo').click();
  await expect(page.getByTestId('editor-mood')).toHaveValue('');
  await page.getByTestId('editor-mood').selectOption('angry');

  // Un personnage dont le fichier n'a pas d'expressions : dit, sans réglage qui ne ferait rien.
  await page.getByTestId('editor-model-input').setInputFiles({ name: 'danseur.glb', mimeType: 'model/gltf-binary', buffer: readFileSync(MANNEQUIN) });
  await expect(page.getByTestId('editor-name')).toHaveValue('danseur', { timeout: 20_000 });
  await expect(page.getByTestId('editor-no-face')).toContainText('son visage reste immobile');
  await expect(page.getByTestId('editor-mood')).toHaveCount(0);

  await page.getByTestId('rules-hero').selectOption({ label: 'danseur' });
  await page.getByTestId('rules-sound-input').setInputFiles({ name: 'rire.wav', mimeType: 'audio/wav', buffer: Buffer.from(laughter()) });
  await expect(page.getByTestId('rules-sound')).toHaveCount(1);
  await page.getByTestId('rules-add').click();
  const rule = page.getByTestId('rule').first();
  await rule.getByTestId('rule-when').selectOption('start');
  const feel = rule.getByTestId('rule-action').first();
  await feel.getByTestId('action-kind').selectOption('feel');
  await feel.getByTestId('action-target').selectOption(named('danseur'));
  await expect(feel.getByTestId('action-no-face')).toBeVisible();
  await feel.getByTestId('action-target').selectOption(named('Malik'));
  await expect(feel.getByTestId('action-no-face')).toHaveCount(0);
  await feel.getByTestId('action-mood').selectOption('joy');
  await rule.getByTestId('rule-add-action').click();
  const say = rule.getByTestId('rule-action').nth(1);
  await say.getByTestId('action-kind').selectOption('say');
  await say.getByTestId('action-text').fill('Ah ah ah !');
  await say.getByTestId('action-text').press('Tab');
  await expect(say.getByTestId('action-voice')).toHaveCount(0);
  await say.getByTestId('action-who').selectOption(named('Malik'));
  await say.getByTestId('action-voice').selectOption({ label: 'rire' });
  await expect(rule.getByTestId('rule-sentence')).toContainText('« Malik » exprime la joie pendant 2 s');
  await expect(rule.getByTestId('rule-sentence')).toContainText('« Malik » dit « Ah ah ah ! »');
  await expect(page.getByTestId('rules')).toHaveAttribute('data-problems', '0');

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('editor-export-game').click()]);
  const game = readGame(new Uint8Array(await readFile(await download.path())));
  const [malik, dancer] = game.scenes[0]!.objects;
  expect(malik).toMatchObject({ name: 'Malik', motion: 'auto', mood: 'angry', alive: true });
  expect(dancer!.alive).toBeUndefined();
  const voice = game.assets.find((a) => a.kind === 'sound')!.key;
  expect(game.scenes[0]!.play!.rules[0]!.actions).toMatchObject([
    { kind: 'feel', target: { kind: 'object', id: malik!.id }, mood: 'joy', ms: 2000 },
    { kind: 'say', text: 'Ah ah ah !', who: { kind: 'object', id: malik!.id }, voice },
  ]);
  expect(game.assets.some((a) => Buffer.from(a.files[0]!.bytes).equals(readFileSync(MALIK)))).toBe(true);

  await page.getByTestId('editor-play').click();
  await playing(page);
  await expect(page.getByTestId('play-message')).toHaveAttribute('data-speaker', 'Malik');
  expect(errors).toEqual([]);
});

test('14q-2 : un jeu déjà fait garde ses visages tels quels ; un seul choix les réveille', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = watch(page);
  const key = 'forge.engine.scene.v1';
  const saved = async () => JSON.parse((await page.evaluate((k) => localStorage.getItem(k), key)) ?? '{}');
  await engine(page, 'editeur');
  await page.getByTestId('editor-human-lea').click();
  await expect(page.getByTestId('editor-name')).toHaveValue('Léa', { timeout: 20_000 });
  await expect.poll(async () => (await saved()).version).toBe(12);
  // La même scène, comme la version d'avant l'a rangée.
  const { objects, ...rest } = await saved();
  const before = JSON.stringify({ ...rest, version: 11, objects: objects.map(({ alive: _, ...o }: { alive?: boolean }) => o) });
  await page.goto('about:blank');
  await page.addInitScript(([k, v]) => sessionStorage.getItem('fait') ?? (localStorage.setItem(k!, v!), sessionStorage.setItem('fait', '1')), [key, before]);
  await engine(page, 'editeur');
  await page.getByTestId('editor-objects').getByText('Léa').click();
  const alive = page.getByTestId('editor-alive');
  await expect(alive).not.toBeChecked({ timeout: 20_000 });
  // Une autre modification ne la réveille pas à l'insu de la personne.
  await page.getByTestId('editor-name').fill('Lola');
  await page.getByTestId('editor-name').press('Tab');
  await expect.poll(async () => (await saved()).objects[0].name).toBe('Lola');
  expect(await saved()).toMatchObject({ version: 11 });
  expect((await saved()).objects[0].alive).toBeUndefined();
  await alive.check();
  await expect.poll(async () => (await saved()).objects[0].alive).toBe(true);
  expect((await saved()).version).toBe(12);
  expect(errors).toEqual([]);
});
