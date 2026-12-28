import { readFile } from 'node:fs/promises';
import { test, expect, devices, type Locator, type Page } from '@playwright/test';
import { readGame } from '../../packages/engine/src/game.ts';
import { COINS_OBJECTS, COINS_PLAY } from '../android/coins-game.ts';
import { withoutWebgpu } from './android.ts';

// L'éditeur de règles de Forge (14i). Le critère de sortie : le jeu des trois pièces, fait dans
// Forge sans une ligne de code (des listes et des champs, comme un débutant), se gagne dans ▶ Jouer
// avec le même score et la même fin que dans Boreal (et que dans l'APK, voir tests/android).
// La scène construite ici est exactement celle de référence (tests/android/coins-game.ts), au
// numéro des objets près.

const STORAGE_KEY = 'forge.engine.scene.v1';
const BOREAL = 'http://localhost:4175/';
const WIN = 'partie : Score=3 · fin : gagné (Gagné !)';

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(`${page.url()} ${m.text()}`));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

async function openEditor(page: Page) {
  await page.goto('/#/moteur');
  await page.getByLabel(/Forcer WebGL2/).check();
  await page.getByTestId('engine-scene').selectOption('editeur');
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(page.locator('canvas.engine-canvas')).toHaveAttribute('data-engine-scene', 'editeur', { timeout: 20_000 });
  await expect(page.getByTestId('editor')).toBeVisible();
}

const editor = (page: Page) => page.getByTestId('editor');
const rules = (page: Page) => page.getByTestId('rules');
const rule = (page: Page, n: number) => page.getByTestId('rule').nth(n);
const saved = async (page: Page) => JSON.parse((await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY))!);

/** Écrit dans un champ puis valide (Entrée), comme au clavier. */
async function type(field: Locator, text: string) {
  await field.fill(text);
  await field.press('Enter');
}

/** Millimètres → centimètres écrits à la française (« 125,8 »). */
const cm = (mm: number) => String(mm / 10).replace('.', ',');

/** Remplit les propriétés de l'objet choisi d'après l'objet de référence. */
async function describeObject(page: Page, ref: (typeof COINS_OBJECTS)[number]) {
  await type(page.getByTestId('editor-name'), ref.name);
  if (ref.group) await type(page.getByTestId('editor-group'), ref.group);
  for (const [i, axis] of (['x', 'y', 'z'] as const).entries()) {
    await type(page.getByTestId(`editor-size-${axis}`), cm(ref.size[i]!));
    await type(page.getByTestId(`editor-pos-${axis}`), cm(ref.position[i]!));
  }
  await page.getByTestId('editor-color').fill(ref.color);
}

