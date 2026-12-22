import { test, expect, type Page } from '@playwright/test';
import { SOUND_FILES, SOUND_GAME, soundGame } from '../android/sound-game.ts';
import { androidBridge, withoutWebgpu } from './android.ts';
import { audioNow, ears, heardOf, listen, untilSaid } from './audio.ts';

// Les sons (14j), joués par le lecteur universel de Boreal. Le critère de sortie de 14j : un son
// arrive au bon moment (le même pas que le texte de la règle) et du bon côté (on mesure ce qui sort
// vraiment, oreille gauche et oreille droite, avec un analyseur Web Audio).

const BOREAL = 'http://localhost:4175/';

// Une fenêtre plus petite (même forme, 16:9, donc même cadrage et même place des sons) : la carte
// logicielle de la CI dessine moins.
test.use({ viewport: { width: 960, height: 540 } });

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

/** Les sons de la partie, dans l'ordre : au bon moment, du bon côté. */
async function checkConcert(page: Page) {
  await expect(page.getByTestId('play-end')).toBeVisible({ timeout: 60_000 });
  const h = await heardOf(page);
  const when = (text: string) => h.messages.find((m) => m.text === text)?.t ?? Number.NaN;
  const [left, right, gong, music] = h.starts;
  expect(h.starts).toHaveLength(4);
  // Entiers : le moteur a décodé chaque fichier, Web Audio a reçu toutes les notes.
  expect(left).toMatchObject({ loop: false, frames: Math.round((22_050 * SOUND_FILES.bip.ms) / 1000), rate: 22_050 });
  expect(right!.frames).toBe(left!.frames);
  expect(gong).toMatchObject({ loop: false, frames: Math.round((22_050 * SOUND_FILES.gong.ms) / 1000) });
  expect(music).toMatchObject({ loop: true, frames: Math.round((22_050 * SOUND_FILES.air.ms) / 1000) });
  // Au bon moment : lancé dans la même image que le texte de sa règle, quelle que soit la durée
  // d'une image (le texte est noté à l'instant où il change, juste après le son).
  for (const [s, text] of [[left, 'Gauche'], [right, 'Droite'], [gong, 'Partout'], [music, 'Musique']] as const) {
    const gap = when(text) - s!.t;
    expect(gap, `${text} : le texte juste après le son`).toBeGreaterThanOrEqual(0);
    expect(gap, `${text} : le son et le texte`).toBeLessThan(20);
  }
  // Une seconde de jeu entre les deux : jamais moins en vrai temps. Plus, sur un appareil lent (la
  // carte logicielle de la CI) : le moteur abandonne le temps perdu plutôt que de figer l'image.
  expect(right!.t - left!.t).toBeGreaterThan(900);
  // Du bon côté : on mesure ce qui sort, oreille par oreille.
  const l = ears(h, left!.at, 350);
  const r = ears(h, right!.at, 350);
  const g = ears(h, gong!.at, 400);
  // Des tranches de 10 ms d'horloge audio, sans trou, quoi que fasse la page (32 attendues ici).
  expect(l.samples).toBeGreaterThan(28);
  expect(l.l, 'le bip de gauche s’entend à gauche').toBeGreaterThan(1.25 * l.r);
  expect(r.r, 'le bip de droite s’entend à droite').toBeGreaterThan(1.25 * r.l);
  // (La caméra regarde la scène un peu de côté : le haut-parleur de droite est plus près, donc
  // plus fort et plus à droite que celui de gauche n'est à gauche. Mesuré : 1,39 et 1,67.)
  // Assez fort : à cette distance de la caméra, un son s'entend encore bien.
  expect(l.l).toBeGreaterThan(0.1);
  // Partout pareil : les deux oreilles autant.
  expect(g.l).toBeGreaterThan(0.01);
  expect(g.l / g.r).toBeGreaterThan(0.9);
  expect(g.l / g.r).toBeLessThan(1.1);
  return h;
}

test('14j · critère de sortie : chaque son au bon moment, du bon côté ; la musique se coupe (ordinateur)', async ({ page }) => {
  test.setTimeout(150_000);
  await withoutWebgpu(page);
  await listen(page);
  const errors = watch(page);
  await page.goto(BOREAL);
  await page.getByLabel('Jeu ou archive de Forge').setInputFiles({ name: `${SOUND_GAME}.forgejeu`, mimeType: 'application/zip', buffer: Buffer.from(soundGame()) });
  // « Jouer » est un geste : le son part dès le début de la partie.
  await page.getByRole('button', { name: `Jouer à « ${SOUND_GAME} »` }).click();
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  const mute = page.getByTestId('play-mute');
  await expect(mute).toHaveAttribute('aria-label', 'Couper le son');
  // Pendant la musique : 🔇 coupe tout (la partie, elle, continue).
  await untilSaid(page, 'Musique', 30_000);
  await page.waitForTimeout(300);
  await mute.click();
  await expect(mute).toHaveAttribute('aria-pressed', 'true');
  const mutedAt = await audioNow(page);
  const h = await checkConcert(page);
  const music = h.starts[3]!;
  const playing = ears(h, music.at, 250);
  expect(playing.l).toBeGreaterThan(0.01);
  // Tout ce qui suit 🔇 (heure audio), quel que soit le moment où cette machine a pu l'appuyer.
  const silence = async () => (await heardOf(page)).levels.filter((s) => s.at > mutedAt + 50);
  await expect.poll(async () => (await silence()).length).toBeGreaterThan(45);
  const after = await silence();
  expect(after.every((s) => s.l < 0.001 && s.r < 0.001), 'son coupé').toBe(true);
  // Le choix est retenu sur l'appareil.
  expect(await page.evaluate(() => localStorage.getItem('forge.jeu.muet'))).toBe('1');
  expect(errors).toEqual([]);
});

test('14j : sur un téléphone Android, le premier toucher ouvre le son, à gauche puis à droite', async ({ browser }) => {
  test.setTimeout(150_000);
  const context = await browser.newContext({ viewport: { width: 915, height: 412 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await withoutWebgpu(page);
  await androidBridge(page, true);
  await listen(page);
  await page.route('**/jeu.forgejeu', (route) => route.fulfill({ status: 200, contentType: 'application/zip', body: Buffer.from(soundGame()) }));
  const errors = watch(page);
  await page.goto(BOREAL);
  await expect(page.getByTestId('player')).toHaveAttribute('data-player-state', 'ready', { timeout: 20_000 });
  // Le jeu s'ouvre seul (sans geste) : le premier toucher, avant le premier son, ouvre le son.
  await page.touchscreen.tap(450, 200);
  await checkConcert(page);
  expect(errors).toEqual([]);
  await context.close();
});
