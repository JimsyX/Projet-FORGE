// PROVISOIRE (15-3a), retiré ensuite : ce que Firefox et WebKit voient quand on écrit dans l'éditeur de site.
import { firefox } from '@playwright/test';
import { createSite, field } from './site.ts';

for (const [name, kind] of [['firefox', firefox]] as const) {
  const browser = await kind.launch({ headless: false });
  console.log(`\n=== ${name} ${browser.version()}`);
  for (const variant of ['deux clics', 'bouton lâché', 'ordinateur, bouton appuyé'] as const) {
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
      await page.getByRole('button', { name: variant.startsWith('ordi') ? 'Ordinateur' : 'Téléphone' }).click();
      if (variant === 'bouton lâché') await page.evaluate(() => (document.activeElement as HTMLElement).blur());
      await state('taille');
      await field(page, 'b1.title').click();
      await state('titre');
      if (variant === 'deux clics') {
        await field(page, 'b1.title').click();
        await state('titre, encore');
      }
      await page.keyboard.press('Enter');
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