test('14i · critère de sortie : le jeu des trois pièces, fait dans Forge sans code, se gagne dans Forge et dans Boreal', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await openEditor(page);

  // Sans objet, pas de règle possible ; le panneau le dit.
  await expect(page.getByTestId('rules-add')).toBeDisabled();

  // La scène : le héros (un cube) et trois pièces (des sphères du groupe « Pièce »).
  const [hero, ...coins] = COINS_OBJECTS;
  await page.getByTestId('editor-add-cube').click();
  await describeObject(page, hero!);
  for (const [i, coin] of coins.entries()) {
    await page.getByTestId('editor-add-sphere').click();
    await expect(editor(page)).toHaveAttribute('data-editor-objects', String(i + 2));
    await describeObject(page, coin);
  }
  // Le groupe déjà utilisé est proposé à la saisie.
  await expect(page.locator('#editor-groups option')).toHaveCount(1);

  // Le héros, que le joueur dirige ; un compteur « Score » affiché.
  await page.getByTestId('rules-hero').selectOption({ label: 'Héros' });
  await expect(page.getByTestId('rules-hero-speed')).toHaveValue('2');
  await page.getByTestId('rules-add-counter').click();
  await expect(page.getByTestId('rules-counter-name')).toHaveValue('Score');

  // Règle 1 : « Quand la partie commence → afficher « Ramasse les 3 pièces ! » (3 s) ».
  await page.getByTestId('rules-add').click();
  await type(rule(page, 0).getByTestId('action-text'), 'Ramasse les 3 pièces !');
  await type(rule(page, 0).getByTestId('action-ms'), '3');

  // Règle 2 : « Quand le héros touche une pièce → cacher celle-ci, ajouter 1 à Score ».
  await page.getByTestId('rules-add').click();
  await rule(page, 1).getByTestId('rule-when').selectOption('touch');
  await expect(rule(page, 1).getByTestId('rule-when-a')).toHaveValue('hero');
  await expect(rule(page, 1).getByTestId('rule-when-b')).toHaveValue('g:Pièce');
  await rule(page, 1).getByTestId('action-kind').selectOption('hide');
  await expect(rule(page, 1).getByTestId('action-target')).toHaveValue('it');
  await rule(page, 1).getByTestId('rule-add-action').click();
  await rule(page, 1).getByTestId('rule-action').nth(1).getByTestId('action-kind').selectOption('count');

  // Règle 3 : « Quand Score atteint au moins 3 → finir la partie : gagné ».
  await page.getByTestId('rules-add').click();
  await rule(page, 2).getByTestId('rule-when').selectOption('counter');
  await expect(rule(page, 2).getByTestId('rule-when-value')).toHaveValue('3');
  await rule(page, 2).getByTestId('action-kind').selectOption('end');

  // Règle 4 : « Quand on touche le héros → afficher « Hop ! » (1,5 s) ».
  await page.getByTestId('rules-add').click();
  await rule(page, 3).getByTestId('rule-when').selectOption('tap');
  await expect(rule(page, 3).getByTestId('rule-when-target')).toHaveValue('hero');
  await type(rule(page, 3).getByTestId('action-text'), 'Hop !');
  await type(rule(page, 3).getByTestId('action-ms'), '1,5');

  // Chaque règle se lit comme une phrase ; aucune n'est à reprendre.
  await expect(page.getByTestId('rule-sentence')).toHaveText([
    '1. Quand la partie commence → afficher « Ramasse les 3 pièces ! » (3 s)',
    '2. Quand le héros touche un objet du groupe « Pièce » → cacher celui-ci, ajouter 1 à Score',
    '3. Quand Score atteint au moins 3 → finir la partie : gagné (« Gagné ! »)',
    '4. Quand on touche le héros → afficher « Hop ! » (1,5 s)',
  ]);
  await expect(rules(page)).toHaveAttribute('data-problems', '0');

  // Ce qui est gardé sur l'appareil est exactement le jeu de référence (au numéro des objets près).
  const scene = await saved(page);
  // Dans un jeu neuf, les personnages bougent (14p-4) et marchent juste (14q-4) : c'est la scène v13.
  expect(scene.version).toBe(13);
  const ids = new Map(scene.objects.map((o: { id: number; name: string }) => [o.name, o.id]));
  expect(scene.objects).toEqual(COINS_OBJECTS.map((o) => ({ ...o, id: ids.get(o.name) })));
  expect(scene.play).toEqual({ ...COINS_PLAY, lively: true, gait: 'smooth', hero: { ...COINS_PLAY.hero!, object: ids.get('Héros') } });

  // Le jeu exporté porte ses règles.
  const download = page.waitForEvent('download');
  await page.getByTestId('editor-export-game').click();
  const exported = await download;
  const file = { name: exported.suggestedFilename(), bytes: await readFile(await exported.path()) };
  expect(readGame(new Uint8Array(file.bytes)).scenes[0]!.play).toEqual(scene.play);

  // ▶ Jouer dans Forge : au clavier, « droite » enfoncée, le héros ramasse les trois pièces.
  await page.getByTestId('editor-play').click();
  const player = page.getByTestId('player');
  await expect(player).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  await expect(page.getByTestId('player-help')).toContainText('Flèches ou ZQSD (ou la croix à l’écran) pour te déplacer ; touche un objet pour agir sur lui.');
  await expect(page.getByText('jeu · 4 règle(s)')).toBeVisible();
  await expect(page.getByTestId('play-message')).toHaveText('Ramasse les 3 pièces !');
  await page.keyboard.down('ArrowRight');
  await expect(page.getByTestId('play-end')).toBeVisible({ timeout: 10_000 });
  await page.keyboard.up('ArrowRight');
  await expect(page.getByTestId('play-end-text')).toHaveText('Gagné !');
  await expect(player).toHaveAttribute('data-play-summary', WIN);
  const inForge = await player.getAttribute('data-play-summary');

  // Dans Boreal : le même fichier, la même partie, la même fin.
  const boreal = await page.context().newPage();
  await withoutWebgpu(boreal);
  errors.push(...watch(boreal));
  const logs: string[] = [];
  boreal.on('console', (m) => logs.push(m.text()));
  await boreal.goto(BOREAL);
  await boreal.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: file.name, mimeType: 'application/zip', buffer: file.bytes });
  await boreal.getByRole('button', { name: /^Jouer à « / }).click();
  await expect(boreal.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  await boreal.keyboard.down('ArrowRight');
  await expect(boreal.getByTestId('play-end')).toBeVisible({ timeout: 10_000 });
  await boreal.keyboard.up('ArrowRight');
  await expect(boreal.locator('[data-testid="play-counter"][data-counter="1"]')).toHaveText('Score : 3');
  await expect(boreal.getByTestId('play-end-text')).toHaveText('Gagné !');
  expect(inForge).toBe(WIN);
  await boreal.close();

  // Retour à la scène : supprimer le héros casse des règles. Forge le dit, sous chaque règle en
  // cause, et ▶ Jouer explique quoi reprendre au lieu de lancer un jeu faux.
  await page.getByRole('link', { name: '← Retour à la scène' }).click();
  await expect(page.getByRole('button', { name: 'Démarrer le moteur' })).toBeVisible();
  await openEditor(page);
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '4');
  await expect(page.getByTestId('rule')).toHaveCount(4);
  await page.getByTestId('editor-objects').getByText('Héros').click();
  await page.getByTestId('editor-delete').click();
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '3');
  await expect(page.getByTestId('rules-problem')).toContainText('Le héros doit être un objet de la scène');
  await expect(rule(page, 1).getByTestId('rule-problem')).toContainText('le jeu n’en a pas');
  // « Annuler » rend le héros : les règles marchent de nouveau.
  await page.getByTestId('editor-undo').click();
  await expect(rules(page)).toHaveAttribute('data-problems', '0');
  await page.getByTestId('editor-objects').getByText('Héros').click();
  await page.getByTestId('editor-delete').click();
  await expect(rules(page)).not.toHaveAttribute('data-problems', '0');
  await page.getByTestId('editor-play').click();
  await expect(page.getByTestId('player-blocked')).toContainText('Les règles du jeu sont à reprendre avant de jouer');
  // Rien n'est perdu : rouverte, la scène garde ses trois pièces et ses quatre règles, à reprendre.
  await openEditor(page);
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '3');
  await expect(page.getByTestId('rule')).toHaveCount(4);
  await expect(page.getByTestId('rules-problem')).toBeVisible();
  // Choisir un autre héros répare tout.
  await page.getByTestId('rules-hero').selectOption({ label: 'Pièce 1' });
  await expect(rules(page)).toHaveAttribute('data-problems', '0');
  expect(errors).toEqual([]);
});

