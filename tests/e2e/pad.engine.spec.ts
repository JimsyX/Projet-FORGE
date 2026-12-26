import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { flashGame, loveGame, scratchGame } from '../../packages/web-app/test/played.ts';
import { androidBack, androidBridge } from './android.ts';
import { playSquares, zipFile } from './web-app.ts';

// Les touches à l'écran de Boreal (B4), au doigt, sur un téléphone simulé.

const BOREAL = 'http://localhost:4175/';
const PICK = 'Jeu web (.zip, .html), Flash (.swf), LÖVE (.love), Scratch (.sb3), jeu ou archive de Forge';
const box = (page: Page) => page.frameLocator('[data-testid="web-player"] iframe');
const key = (page: Page, name: string) => box(page).getByRole('button', { name, exact: true });

async function phone(browser: Browser, viewport = { width: 412, height: 915 }): Promise<Page> {
  const page = await (await browser.newContext({ viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 1 })).newPage();
  // Le plein écran dans la page, comme sur un iPhone : l'autre fige la taille de la fenêtre d'essai.
  await page.addInitScript(() => Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => false }));
  return page;
}

async function add(page: Page, bytes: Uint8Array, file: string, name: string): Promise<void> {
  await page.goto(BOREAL);
  await page.getByLabel(PICK).setInputFiles(zipFile(bytes, file));
  await expect(page.getByRole('status')).toContainText(`« ${name} » rejoint la ludothèque`);
  await page.getByRole('button', { name: `Jouer à « ${name} »` }).tap();
  await expect(page.getByTestId('web-player')).toHaveAttribute('data-web-state', 'open', { timeout: 20_000 });
}

/** De vrais doigts, plusieurs à la fois. */
async function fingers(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const down = new Map<number, { x: number; y: number }>();
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points = [...down]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, at]) => ({ id, ...at })) });
  return {
    async put(id: number, x: number, y: number) {
      const type = down.has(id) ? 'touchMove' : 'touchStart';
      down.set(id, { x, y });
      await send(type);
    },
    async lift(id: number) {
      const at = down.get(id)!;
      down.delete(id);
      await send('touchEnd', [[id, at]]);
    },
  };
}
const middle = async (at: Locator) => {
  const { x, y, width, height } = (await at.boundingBox())!;
  return [x + width / 2, y + height / 2] as const;
};

/** Une page qui note tout ce qu'elle reçoit. */
const NOTES = new TextEncoder().encode(`<!DOCTYPE html><title>Notes</title><meta name="viewport" content="width=device-width"><style>body{margin:0;height:100vh}</style><p id="dit"></p><script>
  const said = [];
  window.take = () => said.splice(0).join(' ');
  for (const type of ['keydown', 'keypress', 'keyup']) addEventListener(type, (e) => { if (!e.repeat) said.push([type.slice(3), e.key, e.code, e.keyCode].join(',')); else window.again = (window.again ?? 0) + 1; }, true);
  for (const type of ['pointerdown', 'pointermove', 'mousedown', 'click', 'touchstart']) addEventListener(type, (e) => said.push(type + (e.touches ? ':' + e.touches.length + '/' + e.touches[0].clientY : '')), true);
  // Ce jeu se joue avec : e.key === 'ArrowLeft' et e.key === 'x'
</script>`);
/** Il sait aussi se jouer au doigt : ses touches attendent qu'on les demande. */
async function openNotes(page: Page): Promise<void> {
  await add(page, NOTES, 'notes.html', 'Notes');
  await expect(key(page, 'X')).toBeHidden();
  await key(page, 'Montrer les touches').tap();
  await expect(key(page, 'X')).toBeVisible();
}
const heard = (page: Page) => box(page).locator('body').evaluate(() => (window as unknown as { take(): string }).take());

test('B4 · Flash, LÖVE et Scratch se jouent sans clavier : une touche tenue d’un doigt, le jeu touché de l’autre', async ({ browser }) => {
  test.setTimeout(90_000);
  for (const [bytes, file, name] of [
    [flashGame(), 'Carres.swf', 'Carres'],
    [loveGame(), 'carres.love', 'Carrés LÖVE'],
    [scratchGame(), 'Carres-Scratch.sb3', 'Carres Scratch'],
  ] as const) {
    await test.step(file, async () => {
      const page = await phone(browser);
      await add(page, bytes, file, name);
      // Flash ne dit pas ses touches à coup sûr : la languette les fait venir. Les deux autres les montrent d'eux-mêmes.
      if (file === 'Carres.swf') {
        await expect(key(page, 'Espace')).toBeHidden();
        await key(page, 'Montrer les touches').tap();
      }
      await expect(key(page, 'Espace')).toBeVisible();
      const hand = await fingers(page);
      await playSquares(page, 1, {
        space: async () => hand.put(1, ...(await middle(key(page, 'Espace')))),
        touch: async (x, y) => {
          await hand.put(2, x, y);
          await page.waitForTimeout(150);
          await hand.lift(2);
        },
      });
      await hand.lift(1);
      await page.context().close();
    });
  }
});

