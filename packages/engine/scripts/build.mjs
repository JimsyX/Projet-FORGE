// Compile le moteur (engine/, Rust) en WebAssembly pour Forge et Boreal : « pnpm engine:build ».
//
// 1. cargo construit engine-web pour la cible wasm32-unknown-unknown (profil release) ;
// 2. wasm-bindgen produit le module JavaScript et le fichier .wasm dans packages/engine/pkg/ ;
// 3. wasm-opt (Binaryen, version fixée par pnpm-lock.yaml) retire les répétitions du .wasm : rien
//    n'est supprimé de ce que le moteur sait faire, et les calculs restent les mêmes au bit près ;
// 4. la taille du fichier .wasm est vérifiée (budget), et une fiche build.json est écrite.
//
// pkg/ n'est pas versionné : il est reconstruit ici, et par la CI avant chaque construction (ou
// repris tel quel quand ni le moteur ni ce script n'ont changé : « build.mjs --check » le contrôle).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const engine = join(root, 'engine');
const out = resolve(here, '../pkg');
/**
 * Budget du fichier .wasm (octets, non compressé). Le dépasser demande une décision écrite :
 * 4 Mio jusqu'en 14i, 6 Mio depuis 14j pour la physique Rapier (ADR-127, accord du 20/12/2026).
 */
export const WASM_BUDGET = 6 * 1024 * 1024;

/**
 * Les mêmes formes de WebAssembly que Rust produit aujourd'hui, et rien de plus : le moteur continue
 * de démarrer dans les mêmes navigateurs. Une forme plus récente ferait échouer la construction.
 */
const FEATURES = ['bulk-memory', 'multivalue', 'mutable-globals', 'nontrapping-float-to-int', 'reference-types', 'sign-ext'];
/**
 * Les passages de wasm-opt, dans l'ordre : le même code écrit deux fois n'est gardé qu'une fois, les
 * calculs et les variables sont simplifiés. « -Os » donne la même taille, en six fois plus de temps.
 */
const PASSES = [
  ...['duplicate-function-elimination', 'remove-unused-module-elements', 'remove-unused-brs', 'remove-unused-names', 'optimize-instructions', 'precompute', 'pick-load-signs', 'code-pushing'],
  ...['simplify-locals-nostructure', 'vacuum', 'reorder-locals', 'remove-unused-brs', 'coalesce-locals', 'local-cse', 'simplify-locals', 'vacuum', 'reorder-locals', 'coalesce-locals', 'reorder-locals', 'vacuum'],
  ...['code-folding', 'merge-blocks', 'remove-unused-brs', 'remove-unused-names', 'merge-blocks', 'precompute', 'optimize-instructions', 'rse', 'vacuum'],
  ...['dae-optimizing', 'duplicate-function-elimination', 'merge-similar-functions', 'reorder-functions'],
];
const mb = (n) => `${(n / 1024 / 1024).toFixed(2)} Mo`;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function fail(message) {
  console.error(`\n✖ Moteur : ${message}\n`);
  process.exit(1);
}

function run(cmd, args, options = {}) {
  try {
    return execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', ...options });
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    fail(`« ${cmd} ${args.join(' ')} » a échoué.`);
  }
}

if (process.argv.includes('--check')) {
  // Un moteur repris d'une construction précédente : le fichier doit être celui de sa fiche.
  const bytes = readFileSync(join(out, 'engine_web_bg.wasm'));
  if (JSON.parse(readFileSync(join(out, 'build.json'), 'utf8')).sha256 !== sha256(bytes)) fail('packages/engine/pkg ne correspond pas à sa fiche build.json. Le reconstruire : pnpm engine:build');
  if (bytes.length > WASM_BUDGET) fail(`le fichier .wasm pèse ${mb(bytes.length)}, au-delà du budget de ${mb(WASM_BUDGET)}.`);
  console.log(`✔ Moteur déjà construit et vérifié : ${mb(bytes.length)} (budget ${mb(WASM_BUDGET)})`);
  process.exit(0);
}

// La version de wasm-bindgen (outil) doit être exactement celle du crate (Cargo.lock).
const lock = readFileSync(join(engine, 'Cargo.lock'), 'utf8');
const wanted = /\[\[package\]\]\r?\nname = "wasm-bindgen"\r?\nversion = "([^"]+)"/.exec(lock)?.[1];
if (!wanted) fail('version de wasm-bindgen introuvable dans engine/Cargo.lock.');
const installed = run('wasm-bindgen', ['--version'])?.trim().split(' ')[1];
if (!installed) fail(`wasm-bindgen n'est pas installé. Installer : cargo install wasm-bindgen-cli --version ${wanted} --locked`);
if (installed !== wanted) fail(`wasm-bindgen ${installed} installé, ${wanted} attendu. Installer : cargo install wasm-bindgen-cli --version ${wanted} --locked`);

const targets = run('rustup', ['target', 'list', '--installed']);
if (targets !== null && !targets.split(/\r?\n/).includes('wasm32-unknown-unknown')) fail('cible absente. Installer : rustup target add wasm32-unknown-unknown');

console.log('• Compilation du moteur (Rust → WebAssembly)…');
execFileSync('cargo', ['build', '--manifest-path', join(engine, 'Cargo.toml'), '-p', 'engine-web', '--target', 'wasm32-unknown-unknown', '--release', '--locked'], { stdio: 'inherit' });

const wasm = join(engine, 'target/wasm32-unknown-unknown/release/engine_web.wasm');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
run('wasm-bindgen', ['--target', 'web', '--remove-name-section', '--remove-producers-section', '--out-dir', out, '--out-name', 'engine_web', wasm], { stdio: 'inherit' });

console.log('• Allègement (wasm-opt)…');
const full = join(out, 'engine_web_bg.wasm');
const light = join(out, 'light.wasm');
const before = readFileSync(full).length;
// La pile par défaut de Node est trop petite pour un moteur de cette taille.
const wasmOpt = join(dirname(createRequire(import.meta.url).resolve('binaryen/package.json')), 'bin/wasm-opt');
run(process.execPath, ['--stack-size=20000', wasmOpt, ...FEATURES.map((f) => `--enable-${f}`), '--shrink-level=1', ...PASSES.map((p) => `--${p}`), full, '-o', light], { stdio: 'inherit' });
renameSync(light, full);

const bytes = readFileSync(full);
const info = { version: JSON.parse(readFileSync(join(here, '../package.json'), 'utf8')).version, wasmBindgen: wanted, wasmBytes: bytes.length, sha256: sha256(bytes) };
writeFileSync(join(out, 'build.json'), `${JSON.stringify(info, null, 2)}\n`);
if (bytes.length > WASM_BUDGET) fail(`le fichier .wasm pèse ${mb(bytes.length)}, au-delà du budget de ${mb(WASM_BUDGET)}.`);
console.log(`✔ Moteur prêt : ${mb(bytes.length)}, ${mb(before)} avant allègement (budget ${mb(WASM_BUDGET)}) → packages/engine/pkg`);
