// Construit le lecteur web de Forge (14l-1) : « pnpm --filter @eco/boreal build:web-page ».
//
// En clair : une seule page (web-page.html) avec tout le programme du lecteur et son style dedans,
// et cinq emplacements vides (le nom, l'icône, la sauvegarde, le moteur et le jeu) que Forge remplit
// quand on publie un jeu. Elle est rangée dans l'interface de Forge, qui publie ainsi sans Internet.
//
// Le nom finit par .txt : Forge pour ordinateur réécrit les fichiers .html de son interface, et
// personne ne doit ouvrir cette page vide. Le moteur n'y est pas : Forge a déjà le sien.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(root, '../../../..');
const out = resolve(repo, 'apps/forge-web/public/lecteur/lecteur-web.txt');

function fail(message) {
  console.error(`\n✖ Lecteur web : ${message}\n`);
  process.exit(1);
}

if (!existsSync(join(repo, 'packages/engine/pkg/engine_web.js'))) {
  // Comme pour le moteur lui-même : sans lui, Forge se construit, et dit ce qui manque.
  console.warn('⚠ Lecteur web pas construit : le moteur graphique n’est pas compilé (pnpm engine:build).');
  process.exit(0);
}

/** Le moteur est donné par la page : son module ne doit chercher aucun fichier. */
const engineFile = "new URL('engine_web_bg.wasm', import.meta.url)";
let found = 0;
const engineInPage = {
  name: 'lecteur-web:moteur-dans-la-page',
  enforce: 'pre',
  transform(code, id) {
    if (!/engine_web\.js$/.test(id)) return null;
    if (!code.includes(engineFile)) throw new Error('Le module du moteur a changé : « new URL(…wasm…) » est introuvable.');
    found++;
    return { code: code.replace(engineFile, 'undefined'), map: null };
  },
};

const result = await build({
  root,
  configFile: false,
  logLevel: 'warn',
  plugins: [engineInPage, react()],
  build: {
    write: false,
    target: 'es2022',
    modulePreload: false,
    cssCodeSplit: false,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    rollupOptions: { input: join(root, 'src/web-page-main.tsx'), output: { format: 'es', inlineDynamicImports: true } },
  },
});
const files = (Array.isArray(result) ? result : [result]).flatMap((r) => r.output);
const scripts = files.filter((f) => f.type === 'chunk');
const styles = files.filter((f) => f.type === 'asset' && f.fileName.endsWith('.css'));
if (found !== 1 || scripts.length !== 1 || styles.length !== 1 || files.length !== 2) fail(`fichiers inattendus : ${files.map((f) => f.fileName).join(', ')}`);

// Dans une page, « </script » et « <!-- » ont un sens, même au milieu d'un programme.
const program = scripts[0].code.replaceAll('</script', '<\\/script').replaceAll('<!--', '\\x3C!--').trim();
const style = String(styles[0].source).trim();
if (/<\/style/i.test(style)) fail('le style contient « </style ».');

/**
 * Rien n'est permis, sauf : ce programme-ci et ce style-ci (reconnus à leur empreinte), compiler le
 * moteur WebAssembly, et les images et sons faits par la page. Le réseau est fermé : un jeu publié
 * n'envoie rien, à personne.
 */
const hash = (text) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
const policy = [
  "default-src 'none'",
  `script-src ${hash(program)} 'wasm-unsafe-eval'`,
  `style-src ${hash(style)}`,
  'img-src data: blob:',
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const slots = { POLITIQUE: policy, STYLE: style, PROGRAMME: program };
const page = readFileSync(join(root, 'web-page.html'), 'utf8')
  .split(/%([A-Z]+)%/)
  .map((part, i) => (i % 2 ? (slots[part] ?? fail(`emplacement inconnu : ${part}`)) : part))
  .join('');
for (const slot of ['NOM', 'ICONE', 'SAUVEGARDE', 'MOTEUR', 'JEU']) {
  if (page.split(`__FORGE_${slot}__`).length !== 2) fail(`l'emplacement ${slot} doit être là une seule fois.`);
}
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, page);
console.log(`✔ Lecteur web prêt : ${(Buffer.byteLength(page) / 1024).toFixed(0)} ko → apps/forge-web/public/lecteur/lecteur-web.txt`);