test('B4 · le jeu reçoit ce que donnerait un clavier, et ne voit pas le doigt posé sur les touches', async ({ browser }) => {
  const page = await phone(browser);
  await openNotes(page);
  const cross = box(page).getByRole('group', { name: 'Directions' });
  await expect(cross).toBeVisible();
  await expect(key(page, 'Espace')).toHaveCount(0);
  await heard(page);
  const hand = await fingers(page);

  // Une lettre : appuyée, écrite, relâchée. Tenue, elle se répète.
  const [x, y] = await middle(key(page, 'X'));
  await hand.put(1, x, y);
  expect(await heard(page)).toBe('down,x,KeyX,88 press,x,KeyX,120');
  await expect.poll(() => box(page).locator('body').evaluate(() => (window as unknown as { again?: number }).again ?? 0)).toBeGreaterThan(8);
  await hand.lift(1);
  expect(await heard(page)).toBe('up,x,KeyX,88');

  // La croix : à gauche, puis le doigt glisse vers la diagonale, puis en haut.
  const [cx, cy] = await middle(cross);
  await hand.put(1, cx - 60, cy);
  expect(await heard(page)).toBe('down,ArrowLeft,ArrowLeft,37');
  await hand.put(1, cx - 45, cy - 45);
  expect(await heard(page)).toBe('down,ArrowUp,ArrowUp,38');
  await hand.put(1, cx, cy - 60);
  expect(await heard(page)).toBe('up,ArrowLeft,ArrowLeft,37');
  // Pendant ce temps, un doigt dans le jeu : il ne voit que celui-là.
  await hand.put(2, 200, 300);
  await hand.lift(2);
  const seen = await heard(page);
  expect(seen).toMatch(/^pointerdown touchstart:1\/\d+/);
  const place = (await page.getByTestId('web-player').boundingBox())!;
  expect(Math.abs(Number(/touchstart:1\/(\d+)/.exec(seen)![1]) - (300 - place.y))).toBeLessThan(3);
  await hand.lift(1);
  expect(await heard(page)).toBe('up,ArrowUp,ArrowUp,38');

  // Les touches s'en vont pendant qu'on appuie : rien ne reste enfoncé.
  await hand.put(1, cx + 60, cy);
  await page.getByRole('button', { name: 'Touches à l’écran' }).evaluate((b: HTMLElement) => b.click());
  await expect(cross).toBeHidden();
  expect(await heard(page)).toBe('down,ArrowRight,ArrowRight,39 up,ArrowRight,ArrowRight,39');
  await page.context().close();
});

