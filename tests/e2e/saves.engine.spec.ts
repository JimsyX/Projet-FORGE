import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { writeSceneFile } from '../../packages/engine/src/editor.ts';
import { readGame, writeGame } from '../../packages/engine/src/game.ts';
import { COINS_OBJECTS, COINS_PLAY } from '../android/coins-game.ts';
import { LEVELS_GAMES, levelsGame } from '../android/levels-game.ts';
import { shapesGame } from '../android/shapes-game.ts';
import { androidBridge, withoutWebgpu } from './android.ts';
import { createEngineProject, keptLevels } from './project.ts';

// Progression et records (14n-2) : un jeu fermé se reprend où l'on en était, son record est gardé sur
// l'appareil, et tout s'efface. Dans Boreal, dans l'application d'un jeu seul, et réglé dans Forge.

const BOREAL = 'http://localhost:4175/';
const HIGH = { counter: 'Score', best: 'high' as const };
const SAVES_DB = 'eco-boreal-saves';

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}
const player = (page: Page) => page.getByTestId('player');
const ready = (page: Page) => expect(player(page)).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
const at = (page: Page, level: string) => expect(player(page)).toHaveAttribute('data-player-level', level);
const score = (page: Page, value: number) => expect(page.locator('[data-testid="play-counter"][data-counter="1"]')).toHaveAttribute('data-value', String(value));
/** Tient cette touche jusqu'à la fin de la partie. */
async function until(page: Page, key: 'ArrowRight' | 'ArrowLeft', win = true) {
  await page.keyboard.down(key);
  await expect(page.getByTestId('play-end')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.up(key);
  await expect(page.getByTestId('play-end')).toHaveAttribute('data-win', String(win));
}
async function replay(page: Page) {
  await page.getByTestId('play-replay').click();
  await expect(page.getByTestId('play-end')).toBeHidden();
}
const card = (page: Page) => page.locator('[data-game-id]');
async function add(page: Page, name: string, bytes: Uint8Array) {
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: `${name}.forgejeu`, mimeType: 'application/zip', buffer: Buffer.from(bytes) });
  await expect(card(page)).toHaveCount(1);
}
async function play(page: Page) {
  await card(page).getByRole('button', { name: /^Jouer/ }).click();
  await ready(page);
}
const toLibrary = (page: Page) => page.getByRole('button', { name: '← Ludothèque' }).click();
/** Les bases de l'appareil ouvertes par cette page. */
const databases = (page: Page) => page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).sort());

