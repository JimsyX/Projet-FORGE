import { build, type Plugin as BuildPlugin } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { PLAYERS_FOLDER, RUFFLE_WASM } from './players.ts';

/**
 * La page de la boîte, fabriquée avec l'application (Forge, Boreal) et rangée à côté d'elle.
 *
 * C'est un vrai fichier, et pas un texte donné au cadre : une page donnée en texte hériterait de la
 * politique de sécurité de l'application, qui refuse (avec raison) les programmes venus de la mémoire.
 */
export const BOX_PAGE = 'boite.html';

/**
 * Ce qu'un projet a le droit de charger : ce qui est déjà en mémoire, et rien d'autre. Ni Internet, ni les
 * fichiers de l'application. Ses propres programmes ont tous les droits d'une page (`eval` compris) : ils
 * sont enfermés, pas triés.
 */
export const BOX_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: data:",
  "style-src 'unsafe-inline' blob: data:",
  'img-src blob: data:',
  'media-src blob: data:',
  'font-src blob: data:',
  'connect-src blob: data:',
  'worker-src blob: data:',
  "form-action 'none'",
].join('; ');

const box = join(dirname(fileURLToPath(import.meta.url)), 'box');

async function program(entry: string, plugins: BuildPlugin[] = []): Promise<string> {
  // Ces pages ne reçoivent que des jeux déjà ouverts : le décodeur des fichiers compressés n'y va pas.
  const { outputFiles } = await build({ entryPoints: [entry], bundle: true, write: false, format: 'iife', minify: true, target: 'es2022', charset: 'utf8', legalComments: 'none', logLevel: 'silent', plugins, external: ['brotli-dec-wasm/*'] });
  // Écrit dans une page : rien, dans le programme, ne doit y passer pour la fin du programme.
  return outputFiles[0]!.text.trim().replace(/<\/(script)/gi, '<\\/$1').replaceAll('<!--', '<\\!--');
}

/** Le texte complet de la page de la boîte. */
export async function boxPage(): Promise<string> {
  const worker = await program(join(box, 'worker.ts'));
  const page = await program(join(box, 'page.ts'), [
    {
      name: 'eco-boite',
      setup(b) {
        b.onResolve({ filter: /^eco-boite:worker$/ }, ({ path }) => ({ path, namespace: 'eco-boite' }));
        b.onLoad({ filter: /.*/, namespace: 'eco-boite' }, () => ({ contents: worker, loader: 'text' }));
        // La file d'attente de la base de données : la nôtre (voir box/soon.ts).
        b.onResolve({ filter: /\/scheduling\.js$/ }, ({ importer }) => (/[\\/]fake-indexeddb[\\/]/.test(importer) ? { path: join(box, 'soon.ts') } : undefined));
      },
    },
  ]);
  return `<!DOCTYPE html>
<html lang="fr">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="${BOX_POLICY}" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Projet web</title>
  </head>
  <body>
    <script>${page}</script>
  </body>
</html>
`;
}

/** Une page qui ne montre qu'un projet web (screen.ts) : son propre programme, et un seul cadre, la boîte. */
async function screenPage(entry: string, rules: string[] = []): Promise<string> {
  const code = await program(entry);
  const policy = [
    "default-src 'none'",
    `script-src 'sha256-${createHash('sha256').update(code).digest('base64')}'`,
    "style-src 'unsafe-inline'",
    "frame-src 'self'",
    "form-action 'none'",
    "base-uri 'none'",
    ...rules,
  ].join('; ');
  return `<!DOCTYPE html>
<html lang="fr">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="${policy}" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <title>Jeu</title>
    <style>
      html, body, main { height: 100%; margin: 0; background: #000; }
      .dit { position: fixed; inset: auto 0 0; margin: 0 auto 12px; width: fit-content; max-width: min(90%, 640px); box-sizing: border-box; padding: 10px 40px 10px 14px; border-radius: 12px; background: #141a26ee; color: #f2f5fa; font: 15px/1.45 system-ui, sans-serif; white-space: pre-line; cursor: pointer; }
      .dit::after { content: '✕'; position: absolute; top: 10px; right: 14px; }
      .dit.seul { inset: 0; margin: auto; height: fit-content; padding: 14px 18px; text-align: center; cursor: default; }
      .dit.seul::after { content: none; }
      .dit[hidden] { display: none; }
    </style>
  </head>
  <body>
    <script>${code}</script>
  </body>
</html>
`;
}

/**
 * La page d'une fenêtre qui ne montre qu'un projet web (15-1e, voir window.ts), pour une application
 * installée. `entry` : le programme de l'application, qui ouvre son armoire et appelle `playInWindow`.
 */
export const WINDOW_PAGE = 'jeu.html';
export const windowPage = (entry: string): Promise<string> => screenPage(entry);

/** La page d'un jeu web publié, seul dans son application (15-2, voir alone.ts). Elle lit le jeu à côté d'elle. */
export const ALONE_PAGE = 'jeu-web.html';
export const alonePage = (): Promise<string> => screenPage(join(dirname(box), 'alone.ts'), ["connect-src 'self'"]);

