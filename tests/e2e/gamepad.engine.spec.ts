import { expect, test, type Page } from '@playwright/test';
import { coinsGame } from '../android/coins-game.ts';
import { LEVELS_GAMES, levelsGame } from '../android/levels-game.ts';
import { soundGame, SOUND_GAME } from '../android/sound-game.ts';
import { TAP_GAME, tapGame } from '../android/tap-game.ts';
import { androidBridge, withoutWebgpu } from './android.ts';
import { fakeGamepad } from './gamepad.ts';
import { decodePng } from './png.ts';

// 14n-3 · La manette et la pause, pour tous les types de jeu : avec un héros, sans héros (on vise et
// on touche), et sans règle (une visite). La manette est simulée au niveau du navigateur : le lecteur la
// lit comme une vraie.

const BOREAL = 'http://localhost:4175/';
const COINS = 'Les trois pièces';

function watch(page: Page) {
  const errors: string[] = [];
  const logs: string[] = [];
  page.on('console', (m) => (m.type() === 'error' ? errors.push(m.text()) : logs.push(m.text())));
  page.on('pageerror', (e) => errors.push(String(e)));
  return { errors, logs };
}
async function open(page: Page, name: string, game: Uint8Array) {
  await withoutWebgpu(page);
  const seen = watch(page);
  await page.goto(BOREAL);
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: 'jeu.forgejeu', mimeType: 'application/zip', buffer: Buffer.from(game) });
  await page.getByRole('button', { name: `Jouer à « ${name} »` }).click();
  await ready(page);
  return seen;
}
const ready = (page: Page) => expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
const counter = (page: Page, id = 1) => page.locator(`[data-testid="play-counter"][data-counter="${id}"]`);
const at = (page: Page, level: string) => expect(page.getByTestId('player')).toHaveAttribute('data-player-level', level);
const canvas = (page: Page) => page.locator('canvas.player-canvas');
/** L'image telle qu'elle se voit (relire le canvas d'un moteur au repos donnerait une image vide). */
const picture = async (page: Page) => (await canvas(page).screenshot()).toString('base64');
/** Rend la page cachée ou visible, comme en changeant d'application. */
const hide = (page: Page, hidden: boolean) =>
  page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { value: h, configurable: true });
    Object.defineProperty(document, 'visibilityState', { value: h ? 'hidden' : 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);

test('14n-3 · critère de sortie : une aventure entière à la manette, sans clavier ni doigt', async ({ browser }) => {
  test.setTimeout(120_000);
  const phone = await browser.newContext({ viewport: { width: 851, height: 393 }, isMobile: true, hasTouch: true });
  const page = await phone.newPage();
  await withoutWebgpu(page);
  await androidBridge(page, true);
  await page.route('**/jeu.forgejeu', (route) => route.fulfill({ status: 200, contentType: 'application/zip', body: Buffer.from(levelsGame('aventure', { record: { counter: 'Score', best: 'high' } })) }));
  const { errors, logs } = watch(page);
  const pad = await fakeGamepad(page);
  await page.goto(BOREAL);
  await ready(page);

  // L'introduction : une visite. Sans manette, personne ne la cherche à chaque image.
  await at(page, 'intro');
  const quiet = await pad.reads();
  await page.waitForTimeout(300);
  expect(await pad.reads()).toBe(quiet);
  await pad.plug();
  const before = await picture(page);
  await pad.sticks({ left: [1, 0] });
  await page.waitForTimeout(400);
  await pad.sticks({});
  expect(await picture(page), 'le stick tourne la vue').not.toBe(before);
  await pad.press('a');
  await at(page, 'parc');

  // Perdu : « Rejouer » est proposé, A suffit. La direction gardée ne choisit rien d'autre.
  await pad.sticks({ left: [-1, 0] });
  await expect(page.getByTestId('play-end')).toHaveAttribute('data-win', 'false', { timeout: 10_000 });
  await page.waitForTimeout(700);
  await expect(page.getByTestId('play-replay')).toBeFocused();
  await pad.sticks({});
  await pad.press('a');
  await expect(page.getByTestId('play-end')).toBeHidden();
  await expect(counter(page, 2)).toHaveAttribute('data-value', '3');

  // Start met en pause, même en pleine course : le héros n'avance plus.
  await pad.hold('right');
  await pad.hold('right', 'start');
  await expect(page.getByTestId('pause')).toBeVisible();
  await expect(page.getByTestId('pause-help')).toContainText('À la manette : stick ou croix pour te déplacer');
  await expect(page.getByTestId('pause-resume')).toBeFocused();
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('play-end')).toBeHidden();
  await expect(page.getByTestId('pause-resume'), 'la croix, gardée depuis le jeu, ne choisit rien').toBeFocused();
  // Relâchée puis pressée, elle choisit. B reprend le jeu.
  await pad.hold();
  await pad.press('down');
  await expect(page.getByTestId('pause-restart')).toBeFocused();
  await pad.press('up');
  await expect(page.getByTestId('pause-resume')).toBeFocused();
  await pad.press('b');
  await expect(page.getByTestId('pause')).toHaveCount(0);

  // ⏸ est là où l'émulateur le touche (tests/android/emulator.sh, « pause_point »).
  const frame = (await canvas(page).boundingBox())!;
  await page.touchscreen.tap(frame.x + frame.width - 30, frame.y + 28);
  await expect(page.getByTestId('pause')).toBeVisible();
  await pad.press('start');
  await expect(page.getByTestId('pause')).toHaveCount(0);

  // Gagné : « Suivant », puis le dernier niveau. Un appui trop tôt ne passe pas l'écran de fin.
  await pad.hold('right');
  await expect(page.getByTestId('play-end')).toHaveAttribute('data-win', 'true', { timeout: 10_000 });
  await pad.hold();
  await page.waitForTimeout(600);
  await expect(page.getByTestId('play-next')).toBeFocused();
  await pad.press('a');
  await at(page, 'cave');

  // La liste des niveaux, par la pause.
  await pad.press('start');
  await pad.press('down');
  await pad.press('down');
  await expect(page.getByTestId('pause-levels')).toBeFocused();
  await pad.press('a');
  await expect(page.getByTestId('level-list')).toBeVisible();
  await expect(page.getByTestId('pause')).toHaveCount(0);
  await pad.press('b');
  await expect(page.getByTestId('level-list')).toBeHidden();

  // La fin de l'aventure, puis une autre fois depuis le début.
  await pad.sticks({ left: [1, 0] });
  await expect(page.getByTestId('play-last')).toBeVisible({ timeout: 10_000 });
  await expect(counter(page)).toHaveAttribute('data-value', '2');
  await pad.sticks({});
  await page.waitForTimeout(600);
  await pad.press('a');
  await at(page, 'intro');

  // Rouvert : « Continuer » ou « Recommencer » se choisissent aussi à la manette.
  await page.goto(BOREAL);
  await expect(page.getByTestId('opening')).toBeVisible({ timeout: 20_000 });
  await pad.plug();
  await pad.press('a');
  await expect(page.getByTestId('opening')).toHaveCount(0);

  expect(logs).toContain('forge-lecteur: manette : Manette simulée');
  expect(logs).toContain('forge-lecteur: pause');
  expect(logs).toContain('forge-lecteur: reprise');
  expect(errors).toEqual([]);
  await phone.close();
});

