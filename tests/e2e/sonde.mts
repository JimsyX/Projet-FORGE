// PROVISOIRE (15-3a), retiré ensuite : ce que Firefox et WebKit voient quand on écrit dans l'éditeur de site.
import { firefox, webkit } from '@playwright/test';
import { createSite, field } from './site.ts';

for (const [name, kind] of [['firefox', firefox], ['webkit', webkit]] as const) {
  const browser = await kind.launch({ headless: false });
  console.log(`\n=== ${name} ${browser.version()}`);
  for (const variant of ['comme l’essai', 'sans clic avant', 'attente après Entrée', 'clic direct', 'ordinateur'] as const) {
    const context = await browser.newContext({ baseURL: 'http://localhost:4173/', viewport: { width: 1360, height: 900 } });
    const page = await context.newPage();
    try {
      await createSite(page, 'Salon de Léa');
      await page.evaluate(() => {
        const log: string[] = ((window as any).journal = []);
        const doc = document.querySelector<HTMLIFrameElement>('[data-testid=site-frame]')!.contentDocument!;
        for (const [where, d] of [['cadre', doc], ['forge', document]] as const)
          for (const type of ['mousedown', 'focusin', 'keydown', 'beforeinput', 'input'])
            d.addEventListener(type, (e: any) => log.push(`${where} ${type} ${e.key ?? e.inputType ?? ''} ${e.target?.getAttribute?.('data-f') ?? e.target?.nodeName}${e.defaultPrevented ? ' arrêté' : ''}`));
      });
      const state = (t: string) =>
        page.evaluate((t) => {
          const f = document.querySelector<HTMLIFrameElement>('[data-testid=site-frame]')!;
          const d = f.contentDocument!;
          const g = d.getSelection()!;
          const log = (window as any).journal.splice(0);
          return JSON.stringify([t, document.activeElement?.nodeName, d.activeElement?.getAttribute('data-f') ?? d.activeElement?.nodeName, d.hasFocus(), g.rangeCount, g.anchorNode?.nodeName, d.querySelector('[data-f="b1.title"]')!.innerHTML, d.querySelector('[data-f="b1.subtitle"]')!.innerHTML, log.slice(0, 12)]);
        }, t).then((r) => console.log(`${name} · ${variant} ·`, r));
      if (variant === 'comme l’essai') {
        const spot = await page.getByTestId('site-frame').evaluate((frame: HTMLIFrameElement) => {
          const [f, t] = [frame.getBoundingClientRect(), frame.contentDocument!.querySelector('[data-f="b1.subtitle"]')!.getBoundingClientRect()];
          const scale = f.width / frame.offsetWidth;
          return { x: f.x + (t.x + 20) * scale, y: f.y + (t.y + t.height / 2) * scale };
        });
        await page.mouse.click(spot.x, spot.y);
        await state('souris');
      }
      if (variant !== 'ordinateur') await page.getByRole('button', { name: 'Téléphone' }).click();
      await state('taille');
      if (variant === 'clic direct') await field(page, 'b1.subtitle').click();
      else {
        await field(page, 'b1.title').click();
        await state('titre');
        await page.keyboard.press('Enter');
        if (variant === 'attente après Entrée') await page.waitForTimeout(500);
      }
      await state('entrée');
      await page.keyboard.type('Coif à');
      await state('écrit');
    } catch (e) {
      console.log(`${name} · ${variant} · ÉCHEC`, String(e).slice(0, 600));
    }
    await context.close();
  }
  await browser.close();
}
