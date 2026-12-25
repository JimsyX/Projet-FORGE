// PROVISOIRE (B1), retiré ensuite : dans la page de Boreal, le WebKit de GitHub ne répond jamais à
// `WebAssembly.compile`. Sa politique de sécurité n'y est pour rien : c'est son programme. Quelle partie ?
import { existsSync } from 'node:fs';
import { chromium, webkit } from '@playwright/test';

const name = existsSync(webkit.executablePath()) ? 'webkit' : 'chromium';
const browser = await (name === 'webkit' ? webkit.launch({ headless: false }) : chromium.launch());
const home = await (await fetch('http://localhost:4175/')).text();
const free = home.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/g, '');
const app = /<script[^>]*><\/script>/.exec(home)[0];
const page = (head, body = '<p>vide</p>') => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
const first = (code) => ({ html: free.replace('<head>', `<head><script>${code}</script>`) });
const module = (code) => ({ html: page(`<script type="module">${code}</script>`) });
const tries = {
  'Boreal': { html: home },
  'Boreal, après 3 s': { html: home, wait: 3_000 },
  'Boreal, sans politique': { html: free },
  'Boreal, sans feuille de style': { html: free.replace(/<link[^>]*>/g, '') },
  'Boreal, sans indexedDB': first("Object.defineProperty(window, 'indexedDB', { value: undefined })"),
  'Boreal, sans MessageChannel': first('delete window.MessageChannel'),
  'Boreal, sans FinalizationRegistry ni WeakRef': first('delete window.FinalizationRegistry; delete window.WeakRef'),
  'Boreal, sans place où dessiner (React s’arrête)': { html: free.replace('<div id="root"></div>', '') },
  'Boreal, demandé avant son programme': first("window.avant = 'RIEN'; WebAssembly.compile(new Uint8Array([0,97,115,109,1,0,0,0])).then(() => (window.avant = 'oui'))"),
  'programme vide, module à part avec crossorigin': { html: page('<script type="module" crossorigin src="/vide.js"></script>') },
  'programme vide, module à part': { html: page('<script type="module" src="/vide.js"></script>') },
  'programme vide, script simple': { html: page('<script src="/vide.js"></script>') },
  'programme vide, module dans la page': module('window.a = 1'),
  'module à part de Boreal, déjà nommé, sans l’exécuter': { html: page('<link rel="modulepreload" href="' + /src="([^"]+)"/.exec(app)[1] + '">') },
  'module : ouvre une base': module("const o = indexedDB.open('sonde', 1); o.onupgradeneeded = () => o.result.createObjectStore('a'); o.onsuccess = () => o.result.transaction('a').objectStore('a').getAllKeys()"),
  'module : MessageChannel': module('const c = new MessageChannel(); c.port1.onmessage = () => (window.recu = 1); c.port2.postMessage(1)'),
  'module : import() d’un autre': module("await import('/vide.js')"),
};
for (const [what, { html, wait = 0 }] of Object.entries(tries)) {
  const tab = await browser.newPage();
  const seen = [];
  tab.on('pageerror', (e) => seen.push(String(e).slice(0, 80)));
  tab.on('console', (m) => m.type() === 'error' && seen.push(m.text().slice(0, 120)));
  const work = async () => {
    await tab.route('http://localhost:4175/', (route) => route.fulfill({ contentType: 'text/html', body: html }));
    await tab.route('**/vide.js', (route) => route.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: 'window.vide = 1;' }));
    await tab.goto('http://localhost:4175/');
    if (wait) await tab.waitForTimeout(wait);
    return tab.evaluate(async () => {
      const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
      const start = performance.now();
      const within = (work) => Promise.race([work.then(() => 'oui', (e) => `erreur ${e}`), new Promise((done) => setTimeout(() => done('RIEN'), 2_000))]);
      const compile = await within(WebAssembly.compile(bytes));
      const instantiate = await within(WebAssembly.instantiate(bytes, {}));
      return `compile ${compile}, instantiate ${instantiate} (${Math.round(performance.now() - start)} ms)${window.avant ? `, avant le programme : ${window.avant}` : ''}, à l'écran : ${document.body.innerText.trim().slice(0, 20).replace(/\s+/g, ' ')}`;
    });
  };
  const said = await Promise.race([work().catch((e) => `ERREUR ${String(e).replace(/\s+/g, ' ').slice(0, 160)}`), new Promise((done) => setTimeout(() => done('PAGE FIGÉE'), 8_000))]);
  console.log(`SONDE ${name} · ${what} : ${said} ${seen.join(' | ')}`);
  await Promise.race([tab.close(), new Promise((done) => setTimeout(done, 2_000))]);
}
console.log(`SONDE ${name} ${browser.version()} : fini`);
process.exit(0);