test('14n-3 · un jeu sans héros : le viseur touche, A agit, la croix tourne la vue', async ({ page }) => {
  test.setTimeout(90_000);
  const pad = await fakeGamepad(page);
  const { errors } = await open(page, TAP_GAME, tapGame());
  const aim = page.getByTestId('play-aim');
  await expect(aim).toBeHidden();
  await pad.plug();
  await pad.press('a');
  await expect(counter(page)).toHaveAttribute('data-value', '10');
  await expect(aim).toBeVisible();

  /** Amène le viseur sur cette couleur, puis presse X. */
  const shoot = async (is: (p: number[]) => boolean) => {
    const shot = decodePng(await canvas(page).screenshot());
    let [sx, sy, n] = [0, 0, 0];
    for (let y = 0; y < shot.height; y += 3) for (let x = 0; x < shot.width; x += 3) if (is(shot.pixel(x, y))) (sx += x), (sy += y), n++;
    expect(n, 'la cible est à l’image').toBeGreaterThan(20);
    const box = (await canvas(page).boundingBox())!;
    const [tx, ty] = [box.x + (sx / n) * (box.width / shot.width), box.y + (sy / n) * (box.height / shot.height)];
    for (let i = 0; i < 80; i++) {
      const b = (await aim.boundingBox())!;
      const [dx, dy] = [tx - (b.x + b.width / 2), ty - (b.y + b.height / 2)];
      if (Math.hypot(dx, dy) < 14) break;
      const far = Math.max(60, Math.abs(dx), Math.abs(dy));
      const soft = (v: number) => (Math.abs(v) < 5 ? 0 : (v / far) * 0.6 + Math.sign(v) * 0.3);
      await pad.sticks({ right: [soft(dx), soft(dy)] });
    }
    await pad.sticks({});
    await pad.press('x');
  };
  await shoot((p) => p[0]! > 140 && p[1]! < 90 && p[2]! < 90);
  await expect(counter(page)).toHaveAttribute('data-value', '11');

  // La croix tourne la vue, les gâchettes approchent.
  const before = await picture(page);
  await pad.hold('left');
  await page.waitForTimeout(250);
  await pad.hold();
  const turned = await picture(page);
  expect(turned).not.toBe(before);
  await pad.hold('far');
  await page.waitForTimeout(250);
  await pad.hold();
  expect(await picture(page)).not.toBe(turned);

  // Un doigt ou la souris : le viseur s'efface. La manette le ramène.
  const box = (await canvas(page).boundingBox())!;
  await page.mouse.click(box.x + 12, box.y + box.height - 12);
  await expect(aim).toBeHidden();
  await shoot2();
  await expect(page.getByTestId('play-end-text')).toHaveText('Dans le mille !');
  await expect(aim).toBeHidden();
  expect(errors).toEqual([]);

  async function shoot2() {
    await pad.sticks({ right: [0, -0.5] });
    await pad.sticks({});
    await expect(aim).toBeVisible();
    await shoot((p) => p[2]! > 140 && p[0]! < 90 && p[1]! < 90);
  }
});

