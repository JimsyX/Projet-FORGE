import { brotliCompressSync } from 'node:zlib';
import type { Browser, Page } from '@playwright/test';

/**
 * Provisoire (B1) : pourquoi un jeu compressé ne finit pas de s'ouvrir dans le WebKit de GitHub, et là seulement ?
 * Essaie séparément la page, l'armoire de l'appareil et le décodeur, et rend ce que chacun répond.
 */
export async function probe(browser: Browser, page: Page, add: (page: Page) => Promise<unknown>): Promise<string[]> {
  const said: string[] = [];
  const within = async (what: string, work: () => Promise<unknown>) => {
    const start = Date.now();
    const answer = await Promise.race([work().then(String, (e: unknown) => `ERREUR ${String(e).slice(0, 200)}`), new Promise<string>((done) => setTimeout(() => done('RIEN'), 5_000))]);
    said.push(`${what} : ${answer.replace(/\s+/g, ' ').slice(0, 240)} (${Date.now() - start} ms)`);
  };
  const shelves = (p: Page) =>
    p.evaluate(async () => {
      const answers: string[] = [];
      for (const { name } of await indexedDB.databases()) {
        const answer = await Promise.race([
          new Promise<string>((done) => {
            const open = indexedDB.open(name!);
            open.onerror = () => done('refusée');
            open.onblocked = () => done('bloquée');
            open.onsuccess = () => {
              const store = open.result.objectStoreNames[0]!;
              const tx = open.result.transaction(store, 'readwrite');
              const keys = tx.objectStore(store).getAllKeys();
              tx.oncomplete = () => (open.result.close(), done(`écrit, ${keys.result.length} clé(s)`));
              tx.onabort = () => (open.result.close(), done(`annulée ${tx.error}`));
            };
          }),
          new Promise<string>((done) => setTimeout(() => done('RIEN'), 1_000)),
        ]);
        answers.push(`${name} ${answer}`);
      }
      return answers.join(' ; ');
    });
  await within('la page répond', () => page.evaluate(() => document.body.innerText));
  await within('l’armoire de cette page', () => shelves(page));
  await within('la page rechargée', () => page.reload());
  await within('l’armoire, rechargée', () => shelves(page));

  const fresh = await browser.newPage();
  fresh.on('console', (m) => m.text().startsWith('sonde') && said.push(m.text()));
  fresh.on('pageerror', (e) => said.push(`erreur : ${e}`));
  const files: string[] = [];
  fresh.on('request', (r) => /brotli/.test(r.url()) && files.push(r.url()));
  await within('page neuve', () => fresh.goto('http://localhost:4175/'));
  await within('page neuve, jeu compressé', () => add(fresh));
  await within('page neuve, son armoire', () => shelves(fresh));

  // Le décodeur, étape par étape, dans une page neuve encore.
  const alone = await browser.newPage();
  alone.on('console', (m) => m.text().startsWith('sonde') && said.push(m.text()));
  alone.on('pageerror', (e) => said.push(`erreur : ${e}`));
  await within('décodeur, page neuve', () => alone.goto('http://localhost:4175/'));
  const wasm = files.find((f) => f.endsWith('.wasm'))!;
  const glue = files.find((f) => /brotli_dec_wasm-[^/]*\.js$/.test(f))!;
  await within('décodeur', () =>
    alone.evaluate(
      async ({ wasm, glue, sample }) => {
        const start = performance.now();
        const say = (text: string) => console.log(`sonde ${Math.round(performance.now() - start)} ms : ${text}`);
        const bytes = await (await fetch(wasm)).arrayBuffer();
        say(`${bytes.byteLength} octets`);
        const compiled = await Promise.race([WebAssembly.compile(bytes), new Promise((done) => setTimeout(() => done('RIEN'), 1_500))]);
        say(`compilé à part : ${compiled}`);
        const brotli = (await import(glue)) as typeof import('../../packages/web-app/node_modules/brotli-dec-wasm/pkg/brotli_dec_wasm.js');
        say(`programme reçu : ${Object.keys(brotli).join(', ')}`);
        const ready = await Promise.race([brotli.default({ module_or_path: bytes }).then(() => 'démarré'), new Promise((done) => setTimeout(() => done('RIEN'), 1_500))]);
        say(`démarrage : ${ready}`);
        const stream = new brotli.DecompressStream();
        say('flux ouvert');
        // « bonjour », compressé par Node.
        const packed = Uint8Array.from(atob(sample), (c) => c.charCodeAt(0));
        for (let turn = 0, at = 0; turn < 3; turn++) {
          const step = stream.decompress(packed.subarray(at), 1024 * 1024);
          at += step.input_offset;
          say(`tour ${turn} : code ${step.code}, lu ${step.input_offset} sur ${packed.length}, rendu ${step.buf.length} octets`);
          if (step.code === brotli.BrotliStreamResultCode.ResultSuccess) break;
        }
        return 'fini';
      },
      { wasm, glue, sample: brotliCompressSync('bonjour').toString('base64') },
    ),
  );
  await fresh.close();
  await alone.close();
  return said;
}
