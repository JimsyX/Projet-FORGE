// Test de fumée du desktop : lance l'application construite (`pnpm build:check`) en mode
// vérification. L'interface démarre, charge ses modules via la base locale, puis le moteur graphique
// (14l-1 : dans la vraie application, sous sa politique de sécurité), l'éditeur de site (15-3a), puis un
// jeu web d'essai dans sa fenêtre à part (15-1e), et l'application se ferme d'elle-même : code 0 si tout
// est en ordre. Sans moteur compilé, le test passe sauf en CI.
// Sous Linux sans écran : xvfb-run -a pnpm --filter @eco/forge-desktop smoke
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const exe = join(root, 'src-tauri', 'target', 'debug', process.platform === 'win32' ? 'forge-desktop.exe' : 'forge-desktop');
// Sous Linux, données dans un dossier temporaire : vos vraies données ne sont jamais touchées.
const data = mkdtempSync(join(tmpdir(), 'forge-smoke-'));
const game = join(data, 'essai-web.zip');
execFileSync(process.execPath, ['--experimental-transform-types', '--no-warnings', join(root, '..', '..', 'tests', 'android', 'make-web-app.ts'), game], { stdio: 'inherit' });
const env = { ...process.env, FORGE_SMOKE: '1', FORGE_SMOKE_JEU: game, XDG_DATA_HOME: data };

const child = spawn(exe, [], { env, stdio: ['ignore', 'pipe', 'inherit'] });
let report = '';
child.stdout.on('data', (d) => {
  report += d;
  process.stdout.write(d);
});
child.on('error', (e) => {
  console.error(`Impossible de lancer ${exe} : ${e.message}`);
  process.exitCode = 1;
});
child.on('exit', (code) => {
  rmSync(data, { recursive: true, force: true });
  const engine = report.includes('"engine":"ready"');
  const site = report.includes('"site":"ready"');
  const webGame = report.includes('"webGame":"ready"');
  const ok = code === 0 && report.includes('FORGE_SMOKE') && site && webGame && (engine || !process.env.CI);
  if (!site) console.log('⚠️ L’éditeur de site ne marche pas dans l’application (voir « site » dans le rapport).');
  if (!webGame) console.log('⚠️ Le jeu web d’essai ne s’est pas bien ouvert (voir « webGame » dans le rapport).');
  if (!engine) console.log('⚠️ Le moteur graphique ne s’est pas chargé (voir « engine » dans le rapport).');
  console.log(ok ? '✅ Forge desktop démarre correctement.' : `❌ Échec du test de fumée (code ${code}).`);
  process.exitCode = ok ? 0 : 1;
});
