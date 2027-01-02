import react from '@vitejs/plugin-react';
import { webAppBox } from '@eco/web-app/vite';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { borealPack, packEnabled } from './boreal-pack.ts';
import { forBrowser, offline } from './offline.ts';

/**
 * Sur ordinateur, Forge gèle `Object.prototype` (comme « freezePrototype » de Tauri, ADR-028 et ADR-146). Quelques bibliothèques
 * affectent alors une propriété que le prototype gelé interdit (`x.toString = …`,
 * `prototype.constructor = …`, `table["constructor"] = …`). On réécrit ces affectations en
 * `Object.defineProperty(…)`, strictement équivalent, plutôt que de retirer la protection (ADR-040).
 * Seuls les fichiers listés sont touchés, et chaque correctif doit s'appliquer : si une bibliothèque
 * change, la construction échoue et on revérifie (« pnpm test:e2e » gèle aussi le prototype).
 */
const TARGETS = /d3-color[\\/]dist[\\/]/;
const define = (target: string, key: string, value: string) => `Object.defineProperty(${target}, ${key}, { value: ${value}, writable: true, configurable: true, enumerable: true });`;
const PATCHES: { file: RegExp; from: string; to: string }[] = [
  // d3-color (utilisé par le graphe du Visual Studio) : `prototype.constructor = constructor`.
  { file: /d3-color[\\/]dist[\\/]d3-color\.mjs$/, from: '  prototype.constructor = constructor;', to: `  ${define('prototype', "'constructor'", 'constructor')}` },
];

export function rewriteFrozenAssignments(code: string, id: string): string {
  let out = code;
  for (const p of PATCHES) {
    if (!p.file.test(id)) continue;
    if (!out.includes(p.from)) throw new Error(`Correctif non applicable à ${id} : vérifier la compatibilité avec « freezePrototype ».`);
    out = out.replace(p.from, p.to);
  }
  return out;
}

function frozenPrototype(): Plugin {
  return {
    name: 'forge:frozen-prototype',
    enforce: 'pre',
    transform(code, id) {
      if (!TARGETS.test(id)) return null;
      const out = rewriteFrozenAssignments(code, id);
      return out === code ? null : { code: out, map: null };
    },
  };
}

/**
 * Commit de cette construction (12e, ADR-110) : sur GitHub, celui de la construction ; ailleurs, celui
 * du dépôt local. Il permet de savoir si une amélioration fusionnée est « installée ». Jamais de secret.
 */
function buildCommit(): string {
  const fromEnv = process.env.FORGE_COMMIT ?? process.env.GITHUB_SHA ?? '';
  if (/^[0-9a-f]{40}$/.test(fromEnv)) return fromEnv;
  try {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return /^[0-9a-f]{40}$/.test(head) ? head : '';
  } catch {
    return '';
  }
}

/** Numéro de cette construction (« 0.0.N »), donné par GitHub à l'installateur ; 0 ailleurs. */
const buildNumber = (): number => (/^[1-9]\d{0,8}$/.test(process.env.VERSION_CODE ?? '') ? Number(process.env.VERSION_CODE) : 0);

// Le paquet 3D est toujours là, sauf demande contraire (BOREAL_PACK=0) ; le serveur de développement le sert toujours.
const packFor = (command: string): boolean => command === 'serve' || packEnabled();

export default defineConfig(({ command }) => ({
  plugins: [
    react(),
    frozenPrototype(),
    borealPack(packFor(command)),
    webAppBox({
      // La fenêtre à part des jeux web, dans Forge installé (15-1).
      window: fileURLToPath(new URL('./src/views/webgame/window.ts', import.meta.url)),
      // Les pages que Forge range dans un jeu web publié (15-2). En « .txt » : Forge installé récrit les
      // « .html » de son interface, et celles-ci doivent rester telles quelles.
      alone: { page: 'lecteur/jeu-web.txt', box: 'lecteur/boite.txt' },
      // La ludothèque de Forge ouvre aussi les jeux Flash, LÖVE et Scratch.
      players: true,
    }),
    ...(forBrowser() ? [offline()] : []),
  ],
  define: { __FORGE_COMMIT__: JSON.stringify(buildCommit()), __FORGE_BUILD__: JSON.stringify(buildNumber()), __FORGE_OFFLINE__: JSON.stringify(forBrowser()), __BOREAL_PACK__: JSON.stringify(packFor(command)) },
  server: { port: 3001, host: '0.0.0.0' },
  optimizeDeps: {
    esbuildOptions: {
      // Même réécriture en développement (dépendances pré-empaquetées par esbuild).
      plugins: [
        {
          name: 'forge:frozen-prototype',
          setup(build) {
            build.onLoad({ filter: /d3-color[\\/]dist[\\/]d3-color\.mjs$/ }, async (args) => ({ contents: rewriteFrozenAssignments(await readFile(args.path, 'utf8'), args.path), loader: 'js' }));
          },
        },
      ],
    },
  },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    // Chaque module Forge est un fichier séparé, chargé à son activation.
    chunkSizeWarningLimit: 300,
    rollupOptions: {
      output: {
        // React à part (ADR-100) : le point d'entrée passe sous la limite, et ce fichier, qui change
        // rarement, reste en cache d'une version de Forge à l'autre.
        manualChunks(id) {
          if (/[\\/]node_modules[\\/](\.pnpm[\\/])?(react|react-dom|scheduler)[@\\/]/.test(id)) return 'react';
          return undefined;
        },
      },
    },
  },
}));
