// Icônes de Forge (identité visuelle) : produites à partir de src-tauri/icons/source/ (l'enclume « Vif »
// sur sa tuile noire) par l'outil officiel de Tauri (`tauri icon`), hors ligne, sans IA.
// On ne garde que ce dont Forge se sert : les icônes de l'ordinateur (tauri.conf.json) et celles
// d'Android (icône classique, ronde et adaptative). Usage : pnpm --filter @eco/forge-desktop icons
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const tauriDir = join(here, '..', 'src-tauri');
const manifest = join(tauriDir, 'icons', 'source', 'icons.json');
const androidRes = join(tauriDir, 'gen', 'android', 'app', 'src', 'main', 'res');
const cli = createRequire(import.meta.url).resolve('@tauri-apps/cli/tauri.js');

const DESKTOP = ['32x32.png', '64x64.png', '128x128.png', '128x128@2x.png', 'icon.icns', 'icon.ico', 'icon.png'];

const out = mkdtempSync(join(tmpdir(), 'forge-icones-'));
try {
  execFileSync(process.execPath, [cli, 'icon', manifest, '--output', out], { stdio: ['ignore', 'ignore', 'inherit'] });
  for (const file of DESKTOP) copyFileSync(join(out, file), join(tauriDir, 'icons', file));
  // Android : chaque densité d'écran (mipmap-*), l'icône adaptative (mipmap-anydpi-v26) et sa couleur de fond.
  for (const folder of readdirSync(join(out, 'android'))) {
    mkdirSync(join(androidRes, folder), { recursive: true });
    for (const file of readdirSync(join(out, 'android', folder))) {
      copyFileSync(join(out, 'android', folder, file), join(androidRes, folder, file));
    }
  }
  console.log(`Icônes de Forge mises à jour : ${DESKTOP.length} pour l'ordinateur, et celles d'Android.`);
} finally {
  rmSync(out, { recursive: true, force: true });
}