test('14n-2 · critère de sortie : l’aventure fermée se reprend au niveau atteint, avec son score ; le record est dans la ludothèque', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto(BOREAL);
  await add(page, 'aventure', levelsGame('aventure', { record: HIGH }));
  await expect(page.getByTestId('game-records')).toHaveCount(0);
  await play(page);
  // La première fois, rien à reprendre : le jeu commence tout de suite.
  await expect(page.getByTestId('opening')).toHaveCount(0);
  await page.getByTestId('level-next').click();
  await until(page, 'ArrowRight');
  await expect(page.getByTestId('play-record')).toHaveText('🏆 Record à battre · Score : 1');
  // La page se ferme sur l'écran de fin, sans toucher « Suivant ».
  await page.reload();

  await expect(page.getByTestId('game-records')).toHaveText('🏆 Record · Score : 1');
  await play(page);
  await expect(page.getByTestId('opening-title')).toHaveText('Te revoilà !');
  await expect(page.getByTestId('opening-where')).toHaveText('Niveau 3/3 : La cave · Score : 1');
  await expect(page.getByTestId('opening-record')).toHaveText('🏆 Record · Score : 1');
  // La partie attend la réponse : ni compteurs, ni menu des niveaux.
  await expect(page.getByTestId('play-hud')).toHaveCount(0);
  await expect(page.getByTestId('level-menu')).toHaveCount(0);
  await expect(page.getByTestId('opening-continue')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('opening')).toHaveCount(0);
  await at(page, 'cave');
  await score(page, 1);
  // Perdu : le résultat ne bat rien. Gagné : nouveau record, et le jeu est fini.
  await until(page, 'ArrowLeft', false);
  await expect(page.getByTestId('play-record')).toHaveText('Score : 1 · 🏆 Record : 1');
  await replay(page);
  await until(page, 'ArrowRight');
  await expect(page.getByTestId('play-record')).toHaveText('🏆 Nouveau record ! Score : 2');
  await expect(page.getByTestId('play-record')).toHaveAttribute('data-beaten', 'true');
  await toLibrary(page);
  await expect(page.getByTestId('game-records')).toHaveText('🏆 Record · Score : 2');

  // Le jeu fini : recommencer d'abord. L'ancienne partie reste tant que la nouvelle n'a pas avancé.
  await play(page);
  await expect(page.getByTestId('opening-title')).toHaveText('Tu as fini ce jeu !');
  await expect(page.getByTestId('opening-restart')).toBeFocused();
  await page.getByTestId('opening-restart').click();
  await at(page, 'intro');
  await expect(page.getByTestId('level-open')).toHaveText('☰ 1/3');
  await toLibrary(page);
  await play(page);
  await expect(page.getByTestId('opening-where')).toHaveText('Niveau 3/3 : La cave · Score : 1');

  // « Tout effacer » demande deux touchers, et rien ne revient.
  await page.getByTestId('save-erase').click();
  await expect(page.getByTestId('save-erase')).toHaveText('🗑 Vraiment tout effacer ?');
  await page.getByTestId('save-erase').click();
  await at(page, 'intro');
  await toLibrary(page);
  await expect(page.getByTestId('game-records')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Remettre à zéro/ })).toHaveCount(0);
  await page.reload();
  await play(page);
  await expect(page.getByTestId('level-open')).toHaveText('☰ 1/3');
  await expect(page.getByTestId('opening')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('14n-2 · mini-jeux : un record par niveau ; la ludothèque les efface, et cela s’annule', async ({ page }) => {
  test.setTimeout(90_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto(BOREAL);
  await add(page, 'minijeux', levelsGame('minijeux', { record: HIGH, carry: [] }));
  await play(page);
  await until(page, 'ArrowLeft', false);
  await expect(page.getByTestId('play-record')).toHaveText('🏆 Record à battre · Score : 0');
  await replay(page);
  await until(page, 'ArrowRight');
  await expect(page.getByTestId('play-record')).toHaveText('🏆 Nouveau record ! Score : 1');
  await page.getByTestId('play-next').click();
  await at(page, 'deux');
  await page.getByTestId('level-open').click();
  await expect(page.locator('[data-testid="level-choice"][data-level="un"]')).toHaveText('1. Premier jeu · 🏆 1');
  await expect(page.locator('[data-testid="level-choice"][data-level="deux"]')).toHaveText('2. Deuxième jeu');
  await page.getByTestId('level-close').click();
  await until(page, 'ArrowLeft', false);
  await toLibrary(page);
  const both = '🏆 Score · Premier jeu : 1 · Deuxième jeu : 0';
  await expect(page.getByTestId('game-records')).toHaveText(both);

  await page.getByRole('button', { name: /^Remettre à zéro/ }).click();
  await expect(page.getByTestId('game-records')).toHaveCount(0);
  await page.getByRole('button', { name: 'Annuler' }).click();
  await expect(page.getByTestId('game-records')).toHaveText(both);
  // Retirer le jeu retire aussi sa partie ; « Annuler » rend tout.
  await page.getByRole('button', { name: /^Retirer/ }).click();
  await expect(card(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Annuler' }).click();
  await expect(page.getByTestId('game-records')).toHaveText(both);
  expect(errors).toEqual([]);
});

test('14n-2 · visite : on revient dans la salle où l’on était', async ({ page }) => {
  test.setTimeout(60_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  await page.goto(BOREAL);
  await add(page, 'musee', levelsGame('musee'));
  await play(page);
  await page.getByTestId('level-open').click();
  await page.locator('[data-testid="level-choice"][data-level="bleue"]').click();
  await at(page, 'bleue');
  await page.reload();
  await play(page);
  await expect(page.getByTestId('opening-where')).toHaveText('Niveau 3/3 : Salle bleue');
  await expect(page.getByTestId('opening-record')).toHaveCount(0);
  await page.getByTestId('opening-continue').click();
  await at(page, 'bleue');
  await expect(page.getByTestId('level-open')).toHaveText('☰ 3/3');
  // Revenu à la première salle : la fois d'après, le jeu s'ouvre tout seul.
  await page.getByTestId('level-open').click();
  await page.locator('[data-testid="level-choice"][data-level="rouge"]').click();
  await at(page, 'rouge');
  await page.reload();
  await play(page);
  await expect(page.getByTestId('level-open')).toHaveText('☰ 1/3');
  await expect(page.getByTestId('opening')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('14n-2 : l’application Android d’un jeu garde sa partie (les points de l’émulateur) ; un jeu sans rien à garder n’écrit rien', async ({ browser }) => {
  test.setTimeout(120_000);
  const screen = { width: 915, height: 412 };
  const context = await browser.newContext({ viewport: screen, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await withoutWebgpu(page);
  await androidBridge(page, true);
  let game = shapesGame();
  await page.route('**/jeu.forgejeu', (route) => route.fulfill({ status: 200, contentType: 'application/zip', body: Buffer.from(game) }));
  const errors = watch(page);
  const logs: string[] = [];
  page.on('console', (m) => m.type() !== 'error' && logs.push(m.text()));
  const logged = (line: string) => expect.poll(() => logs, { timeout: 15_000 }).toContain(`forge-lecteur: ${line}`);

  // Une scène à visiter : aucune base n'est créée.
  await page.goto(BOREAL);
  await ready(page);
  expect(await databases(page)).toEqual([]);

  // Le même calcul que « game_point » dans tests/android/emulator.sh, qui ne voit pas la page.
  const vw = Math.min(screen.width, (screen.height * 16) / 9);
  const vh = (vw * 9) / 16;
  const point = (fx: number, dx: number, fy: number, dy: number) => ({ x: Math.round((screen.width - vw) / 2 + fx * vw + dx), y: Math.round((screen.height - vh) / 2 + fy * vh + dy) });
  const cdp = await context.newCDPSession(page);
  const win = async (line: string) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(0, 141.4, 1, -82)] });
    await logged(line);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const tap = ({ x, y }: { x: number; y: number }) => page.touchscreen.tap(x, y);

  const next = point(0.5, 0, 1, -32);
  // Le premier bouton de l'écran d'ouverture (« opening_point ») : bien dedans, avec ou sans la ligne du record.
  const first = point(0.5, 0, 0.5, -3);
  const reopen = async (button: string) => {
    logs.length = 0;
    await page.reload();
    await logged('à reprendre : Niveau 3/3 : La cave');
    await ready(page);
    const box = (await page.getByTestId(button).boundingBox())!;
    expect(first.y, button).toBeGreaterThan(box.y + 6);
    expect(first.y, button).toBeLessThan(box.y + box.height - 6);
    await tap(first);
  };

  // La version d'avant, sans record, jouée jusqu'au bout.
  game = levelsGame('aventure');
  await page.reload();
  await ready(page);
  await tap(next);
  await logged('niveau 2/3 (Le parc), 0 modèle(s), 0 illisible(s)');
  await win('partie : Score=1 Vies=3 · fin : gagné (Trouvé !)');
  await tap(point(0.5, 0, 0.5, 0));
  await logged('niveau 3/3 (La cave), 0 modèle(s), 0 illisible(s)');
  await win('partie : Score=2 Vies=3 · fin : gagné (Trouvé !)');
  expect(await databases(page)).toEqual([SAVES_DB]);
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);

  // La mise à jour, avec un record : elle sait que le jeu était fini, et propose de recommencer.
  game = levelsGame('aventure', { record: HIGH });
  await reopen('opening-restart');
  await logged('niveau 1/3 (Introduction), 0 modèle(s), 0 illisible(s)');
  await tap(next);
  await logged('niveau 2/3 (Le parc), 0 modèle(s), 0 illisible(s)');
  await win('record : Record à battre · Score : 1');

  // L'application s'arrête d'un coup, sans « Suivant », puis se rouvre.
  await reopen('opening-continue');
  await logged('partie : Score=1 Vies=3');
  await win('record : Nouveau record ! Score : 2');

  // Fini, cette fois avec son record.
  await reopen('opening-restart');
  await expect(page.getByTestId('opening')).toHaveCount(0);
  await logged('niveau 1/3 (Introduction), 0 modèle(s), 0 illisible(s)');
  expect(errors).toEqual([]);
  await context.close();
});

test('14n-2 : un seul niveau et le plus petit score ; perdre ne compte pas, et l’écran de fin peut tout effacer', async ({ page }) => {
  test.setTimeout(90_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  // Les vies qui restent, à rendre les plus petites : gagner en compte 3, perdre en laisserait 2.
  const [, park] = LEVELS_GAMES.aventure.scenes;
  const bytes = writeGame({ name: 'Le plus petit', version: '1.0.0', entry: park.id, scenes: [park], record: { counter: 'Vies', best: 'low' }, assets: [] });
  await page.goto(BOREAL);
  await add(page, 'petit', bytes);
  await play(page);
  await until(page, 'ArrowLeft', false);
  await expect(page.getByTestId('play-record')).toBeHidden();
  await expect(page.getByTestId('save-erase')).toBeHidden();
  await replay(page);
  await until(page, 'ArrowRight');
  await expect(page.getByTestId('play-record')).toHaveText('🏆 Record à battre · Vies : 3');
  await replay(page);
  await until(page, 'ArrowLeft', false);
  await expect(page.getByTestId('play-record')).toHaveText('🏆 Record · Vies : 3');
  await page.reload();
  // Un jeu d'un seul niveau s'ouvre toujours directement ; son record est sur sa carte.
  await expect(page.getByTestId('game-records')).toHaveText('🏆 Record · Vies : 3');
  await play(page);
  await expect(page.getByTestId('play-hud')).toBeVisible();
  await expect(page.getByTestId('opening')).toHaveCount(0);
  await until(page, 'ArrowRight');
  await expect(page.getByTestId('play-record')).toHaveText('Vies : 3 · 🏆 Record : 3');
  await page.getByTestId('save-erase').click();
  await page.getByTestId('save-erase').click();
  await expect(page.getByTestId('play-end')).toBeHidden();
  await until(page, 'ArrowRight');
  await expect(page.getByTestId('play-record')).toHaveText('🏆 Record à battre · Vies : 3');
  expect(errors).toEqual([]);
});

test('14n-2 : dans Forge, on choisit le record ; il part avec le jeu, et l’essai le montre sans rien garder', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutWebgpu(page);
  const errors = watch(page);
  const { id, name } = await createEngineProject(page);
  await page.evaluate(([key, text]) => localStorage.setItem(key!, text!), [`forge.engine.scene.v1:${id}`, writeSceneFile([...COINS_OBJECTS], COINS_PLAY)]);
  await page.goto(`/#/moteur/editeur/${encodeURIComponent(id)}`);
  await expect(page.getByTestId('editor')).toBeVisible({ timeout: 20_000 });
  const counter = page.getByTestId('record-counter');
  await expect(counter).toHaveValue('');
  await expect(page.getByTestId('record-best')).toHaveCount(0);
  await counter.selectOption('Score');
  await expect(page.getByTestId('record-best')).toHaveValue('high');
  await expect(page.getByTestId('record-hint')).toHaveText('Gardé à chaque fin de partie, gagnée ou perdue.');
  await page.getByTestId('record-best').selectOption('low');
  await expect(page.getByTestId('record-hint')).toContainText('quand la partie est gagnée');
  await page.getByTestId('record-best').selectOption('high');
  await expect.poll(async () => (await keptLevels(page))[id]?.record).toEqual(HIGH);

  // Un deuxième niveau : le compteur repart, donc un record par niveau ; s'il continue, un seul.
  await page.getByTestId('level-copy').click();
  await expect(page.getByTestId('record-hint')).toContainText('Un record par niveau');
  await page.getByTestId('levels-carry').selectOption('keep');
  await expect(page.getByTestId('record-hint')).toContainText('Un record pour tout le jeu');
  await page.getByTestId('level-remove').click();
  await expect(page.getByTestId('level-tab')).toHaveCount(0);

  const downloading = page.waitForEvent('download');
  await page.getByTestId('editor-export-game').click();
  expect(readGame(new Uint8Array(await readFile(await (await downloading).path())))).toMatchObject({ name, record: HIGH });

  await page.getByTestId('editor-play').click();
  await ready(page);
  await expect(page.getByTestId('player-trial')).toContainText('le record est gardé sur l’appareil du joueur');
  await until(page, 'ArrowRight');
  await expect(page.getByTestId('play-record')).toHaveText('🏆 Record à battre · Score : 3');
  await replay(page);
  await until(page, 'ArrowRight');
  await expect(page.getByTestId('play-record')).toHaveText('Score : 3 · 🏆 Record : 3');
  // Rouvert, l'essai repart de zéro : Forge n'a rien gardé.
  await page.reload();
  await ready(page);
  await until(page, 'ArrowRight');
  await expect(page.getByTestId('play-record')).toHaveText('🏆 Record à battre · Score : 3');
  expect((await databases(page)).filter((n) => n?.includes('save'))).toEqual([]);
  expect(errors).toEqual([]);
});

test('14n-2 : sur un téléphone tenu droit, les écrans d’ouverture et de fin tiennent dans l’image, sous le doigt', async ({ browser }) => {
  test.setTimeout(60_000);
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await withoutWebgpu(page);
  await page.goto(BOREAL);
  await add(page, 'aventure', levelsGame('aventure', { record: HIGH }));
  const fits = async (ids: string[]) => {
    const view = (await player(page).boundingBox())!;
    for (const id of ids) {
      const box = (await page.getByTestId(id).boundingBox())!;
      expect(box.y, id).toBeGreaterThanOrEqual(view.y);
      expect(box.y + box.height, id).toBeLessThanOrEqual(view.y + view.height);
      // Rien ne passe devant : c'est bien lui que le doigt touche, jusqu'à son bord gauche.
      const top = await page.evaluate(([x, y]) => (document.elementFromPoint(x!, y!) as HTMLElement | null)?.dataset.testid, [box.x + 14, box.y + box.height / 2]);
      expect(top).toBe(id);
    }
  };
  await play(page);
  await page.getByTestId('level-next').click();
  await until(page, 'ArrowRight');
  await fits(['play-next', 'play-replay', 'save-erase']);
  await page.getByTestId('play-next').tap();
  await at(page, 'cave');
  await until(page, 'ArrowRight');
  await fits(['play-restart-game', 'play-replay', 'save-erase']);
  await toLibrary(page);
  await play(page);
  await fits(['opening-restart', 'opening-continue', 'save-erase']);
  await context.close();
});
