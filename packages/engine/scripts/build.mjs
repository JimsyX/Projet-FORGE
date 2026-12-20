// Compile le moteur (engine/, Rust) en WebAssembly pour Forge et Boreal : « pnpm engine:build ».
//
// 1. cargo construit engine-web pour la cible wasm32-unknown-unknown (profil release) ;
// 2. wasm-bindgen produit le module JavaScript et le fichier .wasm dans packages/engine/pkg/ ;
// 3. la taille du fichier .wasm est vérifiée (budget), et une fiche build.json est écrite.
//
// pkg/ n'est pas versionné : il est reconstruit ici, et par la CI avant chaque construction.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

const bytes = readFileSync(join(out, 'engine_web_bg.wasm'));
const info = { version: JSON.parse(readFileSync(join(here, '../package.json'), 'utf8')).version, wasmBindgen: wanted, wasmBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
writeFileSync(join(out, 'build.json'), `${JSON.stringify(info, null, 2)}\n`);
const mb = (n) => `${(n / 1024 / 1024).toFixed(2)} Mo`;
if (bytes.length > WASM_BUDGET) fail(`le fichier .wasm pèse ${mb(bytes.length)}, au-delà du budget de ${mb(WASM_BUDGET)}.`);
console.log(`✔ Moteur prêt : ${mb(bytes.length)} (budget ${mb(WASM_BUDGET)}) → packages/engine/pkg`);
