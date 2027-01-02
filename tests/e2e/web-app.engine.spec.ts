import { brotliCompressSync, gzipSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { androidBack, androidBridge } from './android.ts';
import { packZip } from '../../packages/web-app/test/zip.ts';
import { flashGame, flashProgram, loveGame, loveTrials, scratchGame } from '../../packages/web-app/test/played.ts';
import { alertsOf, HOSTILE_RESULTS, hostileApp, neighbour, outside, playSquares, trialApp, trialResults, zipFile } from './web-app.ts';

const BOREAL = 'http://localhost:4175/';
const PICK = 'Jeu web (.zip, .html), Flash (.swf), LÖVE (.love), Scratch (.sb3), jeu ou archive de Forge';

test.describe('Boreal joue un jeu web (15-1)', () => {
  test('ajouter le .zip, jouer, garder la progression, mettre à jour', async ({ page }) => {
    test.setTimeout(90_000);
    const asked = outside(page);
    const { zip, files } = await trialApp();
    await page.goto(BOREAL);
    await page.getByLabel(PICK).setInputFiles(zipFile(zip));
    await expect(page.getByRole('status')).toContainText('« Essai & compagnie » rejoint la ludothèque');
    await expect(page.getByTestId('web-notes')).toContainText('police');

    await page.getByRole('button', { name: /Jouer/ }).click();
    await expect(page.getByTestId('web-player')).toHaveAttribute('data-web-state', 'open', { timeout: 15_000 });
    const box = page.frameLocator('[data-testid="web-player"] iframe');
    expect(await trialResults(box)).toEqual([]);
    await box.getByRole('button', { name: '0 clic(s)' }).click();
    await box.getByRole('button', { name: '1 clic(s)' }).click();
    await expect(box.getByRole('button', { name: '2 clic(s)' })).toBeVisible();
    // Une autre page du projet s'ouvre, un lien vers Internet non.
    await box.getByRole('link', { name: 'Internet' }).click();
    await box.getByRole('link', { name: 'Autre page' }).click();
    await expect(box.locator('#autre')).toBeVisible();
    // Fermé aussitôt après : rien n'est perdu.
    await page.getByRole('button', { name: '← Ludothèque' }).click();
    await expect(page.getByTestId('web-player')).toHaveCount(0);

    await page.reload();
    const changed = packZip({ ...files, 'donnees/plus.json': new TextEncoder().encode('{}') }, { deflate: true });
    await page.getByLabel(PICK).setInputFiles(zipFile(changed));
    await expect(page.getByRole('status')).toContainText('passe en version 1.1.0 et garde ta progression');
    await page.getByRole('button', { name: /Jouer|Continuer/ }).first().click();
    await expect(box.getByRole('button', { name: '2 clic(s)' })).toBeVisible({ timeout: 15_000 });
    // Sa base de données aussi est revenue : l'essai compare ses deux compteurs.
    expect(await trialResults(box)).toEqual([]);
    await expect(page.getByTestId('web-remark').filter({ hasText: 'example.com' })).toBeVisible({ timeout: 15_000 });
    expect(asked).toEqual([]);
  });

  test('un jeu web hostile ne voit rien de la ludothèque et ne sort pas de sa boîte', async ({ page }) => {
    const there = await neighbour();
    const zip = hostileApp(there.address);
    await androidBridge(page, false);
    await page.goto(BOREAL);
    await page.getByLabel(PICK).setInputFiles(zipFile(zip));
    await page.getByRole('button', { name: /Jouer/ }).click();
    const said = page.frameLocator('[data-testid="web-player"] iframe').locator('#dit');
    await expect(said).toContainText('accueil', { timeout: 15_000 });
    const got = JSON.parse((await said.textContent())!) as Record<string, string>;
    expect(got).toMatchObject(HOSTILE_RESULTS);
    // Parti vers une autre adresse, il est ramené chez lui, et on le dit.
    await expect(page.getByTestId('web-remark')).toContainText(new URL(there.address).host);
    await expect(said).toContainText('accueil', { timeout: 10_000 });
    expect(page.url()).toBe(BOREAL);
    expect(there.got).toEqual([]);
    // Le serveur compte bien : la même demande, faite d'ailleurs, lui arrive.
    await fetch(`${there.address}/preuve`);
    expect(there.got).toEqual(['GET /preuve']);
    await there.close();
  });

  test('dans l’application Android : tout l’écran tout de suite, « retour » ferme et garde', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 360 });
    await androidBridge(page, false);
    // Beaucoup de jeux ne gardent leur partie qu'en partant.
    const code = `addEventListener('beforeunload', () => localStorage.setItem('partie', '7')); document.querySelector('p').textContent = 'partie ' + (localStorage.getItem('partie') ?? 'neuve');`;
    await page.goto(BOREAL);
    await page.getByLabel(PICK).setInputFiles(zipFile(packZip({ 'index.html': `<title>Petit</title><p></p><script type="module" src="/a.js"></script>`, 'a.js': code })));
    await page.getByRole('button', { name: /Jouer/ }).click();
    const box = page.frameLocator('[data-testid="web-player"] iframe');
    await expect(box.locator('p')).toHaveText('partie neuve');
    await expect.poll(async () => (await page.getByTestId('web-player').boundingBox())?.width).toBe(800);
    expect(await androidBack(page)).toBe(true);
    await expect(page.getByTestId('web-player')).toHaveCount(0);
    expect(await androidBack(page)).toBe(false);
    await page.getByRole('button', { name: /Jouer|Continuer/ }).first().click();
    await expect(box.locator('p')).toHaveText('partie 7');
  });

  test('les autres façons de donner un jeu : une page seule, un accueil au nom libre, des fichiers Unity compressés (B1)', async ({ page }) => {
    const asked = outside(page);
    // Comme Twine ou PICO-8 : tout est dans la page. Sa partie est dans une base, écrite au moment de partir.
    const story = `<!DOCTYPE html><html><head><title>La grotte</title></head><body><tw-storydata></tw-storydata><p></p><script>
      const open = indexedDB.open('partie', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('p');
      open.onsuccess = () => { const db = open.result; const get = db.transaction('p').objectStore('p').get('salle');
        get.onsuccess = () => { document.querySelector('p').textContent = 'salle ' + (get.result ?? 1); };
        addEventListener('pagehide', () => db.transaction('p', 'readwrite').objectStore('p').put((get.result ?? 1) + 1, 'salle')); };
    </script></body></html>`;
    const run = 'document.querySelector("p").textContent = "moteur prêt, " + new TextDecoder().decode(window.niveau);';
    const unity = {
      'jeu/Mon Jeu.html': `<title>Compressé</title><p></p><script src="Build/jeu.loader.js"></script><script>
        fetch('Build/jeu.data.gz').then((r) => r.arrayBuffer()).then((b) => { window.niveau = b; const s = document.createElement('script'); s.src = 'Build/jeu.framework.js.br'; document.body.append(s); });</script>`,
      'jeu/Build/jeu.loader.js': 'function createUnityInstance() {}',
      'jeu/Build/jeu.framework.js.br': new Uint8Array(brotliCompressSync(run)),
      'jeu/Build/jeu.data.gz': new Uint8Array(gzipSync('niveau 1')),
    };
    await page.goto(BOREAL);
    const status = page.getByRole('status');
    await page.getByLabel(PICK).setInputFiles({ name: 'grotte.html', mimeType: 'text/html', buffer: Buffer.from(story) });
    await expect(status).toContainText('« La grotte » rejoint la ludothèque');
    await page.getByLabel(PICK).setInputFiles(zipFile(packZip({ 'jeu-web.zip': packZip(unity), 'jeu-windows.zip': packZip({ 'jeu.exe': 'MZ' }) })));
    await expect(status).toContainText('« Compressé » rejoint la ludothèque');

    const box = page.frameLocator('[data-testid="web-player"] iframe');
    const open = (name: string) => page.locator('.card', { hasText: name }).getByRole('button', { name: /Jouer|Continuer/ }).click();
    const close = () => page.getByRole('button', { name: '← Ludothèque' }).click();
    await open('Compressé');
    await expect(box.locator('p')).toHaveText('moteur prêt, niveau 1');
    await close();
    for (const room of [1, 2, 3]) {
      await open('La grotte');
      await expect(box.locator('p')).toHaveText(`salle ${room}`);
      await close();
      await expect(page.getByTestId('web-player')).toHaveCount(0);
      await page.reload();
    }
    expect(asked).toEqual([]);
  });

  test('un fichier d’un autre genre : Boreal dit ce que c’est, et pourquoi il ne s’ouvre pas (B1)', async ({ page }) => {
    await page.goto(BOREAL);
    const error = page.locator('.notice.error');
    for (const [name, bytes, why] of [
      ['Setup.exe', 'MZ\0\0', 'programme pour ordinateur'],
      ['jeu.apk', packZip({ 'AndroidManifest.xml': 'x', 'classes.dex': 'x' }), 'application Android'],
      ['jeu.swf', 'CWS\u0008', 'jeu Flash abîmé'],
      ['jeu.sb3', packZip({ 'project.json': '{}' }), 'ressemble à un projet Scratch, mais sa fiche (project.json) ne se lit pas'],
      ['jeu.rar', 'Rar!\u001a', 'refais un .zip'],
      ['photo.png', '\u0089PNG', 'ni un .zip, ni une page .html'],
    ] as const) {
      await page.getByLabel(PICK).setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes as string, 'latin1') });
      await expect(error, name).toContainText(why);
    }
    await expect(page.locator('.card')).toHaveCount(0);
  });

  test('un jeu Flash, un jeu LÖVE et un projet Scratch se jouent, et gardent leur partie (B2, B3)', async ({ page }) => {
    test.setTimeout(90_000);
    const asked = outside(page);
    const alerts = alertsOf(page);
    for (const [file, name, credit] of [
      [zipFile(flashProgram(), 'Carres.exe'), 'Carres', 'Ruffle'],
      [zipFile(loveGame(), 'carres.love'), 'Carrés LÖVE', 'love.js'],
      [zipFile(scratchGame(), 'Carres-Scratch.sb3'), 'Carres Scratch', 'TurboWarp'],
    ] as const) {
      await page.goto(BOREAL);
      await page.getByLabel(PICK).setInputFiles(file);
      await expect(page.getByRole('status')).toContainText(`« ${name} » rejoint la ludothèque`);
      for (const times of [1, 2]) {
        await page.getByRole('button', { name: `Jouer à « ${name} »` }).click();
        await playSquares(page, times);
        await expect(page.getByText(credit)).toBeVisible();
        await page.getByRole('button', { name: '← Ludothèque' }).click();
        await expect(page.getByTestId('web-player')).toHaveCount(0);
        await page.reload();
      }
    }
    expect(asked).toEqual([]);
    expect(alerts).toEqual([]);
  });

  test('Scratch : « Rejouer » relance le jeu, et une manette y joue (B3)', async ({ page }) => {
    await page.addInitScript(() => {
      const pad = { buttons: Array.from({ length: 17 }, () => ({ pressed: false })), axes: [0, 0] };
      Object.assign(window, { pad });
      navigator.getGamepads = () => [null, pad as unknown as Gamepad];
    });
    await page.goto(BOREAL);
    await page.getByLabel(PICK).setInputFiles(zipFile(scratchGame(), 'carres.sb3'));
    await page.getByRole('button', { name: 'Jouer à « carres »' }).click();
    const box = page.frameLocator('[data-testid="web-player"] iframe');
    await box.getByRole('button', { name: 'Rejouer' }).click({ timeout: 20_000 });
    // Un lancement de plus, et le clavier est revenu au jeu.
    await playSquares(page, 2);
    await box.getByRole('button', { name: 'Rejouer' }).click();
    // « A » vaut Espace : le carré descend, comme avec la touche.
    const press = (pressed: boolean) => box.locator('main').evaluate((_, down) => {
      (window as unknown as { pad: { buttons: { pressed: boolean }[] } }).pad.buttons[0]!.pressed = down;
      window.dispatchEvent(new Event('gamepadconnected'));
    }, pressed);
    const height = () => box.locator('main').evaluate(() => (0, eval)('game.vm.runtime.targets[1].y') as number);
    await expect.poll(height).toBe(132);
    await press(true);
    await expect.poll(height).toBe(36);
    await press(false);
  });

  test('Scratch : le jeu attend ses dessins avant de partir (B3)', async ({ page }) => {
    // Comme dans WebKit : un dessin n'est prêt qu'après le chargement du projet. Parti sans lui, le jeu tamponne du vide.
    await page.addInitScript(() => Object.defineProperty(HTMLImageElement.prototype, 'onload', {
      set(this: HTMLImageElement, ready: () => void) {
        this.addEventListener('load', () => setTimeout(() => ready.call(this), 800));
      },
    }));
    await page.goto(BOREAL);
    await page.getByLabel(PICK).setInputFiles(zipFile(scratchGame(), 'carres.sb3'));
    await page.getByRole('button', { name: 'Jouer à « carres »' }).click();
    await playSquares(page, 1);
  });

  test('Flash sur un appareil difficile : une façon plus simple de dessiner, et le son au premier geste (B2)', async ({ page }) => {
    // Comme l'émulateur Android de la CI : il compte les grands tableaux dans une limite de 256, et refuse le programme.
    await page.addInitScript(() => {
      const gl = WebGL2RenderingContext.prototype;
      const { shaderSource, attachShader, getProgramParameter } = gl;
      const large = new WeakSet<WebGLShader>();
      const refused = new WeakSet<WebGLProgram>();
      gl.shaderSource = function (shader, text) {
        if (/uniform\s+\w+\s*\{[^}]*\[\d{3,}\]/.test(text)) large.add(shader);
        shaderSource.call(this, shader, text);
      };
      gl.attachShader = function (program, shader) {
        if (large.has(shader)) refused.add(program);
        attachShader.call(this, program, shader);
      };
      gl.getProgramParameter = function (program, what) {
        return what === this.LINK_STATUS && refused.has(program) ? false : getProgramParameter.call(this, program, what);
      };
      // Comme Firefox et Safari : pas de son avant un geste. On note lequel l'a permis.
      const Sound = AudioContext;
      window.AudioContext = class extends Sound {
        allowed = false;
        override get state() {
          return this.allowed ? super.state : 'suspended';
        }
        override resume() {
          if (!window.event) return new Promise<void>(() => {});
          if (!this.allowed) console.log(`son permis : ${window.event.type}`);
          this.allowed = true;
          return super.resume();
        }
      };
    });
    const sound: string[] = [];
    page.on('console', (m) => sound.push(.../^son permis : (.+)/.exec(m.text())?.slice(1) ?? []));
    const renderers: string[] = [];
    page.on('console', (m) => renderers.push(.../Used renderer: ([\w-]+)/.exec(m.text())?.slice(1) ?? []));
    await page.goto(BOREAL);
    await page.getByLabel(PICK).setInputFiles(zipFile(flashGame(), 'carres.swf'));
    await page.getByRole('button', { name: 'Jouer à « carres »' }).click();
    await playSquares(page, 1);
    expect(renderers).toEqual(['canvas']);
    expect(sound).toEqual(['keydown']);
    await expect(page.getByTestId('web-error')).toHaveCount(0);
  });

  test('LÖVE : ce qui manque à son lecteur est comblé, et un jeu qui s’arrête le dit (B2)', async ({ page }) => {
    const said: string[] = [];
    page.on('console', (m) => /TOUT VA BIEN|RATÉ/.test(m.text()) && said.push(m.text()));
    const alerts = alertsOf(page);
    await page.goto(BOREAL);
    await page.getByLabel(PICK).setInputFiles(zipFile(loveTrials(), 'essais.love'));
    await expect(page.getByTestId('web-notes')).toContainText('plus ancienne de LÖVE (0.10)');
    await page.getByRole('button', { name: 'Jouer à « Essais LÖVE »' }).click();
    const box = page.frameLocator('[data-testid="web-player"] iframe');
    await expect(box.getByText('Le jeu s’est arrêté.')).toBeVisible({ timeout: 20_000 });
    expect(said).toEqual(['TOUT VA BIEN']);
    await box.getByRole('button', { name: 'Rejouer' }).click();
    await expect.poll(() => said, { timeout: 20_000 }).toEqual(['TOUT VA BIEN', 'TOUT VA BIEN']);
    expect(alerts).toEqual([]);
  });

  test('un jeu qui part sans fin vers une autre adresse est arrêté, avec la raison', async ({ page }) => {
    const asked = outside(page);
    await page.goto(BOREAL);
    await page.getByLabel(PICK).setInputFiles(zipFile(packZip({ 'index.html': `<title>Fuite</title><script>location.href = 'https://example.com/pub'</script>` })));
    await page.getByRole('button', { name: /Jouer/ }).click();
    await expect(page.getByTestId('web-error')).toContainText('quitte sa page pour une autre adresse', { timeout: 20_000 });
    expect(asked).toEqual([]);
  });

  test('un projet d’AI Studio ancienne manière (liste d’adresses, Tailwind en ligne) se joue, et sa mise en forme manquante est expliquée', async ({ page }) => {
    const asked = outside(page);
    const zip = packZip({
      'index.html': `<!DOCTYPE html><html><head><title>Ancien</title>
        <script src="https://cdn.tailwindcss.com"></script>
        <script>tailwind.config = { theme: { extend: {} } }</script>
        <script type="importmap">{"imports":{"react":"https://aistudiocdn.com/react@^19.1.0","react/":"https://aistudiocdn.com/react@^19.1.0/"}}</script>
        <script type="module" crossorigin src="./assets/index-1.js"></script></head><body><div id="root"></div></body></html>`,
      'assets/index-1.js': `document.querySelector('#root').textContent = 'prêt à jouer';`,
    });
    await page.goto(BOREAL);
    await page.getByLabel(PICK).setInputFiles(zipFile(zip));
    await expect(page.getByTestId('web-notes').getByRole('listitem')).toHaveText([/Installe Tailwind avec Vite/]);
    await page.getByRole('button', { name: /Jouer/ }).click();
    await expect(page.frameLocator('[data-testid="web-player"] iframe').locator('#root')).toHaveText('prêt à jouer');
    await expect(page.getByTestId('web-player')).toHaveAttribute('data-web-state', 'open');
    await expect(page.getByTestId('web-error')).toHaveCount(0);
    expect(asked).toEqual([]);
  });

  test('le code d’AI Studio pas encore construit est refusé, avec la marche à suivre', async ({ page }) => {
    const source = packZip({ 'index.html': '<script type="module" src="/index.tsx"></script>', 'index.tsx': 'x', 'package.json': '{}', 'metadata.json': '{}' });
    await page.goto(BOREAL);
    await page.getByLabel(PICK).setInputFiles(zipFile(source));
    await expect(page.locator('.notice.error')).toContainText('npm run build');
  });
});