/**
 * Les lecteurs Flash et LÖVE (B2), et Scratch (B3, voir players.ts), chacun avec ses licences : ils ne sont pas à nous.
 *
 * De Ruffle, un seul des deux programmes est pris : celui des navigateurs d'aujourd'hui (l'autre, pour ceux d'avant
 * 2023, pèse autant). De love.js, la version sans mémoire partagée, que la boîte ne peut pas donner. De TurboWarp, celle
 * qui a les instruments de musique avec elle : l'autre irait les chercher sur Internet.
 */
const PLAYERS: Record<string, () => Promise<Uint8Array>> = (() => {
  const near = (path: string) => () => readFile(join(dirname(box), '..', path));
  const from = (name: string, path: string | RegExp) => async () => {
    const folder = dirname(createRequire(import.meta.url).resolve(`${name}/package.json`));
    if (typeof path === 'string') return readFile(join(folder, path));
    // Le nom de ce fichier change à chaque version : le programme qui l'appelle le connaît.
    const found = path.exec(await readFile(join(folder, 'ruffle.js'), 'utf8'))?.[1];
    if (!found) throw new Error('Ruffle a changé : son programme « ruffle_web_bg » est introuvable.');
    return readFile(join(folder, found));
  };
  return {
    'flash/ruffle.js': from('@ruffle-rs/ruffle', 'ruffle.js'),
    'flash/ruffle.wasm': from('@ruffle-rs/ruffle', RUFFLE_WASM),
    'flash/LICENCE.txt': from('@ruffle-rs/ruffle', 'LICENSE_MIT'),
    'love/love.js': from('love.js', 'src/compat/love.js'),
    'love/love.wasm': from('love.js', 'src/compat/love.wasm'),
    'love/conf.lua': near('players/love/conf.lua'),
    'love/LICENCE-love.js.txt': from('love.js', 'LICENSE'),
    'love/LICENCES.txt': near('licences/love.txt'),
    // Ce paquet n'annonce que ses programmes : on les demande par leur nom.
    'scratch/scratch.js': () => readFile(createRequire(import.meta.url).resolve('@turbowarp/scaffolding/with-music')),
    'scratch/LICENCES.txt': near('licences/scratch.txt'),
  };
})();
const typeOfPlayer = (name: string) => (name.endsWith('.wasm') ? 'application/wasm' : `text/${name.endsWith('.js') ? 'javascript' : 'plain'}; charset=utf-8`);

/**
 * À ajouter à la configuration Vite d'une application qui ouvre des projets web.
 *
 * Elle reçoit la page de la boîte, et un verrou : ses cadres ne s'ouvrent que sur elle-même. La boîte n'a
 * pas de réseau, mais elle pourrait encore s'en aller vers une adresse (`location.href = …`), et y emporter
 * quelque chose ; seule la page qui la contient peut l'interdire. Le verrou s'ajoute à la politique de
 * sécurité de l'application, sans rien en retirer.
 *
 * `window` : le programme de la fenêtre à part, pour une application qui existe aussi installée.
 * `alone` : où ranger les pages d'un jeu publié (la sienne et la boîte), pour qui publie (Forge) ou lit (le
 * lecteur Android).
 * `players` : emporter les lecteurs Flash, LÖVE et Scratch, pour qui ouvre aussi ces jeux (Boreal).
 */
export function webAppBox({ window, alone, players }: { window?: string; alone?: { page: string; box?: string }; players?: boolean } = {}): Plugin {
  const pages: Record<string, () => Promise<string>> = {
    [BOX_PAGE]: boxPage,
    ...(window && { [WINDOW_PAGE]: () => windowPage(window) }),
    ...(alone && { [alone.page]: alonePage, [alone.box ?? BOX_PAGE]: boxPage }),
  };
  return {
    name: 'eco:boite-web',
    // Son WebAssembly est rangé à côté de lui : préparé à part (« vite dev »), il ne le trouverait plus.
    config: () => ({ optimizeDeps: { exclude: ['brotli-dec-wasm'] } }),
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: "frame-src 'self'" }, injectTo: 'head-prepend' }],
    async generateBundle() {
      for (const [fileName, page] of Object.entries(pages)) this.emitFile({ type: 'asset', fileName, source: await page() });
      if (players) for (const [name, read] of Object.entries(PLAYERS)) this.emitFile({ type: 'asset', fileName: `${PLAYERS_FOLDER}/${name}`, source: await read() });
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const asked = request.url?.replace(/[?#].*$/, '') ?? '';
        const page = Object.entries(pages).find(([name]) => asked === `${server.config.base}${name}`)?.[1];
        const folder = `${server.config.base}${PLAYERS_FOLDER}/`;
        const player = players && asked.startsWith(folder) ? asked.slice(folder.length) : '';
        if (PLAYERS[player]) return void PLAYERS[player]().then((bytes) => response.setHeader('content-type', typeOfPlayer(player)).end(bytes), next);
        if (!page) return next();
        page().then(
          (text) => response.setHeader('content-type', `text/${request.url!.includes('.txt') ? 'plain' : 'html'}; charset=utf-8`).end(text),
          (error: unknown) => next(error),
        );
      });
    },
  };
}
