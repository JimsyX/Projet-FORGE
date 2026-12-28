import { readFile } from 'node:fs/promises';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { readGame } from '../../packages/engine/src/game.ts';
import { SOUND_FILES, wav } from '../android/sound-game.ts';
import { withoutWebgpu } from './android.ts';
import { heardOf, listen } from './audio.ts';

// La physique et les sons dans l'éditeur de Forge (14j), sans une ligne de code : un sol fixe, une
// balle mobile qui rebondit, un héros qui saute quand on appuie sur le bouton (avec un « bip » qui
// part de lui), et une musique de fond. Le jeu se joue dans ▶ Jouer, et s'exporte avec ses sons.

const STORAGE_KEY = 'forge.engine.scene.v1';

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(`${page.url()} ${m.text()}`));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

async function type(field: Locator, text: string) {
  await field.fill(text);
  await field.press('Enter');
}

const rule = (page: Page, n: number) => page.getByTestId('rule').nth(n);

/** Ajoute une forme et la règle : nom, taille et position en centimètres. */
async function add(page: Page, shape: 'cube' | 'sphere', name: string, size: [number, number, number], position: [number, number, number]) {
  await page.getByTestId(`editor-add-${shape}`).click();
  await type(page.getByTestId('editor-name'), name);
  for (const [i, axis] of (['x', 'y', 'z'] as const).entries()) {
    await type(page.getByTestId(`editor-size-${axis}`), String(size[i]));
    await type(page.getByTestId(`editor-pos-${axis}`), String(position[i]));
  }
}

