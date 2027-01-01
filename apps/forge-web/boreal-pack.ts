import { readdir, readFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/**
 * Le paquet de données des personnages BoréalFX (`boreal/characters/core`) : rangé à côté du programme, sous
 * `boreal/characters/`, jamais dans ses modules. Un build sans 3D (par défaut, sans `BOREAL_PACK=1`, ex. jeux non-3D ou mobile léger)
 * ne l'embarque pas du tout ; l'écran des personnages dit alors que le paquet manque.
 */
export const PACK_PREFIX = 'boreal/characters/';
const CORE = fileURLToPath(new URL('../../boreal/characters/core/', import.meta.url));
const SOURCES: readonly { from: string; to: string; only?: RegExp }[] = [
  { from: 'data/corps.bin', to: 'corps.bin' },
  { from: 'data/images', to: 'images' },
  { from: 'data/presets', to: 'presets', only: /\.jpg$/ },
  { from: 'ready', to: 'ready', only: /\.glb$/ },
];
const TYPES: Record<string, string> = { '.bin': 'application/octet-stream', '.glb': 'model/gltf-binary', '.jpg': 'image/jpeg', '.png': 'image/png' };

export const packEnabled = (env: Record<string, string | undefined> = process.env): boolean => env.BOREAL_PACK === '1';

/** Les fichiers du paquet : chemin dans le paquet → chemin sur le disque. */
export async function packFiles(root = CORE): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const { from, to, only } of SOURCES) {
    const path = join(root, from);
    const entries = extname(from) ? [{ parentPath: dirname(path), name: from.slice(from.lastIndexOf('/') + 1) }] : (await readdir(path, { withFileTypes: true })).filter((e) => e.isFile() && (only?.test(e.name) ?? true)).map((e) => ({ parentPath: path, name: e.name }));
    for (const e of entries) found.set(extname(from) ? to : `${to}/${e.name}`, join(e.parentPath, e.name));
  }
  return found;
}

export function borealPack(enabled = packEnabled()): Plugin {
  return {
    name: 'boreal:character-pack',
    async generateBundle() {
      if (!enabled) return;
      for (const [name, path] of await packFiles()) this.emitFile({ type: 'asset', fileName: `${PACK_PREFIX}${name}`, source: await readFile(path) });
    },
    configureServer(server) {
      if (!enabled) return;
      server.middlewares.use(async (req, res, next) => {
        const url = decodeURIComponent((req.url ?? '').split('?')[0]!);
        const base = server.config.base;
        const name = url.startsWith(`${base}${PACK_PREFIX}`) ? url.slice(base.length + PACK_PREFIX.length) : undefined;
        const path = name === undefined ? undefined : (await packFiles()).get(name);
        if (!path) return next();
        res.setHeader('Content-Type', TYPES[extname(path)] ?? 'application/octet-stream');
        res.end(await readFile(path));
      });
    },
  };
}
