import react from '@vitejs/plugin-react';
import { webAppBox } from '@eco/web-app/vite';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

/**
 * Sur ordinateur, Forge gèle `Object.prototype` (comme « freezePrototype » de Tauri, ADR-028 et ADR-146). Quelques bibliothèques
 * affectent alors une propriété que le prototype gelé interdit (`x.toString = …`,
 * `prototype.constructor = …`, `table["constructor"] = …`). On réécrit ces affectations en
 * `Object.defineProperty(…)`, strictement équivalent, plutôt que de retirer la protection (ADR-040).
 * Seuls les fichiers listés sont touchés, et chaque correctif doit s'appliquer : si une bibliothèque
 * change, la construction échoue et on revérifie (« pnpm test:e2e » gèle aussi le prototype).
 */
const TARGETS = /(monaco-editor[\\/]esm|d3-color[\\/]dist)[\\/]/;
const MONACO = /monaco-editor[\\/]esm[\\/]/;
const ASSIGN = /^(\s*)([A-Za-z_$][\w$]*)\.(toString|valueOf|toLocaleString)\s*=\s*([^;\n]+);[ \t]*$/gm;
const define = (target: string, key: string, value: string) => `Object.defineProperty(${target}, ${key}, { value: ${value}, writable: true, configurable: true, enumerable: true });`;
const PATCHES: { file: RegExp; from: string; to: string }[] = [
  // Monaco : mots-clés des langages (dont « constructor ») rangés dans un objet simple.
  { file: /monarch[\\/]monarchCompile\.js$/, from: '        result[e] = true;', to: `        ${define('result', 'e', 'true')}` },
  // d3-color (utilisé par le graphe du Visual Studio) : `prototype.constructor = constructor`.
  { file: /d3-color[\\/]dist[\\/]d3-color\.mjs$/, from: '  prototype.constructor = constructor;', to: `  ${define('prototype', "'constructor'", 'constructor')}` },
];

export function rewriteFrozenAssignments(code: string, id = ''): string {
  let out = MONACO.test(id) || id === '' ? code.replace(ASSIGN, (_m, indent: string, target: string, prop: string, value: string) => `${indent}${define(target, `'${prop}'`, value)}`) : code;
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
 * L'application pour téléphone (Android, iPhone), construite par Tauri, qui annonce sa cible ainsi : « android »,
 * « androideabi » (téléphones 32 bits) ou « ios ». Monaco n'est pas prévu pour elle : elle n'emporte que
 * CodeMirror, et ses pages le savent par `__FORGE_PHONE__` (ADR-154). Le web et l'ordinateur gardent les deux.
 */
export const forPhone = (platform = process.env.TAURI_ENV_PLATFORM ?? ''): boolean => /^(android|ios)/.test(platform);

/**
 * Laisse Monaco et ses quatre analyseurs hors de la construction : `editor/types.ts`, le seul à le demander, reçoit
 * CodeMirror à sa place. Monaco n'est jamais lu, donc rien de lui n'est rangé, pas même un fichier vide à son nom.
 */
export function withoutMonaco(): Plugin {
  return {
    name: 'forge:without-monaco',
    enforce: 'pre',
    resolveId: (source, importer = '') => (source === './monaco.ts' && /[\\/]src[\\/]editor[\\/]types\.ts$/.test(importer) ? importer.replace(/types\.ts$/, 'codemirror.ts') : null),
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

export default defineConfig({
  plugins: [
    react(),
    frozenPrototype(),
    ...(forPhone() ? [withoutMonaco()] : []),
    webAppBox({
      // La fenêtre à part des jeux web, dans Forge installé (15-1).
      window: fileURLToPath(new URL('./src/views/webgame/window.ts', import.meta.url)),
      // Les pages que Forge range dans un jeu web publié (15-2). En « .txt » : Forge installé récrit les
      // « .html » de son interface, et celles-ci doivent rester telles quelles.
      alone: { page: 'lecteur/jeu-web.txt', box: 'lecteur/boite.txt' },
    }),
  ],
  define: { __FORGE_COMMIT__: JSON.stringify(buildCommit()), __FORGE_PHONE__: JSON.stringify(forPhone()) },
  server: { port: 3001, host: '0.0.0.0' },
  optimizeDeps: {
    esbuildOptions: {
      // Même réécriture en développement (dépendances pré-empaquetées par esbuild).
      plugins: [
        {
          name: 'forge:frozen-prototype',
          setup(build) {
            build.onLoad({ filter: /(monaco-editor[\\/]esm[\\/].*\.js|d3-color[\\/]dist[\\/]d3-color\.mjs)$/ }, async (args) => ({ contents: rewriteFrozenAssignments(await readFile(args.path, 'utf8'), args.path), loader: 'js' }));
          },
        },
      ],
    },
  },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    // Chaque module Forge est un fichier séparé, chargé à son activation.
    // Monaco (éditeur de code) est volontairement lourd : chargé seulement à l'ouverture du Code Studio.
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
});
