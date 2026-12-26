import { existsSync } from 'node:fs';
import { brotliCompressSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { packZip } from '../../packages/web-app/test/zip.ts';
import { flashGame, loveFiles, loveGame, loveTrials, scratchGame } from '../../packages/web-app/test/played.ts';
import { inFrontOfGame } from './android.ts';
import { decodePng } from './png.ts';
import { alertsOf, HOSTILE_RESULTS, hostileApp, neighbour, playSquares, trialApp, trialResults, zipFile } from './web-app.ts';

// La boîte des jeux web (15-1) dans les trois familles de navigateurs : Chromium, Firefox et WebKit (Safari,
// donc aussi tous les navigateurs d'un iPhone). Les mêmes essais de technologies, et le même jeu hostile : la
// boîte est tenue par le navigateur, elle doit donc être éprouvée dans chacun.
//
// Comme web-page.browsers.spec.ts : sauté, en le disant, si un navigateur n'est pas installé ; jamais en CI.

/** Ce qui se passe dans le jeu ouvert, pour comprendre un échec là où l'on ne peut pas regarder. */
async function insideGame(page: Page): Promise<string[]> {
  const said: string[] = [];
  const view = page.getByTestId('web-player');
  const soon = <T>(work: Promise<T>) => Promise.race([work.catch((e) => `échec : ${String(e).slice(0, 300)}`), new Promise<string>((done) => setTimeout(() => done('sans réponse après 5 s'), 5_000))]);
  const ask = async (what: string, code: string) => said.push(`${what} : ${JSON.stringify(await soon(page.frameLocator('[data-testid="web-player"] iframe').locator('body').evaluate((_, c) => (0, eval)(c) as unknown, code)))}`);
  /** Les couleurs de l'image, et combien de points chacune couvre. */
  const colors = async (what: string) => {
    const image = decodePng((await soon(view.screenshot())) as Buffer);
    const count = new Map<string, number>();
    for (let y = 5; y < image.height; y += 10) for (let x = 5; x < image.width; x += 10) count.set(image.pixel(x, y).join(), (count.get(image.pixel(x, y).join()) ?? 0) + 1);
    said.push(`${what} : ${[...count].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([color, n]) => `${color} × ${n}`).join(' ; ')}`);
  };
  const scratch = "typeof game === 'undefined' || !game.vm ? null : ";
  await ask('texte', 'document.body.innerText.slice(0, 400)');
  await ask('images', "[...document.querySelectorAll('canvas')].map((c) => [c.width, c.height, JSON.stringify(c.getBoundingClientRect())])");
  await ask('Scratch', `${scratch}JSON.stringify({ persos: game.vm.runtime.targets.map((t) => [t.x, t.y]), marche: !!game.vm.runtime._steppingInterval, son: game.vm.runtime.audioEngine?.audioContext?.state, perdu: game.vm.renderer.gl.isContextLost(), erreur: game.vm.renderer.gl.getError(), dessins: game.vm.renderer._allSkins.filter(Boolean).map((s) => [s.constructor.name, s.size]) })`);
  await colors('couleurs').catch((e) => said.push(String(e)));
  await ask('redessiné', `${scratch}(() => { const r = game.vm.renderer; r.dirty = true; r.draw(); const p = new Uint8Array(4); r.gl.readPixels(5, 5, 1, 1, r.gl.RGBA, r.gl.UNSIGNED_BYTE, p); return [...p]; })()`);
  await colors('couleurs après').catch((e) => said.push(String(e)));
  await ask('sans arrêt', `${scratch}(() => { const again = () => { game.vm.renderer.dirty = true; game.vm.renderer.draw(); requestAnimationFrame(again); }; again(); return true; })()`);
  await page.waitForTimeout(1_000);
  await colors('couleurs en redessinant sans arrêt').catch((e) => said.push(String(e)));
  return said;
}

const ENGINES = ['chromium', 'firefox', 'webkit'] as const;

for (const engine of ENGINES) {
  test(`15-1 · ${engine} : un jeu web se joue, garde sa progression, et ne sort pas de sa boîte`, async ({ playwright }) => {
    test.setTimeout(180_000);
    test.skip(!process.env.CI && !existsSync(playwright[engine].executablePath()), `pas installé ici : ${engine}`);
    const browser = await playwright[engine].launch({
      headless: engine === 'chromium',
      args: engine === 'chromium' ? ['--enable-unsafe-swiftshader'] : [],
      ...(engine === 'firefox' ? { firefoxUserPrefs: { 'webgl.force-enabled': true } } : {}),
    });
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    // Firefox et WebKit ne se lancent pas toujours là où l'on écrit : en cas d'échec, l'essai dit ce que la page a vu.
    const seen: string[] = [];
    page.on('pageerror', (e) => seen.push(`erreur : ${e}`));
    page.on('console', (m) => m.type() === 'error' && seen.push(`console : ${m.text()}`));
    page.on('request', (r) => !r.url().startsWith('blob:') && seen.push(`demande : ${r.url()}`));
    page.on('requestfinished', (r) => !r.url().startsWith('blob:') && seen.push(`reçu : ${r.url()}`));
    page.on('requestfailed', (r) => !r.url().startsWith('blob:') && seen.push(`refusé : ${r.url()} (${r.failure()?.errorText})`));
    const explain = async (e: Error) => {
      throw new Error([e.message, 'La page a vu :', ...seen.slice(-25), 'Dans le jeu :', ...(await insideGame(page))].join('\n'));
    };
    const add = async (bytes: Uint8Array, name: string, file = 'essai.zip') => {
      await page.goto('http://localhost:4175/');
      await page.getByLabel('Jeu web (.zip, .html), Flash (.swf), LÖVE (.love), Scratch (.sb3), jeu ou archive de Forge').setInputFiles(zipFile(bytes, file));
      await expect(page.getByRole('status')).toContainText(`« ${name} » rejoint la ludothèque`).catch(explain);
      await page.getByRole('button', { name: `Jouer à « ${name} »` }).click();
    };
    const box = page.frameLocator('[data-testid="web-player"] iframe');
    const alerts = alertsOf(page);

    await test.step('le projet d’essai', async () => {
      await add((await trialApp()).zip, 'Essai & compagnie');
      expect(await trialResults(box)).toEqual([]);
      await box.getByRole('button', { name: '0 clic(s)' }).click();
      await page.getByRole('button', { name: '← Ludothèque' }).click();
      await expect(page.getByTestId('web-player')).toHaveCount(0);
      await page.reload();
      await page.getByRole('button', { name: /^Jouer à/ }).click();
      await expect(box.getByRole('button', { name: '1 clic(s)' })).toBeVisible({ timeout: 15_000 });
      // Sa base de données aussi est revenue : l'essai compare ses deux compteurs.
      expect(await trialResults(box)).toEqual([]);
    });

    await test.step('un fichier compressé pour l’hébergeur (Unity)', async () => {
      const code = new Uint8Array(brotliCompressSync('document.querySelector("p").textContent = "moteur prêt"'));
      await add(packZip({ 'index.html': '<title>Compressé</title><p></p><script src="Build/a.loader.js"></script><script src="Build/a.framework.js.br"></script>', 'Build/a.loader.js': '1', 'Build/a.framework.js.br': code }), 'Compressé');
      await expect(box.locator('p')).toHaveText('moteur prêt');
    });

    await test.step('en plein écran, le doigt et le clavier vont au jeu', async () => {
      // Le plein écran dans la page, comme sur un appareil qui n'a pas le vrai : Firefox attend un vrai bureau pour l'autre.
      await page.addInitScript(() => Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => false }));
      // Comme beaucoup de moteurs : le jeu garde le geste pour lui, et le navigateur ne lui donne alors pas le clavier.
      await add(new TextEncoder().encode(`<title>Clavier</title><p>?</p><script>
        const p = document.querySelector('p');
        for (const kind of ['touchstart', 'mousedown']) addEventListener(kind, (e) => e.preventDefault(), { passive: false });
        addEventListener('keydown', (e) => { p.textContent += e.key; });
      </script>`), 'Clavier', 'clavier.html');
      await expect(box.locator('p')).toHaveText('?');
      await page.getByRole('button', { name: '⛶ Plein écran' }).click();
      await expect(page.getByRole('button', { name: 'Quitter le plein écran' })).toBeVisible();
      expect(await inFrontOfGame(page)).toEqual([]);
      await page.keyboard.press('a');
      await expect(box.locator('p')).toHaveText('?a');
      await page.getByRole('button', { name: 'Quitter le plein écran' }).focus();
      await page.getByTestId('web-player').click();
      await page.keyboard.press('b');
      await expect(box.locator('p')).toHaveText('?ab');
    });

    // Flash et LÖVE (B2), Scratch (B3) : leurs lecteurs dessinent, entendent le clavier et la souris, et gardent la partie.
    for (const [file, bytes, name] of [
      ['carres.swf', flashGame(), 'carres'],
      ['carres.love', loveGame(), 'Carrés LÖVE'],
      ['Carres-Scratch.sb3', scratchGame(), 'Carres Scratch'],
    ] as const) {
      await test.step(file, async () => {
        await add(bytes, name, file);
        await playSquares(page, 1).catch(explain);
        await page.getByRole('button', { name: '← Ludothèque' }).click();
        await expect(page.getByTestId('web-player')).toHaveCount(0);
        await page.reload();
        await page.getByRole('button', { name: `Jouer à « ${name} »` }).click();
        await playSquares(page, 2).catch(explain);
      });
    }

    await test.step('les touches à l’écran (B4)', async () => {
      // La boîte ne sait pas quel appareil l'ouvre ; Boreal, si : ici, il croit avoir un écran tactile, et rien d'autre.
      await page.addInitScript(() => {
        const real = window.matchMedia.bind(window);
        window.matchMedia = (query) => (query.includes('coarse') ? ({ matches: true } as MediaQueryList) : real(query));
      });
      for (const [file, bytes, name] of [
        ['touche.swf', flashGame(), 'touche'],
        ['touche.love', packZip({ ...loveFiles, 'conf.lua': loveFiles['conf.lua'].replaceAll('Carrés', 'Touche') }), 'Touche LÖVE'],
        ['Touche-Scratch.sb3', scratchGame({ essai: 'touche' }), 'Touche Scratch'],
      ] as const) {
        await add(bytes, name, file);
        if (file === 'touche.swf') await box.getByRole('button', { name: 'Montrer les touches' }).click({ timeout: 20_000 });
        await playSquares(page, 1, { space: () => box.getByRole('button', { name: 'Espace', exact: true }).click({ delay: 200 }) }).catch(explain);
      }
      // Le jeu les reçoit comme d'un clavier.
      await add(new TextEncoder().encode(`<title>Écoute</title><p></p><script>
        for (const type of ['keydown', 'keypress', 'keyup']) addEventListener(type, (e) => { if (!e.repeat) document.querySelector('p').textContent += [type.slice(3), e.key, e.code, e.keyCode, e.which].join(',') + ' '; });
        addEventListener('pointerdown', () => { document.querySelector('p').textContent += 'doigt '; }); // e.key === 'x'
      </script>`), 'Écoute', 'ecoute.html');
      await box.getByRole('button', { name: 'Montrer les touches' }).click();
      await box.getByRole('button', { name: 'X', exact: true }).click();
      await expect(box.locator('p')).toHaveText('down,x,KeyX,88,88 press,x,KeyX,120,120 up,x,KeyX,88,88');
    });

    await test.step('ce qui manque au lecteur LÖVE', async () => {
      const said = page.waitForEvent('console', { predicate: (m) => /TOUT VA BIEN|RATÉ/.test(m.text()), timeout: 30_000 });
      await add(loveTrials(), 'Essais LÖVE', 'essais.love');
      expect((await said).text()).toBe('TOUT VA BIEN');
      await expect(box.getByText('Le jeu s’est arrêté.')).toBeVisible({ timeout: 10_000 });
      expect(alerts).toEqual([]);
    });

    await test.step('le jeu hostile', async () => {
      const there = await neighbour();
      await add(hostileApp(there.address), 'Voleur');
      const said = box.locator('#dit');
      await expect(said).toContainText('accueil', { timeout: 15_000 });
      expect(JSON.parse((await said.textContent())!)).toMatchObject(HOSTILE_RESULTS);
      // Parti vers le serveur voisin, il est ramené chez lui ; et le serveur n'a rien reçu.
      await expect(page.getByTestId('web-remark')).toContainText(new URL(there.address).host);
      await page.waitForTimeout(4_000);
      await expect(said).toContainText('accueil', { timeout: 10_000 });
      expect(page.url()).toBe('http://localhost:4175/');
      expect(there.got).toEqual([]);
      await there.close();
    });
    await browser.close();
  });
}
