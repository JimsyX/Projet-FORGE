import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { build, type Rollup } from 'vite';
import { packZip } from './zip.ts';

/**
 * Construit le projet d'essai (`app/`) comme le ferait « npm run build », avec les mêmes outils qu'un
 * projet de Google AI Studio (React 19, TypeScript, Vite), et le range dans un `.zip`.
 */
export async function buildApp(base = '/'): Promise<{ zip: Uint8Array; files: Record<string, Uint8Array> }> {
  const root = join(dirname(fileURLToPath(import.meta.url)), 'app');
  const font = join(root, '../../../../apps/forge-web/node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2');
  const fromPublic = ['image.png', 'son.wav', 'processeur.js', 'classique.js', 'outil.js', 'autre.html', 'donnees/carte.json'];
  const out = (await build({
    root,
    base,
    configFile: false,
    logLevel: 'silent',
    // Dans un autre dossier que « / », Vite récrit les adresses de la page ; celles du programme aussi.
    plugins: [react()],
    worker: { format: 'es' },
    build: { write: false, copyPublicDir: false, assetsInlineLimit: 0 },
  })) as Rollup.RollupOutput;
  const files: Record<string, Uint8Array> = {};
  for (const file of out.output) files[file.fileName] = file.type === 'chunk' ? new TextEncoder().encode(file.code) : typeof file.source === 'string' ? new TextEncoder().encode(file.source) : file.source;
  for (const path of fromPublic) files[path] = new Uint8Array(readFileSync(join(root, 'public', path)));
  files['police.woff2'] = new Uint8Array(readFileSync(font));
  return { zip: packZip(files, { deflate: true }), files };
}
