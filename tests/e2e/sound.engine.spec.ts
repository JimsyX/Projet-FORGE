import { test, expect, type Page } from '@playwright/test';
import { SOUND_FILES, SOUND_GAME, soundGame } from '../android/sound-game.ts';
import { androidBridge, withoutWebgpu } from './android.ts';

// Les sons (14j), joués par le lecteur universel de Boreal. Le critère de sortie de 14j : un son
// arrive au bon moment (le même pas que le texte de la règle) et du bon côté (on mesure ce qui sort
// vraiment, oreille gauche et oreille droite, avec un analyseur Web Audio).

const BOREAL = 'http://localhost:4175/';

interface Heard {
  starts: { t: number; loop: boolean; frames: number; rate: number }[];
  levels: { t: number; l: number; r: number }[];
  messages: { t: number; text: string }[];
}

/** Écoute ce que la page fait entendre : chaque son lancé, le niveau de chaque oreille, chaque texte. */
const listen = (page: Page) =>
  page.addInitScript(() => {
    const heard = { starts: [], levels: [], messages: [] } as unknown as Heard;
    (window as unknown as { __heard: Heard }).__heard = heard;
    const connect = AudioNode.prototype.connect as (this: AudioNode, ...args: unknown[]) => unknown;
    const taps = new WeakMap<BaseAudioContext, { l: AnalyserNode; r: AnalyserNode; mix: GainNode }>();
    let tap: { l: AnalyserNode; r: AnalyserNode } | null = null;
    AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
      if (args[0] instanceof AudioDestinationNode) {
        const ctx = this.context;
        let t = taps.get(ctx);
        if (!t) {
          // Comme les haut-parleurs : un son mono va dans les deux oreilles.
          const mix = ctx.createGain();
          mix.channelCount = 2;
          mix.channelCountMode = 'explicit';
          mix.channelInterpretation = 'speakers';
          const split = ctx.createChannelSplitter(2);
          const l = ctx.createAnalyser();
          const r = ctx.createAnalyser();
          connect.call(mix, split);
          connect.call(split, l, 0);
          connect.call(split, r, 1);
          t = { l, r, mix };
          taps.set(ctx, t);
          tap = t;
        }
        connect.call(this, t.mix);
      }
      return connect.apply(this, args);
    } as typeof AudioNode.prototype.connect;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args: Parameters<typeof start>) {
      heard.starts.push({ t: performance.now(), loop: this.loop, frames: this.buffer?.length ?? 0, rate: this.buffer?.sampleRate ?? 0 });
      return start.apply(this, args);
    };
    const data = new Float32Array(1024);
    const rms = (a: AnalyserNode) => {
      a.getFloatTimeDomainData(data);
      let sum = 0;
      for (const x of data) sum += x * x;
      return Math.sqrt(sum / data.length);
    };
    let said = '';
    const sample = () => {
      const now = performance.now();
      if (tap) heard.levels.push({ t: now, l: rms(tap.l), r: rms(tap.r) });
      const text = document.querySelector('[data-testid="play-message"]')?.textContent ?? '';
      if (text !== said) heard.messages.push({ t: now, text: (said = text) });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });

const heardOf = (page: Page) => page.evaluate(() => (window as unknown as { __heard: Heard }).__heard);

/** Le niveau moyen de chaque oreille pendant un son (en laissant passer le tout début). */
function ears(h: Heard, from: number, ms: number) {
  const window = h.levels.filter((s) => s.t >= from + 60 && s.t <= from + ms);
  const mean = (k: 'l' | 'r') => window.reduce((a, s) => a + s[k], 0) / Math.max(1, window.length);
  return { l: mean('l'), r: mean('r'), samples: window.length };
}

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

/** Les sons de la partie, dans l'ordre : au bon moment, du bon côté. */
async function checkConcert(page: Page) {
  await expect(page.getByTestId('play-end')).toBeVisible({ timeout: 30_000 });
  const h = await heardOf(page);
  const when = (text: string) => h.messages.find((m) => m.text === text)?.t ?? Number.NaN;
  const [left, right, gong, music] = h.starts;
  expect(h.starts).toHaveLength(4);
  // Entiers : le moteur a décodé chaque fichier, Web Audio a reçu toutes les notes.
  expect(left).toMatchObject({ loop: false, frames: Math.round((22_050 * SOUND_FILES.bip.ms) / 1000), rate: 22_050 });
  expect(right!.frames).toBe(left!.frames);
  expect(gong).toMatchObject({ loop: false, frames: Math.round((22_050 * SOUND_FILES.gong.ms) / 1000) });
  expect(music).toMatchObject({ loop: true, frames: Math.round((22_050 * SOUND_FILES.air.ms) / 1000) });
  // Au bon moment : dans la même image que le texte de sa règle (à une image près).
  for (const [s, text] of [[left, 'Gauche'], [right, 'Droite'], [gong, 'Partout'], [music, 'Musique']] as const) {
    expect(Math.abs(s!.t - when(text)), `${text} : le son et le texte`).toBeLessThan(60);
  }
  expect(right!.t - left!.t).toBeGreaterThan(900);
  expect(right!.t - left!.t).toBeLessThan(1100);
  // Du bon côté : on mesure ce qui sort, oreille par oreille.
  const l = ears(h, left!.t, 350);
  const r = ears(h, right!.t, 350);
  const g = ears(h, gong!.t, 400);
  expect(l.samples).toBeGreaterThan(5);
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
  test.setTimeout(90_000);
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
  await expect(page.getByTestId('play-message')).toHaveText('Musique', { timeout: 10_000 });
  await page.waitForTimeout(300);
  await mute.click();
  await expect(mute).toHaveAttribute('aria-pressed', 'true');
  const h = await checkConcert(page);
  const music = h.starts[3]!;
  const playing = ears(h, music.t, 250);
  expect(playing.l).toBeGreaterThan(0.01);
  const mutedAt = await page.evaluate(() => (window as unknown as { __heard: Heard }).__heard.levels.at(-1)!.t);
  const after = h.levels.filter((s) => s.t > mutedAt - 200 && s.t <= mutedAt);
  expect(after.length).toBeGreaterThan(3);
  expect(after.every((s) => s.l < 0.001 && s.r < 0.001), 'son coupé').toBe(true);
  // Le choix est retenu sur l'appareil.
  expect(await page.evaluate(() => localStorage.getItem('forge.jeu.muet'))).toBe('1');
  expect(errors).toEqual([]);
});

test('14j : sur un téléphone Android, le premier toucher ouvre le son, à gauche puis à droite', async ({ browser }) => {
  test.setTimeout(90_000);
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