test('14j : dans Forge, sans code, une balle qui rebondit, un saut qui fait « bip », une musique ; joué et exporté', async ({ page }) => {
  test.setTimeout(180_000);
  await withoutWebgpu(page);
  await listen(page);
  const errors = watch(page);
  await page.goto('/#/moteur');
  await page.getByLabel(/Forcer WebGL2/).check();
  await page.getByTestId('engine-scene').selectOption('editeur');
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(page.locator('canvas.engine-canvas')).toHaveAttribute('data-engine-scene', 'editeur', { timeout: 20_000 });

  // Le sol (fixe), la balle (mobile, 70 % de rebond), le héros.
  await add(page, 'cube', 'Sol', [1000, 20, 1000], [0, 0, 0]);
  await expect(page.getByTestId('editor-body')).toHaveValue('fixed');
  await add(page, 'sphere', 'Balle', [50, 50, 50], [150, 300, 0]);
  await page.getByTestId('editor-body').selectOption('mobile');
  await type(page.getByTestId('editor-bounce'), '70');
  await expect(page.getByTestId('editor-bounce')).toHaveValue('70');
  await add(page, 'cube', 'Héros', [50, 50, 50], [-150, 20, 0]);

  // Le héros, la gravité de la Terre.
  await page.getByTestId('rules-hero').selectOption({ label: 'Héros' });
  await page.getByTestId('rules-gravity').selectOption({ label: 'Terre' });

  // Deux sons importés : ils sont vérifiés par le moteur, gardés sur l'appareil, et s'écoutent.
  await page.getByTestId('rules-sound-input').setInputFiles([
    { name: 'bip.wav', mimeType: 'audio/wav', buffer: Buffer.from(wav(SOUND_FILES.bip.freq, SOUND_FILES.bip.ms)) },
    { name: 'air.wav', mimeType: 'audio/wav', buffer: Buffer.from(wav(SOUND_FILES.air.freq, SOUND_FILES.air.ms)) },
  ]);
  await expect(page.getByTestId('rules-sound')).toHaveText(['🔊 air▶ Écouter', '🔊 bip▶ Écouter']);
  await expect(page.getByTestId('editor-note')).toHaveText('✔ 2 sons ajoutés : choisis « jouer un son » ou « musique de fond » dans une règle.');
  // Un fichier qui n'est pas un son est refusé, en le disant.
  await page.getByTestId('rules-sound-input').setInputFiles({ name: 'faux.wav', mimeType: 'audio/wav', buffer: Buffer.from('pas un son') });
  await expect(page.getByTestId('editor-note')).toContainText('« faux.wav »');
  await expect(page.getByTestId('rules-sound')).toHaveCount(2);
  await page.getByRole('button', { name: 'Écouter « bip »' }).click();
  await expect.poll(async () => (await heardOf(page)).starts.length).toBe(1);
  expect((await heardOf(page)).starts[0]).toMatchObject({ loop: false, frames: Math.round((22_050 * SOUND_FILES.bip.ms) / 1000) });

  // Règle 1 : « Quand la partie commence → lancer la musique « air » ».
  await page.getByTestId('rules-add').click();
  await rule(page, 0).getByTestId('action-kind').selectOption('music');
  await expect(rule(page, 0).getByTestId('action-music')).toHaveValue(/.+/);
  await rule(page, 0).getByTestId('action-music').selectOption({ label: 'air' });
  // Règle 2 : « Quand on appuie sur le bouton A → faire sauter le héros de 1 m, jouer le son « bip » depuis le héros ».
  await page.getByTestId('rules-add').click();
  await rule(page, 1).getByTestId('rule-when').selectOption('button');
  await rule(page, 1).getByTestId('action-kind').selectOption('jump');
  await expect(rule(page, 1).getByTestId('action-target')).toHaveValue('hero');
  await expect(rule(page, 1).getByTestId('action-height')).toHaveValue('1');
  await rule(page, 1).getByTestId('rule-add-action').click();
  const second = rule(page, 1).getByTestId('rule-action').nth(1);
  await second.getByTestId('action-kind').selectOption('sound');
  await second.getByTestId('action-sound').selectOption({ label: 'bip' });
  await second.getByTestId('action-sound-from').selectOption('hero');
  // Règle 3 : « Quand au bout de 3 s → finir la partie : gagné ».
  await page.getByTestId('rules-add').click();
  await rule(page, 2).getByTestId('rule-when').selectOption('after');
  await type(rule(page, 2).getByTestId('rule-when-ms'), '3');
  await rule(page, 2).getByTestId('action-kind').selectOption('end');

  await expect(page.getByTestId('rule-sentence')).toHaveText([
    '1. Quand la partie commence → lancer la musique « air »',
    '2. Quand on appuie sur le bouton A → faire sauter le héros de 1 m, jouer le son « bip » depuis le héros',
    '3. Quand au bout de 3 s → finir la partie : gagné (« Gagné ! »)',
  ]);
  await expect(page.getByTestId('rules')).toHaveAttribute('data-problems', '0');

  // Gardé sur l'appareil : les corps, le rebond et la gravité (et la scène v13 d'un jeu neuf, 14q-4).
  const scene = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY))!);
  expect(scene.version).toBe(13);
  expect(scene.play).toMatchObject({ lively: true, gait: 'smooth' });
  expect(scene.play.physics).toEqual({ gravity: 9810 });
  expect(scene.objects.find((o: { name: string }) => o.name === 'Balle')).toMatchObject({ body: 'mobile', bounce: 70 });
  expect(scene.objects.find((o: { name: string }) => o.name === 'Sol').body).toBeUndefined();

  // Le jeu exporté porte ses deux sons.
  const download = page.waitForEvent('download');
  await page.getByTestId('editor-export-game').click();
  const exported = await download;
  const game = readGame(new Uint8Array(await readFile(await exported.path())));
  expect(game.assets.filter((a) => a.kind === 'sound').map((a) => a.files[0]!.name).sort()).toEqual(['air.wav', 'bip.wav']);
  expect(game.scenes[0]!.play).toEqual(scene.play);

  // ▶ Jouer dans Forge : la musique part ; le bouton A fait sauter le héros, avec son « bip ».
  await page.getByTestId('editor-play').click();
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  await expect.poll(async () => (await heardOf(page)).starts.filter((s) => s.loop).length, { timeout: 5_000 }).toBe(1);
  await expect(page.getByTestId('play-action')).toBeVisible();
  await page.keyboard.press('Space');
  await expect.poll(async () => (await heardOf(page)).starts.filter((s) => !s.loop).length, { timeout: 5_000 }).toBe(2);
  const end = page.getByTestId('play-end');
  await expect(end).toBeVisible({ timeout: 10_000 });
  // Une partie avec de la physique finit avec son empreinte.
  await expect(end).toHaveAttribute('data-fingerprint', /^[0-9a-f]{16}$/);
  expect(errors).toEqual([]);
});