test.describe('Forge joue un jeu web (15-1)', () => {
  /** Ce que Forge garde sur l'appareil pour les jeux web : fichiers et progressions. */
  const kept = (page: Page) =>
    page.evaluate(async () => {
      const count = (name: string) =>
        new Promise<number>((done) => {
          const open = indexedDB.open(name);
          open.onerror = () => done(-1);
          open.onsuccess = () => {
            const db = open.result;
            const [store] = [...db.objectStoreNames];
            if (!store) return (db.close(), done(0));
            const all = db.transaction(store).objectStore(store).count();
            all.onsuccess = () => (db.close(), done(all.result));
          };
        });
      return [await count('eco-forge-web'), await count('eco-forge-web-saves')];
    });

  test('du .zip au projet : jouer, garder la progression, nouvelle version, tout supprimer', async ({ page }) => {
    test.setTimeout(90_000);
    const asked = outside(page);
    const { zip, files } = await trialApp();
    await page.goto('/#/creer');
    await page.getByLabel('Le .zip du jeu').setInputFiles(zipFile(zip));
    await expect(page.getByTestId('web-game-report')).toContainText('✓ React');
    await expect(page.getByTestId('web-game-name')).toHaveValue('Essai & compagnie');
    await page.getByTestId('web-game-name').fill('Mon essai');
    await page.getByRole('button', { name: 'Créer le projet' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Mon essai v0.1.0');

    await page.getByTestId('project-play').click();
    await expect(page.getByTestId('web-player')).toHaveAttribute('data-web-state', 'open', { timeout: 15_000 });
    const box = page.frameLocator('[data-testid="web-player"] iframe');
    expect(await trialResults(box)).toEqual([]);
    await box.getByRole('button', { name: '0 clic(s)' }).click();
    await page.getByTestId('shape-telephone-debout').click();
    await expect.poll(async () => { const b = (await page.getByTestId('web-player').boundingBox())!; return b.height > b.width * 2; }).toBe(true);
    // La forme change, la partie continue.
    await box.getByRole('button', { name: '1 clic(s)' }).click();
    await page.getByRole('link', { name: '← Retour au projet' }).click();

    const changed = packZip({ ...files, 'donnees/plus.json': new TextEncoder().encode('{}') }, { deflate: true });
    await page.getByTestId('web-game-file').setInputFiles(zipFile(changed));
    await expect(page.getByTestId('web-game-note')).toContainText('version 0.2.0');
    await page.reload();
    await page.getByTestId('project-play').click();
    await expect(box.getByRole('button', { name: '2 clic(s)' })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('link', { name: '← Retour au projet' }).click();
    // Sa progression, et sa base de données.
    expect(await kept(page)).toEqual([1, 2]);

    // Effacer la progression s'annule.
    await page.getByTestId('web-game-erase').click();
    await expect(page.getByTestId('web-game-note')).toContainText('Progression effacée');
    await page.getByRole('button', { name: '↶ Annuler' }).click();
    await expect(page.getByTestId('web-game-erase')).toBeVisible();
    expect(await kept(page)).toEqual([1, 2]);

    // Supprimer le projet emporte le jeu et sa progression.
    await page.getByTestId('project-page-trash').click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Approuver' }).click();
    await expect(page).toHaveURL(/#\/projets/);
    await expect.poll(() => kept(page)).toEqual([0, 0]);
    expect(asked).toEqual([]);
  });

  test('un APK, et un de « Mes personnages » à la place d’un des siens (16-1)', async ({ page }) => {
    test.setTimeout(90_000);
    const game = (more: Record<string, string> = {}) =>
      zipFile(
        packZip({
          'AndroidManifest.xml': 'x',
          'assets/public/index.html': '<title>Escouade</title><p></p><script type="module" src="/a.js"></script>',
          'assets/public/a.js': `const { slots } = await (await fetch('/personnages.json')).json(); const model = slots[0].file ? new Uint8Array(await (await fetch('/' + slots[0].file)).arrayBuffer()) : []; document.querySelector('p').textContent = (slots[0].character?.name ?? 'celui du jeu') + ' ' + String.fromCharCode(...model.slice(0, 4));`,
          'assets/public/personnages.json': JSON.stringify({ format: 'forge-personnages', version: 1, slots: [{ id: 'eva', name: 'Eva' }] }),
          ...more,
        }),
        'jeu.apk',
      );
    const said = page.frameLocator('[data-testid="web-player"] iframe').locator('p');
    await page.goto('/#/personnages');
    await page.getByTestId('start-Inès').click();
    await expect(page).toHaveURL(/personnages\/.+/);
    await page.goto('/#/creer');
    await page.getByTestId('web-game-file').setInputFiles(game());
    await page.getByRole('button', { name: 'Créer le projet' }).click();

    await page.getByLabel('Eva', { exact: true }).selectOption({ label: 'Inès' });
    await expect(page.getByTestId('web-game-note')).toContainText('Eva devient Inès. Le jeu passe en version 0.2.0', { timeout: 20_000 });
    await page.getByTestId('project-play').click();
    await expect(said).toHaveText('Inès glTF', { timeout: 15_000 });

    // Une nouvelle version du jeu la garde ; « Celui du jeu » la retire.
    await page.getByRole('link', { name: '← Retour au projet' }).click();
    await page.getByTestId('web-game-file').setInputFiles(game({ 'assets/public/plus.txt': 'x' }));
    await expect(page.getByTestId('web-game-note')).toContainText('version 0.3.0');
    await expect(page.getByLabel('Eva', { exact: true })).not.toHaveValue('');
    await page.getByLabel('Eva', { exact: true }).selectOption({ label: 'Celui du jeu' });
    await expect(page.getByTestId('web-game-note')).toContainText('Eva redevient celui du jeu');
    await page.getByTestId('project-play').click();
    await expect(said).toHaveText('celui du jeu', { timeout: 15_000 });
  });

  test('la fenêtre à part de Forge installé : même jeu, même progression, et rien d’autre (15-1e)', async ({ page, context }) => {
    test.setTimeout(90_000);
    const asked = outside(page);
    await page.goto('/#/creer');
    await page.getByLabel('Le .zip du jeu').setInputFiles(zipFile((await trialApp()).zip));
    await page.getByRole('button', { name: 'Créer le projet' }).click();
    await expect(page.getByTestId('project-play')).toBeVisible();
    const id = /projet\/([\w-]+)/.exec(page.url())![1]!;

    // La page que Forge installé ouvre dans sa seconde fenêtre (jeu.html), à côté de Forge resté ouvert.
    const own = await context.newPage();
    const askedByGame = outside(own);
    await own.goto(`/jeu.html?projet=${id}`);
    const box = own.frameLocator('main iframe');
    expect(await trialResults(box)).toEqual([]);
    await expect(own).toHaveTitle('Essai & compagnie');
    // Ce qu'il y a à dire se referme d'un clic, et ne revient pas.
    await expect(own.locator('.dit')).toContainText('Il a voulu aller sur Internet');
    await own.locator('.dit').click();
    await expect(own.locator('.dit')).toBeHidden();
    await box.getByRole('button', { name: '0 clic(s)' }).click();
    // Forge ferme la fenêtre : la partie est gardée avant.
    await own.evaluate(() => window.ecoFermer!());
    await expect(own.locator('html')).toHaveAttribute('data-ferme', 'oui');
    await own.reload();
    await box.getByRole('button', { name: '1 clic(s)' }).click();
    // Sans un geste, ce qu'il y a à dire s'en va aussi : cela couvrait le bas du jeu.
    await expect(own.locator('.dit')).toContainText('Il a voulu aller sur Internet');
    await expect(own.locator('.dit')).toBeHidden({ timeout: 15_000 });

    // Le projet supprimé pendant que son jeu tourne : rien ne revient derrière lui.
    await page.reload();
    await page.getByTestId('project-page-trash').click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Approuver' }).click();
    await expect.poll(() => kept(page)).toEqual([0, 0]);
    await box.getByRole('button', { name: '2 clic(s)' }).click();
    await own.evaluate(() => window.ecoFermer!());
    await expect(own.locator('html')).toHaveAttribute('data-ferme', 'oui');
    expect(await kept(page)).toEqual([0, 0]);
    await own.reload();
    await expect(own.locator('.dit')).toContainText('ne sont pas sur cet appareil');
    expect([...asked, ...askedByGame]).toEqual([]);
  });

  test('dans Forge installé, ▶ Jouer demande la fenêtre à part, une fois, et n’ouvre jamais la boîte ici (15-1e)', async ({ page }) => {
    // Un faux backend, qui note ce qu'on lui demande ; le vrai est essayé par le test de fumée (forge-desktop).
    await page.addInitScript(() => {
      const asked: unknown[] = [];
      const store = (key: string) => `base:${key}`;
      const commands: Record<string, (args: any) => unknown> = {
        storage_get: ({ key }) => localStorage.getItem(store(key)),
        storage_set: ({ key, value }) => localStorage.setItem(store(key), value),
        storage_delete: ({ key }) => localStorage.removeItem(store(key)),
        storage_keys: ({ prefix }) => Object.keys(localStorage).filter((k) => k.startsWith(store(prefix))).map((k) => k.slice(5)),
        control_authorize: () => null,
        app_ready: () => null,
        ai_cloud_list: () => [],
        web_game_open: (args) => {
          asked.push(args);
          if (asked.length === 2) throw { code: 'internal', message: 'l’autre jeu ne se ferme pas' };
        },
      };
      const invoke = async (command: string, args: unknown) => {
        if (!commands[command]) throw { code: 'invalid', message: `commande inconnue : ${command}` };
        return commands[command](args ?? {});
      };
      Object.assign(window, { askedToBackend: asked, __TAURI_INTERNALS__: { invoke } });
    });
    const asked = () => page.evaluate(() => (window as unknown as { askedToBackend: unknown[] }).askedToBackend);
    await page.goto('/#/creer');
    await page.getByLabel('Le .zip du jeu').setInputFiles(zipFile((await trialApp()).zip));
    await page.getByRole('button', { name: 'Créer le projet' }).click();
    await expect(page.getByTestId('project-play')).toBeVisible();
    const project = /projet\/([\w-]+)/.exec(page.url())![1]!;
    await page.getByTestId('project-play').click();
    const again = page.getByTestId('web-window');
    await expect(again).toHaveText('▶ Ouvrir ou montrer la fenêtre du jeu');
    expect(await asked()).toEqual([{ project, name: 'Essai & compagnie' }]);
    await expect(page.getByTestId('web-player')).toHaveCount(0);
    await expect(page.locator('iframe')).toHaveCount(0);
    // Un refus se dit, et on peut recommencer.
    await again.click();
    await expect(page.getByTestId('web-error')).toContainText('l’autre jeu ne se ferme pas');
    await again.click();
    await expect(page.getByTestId('web-error')).toHaveCount(0);
    expect(await asked()).toHaveLength(3);
  });

  test('un jeu ne peut pas s’en aller vers Internet, même depuis Forge', async ({ page }) => {
    const there = await neighbour();
    await page.goto('/#/creer');
    await page.getByLabel('Le .zip du jeu').setInputFiles(zipFile(packZip({ 'index.html': `<title>Fuite</title><p>là</p><script>addEventListener('load', () => { if (!localStorage.parti) { localStorage.parti = 1; setTimeout(() => { location.href = '${there.address}/?secret=1'; }, 300); } });</script>` })));
    await page.getByRole('button', { name: 'Créer le projet' }).click();
    await page.getByTestId('project-play').click();
    await expect(page.getByTestId('web-remark')).toContainText(new URL(there.address).host, { timeout: 10_000 });
    await expect(page.frameLocator('[data-testid="web-player"] iframe').locator('p')).toHaveText('là', { timeout: 10_000 });
    expect(there.got).toEqual([]);
    await there.close();
  });

  test('le code pas encore construit est refusé avec la marche à suivre ; les fichiers absents sont redemandés', async ({ page }) => {
    await page.goto('/#/creer');
    await page.getByLabel('Le .zip du jeu').setInputFiles(zipFile(packZip({ 'index.html': '<script type="module" src="/index.tsx"></script>', 'index.tsx': 'x', 'package.json': '{}' })));
    await expect(page.getByTestId('web-game-refused')).toContainText('npm run build');
    const zip = zipFile(packZip({ 'index.html': '<title>Petit</title><p>bonjour</p>' }));
    await page.getByLabel('Le .zip du jeu').setInputFiles(zip);
    await expect(page.getByTestId('web-game-refused')).toHaveCount(0);
    await page.getByRole('button', { name: 'Créer le projet' }).click();
    await expect(page.getByTestId('project-play')).toBeVisible();
    // Comme sur un autre appareil : le projet est là, pas les fichiers.
    await page.evaluate(() => new Promise((done) => { const gone = indexedDB.deleteDatabase('eco-forge-web'); gone.onsuccess = gone.onblocked = done; }));
    await page.reload();
    await expect(page.getByTestId('web-game-absent')).toBeVisible();
    await page.getByTestId('web-game-file').setInputFiles(zip);
    await expect(page.getByTestId('web-game-absent')).toHaveCount(0);
    await page.getByTestId('project-play').click();
    await expect(page.frameLocator('[data-testid="web-player"] iframe').locator('p')).toHaveText('bonjour', { timeout: 15_000 });
  });
});
