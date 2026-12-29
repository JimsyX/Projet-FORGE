import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readGame } from '../../packages/engine/src/game.ts';
import { SIDE_COUNTS, SIDE_GAME, SIDE_PRINT, sideGame } from '../android/side-game.ts';
import { withoutWebgpu } from './android.ts';
import { modelsReady } from './project.ts';

// Vu de côté (14p-3) : la scène de référence finit dans le navigateur comme dans le moteur natif ; un petit
// jeu de plateforme se fait dans Forge, dans des listes et en glissant les objets dans l'image ; et la carte
// « Plateforme 2D » ouvre un jeu complet, qui se joue tout de suite.

const BOREAL = 'http://localhost:4175/';
/** L'écriture d'un objet dans les listes de règles. */
const named = (name: string) => ({ label: `« ${name} »` });
// Même raison que pour la physique (physics.engine.spec.ts) : la CI dessine sans carte graphique.
test.use({ viewport: { width: 960, height: 540 } });

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}
async function type(field: Locator, text: string) {
  await field.fill(text);
  await field.press('Enter');
}
const playing = (page: Page) => expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
const place = (page: Page) => Promise.all((['x', 'y', 'z'] as const).map(async (axis) => Number((await page.getByTestId(`editor-pos-${axis}`).inputValue()).replace(',', '.'))));

test('14p-3 : la traversée de référence finit comme dans le moteur natif, au bit près', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto(BOREAL);
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: 'traversee.forgejeu', mimeType: 'application/zip', buffer: Buffer.from(sideGame()) });
  await page.getByRole('button', { name: `Jouer à « ${SIDE_GAME} »` }).click();
  await playing(page);
  const end = page.getByTestId('play-end');
  await expect(end).toBeVisible({ timeout: 80_000 });
  await expect(end).toHaveAttribute('data-fingerprint', SIDE_PRINT);
  await expect(page.getByTestId('play-counter')).toHaveCount(SIDE_COUNTS.length);
  for (const [i, count] of SIDE_COUNTS.entries()) await expect(page.getByTestId('play-counter').nth(i)).toHaveAttribute('data-value', String(count));
  expect(errors).toEqual([]);
});

test('14p-3 : dans Forge, sans code, un jeu vu de côté : tomber sur un ennemi, reprendre au drapeau', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto('/#/moteur');
  await page.getByLabel(/Forcer WebGL2/).check();
  await page.getByTestId('engine-scene').selectOption('editeur');
  await page.getByRole('button', { name: 'Démarrer le moteur' }).click();
  await expect(page.locator('canvas.engine-canvas')).toHaveAttribute('data-engine-scene', 'editeur', { timeout: 20_000 });

  /** Une forme : nom, taille et place, en centimètres. */
  const add = async (name: string, size: [number, number, number], at: [number, number], ghost = true) => {
    await page.getByTestId('editor-add-cube').click();
    await type(page.getByTestId('editor-name'), name);
    for (const [i, axis] of (['x', 'y', 'z'] as const).entries()) await type(page.getByTestId(`editor-size-${axis}`), String(size[i]));
    for (const [axis, v] of [['x', at[0]], ['y', at[1]], ['z', 0]] as const) await type(page.getByTestId(`editor-pos-${axis}`), String(v));
    if (ghost) await page.getByTestId('editor-body').selectOption('ghost');
  };
  // Un sol qui s'arrête, une borne au départ, un drapeau, et, en bas du trou, un ennemi puis le vide.
  await add('Sol', [700, 20, 200], [-250, 0], false);
  await add('Borne', [20, 100, 50], [-400, 20]);
  await add('Drapeau', [20, 150, 50], [-250, 20]);
  await add('Ennemi', [300, 50, 50], [250, -200]);
  await add('Vide', [2000, 50, 200], [500, -600]);
  await add('Héros', [50, 80, 50], [-500, 20], false);
  await page.getByTestId('rules-hero').selectOption({ label: 'Héros' });
  await page.getByTestId('rules-gravity').selectOption({ label: 'Sauts vifs (jeu de plateforme)' });

  // La vue de côté : l'éditeur montre la scène comme le jeu, et le héros garde sa profondeur.
  await expect(page.getByTestId('rules-around')).toHaveValue('0');
  await page.getByTestId('rules-angle').selectOption('side');
  await expect(page.getByTestId('editor-view-side')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('rules-side-hint')).toContainText('reste toujours à la même profondeur');
  await expect(page.getByTestId('rules-around')).toHaveValue('9000');

  // Glisser le héros dans l'image : il va à droite et monte, sans changer de profondeur. Annulé ensuite.
  await expect.poll(() => place(page)).toEqual([-500, 20, 0]);
  const canvas = page.locator('canvas.engine-canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box = (await canvas.boundingBox())!;
  const middle = [box.x + box.width / 2, box.y + box.height / 2] as const;
  await page.mouse.move(...middle);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(middle[0] + i * 10, middle[1] - i * 8);
  await page.mouse.up();
  await expect.poll(async () => (await place(page))[0]).toBeGreaterThan(-480);
  const [, y, z] = await place(page);
  expect(y).toBeGreaterThan(40);
  expect(z).toBe(0);
  await page.getByTestId('editor-undo').click();
  await expect.poll(() => place(page)).toEqual([-500, 20, 0]);

  for (const name of ['Rebonds', 'Bornes', 'Chutes']) {
    await page.getByTestId('rules-add-counter').click();
    await type(page.getByTestId('rules-counter-name').last(), name);
  }
  /** Une règle de plus : son déclencheur, puis ses actions l'une après l'autre. */
  let rules = 0;
  const rule = async (when: string, what: string | null, actions: [string, ((action: Locator) => Promise<unknown>)?][]) => {
    await page.getByTestId('rules-add').click();
    const it = page.getByTestId('rule').nth(rules++);
    await it.getByTestId('rule-when').selectOption(when);
    if (what) await it.getByTestId(when === 'land' ? 'rule-when-target' : 'rule-when-b').selectOption(named(what));
    for (const [i, [kind, set]] of actions.entries()) {
      if (i > 0) await it.getByTestId('rule-add-action').click();
      const action = it.getByTestId('rule-action').nth(i);
      await action.getByTestId('action-kind').selectOption(kind);
      await set?.(action);
    }
    return it;
  };
  const point = (counter: string) => (a: Locator) => a.getByTestId('action-counter').selectOption({ label: counter });
  const hero = (a: Locator) => a.getByTestId('action-target').selectOption('hero');
  const flag = await rule('touch', 'Drapeau', [['resume'], ['hide']]);
  const stomp = await rule('land', 'Ennemi', [['hide'], ['count', point('Rebonds')], ['jump', hero]]);
  await rule('touch', 'Borne', [['count', point('Bornes')]]);
  await rule('touch', 'Vide', [['count', point('Chutes')], ['return', hero]]);
  const won = await rule('counter', null, [['end']]);
  await won.getByTestId('rule-when-counter').selectOption({ label: 'Chutes' });
  await type(won.getByTestId('rule-when-value'), '2');
  await expect(flag.getByTestId('rule-sentence')).toContainText('faire reprendre le héros à la place de celui-ci, la prochaine fois, cacher celui-ci');
  await expect(stomp.getByTestId('rule-sentence')).toContainText('Quand le héros tombe sur « Ennemi » → cacher celui-ci');
  await expect(page.getByTestId('rules')).toHaveAttribute('data-problems', '0');

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('editor-export-game').click()]);
  const play = readGame(new Uint8Array(await readFile(await download.path()))).scenes[0]!.play!;
  expect(play).toMatchObject({ angle: 'side', around: 9_000, physics: { gravity: 18_000 } });
  expect(play.rules[1]).toMatchObject({ when: { kind: 'land', target: { kind: 'object' } } });
  expect(play.rules[0]!.actions[0]).toEqual({ kind: 'resume', target: { kind: 'hero' }, at: { kind: 'it' } });

  // ▶ Jouer, la flèche droite gardée enfoncée : il passe la borne et le drapeau, tombe sur l'ennemi, rebondit,
  // tombe dans le vide, et reprend au drapeau. La borne n'est donc touchée qu'une fois, pour deux chutes.
  await page.getByTestId('editor-play').click();
  await playing(page);
  await page.keyboard.down('ArrowRight');
  await expect(page.getByTestId('play-end')).toHaveAttribute('data-win', 'true', { timeout: 60_000 });
  await page.keyboard.up('ArrowRight');
  await expect(page.getByTestId('play-counter')).toHaveText(['Rebonds : 1', 'Bornes : 1', 'Chutes : 2']);
  expect(errors).toEqual([]);
});