test('14i : sur un téléphone, l’éditeur de règles tient dans l’écran et se règle au doigt', async ({ browser }) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({ ...devices['Pixel 7'], baseURL: 'http://localhost:4173/' });
  const page = await context.newPage();
  await withoutWebgpu(page);
  const errors = watch(page);
  // La scène de référence, déjà gardée sur l'appareil.
  const text = JSON.stringify({ format: 'forge-scene', version: 2, objects: COINS_OBJECTS, play: COINS_PLAY });
  await page.addInitScript(([key, value]) => localStorage.getItem(key) ?? localStorage.setItem(key, value), [STORAGE_KEY, text] as const);
  await openEditor(page);
  await expect(editor(page)).toHaveAttribute('data-editor-objects', '4');
  await expect(page.getByTestId('rule')).toHaveCount(4);
  await expect(rules(page)).toHaveAttribute('data-problems', '0');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(412);

  // Au doigt : la règle 4 devient « Quand on appuie sur le bouton A » ; elle monte d'un cran.
  await rule(page, 3).getByTestId('rule-when').selectOption('button');
  await rule(page, 3).getByTestId('rule-up').tap();
  await expect(rule(page, 2).getByTestId('rule-sentence')).toHaveText('3. Quand on appuie sur le bouton A → afficher « Hop ! » (1,5 s)');
  const scene = await saved(page);
  expect(scene.play.rules[2].when).toEqual({ kind: 'button' });
  expect(scene.play.rules[3]).toEqual(COINS_PLAY.rules[2]);
  // ▶ Jouer : le bouton A est là, et il marche.
  await page.getByTestId('editor-play').tap();
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  await expect(page.getByTestId('player-help')).toContainText('espace (ou le bouton A) pour l’action');
  await page.getByTestId('play-action').tap();
  await expect(page.getByTestId('play-message')).toHaveText('Hop !');
  await context.close();
  expect(errors).toEqual([]);
});
