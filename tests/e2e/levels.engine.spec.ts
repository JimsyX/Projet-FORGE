import { expect, test, type Page } from '@playwright/test';
import { LEVELS_GAMES, levelsGame } from '../android/levels-game.ts';
import { androidBridge, withoutWebgpu } from './android.ts';

// Les jeux à plusieurs niveaux (14n-1), joués par le lecteur universel de Boreal. Trois façons
// d'avancer, pour trois sortes de jeu : gagner ouvre le suivant (aventure), à la suite quoi qu'il
// arrive (mini-jeux), au choix du joueur (visite).

const BOREAL = 'http://localhost:4175/';

async function open(page: Page, kind: keyof typeof LEVELS_GAMES) {
  await withoutWebgpu(page);
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  const { name } = LEVELS_GAMES[kind];
  await page.goto(BOREAL);
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: `${name}.forgejeu`, mimeType: 'application/zip', buffer: Buffer.from(levelsGame(kind)) });
  await page.getByRole('button', { name: `Jouer à « ${name} »` }).click();
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  return errors;
}
const at = (page: Page, level: string) => expect(page.getByTestId('player')).toHaveAttribute('data-player-level', level);
const counter = (page: Page, id: number) => page.locator(`[data-testid="play-counter"][data-counter="${id}"]`);
async function replay(page: Page) {
  await page.getByTestId('play-replay').click();
  await expect(page.getByTestId('play-end')).toBeHidden();
}
/** Tient cette touche jusqu'à la fin de la partie. */
async function until(page: Page, key: 'ArrowRight' | 'ArrowLeft', win: boolean) {
  await page.keyboard.down(key);
  await expect(page.getByTestId('play-end')).toBeVisible({ timeout: 10_000 });
  await page.keyboard.up(key);
  await expect(page.getByTestId('play-end')).toHaveAttribute('data-win', String(win));
}
/** La couleur au milieu de l'image. */
async function centre(page: Page): Promise<[number, number, number]> {
  const box = (await page.locator('canvas.player-canvas').boundingBox())!;
  const png = await page.screenshot({ clip: { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2), width: 2, height: 2 } });
  return page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return [r!, g!, b!] as [number, number, number];
  }, png.toString('base64'));
}

test('14n-1 · aventure : gagner ouvre le suivant, le score continue, les vies repartent', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = await open(page, 'aventure');
  await at(page, 'intro');
  // L'introduction n'a rien à gagner : « Suivant » est là tout de suite. La suite est fermée.
  await expect(page.getByTestId('level-open')).toHaveText('☰ 1/3');
  await expect(page.getByTestId('play-counter')).toHaveCount(0);
  await page.getByTestId('level-open').click();
  const row = (id: string) => page.locator(`[data-testid="level-choice"][data-level="${id}"]`);
  await expect(row('cave')).toBeDisabled();
  await expect(row('cave')).toContainText('🔒');
  // Échap ferme la liste, pas le jeu.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('level-list')).toBeHidden();
  await page.getByTestId('level-next').click();
  await at(page, 'parc');

  // Perdu : on recommence le niveau, le suivant reste fermé.
  await expect(counter(page, 1)).toHaveAttribute('data-value', '0');
  await expect(page.getByTestId('level-next')).toBeHidden();
  await until(page, 'ArrowLeft', false);
  await expect(counter(page, 2)).toHaveAttribute('data-value', '2');
  await expect(page.getByTestId('play-next')).toBeHidden();
  await replay(page);
  await expect(counter(page, 2)).toHaveAttribute('data-value', '3');

  // Gagné : « Suivant » (choisi au clavier : Entrée suffit).
  await until(page, 'ArrowRight', true);
  await expect(page.getByTestId('play-next')).toHaveText('Suivant ▶ La cave');
  await expect(page.getByTestId('play-next')).toBeFocused();
  await page.waitForTimeout(600);
  await page.keyboard.press('Enter');
  await at(page, 'cave');
  await expect(page.getByTestId('level-open')).toHaveText('☰ 3/3');
  // Le score a continué ; les vies, non. « Rejouer » revient à l'entrée du niveau.
  await expect(counter(page, 1)).toHaveAttribute('data-value', '1');
  await expect(counter(page, 2)).toHaveAttribute('data-value', '3');
  await until(page, 'ArrowLeft', false);
  await replay(page);
  await expect(counter(page, 1)).toHaveAttribute('data-value', '1');

  // Le dernier niveau gagné : le jeu est fini, et peut recommencer du début.
  await until(page, 'ArrowRight', true);
  await expect(counter(page, 1)).toHaveAttribute('data-value', '2');
  await expect(page.getByTestId('play-last')).toBeVisible();
  await expect(page.getByTestId('play-next')).toBeHidden();
  await page.getByTestId('play-restart-game').click();
  await at(page, 'intro');
  await page.getByTestId('level-next').click();
  await expect(counter(page, 1)).toHaveAttribute('data-value', '0');
  expect(errors).toEqual([]);
});