test('14n-3 · la pause au clavier et au doigt : le jeu attend, l’image reste, et l’on choisit la suite', async ({ page }) => {
  test.setTimeout(90_000);
  const { errors } = await open(page, COINS, coinsGame());
  const pause = page.getByTestId('pause');
  await expect(page.getByTestId('player-help')).toContainText('Échap ou ⏸ : pause.');

  // Échap en pleine course : tout s'arrête. Les flèches et Espace ne vont plus au héros.
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(150);
  await page.keyboard.press('Escape');
  await expect(pause).toBeVisible();
  const score = await counter(page).getAttribute('data-value');
  const image = await picture(page);
  await page.waitForTimeout(1500);
  expect(await counter(page).getAttribute('data-value')).toBe(score);
  await page.keyboard.up('ArrowRight');
  // Le cadre change de taille : l'image reste, au même instant.
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 900, height: 700 });
  await page.waitForTimeout(200);
  await page.setViewportSize(size);
  await expect.poll(async () => (await picture(page)) === image).toBe(true);

  // Au clavier : les flèches choisissent, Entrée valide, Échap reprend.
  await expect(page.getByTestId('pause-resume')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pause-restart')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(pause).toHaveCount(0);
  await page.keyboard.press('p');
  await expect(pause).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(pause).toHaveCount(0);
  await expect(counter(page)).toHaveAttribute('data-value', '0');
  await expect(page.getByTestId('play-message')).toHaveText('Ramasse les 3 pièces !');

  // Au doigt : ⏸, puis « Reprendre ». Le héros repart, et gagne.
  await page.getByTestId('play-pause').click();
  await expect(pause).toBeVisible();
  await page.getByTestId('pause-resume').click();
  await expect(pause).toHaveCount(0);
  await page.keyboard.down('ArrowRight');
  await expect(page.getByTestId('play-end')).toHaveAttribute('data-win', 'true', { timeout: 10_000 });
  await page.keyboard.up('ArrowRight');
  // À la fin, il n'y a plus rien à mettre en pause ; Échap ramène à la ludothèque.
  await page.keyboard.press('p');
  await expect(pause).toHaveCount(0);
  await page.getByTestId('play-replay').click();
  await expect(page.getByTestId('play-end')).toBeHidden();

  // Une autre application passe devant : au retour, le jeu attend.
  await hide(page, true);
  await hide(page, false);
  await expect(pause).toBeVisible();
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(1200);
  await page.keyboard.up('ArrowRight');
  await expect(counter(page)).toHaveAttribute('data-value', '0');

  // « ← Ludothèque » quitte le jeu.
  await page.getByTestId('pause-quit').click();
  await expect(canvas(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('14n-3 · la manette débranchée met en pause, et le jeu le dit', async ({ page }) => {
  const pad = await fakeGamepad(page);
  const { errors } = await open(page, COINS, coinsGame());
  await pad.plug();
  await pad.sticks({ left: [0, 1] });
  await pad.unplug();
  await expect(page.getByTestId('pause-why')).toHaveText('La manette n’est plus branchée.');
  // Le clavier prend le relais, et la manette perdue ne tire plus le héros.
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('pause')).toHaveCount(0);
  await expect(page.getByTestId('play-end')).toBeHidden();
  // Plus personne ne lit de manette.
  const reads = await pad.reads();
  await page.waitForTimeout(300);
  expect(await pad.reads()).toBe(reads);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pause-help')).toContainText('Flèches ou ZQSD');
  await expect(page.getByTestId('pause-why')).toBeHidden();
  expect(errors).toEqual([]);
});

test('14n-3 · en pause, la musique attend, et le son se coupe aussi de là', async ({ page }) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    const w = window as unknown as { contexts: AudioContext[] };
    w.contexts = [];
    const Real = window.AudioContext;
    window.AudioContext = class extends Real {
      constructor() {
        super();
        w.contexts.push(this);
      }
    };
  });
  const state = () => page.evaluate(() => (window as unknown as { contexts: AudioContext[] }).contexts.map((c) => c.state));
  const { errors } = await open(page, SOUND_GAME, soundGame());
  await expect.poll(state).toEqual(['running']);
  await page.getByTestId('play-pause').click();
  await expect.poll(state).toEqual(['suspended']);
  await page.getByTestId('pause-mute').click();
  await expect(page.getByTestId('pause-mute')).toHaveText('🔇 Remettre le son');
  await expect(page.getByTestId('play-mute')).toHaveAttribute('aria-pressed', 'true');
  expect(await state(), 'un clic dans la pause ne réveille pas le son').toEqual(['suspended']);
  // Le concert ne finit pas pendant la pause.
  await page.waitForTimeout(2500);
  await expect(page.getByTestId('play-end')).toBeHidden();
  await page.getByTestId('pause-resume').click();
  await expect.poll(state).toEqual(['running']);
  expect(errors).toEqual([]);
});