test('B4 · choisir ses touches : elles changent aussitôt, et Boreal s’en souvient, jeu par jeu', async ({ browser }) => {
  const page = await phone(browser);
  await openNotes(page);
  await key(page, 'Choisir les touches').tap();
  const sheet = page.getByRole('dialog', { name: 'Touches à l’écran' });
  await expect(sheet.getByRole('button', { name: 'Flèches' })).toHaveAttribute('aria-pressed', 'true');
  await expect(sheet.getByRole('button', { name: 'X', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await sheet.getByRole('button', { name: 'ZQSD' }).tap();
  for (const name of ['X', 'Ctrl', '4']) await sheet.getByRole('button', { name, exact: true }).tap();
  await sheet.getByRole('button', { name: 'C’est bon' }).tap();
  await expect(sheet).toHaveCount(0);

  const check = async () => {
    await expect(key(page, 'X')).toHaveCount(0);
    await heard(page);
    await key(page, 'Ctrl').tap();
    await key(page, '4').tap();
    expect(await heard(page)).toBe('down,Control,ControlLeft,17 up,Control,ControlLeft,17 down,4,Digit4,52 press,4,Digit4,52 up,4,Digit4,52');
    const [x, y] = await middle(box(page).getByRole('group', { name: 'Directions' }));
    await page.touchscreen.tap(x, y - 60);
    expect(await heard(page)).toBe('down,z,KeyW,90 press,z,KeyW,122 up,z,KeyW,90');
  };
  await check();

  // Fermé, rouvert : les mêmes. Cachées, elles le restent aussi, et la languette les ramène.
  const play = page.getByRole('button', { name: /^(?:Jouer|Continuer).*« Notes »/ });
  await page.getByRole('button', { name: '← Ludothèque' }).tap();
  await page.reload();
  await play.tap();
  await expect(page.getByTestId('web-player')).toHaveAttribute('data-web-state', 'open');
  await check();
  await key(page, 'Cacher les touches').tap();
  await expect(key(page, 'Ctrl')).toBeHidden();
  await page.getByRole('button', { name: '← Ludothèque' }).tap();
  await page.reload();
  await play.tap();
  await expect(key(page, 'Montrer les touches')).toBeVisible();
  await expect(key(page, 'Ctrl')).toBeHidden();
  await key(page, 'Montrer les touches').tap();
  await check();

  // « Celles d'origine » revient à ce que Boreal avait trouvé.
  await key(page, 'Choisir les touches').tap();
  await sheet.getByRole('button', { name: 'Celles d’origine' }).tap();
  await sheet.getByRole('button', { name: 'C’est bon' }).tap();
  await expect(key(page, 'X')).toBeVisible();
  await expect(key(page, 'Ctrl')).toHaveCount(0);

  // Un autre jeu, qui n'écoute pas le clavier : rien ne s'affiche dessus.
  await add(page, new TextEncoder().encode('<title>Doigt</title><p>Touche-moi</p><script>onclick = () => {}</script>'), 'doigt.html', 'Doigt');
  await expect(box(page).getByText('Touche-moi')).toBeVisible();
  await expect(key(page, 'Montrer les touches')).toBeHidden();
  await page.context().close();
});

test('B4 · dans l’application Android : à l’écart de ce que l’appareil cache, et « retour » ferme d’abord le choix', async ({ browser }) => {
  const page = await phone(browser, { width: 915, height: 412 });
  await androidBridge(page, false);
  const hidden = (right: number, bottom: number, left: number) =>
    page.evaluate((edges) => {
      for (const [side, px] of Object.entries(edges)) document.documentElement.style.setProperty(`--edge-${side}`, `${px}px`);
      window.dispatchEvent(new Event('resize'));
    }, { right, bottom, left });
  await openNotes(page);
  const cross = box(page).getByRole('group', { name: 'Directions' });
  expect(await page.getByTestId('web-player').boundingBox()).toEqual({ x: 0, y: 0, width: 915, height: 412 });
  const left = async () => (await cross.boundingBox())!;
  await hidden(0, 24, 40);
  await expect.poll(async () => (await left()).x).toBe(50);
  expect((await left()).y + (await left()).height).toBe(412 - 24 - 12);
  // Tourné dans l'autre sens : la caméra passe à droite.
  await hidden(40, 24, 0);
  await expect.poll(async () => (await left()).x).toBe(10);
  const last = (await key(page, 'X').boundingBox())!;
  expect(last.x + last.width).toBe(915 - 40 - 10);

  await key(page, 'Choisir les touches').tap();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await androidBack(page)).toBe(true);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('web-player')).toBeVisible();
  expect(await androidBack(page)).toBe(true);
  await expect(page.getByTestId('web-player')).toHaveCount(0);
  await page.context().close();
});

test('B4 · un écran qui accepte aussi un stylet : même si l’ancien navigateur dit « pas de doigt », les touches viennent', async ({ browser }) => {
  // Chrome d'avant l'été 2023 (celui de l'émulateur Android) : https://issues.chromium.org/40878325. Dans l'application, on ne se fie à rien d'autre.
  for (const app of [false, true]) {
    const page = await phone(browser);
    if (app) await androidBridge(page, false);
    await page.addInitScript((told) => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (query) => (/pointer|hover/.test(query) ? ({ matches: query.includes(told) } as MediaQueryList) : real(query));
    }, app ? 'rien' : '(hover: none)');
    await add(page, scratchGame(), 'carres.sb3', 'carres');
    await playSquares(page, 1, { space: () => key(page, 'Espace').tap() });
    await page.context().close();
  }
});

test('B4 · le son démarre au premier appui, même là où seul un vrai geste le permet', async ({ browser }) => {
  const page = await phone(browser);
  // Comme Safari : ni une touche fabriquée, ni un doigt qui se pose. On note ce qui a permis le son.
  await page.addInitScript(() => {
    const Sound = AudioContext;
    window.AudioContext = class extends Sound {
      allowed = false;
      override get state() {
        return this.allowed ? super.state : 'suspended';
      }
      override resume() {
        const now = window.event;
        if (!now?.isTrusted || !/^(?:pointerup|touchend|click)$/.test(now.type)) return new Promise<void>(() => {});
        this.allowed = true;
        return super.resume();
      }
    };
  });
  await add(page, new TextEncoder().encode(`<!DOCTYPE html><title>Son</title><p>muet</p><script>
    const son = new AudioContext();
    addEventListener('keydown', (e) => { if (e.key === ' ') son.resume(); });
    setInterval(() => { document.querySelector('p').textContent = son.state === 'running' ? 'on entend' : 'muet'; }, 50);
  </script>`), 'son.html', 'Son');
  // Ce jeu ne connaît que le clavier : ses touches sont déjà là.
  await expect(box(page).getByText('muet')).toBeVisible();
  await key(page, 'Espace').tap();
  await expect(box(page).getByText('on entend')).toBeVisible();
  await page.context().close();
});

test('B4 · sur un ordinateur sans écran tactile, rien ne change', async ({ page }) => {
  await page.goto(BOREAL);
  await page.getByLabel(PICK).setInputFiles(zipFile(scratchGame(), 'carres.sb3'));
  await page.getByRole('button', { name: 'Jouer à « carres »' }).click();
  await playSquares(page, 1);
  await expect(page.getByRole('button', { name: 'Touches à l’écran' })).toHaveCount(0);
  await expect(key(page, 'Espace')).toHaveCount(0);
});
