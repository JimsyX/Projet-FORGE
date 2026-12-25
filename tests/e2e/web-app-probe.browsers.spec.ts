import { existsSync, readdirSync } from 'node:fs';
import { brotliCompressSync } from 'node:zlib';
import { test } from '@playwright/test';

// PROVISOIRE (B1), à retirer : dans le WebKit de GitHub, et là seulement, `WebAssembly.compile` ne rend jamais sa
// réponse pour le décodeur des jeux Unity (208 Ko). Essaie chaque façon de le démarrer, chacune dans une page neuve,
// l'une après l'autre, et écrit ce qu'elle a répondu. Ne juge rien : l'essai de la boîte s'en charge.
const WAYS = [
  'compile, un tout petit module',
  'compile, le décodeur',
  'compile, le décodeur, page sans politique de sécurité',
  'compile, le décodeur, octets dans un Uint8Array',
  'compile, le décodeur, avec une minuterie qui tourne',
  'compile, le décodeur, deux fois',
  'compile, le moteur de Forge',
  'instantiate, le décodeur',
  'instantiateStreaming, le décodeur',
  'new Module, le décodeur',
  'new Module, le moteur de Forge',
  'new Module puis décompresser',
  'DecompressionStream brotli',
];

test('sonde : démarrer un programme WebAssembly dans WebKit', async ({ playwright }) => {
  test.setTimeout(240_000);
  const engine = existsSync(playwright.webkit.executablePath()) ? 'webkit' : 'chromium';
  const browser = await playwright[engine].launch({ headless: engine === 'chromium' });
  const files = readdirSync('brands/boreal/apps/boreal-home/dist/assets');
  const find = (what: RegExp) => `/assets/${files.find((f) => what.test(f))}`;
  const asked = {
    decoder: find(/^brotli_dec_wasm_bg-.*\.wasm$/),
    glue: find(/^brotli_dec_wasm-.*\.js$/),
    forge: find(/^engine_web_bg-.*\.wasm$/),
    sample: brotliCompressSync('bonjour').toString('base64'),
  };
  for (const way of WAYS) {
    const page = await browser.newPage();
    const work = async () => {
      if (way.includes('sans politique')) await page.route('**/vide', (route) => route.fulfill({ contentType: 'text/html', body: '<p>vide</p>' }));
      await page.goto(`http://localhost:4175/${way.includes('sans politique') ? 'vide' : ''}`);
      return page.evaluate(
        async ({ way, decoder, glue, forge, sample }) => {
          const bytes = way.includes('tout petit') ? new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]).buffer : await (await fetch(way.includes('Forge') ? forge : decoder)).arrayBuffer();
          const start = performance.now();
          const within = <T>(work: Promise<T>) => Promise.race([work.then(() => 'oui'), new Promise<string>((done) => setTimeout(() => done('RIEN'), 5_000))]);
          const packed = Uint8Array.from(atob(sample), (c) => c.charCodeAt(0));
          const answer = async () => {
            if (way.includes('Uint8Array')) return within(WebAssembly.compile(new Uint8Array(bytes)));
            if (way.includes('minuterie')) {
              const tick = setInterval(() => undefined, 5);
              return within(WebAssembly.compile(bytes)).finally(() => clearInterval(tick));
            }
            if (way.includes('deux fois')) return `${await within(WebAssembly.compile(bytes))} puis ${await within(WebAssembly.compile(bytes))}`;
            if (way.startsWith('compile')) return within(WebAssembly.compile(bytes));
            if (way.startsWith('DecompressionStream')) return new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('brotli' as CompressionFormat))).text();
            const brotli = (await import(glue)) as typeof import('../../packages/web-app/node_modules/brotli-dec-wasm/pkg/brotli_dec_wasm.js');
            if (way.startsWith('instantiateStreaming')) return within(brotli.default({ module_or_path: fetch(decoder) }));
            if (way.startsWith('instantiate')) return within(brotli.default({ module_or_path: bytes }));
            const module = new WebAssembly.Module(bytes);
            if (!way.includes('décompresser')) return `oui, ${WebAssembly.Module.exports(module).length} noms`;
            brotli.initSync({ module });
            return new TextDecoder().decode(brotli.decompress(packed));
          };
          const said = await answer();
          return `${said} (${Math.round(performance.now() - start)} ms, ${bytes.byteLength} octets)`;
        },
        { way, ...asked },
      );
    };
    const said = await Promise.race([work().catch((e: unknown) => `ERREUR ${String(e).replace(/\s+/g, ' ').slice(0, 200)}`), new Promise<string>((done) => setTimeout(() => done('PAGE FIGÉE'), 14_000))]);
    console.log(`SONDE ${engine} · ${way} : ${said}`);
    await Promise.race([page.close().catch(() => undefined), new Promise((done) => setTimeout(done, 2_000))]);
  }
  await Promise.race([browser.close(), new Promise((done) => setTimeout(done, 5_000))]);
});