test('14n-3 · une visite aussi : la pause mène aux salles et au retour', async ({ page }) => {
  const pad = await fakeGamepad(page);
  const { errors } = await open(page, LEVELS_GAMES.musee.name, levelsGame('musee'));
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('pause')).toBeVisible();
  // Rien à recommencer dans une visite ; la salle suivante est ouverte.
  await expect(page.getByTestId('pause-restart')).toHaveCount(0);
  await expect(page.getByTestId('pause-next')).toHaveText('Suivant ▶ Salle verte');
  await page.getByTestId('pause-next').click();
  await at(page, 'verte');
  await expect(page.getByTestId('pause')).toHaveCount(0);
  await pad.plug();
  await pad.press('start');
  await expect(page.getByTestId('pause-help')).toContainText('stick ou croix pour tourner autour');
  await pad.press('start');
  await expect(page.getByTestId('pause')).toHaveCount(0);
  await pad.press('a');
  await at(page, 'bleue');
  expect(errors).toEqual([]);
});

for (const [name, viewport] of [
  ['droit', { width: 360, height: 740 }],
  ['couché', { width: 740, height: 360 }],
] as const) {
  test(`14n-3 · sur un téléphone tenu ${name}, la pause tient dans l’image et ses boutons ne se couvrent pas`, async ({ browser }) => {
    const phone = await browser.newContext({ viewport, isMobile: true, hasTouch: true });
    const page = await phone.newPage();
    const { errors } = await open(page, LEVELS_GAMES.aventure.name, levelsGame('aventure'));
    await page.getByTestId('level-next').tap();
    await at(page, 'parc');
    const box = async (id: string) => (await page.getByTestId(id).boundingBox())!;
    const apart = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
    expect(apart(await box('play-pause'), await box('level-open'))).toBe(true);
    await page.getByTestId('play-pause').tap();
    await expect(page.getByTestId('pause')).toBeVisible();
    const frame = await box('player');
    const seen = ['pause-resume', 'pause-restart', 'pause-levels', 'pause-quit'];
    const boxes = await Promise.all(seen.map(box));
    for (const [i, b] of boxes.entries()) {
      expect(b.x >= frame.x && b.x + b.width <= frame.x + frame.width && b.y >= frame.y && b.y + b.height <= frame.y + frame.height, `${seen[i]} est dans l’image`).toBe(true);
      expect(b.height, `${seen[i]} se touche`).toBeGreaterThan(20);
      for (const other of boxes.slice(i + 1)) expect(apart(b, other)).toBe(true);
    }
    await page.getByTestId('pause-restart').tap();
    await expect(page.getByTestId('pause')).toHaveCount(0);
    expect(errors).toEqual([]);
    await phone.close();
  });
}
