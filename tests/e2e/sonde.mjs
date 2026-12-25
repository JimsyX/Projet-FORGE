// PROVISOIRE (B1), retiré ensuite : dans la page de Boreal, le WebKit de GitHub ne répond jamais à
// `WebAssembly.compile`. Sa politique de sécurité n'y est pour rien : c'est ce qu'il dessine. L'aurore animée ?
import { existsSync } from 'node:fs';
import { chromium, webkit } from '@playwright/test';

const name = existsSync(webkit.executablePath()) ? 'webkit' : 'chromium';
const browser = await (name === 'webkit' ? webkit.launch({ headless: false }) : chromium.launch());
const home = await (await fetch('http://localhost:4175/')).text();
const free = home.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/g, '');
const style = (rule) => ({ html: free.replace('</head>', `<style>${rule}</style></head>`) });
const big = 'position:fixed;inset:-20% -10% auto;height:70vh;background:linear-gradient(red,blue)';
const alone = (rule) => ({ html: `<!doctype html><html><head><style>.a{${big};${rule}} @keyframes d{from{transform:translateX(-4%)}to{transform:translateX(4%)}}</style></head><body><div class="a"></div></body></html>` });
const tries = {
  'Boreal': { html: home },
  'Boreal, en attendant 20 s': { html: home, patience: 20_000 },
  'Boreal, aurore arrêtée': style('.aurora{animation:none !important}'),
  'Boreal, aurore en pause': style('.aurora{animation-play-state:paused !important}'),
  'Boreal, aurore sans flou': style('.aurora{filter:none !important}'),
  'Boreal, « moins d’animations »': { html: home, reducedMotion: 'reduce' },
  'Boreal, un jeu ouvert (.player-view)': { html: home, playing: true },
  'page vide, animée avec flou': alone('filter:blur(60px);animation:d 18s infinite alternate'),
  'page vide, animée sans flou': alone('animation:d 18s infinite alternate'),
  'page vide, flou sans animation': alone('filter:blur(60px)'),
};
for (const [what, { html, patience = 2_000, reducedMotion = null, playing = false }] of Object.entries(tries)) {
  const tab = await browser.newPage({ reducedMotion });
  const seen = [];
  tab.on('pageerror', (e) => seen.push(String(e).slice(0, 80)));
  tab.on('console', (m) => m.type() === 'error' && seen.push(m.text().slice(0, 120)));
  const work = async () => {
    await tab.route('http://localhost:4175/', (route) => route.fulfill({ contentType: 'text/html', body: html }));
    await tab.route('**/vide.js', (route) => route.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: 'window.vide = 1;' }));
    await tab.goto('http://localhost:4175/');
    if (playing) await tab.evaluate(() => document.querySelector('.shell').insertAdjacentHTML('beforeend', '<div class="player-view"></div>'));
    await tab.waitForTimeout(500);
    return tab.evaluate(async (patience) => {
      const images = await new Promise((done) => { let n = 0; const end = performance.now() + 1_000; const tick = () => (n++, performance.now() < end ? requestAnimationFrame(tick) : done(n)); requestAnimationFrame(tick); });
      const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
      const start = performance.now();
      const within = (work) => Promise.race([work.then(() => 'oui', (e) => `erreur ${e}`), new Promise((done) => setTimeout(() => done('RIEN'), patience))]);
      const compile = await within(WebAssembly.compile(bytes));
      return `compile ${compile} (${Math.round(performance.now() - start)} ms), ${images} images par seconde`;
    }, patience);
  };
  const said = await Promise.race([work().catch((e) => `ERREUR ${String(e).replace(/\s+/g, ' ').slice(0, 160)}`), new Promise((done) => setTimeout(() => done('PAGE FIGÉE'), 25_000))]);
  console.log(`SONDE ${name} · ${what} : ${said} ${seen.join(' | ')}`);
  await Promise.race([tab.close(), new Promise((done) => setTimeout(done, 2_000))]);
}
console.log(`SONDE ${name} ${browser.version()} : fini`);
process.exit(0);