test('14p-3 : la carte « Plateforme 2D » ouvre un jeu complet, vu de côté, qui se joue', async ({ page }) => {
  test.setTimeout(150_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto('/#/creer');
  await expect(page.locator('[data-ready="cap-sur-le-drapeau"] h3')).toHaveText('Cap sur le drapeau');
  // Pendant le chargement, Forge ne doit jamais annoncer un modèle « introuvable », même sur un appareil lent.
  await page.evaluate(() => {
    const seen = ((window as unknown as { __seen: string[] }).__seen = [] as string[]);
    new MutationObserver(() => {
      for (const id of ['editor-loading', 'editor-missing']) if (!seen.includes(id) && document.querySelector(`[data-testid="${id}"]`)) seen.push(id);
    }).observe(document, { childList: true, subtree: true });
  });
  await page.getByRole('button', { name: /Plateforme 2D/ }).click();
  await expect(page.getByTestId('level-tab')).toHaveText(['1. La prairie', '2. Les îles', '3. La montagne'], { timeout: 20_000 });
  await expect(page.getByTestId('editor')).toHaveAttribute('data-editor-objects', '53', { timeout: 20_000 });
  await modelsReady(page);
  expect(await page.evaluate(() => (window as unknown as { __seen: string[] }).__seen)).toEqual(['editor-loading']);
  await expect(page.getByTestId('rules')).toHaveAttribute('data-problems', '0');
  await expect(page.getByTestId('editor-view-side')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('rules-angle')).toHaveValue('side');
  await expect(page.getByTestId('ready-ideas')).toContainText('Agrandis le niveau');

  await page.getByTestId('ready-play').click();
  await playing(page);
  const counters = page.getByTestId('play-counter');
  await expect(counters).toHaveText(['Points : 0', 'Vies : 3']);
  // Tout droit sans sauter : trois pièces, puis l'eau ; trois fois, et la partie est perdue.
  await page.keyboard.down('ArrowRight');
  await expect(counters.nth(1)).toHaveText('Vies : 2', { timeout: 40_000 });
  await expect(counters.nth(0)).toHaveText('Points : 3');
  await expect(page.getByTestId('play-end')).toHaveAttribute('data-win', 'false', { timeout: 60_000 });
  await page.keyboard.up('ArrowRight');
  await expect(counters).toHaveText(['Points : 3', 'Vies : 0']);
  expect(errors).toEqual([]);
});
