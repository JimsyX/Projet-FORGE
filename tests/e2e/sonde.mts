// PROVISOIRE (15-3a), retiré ensuite : dans le WebKit des essais, l'import d'un jeu dans Boreal s'arrête-t-il à cause
// du fond animé, quand un autre navigateur dessine en même temps ?
import { webkit } from '@playwright/test';
import { trialApp, zipFile } from './web-app.ts';

const { zip } = await trialApp();
const PROBES = `(async () => {
  const race = (p) => { const t = performance.now(); return Promise.race([p.then(() => Math.round(performance.now() - t) + ' ms', (e) => 'erreur ' + e), new Promise((ok) => setTimeout(ok, 2000, 'MUET'))]); };
  const out = {};
  out.attente = await race(new Promise((ok) => setTimeout(ok, 0)));
  out.image = await race(new Promise((ok) => requestAnimationFrame(ok)));
  out.fichier = await race(new Blob(['a']).arrayBuffer());
  out.empreinte = await race(crypto.subtle.digest('SHA-256', new Uint8Array(4)));
  out.decompression = await race(new Response(new Blob(['aaaa']).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  out.armoire = await race(new Promise((ok, no) => { const q = indexedDB.open('sonde'); q.onsuccess = () => ok(q.result.close()); q.onerror = () => no(q.error); }));
  out.verrou = await race(navigator.locks ? navigator.locks.request('sonde', async () => 1) : Promise.reject('absent'));
  return out;
})()`;
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

for (const neighbours of [0, 1, 2]) {
  const others = await Promise.all(Array.from({ length: neighbours }, () => webkit.launch({ headless: false })));
  for (const b of others) await (await b.newPage({ viewport: { width: 1360, height: 900 } })).goto('http://localhost:4175/');
  for (const variant of ['animé', 'pause pendant l’import', 'pause partout'] as const) {
    const times: string[] = [];
    for (let n = 0; n < 8; n++) {
      const browser = await webkit.launch({ headless: false });
      const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
      await page.goto('http://localhost:4175/');
      if (variant !== 'pause pendant l’import') await page.addStyleTag({ content: variant === 'animé' ? '.aurora.still{animation-play-state:running!important}' : '.aurora{animation-play-state:paused!important}' }).catch((e) => times.push(String(e).slice(0, 80)));
      const t = Date.now();
      await page.locator('input[type=file]').setInputFiles(zipFile(zip));
      const done = await page.getByRole('status').waitFor({ timeout: 5000 }).then(() => true, () => false);
      times.push(done ? String(Date.now() - t) : 'RIEN');
      if (!done) {
        const said = await Promise.race([page.evaluate(PROBES), wait(20_000).then(() => 'page muette')]).catch((e) => String(e));
        console.log(`  ${variant} · fond : ${await page.evaluate(() => getComputedStyle(document.querySelector('.aurora')!).animationPlayState).catch(String)} · ${JSON.stringify(said)}`);
        const s = Date.now();
        await page.addStyleTag({ content: '.aurora{animation-play-state:paused!important}' }).catch(() => {});
        const after = await page.getByRole('status').waitFor({ timeout: 5000 }).then(() => `arrivé ${Date.now() - s} ms après`, () => 'toujours rien');
        console.log(`  fond mis en pause : ${after} · ${JSON.stringify(await Promise.race([page.evaluate(PROBES), wait(20_000).then(() => 'page muette')]).catch(String))}`);
      }
      await browser.close();
    }
    console.log(`voisins ${neighbours} · ${variant} · ${times.join(' ')}`);
  }
  for (const b of others) await b.close();
}
