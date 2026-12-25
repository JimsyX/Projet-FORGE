// PROVISOIRE (B1), retiré au commit suivant : quelles façons de démarrer un programme WebAssembly répondent dans le
// WebKit de GitHub ? Chacune dans une page neuve de Boreal (servie sur le port 4175), l'une après l'autre.
import { existsSync, readdirSync } from 'node:fs';
import { brotliCompressSync } from 'node:zlib';
import { chromium, webkit } from '@playwright/test';

const name = existsSync(webkit.executablePath()) ? 'webkit' : 'chromium';
const browser = await (name === 'webkit' ? webkit.launch({ headless: false }) : chromium.launch());
const files = readdirSync('brands/boreal/apps/boreal-home/dist/assets');
const find = (what) => `/assets/${files.find((f) => what.test(f))}`;
const asked = { decoder: find(/^brotli_dec_wasm_bg-.*\.wasm$/), glue: find(/^brotli_dec_wasm-.*\.js$/), forge: find(/^engine_web_bg-.*\.wasm$/), sample: brotliCompressSync('bonjour').toString('base64') };

const ways = ['décodeur', 'moteur', 'petit'].flatMap((what) => ['compile', 'instantiate', 'streaming', 'module'].map((how) => ({ what, how })));
ways.push({ what: 'décodeur', how: 'compile', bare: true }, { what: 'moteur', how: 'streaming', bare: true }, { what: 'décodeur', how: 'compile', busy: true }, { what: 'décodeur', how: 'compile', twice: true }, { what: 'décodeur', how: 'décompresse' });
for (const way of ways) {
  const page = await browser.newPage();
  const seen = [];
  page.on('pageerror', (e) => seen.push(String(e)));
  const work = async () => {
    if (way.bare) await page.route('**/vide', (route) => route.fulfill({ contentType: 'text/html', body: '<p>vide</p>' }));
    await page.goto(`http://localhost:4175/${way.bare ? 'vide' : ''}`);
    return page.evaluate(
      async ({ what, how, busy, twice, decoder, glue, forge, sample }) => {
        const address = what === 'moteur' ? forge : what === 'petit' ? URL.createObjectURL(new Blob([new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])], { type: 'application/wasm' })) : decoder;
        const bytes = what === 'petit' ? new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]).buffer : await (await fetch(address)).arrayBuffer();
        // Ce que le module attend, remplacé par des fonctions vides : seul le démarrage compte ici.
        const needs = () => {
          const imports = {};
          for (const { module, name, kind } of WebAssembly.Module.imports(new WebAssembly.Module(bytes))) if (kind === 'function') (imports[module] ??= {})[name] = () => 0;
          return imports;
        };
        const start = performance.now();
        const within = (work) => Promise.race([work.then(() => 'oui', (e) => `erreur ${e}`), new Promise((done) => setTimeout(() => done('RIEN en 5 s'), 5_000))]);
        const tick = busy && setInterval(() => undefined, 5);
        let said;
        if (how === 'compile') said = await within(WebAssembly.compile(bytes));
        if (twice) said += ` puis ${await within(WebAssembly.compile(bytes))}`;
        if (how === 'instantiate') said = await within(WebAssembly.instantiate(bytes, needs()));
        if (how === 'streaming') said = await within(WebAssembly.instantiateStreaming(what === 'petit' ? new Response(bytes, { headers: { 'content-type': 'application/wasm' } }) : fetch(address), needs()));
        if (how === 'module') said = `oui, ${WebAssembly.Module.exports(new WebAssembly.Module(bytes)).length} noms`;
        if (how === 'décompresse') {
          const brotli = await import(glue);
          brotli.initSync({ module: bytes });
          said = new TextDecoder().decode(brotli.decompress(Uint8Array.from(atob(sample), (c) => c.charCodeAt(0))));
        }
        if (tick) clearInterval(tick);
        return `${said} (${Math.round(performance.now() - start)} ms, ${bytes.byteLength} octets)`;
      },
      { ...way, ...asked },
    );
  };
  const said = await Promise.race([work().catch((e) => `ERREUR ${String(e).replace(/\s+/g, ' ').slice(0, 200)}`), new Promise((done) => setTimeout(() => done('PAGE FIGÉE'), 14_000))]);
  console.log(`SONDE ${name} · ${way.what} · ${way.how}${way.bare ? ' · sans politique' : ''}${way.busy ? ' · page occupée' : ''}${way.twice ? ' · deux fois' : ''} : ${said} ${seen.join(' ')}`);
  await Promise.race([page.close(), new Promise((done) => setTimeout(done, 2_000))]);
}
console.log(`SONDE ${name} ${browser.version()} : fini`);
process.exit(0);