test('14n-1 · mini-jeux : on continue, gagné ou perdu', async ({ page }) => {
  test.setTimeout(60_000);
  const errors = await open(page, 'minijeux');
  await at(page, 'un');
  await expect(page.getByTestId('level-next')).toBeHidden();
  await until(page, 'ArrowLeft', false);
  await page.getByTestId('play-next').click();
  await at(page, 'deux');
  // La liste ouverte, le jeu attend, même si l'on quitte la page un instant : le héros, lancé vers la pièce,
  // n'avance plus. Tout se passe dans le même instant de la page : la pièce n'est qu'à une demi-seconde, et une
  // machine lente ouvrirait la liste trop tard.
  const arrow = (type: 'keydown' | 'keyup') => document.body.dispatchEvent(new KeyboardEvent(type, { key: 'ArrowRight', code: 'ArrowRight', bubbles: true }));
  await page.evaluate(`(${arrow})('keydown'); document.querySelector('[data-testid="level-open"]').click(); document.dispatchEvent(new Event('visibilitychange'));`);
  await expect(page.getByTestId('level-list')).toBeVisible();
  await page.waitForTimeout(2000);
  await expect(page.getByTestId('play-end')).toBeHidden();
  // La liste fermée, le héros, toujours lancé, repart et trouve la pièce.
  await page.getByTestId('level-close').click();
  await expect(page.getByTestId('play-end')).toHaveAttribute('data-win', 'true', { timeout: 10_000 });
  await page.evaluate(`(${arrow})('keyup')`);
  await expect(counter(page, 1)).toHaveAttribute('data-value', '1');
  await expect(page.getByTestId('play-last')).toBeVisible();
  // Un niveau déjà ouvert se rejoue depuis la liste.
  await page.getByTestId('level-open').click();
  await page.locator('[data-testid="level-choice"][data-level="un"]').click();
  await at(page, 'un');
  await expect(counter(page, 1)).toHaveAttribute('data-value', '0');
  await expect(page.getByTestId('play-end')).toBeHidden();
  expect(errors).toEqual([]);
});

test('14n-1 · visite : toutes les salles sont ouvertes, et chacune montre la sienne', async ({ page }) => {
  test.setTimeout(60_000);
  const errors = await open(page, 'musee');
  const strongest = async () => {
    const c = await centre(page);
    return c.indexOf(Math.max(...c));
  };
  await expect.poll(strongest).toBe(0);
  await page.getByTestId('level-open').click();
  await page.locator('[data-testid="level-choice"][data-level="bleue"]').click();
  await at(page, 'bleue');
  await expect.poll(strongest).toBe(2);
  await expect(page.getByTestId('level-next')).toBeHidden();
  await page.getByTestId('level-open').click();
  await page.locator('[data-testid="level-choice"][data-level="rouge"]').click();
  await page.getByTestId('level-next').click();
  await at(page, 'verte');
  await expect.poll(strongest).toBe(1);
  expect(errors).toEqual([]);
});

test('14n-1 : dans l’application Android, l’aventure se joue au doigt jusqu’au bout (les points de l’émulateur)', async ({ browser }) => {
  test.setTimeout(90_000);
  const screen = { width: 915, height: 412 };
  const context = await browser.newContext({ viewport: screen, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await withoutWebgpu(page);
  await androidBridge(page, true);
  await page.route('**/jeu.forgejeu', (route) => route.fulfill({ status: 200, contentType: 'application/zip', body: Buffer.from(levelsGame('aventure')) }));
  const logs: string[] = [];
  const errors: string[] = [];
  page.on('console', (m) => (m.type() === 'error' ? errors.push(m.text()) : logs.push(m.text())));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(BOREAL);
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });

  // Le même calcul que « game_point » dans tests/android/emulator.sh, qui ne voit pas la page.
  const vw = Math.min(screen.width, (screen.height * 16) / 9);
  const vh = (vw * 9) / 16;
  const point = (fx: number, dx: number, fy: number, dy: number) => ({ x: Math.round((screen.width - vw) / 2 + fx * vw + dx), y: Math.round((screen.height - vh) / 2 + fy * vh + dy) });
  const cdp = await context.newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchEnd', touchPoints: { x: number; y: number }[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const win = async (score: number) => {
    await touch('touchStart', [point(0, 141.4, 1, -82)]);
    await expect.poll(() => logs, { timeout: 10_000 }).toContain(`forge-lecteur: partie : Score=${score} Vies=3 · fin : gagné (Trouvé !)`);
    await touch('touchEnd', []);
  };
  const tap = ({ x, y }: { x: number; y: number }) => page.touchscreen.tap(x, y);

  await tap(point(0.5, 0, 1, -32));
  await expect.poll(() => logs).toContain('forge-lecteur: niveau 2/3 (Le parc), 0 modèle(s), 0 illisible(s)');
  await win(1);
  await tap(point(0.5, 0, 0.5, 0));
  await expect.poll(() => logs).toContain('forge-lecteur: niveau 3/3 (La cave), 0 modèle(s), 0 illisible(s)');
  await win(2);
  await expect(page.getByTestId('play-restart-game')).toBeVisible();
  // Le moteur n'a démarré qu'une fois.
  expect(logs.filter((l) => l.startsWith('forge-lecteur: prêt'))).toHaveLength(1);
  // Rien ne recouvre le bouton de la photo.
  const photo = (await page.getByTestId('player-photo').boundingBox())!;
  const list = (await page.getByTestId('level-open').boundingBox())!;
  expect(list.y + list.height).toBeLessThan(photo.y);
  expect(errors).toEqual([]);
  await context.close();
});
