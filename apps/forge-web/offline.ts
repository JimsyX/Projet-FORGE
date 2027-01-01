import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import type { Plugin } from 'vite';

const WORKER_FILE = 'service-worker.js';
const source = fileURLToPath(new URL('./src/offline/worker.ts', import.meta.url));

/**
 * L'application installée est construite par Tauri, qui annonce sa cible : ses fichiers sont déjà sur l'appareil, elle
 * n'a pas de « service worker ».
 */
export const forBrowser = (platform = process.env.TAURI_ENV_PLATFORM ?? ''): boolean => platform === '';

export interface BuiltFile {
  type: 'chunk' | 'asset';
  isEntry?: boolean;
  imports?: string[];
  viteMetadata?: { importedCss?: Set<string> };
}

/** Ce que l'accueil demande : la page, son programme, ce qu'il appelle tout de suite, et ses styles. */
export function firstFiles(bundle: Record<string, BuiltFile>): string[] {
  const found = new Set<string>(['index.html']);
  const visit = (name: string) => {
    const file = bundle[name];
    if (!file || found.has(name)) return;
    found.add(name);
    for (const css of file.viteMetadata?.importedCss ?? []) found.add(css);
    file.imports?.forEach(visit);
  };
  for (const [name, file] of Object.entries(bundle)) if (file.isEntry) visit(name);
  return [...found].sort();
}

/** Range `service-worker.js` à côté de la page, avec la liste des fichiers de cette construction (ADR-179). */
export function offline(): Plugin {
  let publicFolder = '';
  return {
    name: 'forge:offline',
    apply: 'build',
    configResolved: (config) => void (publicFolder = config.publicDir),
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        const own = await readdir(publicFolder, { recursive: true, withFileTypes: true }).catch(() => []);
        const beside = own.filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(publicFolder.length + 1).replaceAll('\\', '/'));
        const files = [...new Set([...Object.keys(bundle), 'index.html', ...beside])].filter((name) => !name.endsWith('.map')).sort();
        const first = [...firstFiles(bundle as unknown as Record<string, BuiltFile>), ...beside.filter((name) => name === 'favicon.svg')];
        const { outputFiles } = await build({ entryPoints: [source], bundle: true, write: false, format: 'iife', minify: true, target: 'es2022', charset: 'utf8', define: { FILES: JSON.stringify(files), FIRST: JSON.stringify(first) }, logLevel: 'silent' });
        this.emitFile({ type: 'asset', fileName: WORKER_FILE, source: outputFiles[0]!.text });
      },
    },
  };
}
