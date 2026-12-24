import { build, type Plugin as BuildPlugin } from 'esbuild';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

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
  const { outputFiles } = await build({ entryPoints: [join(box, entry)], bundle: true, write: false, format: 'iife', minify: true, target: 'es2022', charset: 'utf8', legalComments: 'none', logLevel: 'silent', plugins });
  return outputFiles[0]!.text.trim();
}

/** Le texte complet de la page de la boîte. */
export async function boxPage(): Promise<string> {
  const worker = await program('worker.ts');
  const page = await program('page.ts', [
    {
      name: 'eco-boite',
      setup(b) {
        b.onResolve({ filter: /^eco-boite:worker$/ }, ({ path }) => ({ path, namespace: 'eco-boite' }));
        b.onLoad({ filter: /.*/, namespace: 'eco-boite' }, () => ({ contents: worker, loader: 'text' }));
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
    <script>${page.replace(/<\/(script)/gi, '<\\/$1').replaceAll('<!--', '<\\!--')}</script>
  </body>
</html>
`;
}

/**
 * À ajouter à la configuration Vite d'une application qui ouvre des projets web.
 *
 * Elle reçoit la page de la boîte, et un verrou : ses cadres ne s'ouvrent que sur elle-même. La boîte n'a
 * pas de réseau, mais elle pourrait encore s'en aller vers une adresse (`location.href = …`), et y emporter
 * quelque chose ; seule la page qui la contient peut l'interdire. Le verrou s'ajoute à la politique de
 * sécurité de l'application, sans rien en retirer.
 */
export function webAppBox(): Plugin {
  return {
    name: 'eco:boite-web',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: "frame-src 'self'" }, injectTo: 'head-prepend' }],
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: BOX_PAGE, source: await boxPage() });
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url?.replace(/[?#].*$/, '') !== `${server.config.base}${BOX_PAGE}`) return next();
        boxPage().then(
          (page) => response.setHeader('content-type', 'text/html; charset=utf-8').end(page),
          (error: unknown) => next(error),
        );
      });
    },
  };
}
