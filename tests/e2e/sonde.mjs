// PROVISOIRE (B1), retiré ensuite : dans la page de Boreal, le WebKit de GitHub ne répond jamais à
// `WebAssembly.compile`. Est-ce la page, sa politique de sécurité, ou une seule de ses règles ?
import { existsSync } from 'node:fs';
import { chromium, webkit } from '@playwright/test';

const name = existsSync(webkit.executablePath()) ? 'webkit' : 'chromium';
const browser = await (name === 'webkit' ? webkit.launch({ headless: false }) : chromium.launch());
const home = await (await fetch('http://localhost:4175/')).text();
const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)" \/>/.exec(home);
const full = meta[1];
const rules = full.split('; ');
const page = (policy, body = '<p>vide</p>') => `<!doctype html><html><head>${policy ? `<meta http-equiv="Content-Security-Policy" content="${policy}">` : ''}</head><body>${body}</body></html>`;
const wasm = "script-src 'self' 'wasm-unsafe-eval'";
const tries = {
  'Boreal': { html: home },
  'Boreal sans politique': { html: home.replace(meta[0], '') },
  'Boreal sans programme': { html: home.replace(/<script[^>]*><\/script>/g, '') },
  'page vide, sans politique': { html: page('') },
  'page vide, politique de Boreal': { html: page(full) },
  'page vide, politique de Boreal en en-tête': { html: page(''), headers: { 'content-security-policy': full } },
  'page vide, script-src seul': { html: page(wasm) },
  'page vide, script-src wasm sans self': { html: page("script-src 'wasm-unsafe-eval'") },
  'page vide, avec unsafe-eval': { html: page(full.replace("'wasm-unsafe-eval'", "'wasm-unsafe-eval' 'unsafe-eval'")) },
  'page vide, default-src none': { html: page(full.replace("default-src 'self'", "default-src 'none'")) },
  ...Object.fromEntries(rules.filter((r) => !r.startsWith('script-src')).map((r) => [`page vide, sans ${r}`, { html: page(rules.filter((x) => x !== r).join('; ')) }])),
  ...Object.fromEntries(rules.filter((r) => !r.startsWith('script-src')).map((r) => [`page vide, ${r} + script-src`, { html: page(`${r}; ${wasm}`) }])),
  'page vide, politique d’un jeu publié': { html: page("default-src 'none'; script-src 'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=' 'wasm-unsafe-eval'; img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'") },
  'page vide, avec worker-src': { html: page(`${full}; worker-src 'self'`) },
};
for (const [what, { html, headers = {} }] of Object.entries(tries)) {
  const tab = await browser.newPage();
  const seen = [];
  tab.on('pageerror', (e) => seen.push(String(e).slice(0, 80)));
  tab.on('console', (m) => m.type() === 'error' && seen.push(m.text().slice(0, 120)));
  const work = async () => {
    await tab.route('http://localhost:4175/', (route) => route.fulfill({ contentType: 'text/html', headers, body: html }));
    await tab.goto('http://localhost:4175/');
    // Une balise dans la page plutôt que l'outil d'essai : la même question, posée des deux façons.
    return tab.evaluate(async () => {
      const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
      const start = performance.now();
      const within = (work) => Promise.race([work.then(() => 'oui', (e) => `erreur ${e}`), new Promise((done) => setTimeout(() => done('RIEN'), 2_000))]);
      const compile = await within(WebAssembly.compile(bytes));
      const instantiate = await within(WebAssembly.instantiate(bytes, {}));
      return `compile ${compile}, instantiate ${instantiate} (${Math.round(performance.now() - start)} ms)`;
    });
  };
  const said = await Promise.race([work().catch((e) => `ERREUR ${String(e).replace(/\s+/g, ' ').slice(0, 160)}`), new Promise((done) => setTimeout(() => done('PAGE FIGÉE'), 8_000))]);
  console.log(`SONDE ${name} · ${what} : ${said} ${seen.join(' | ')}`);
  await Promise.race([tab.close(), new Promise((done) => setTimeout(done, 2_000))]);
}
console.log(`SONDE ${name} ${browser.version()} : fini`);
process.exit(0);
