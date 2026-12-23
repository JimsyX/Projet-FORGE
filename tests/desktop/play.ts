/**
 * Un jeu publié par Forge pour Windows et Linux, lancé pour de vrai (14l-2) :
 *
 *   node --experimental-transform-types tests/desktop/play.ts <dossier publié> <dossier des captures> [lecteur vide]
 *
 * Le dossier publié vient des vrais boutons de Forge (tests/e2e/desktop-app.engine.spec.ts). Le jeu
 * est ouvert, gagné, photographié, mis en plein écran, fermé, puis rouvert : la partie est reprise.
 * Les touches sont envoyées à l'écran, comme par un clavier. La page est lue par l'outil de
 * diagnostic du système (celui d'Edge sous Windows, WebDriver sous Linux) : le jeu testé est
 * exactement celui qu'un joueur recevrait.
 *
 * Linux sans écran : xvfb-run -a -s "-screen 0 1600x900x24" bash -c 'openbox & node … ', avec
 * xdotool, openbox et WebKitWebDriver.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

const WINDOWS = process.platform === 'win32';
const [published, shots, reader] = process.argv.slice(2).map((p) => resolve(p));
if (!published || !shots) throw new Error('usage : play.ts <dossier publié> <dossier des captures> [lecteur vide]');
mkdirSync(shots, { recursive: true });
const { name, version } = JSON.parse(readFileSync(join(published, 'jeu.json'), 'utf8')) as { name: string; version: string };

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function until<T>(what: string, read: () => Promise<T | false | undefined> | T | false | undefined, ms = 60_000): Promise<T> {
  const start = Date.now();
  let last: unknown;
  while (Date.now() - start < ms) {
    try {
      const value = await read();
      if (value) return value;
      last = value;
    } catch (e) {
      last = e;
    }
    await wait(150);
  }
  throw new Error(`trop long : ${what} (${String(last)})`);
}

// ---------------------------------------------------------------- Le clavier et l'écran

/** Windows : une commande PowerShell, avec les quelques fonctions du système utiles ici. */
const powershell = (script: string) =>
  execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Drawing,System.Windows.Forms; Add-Type 'using System; using System.Text; using System.Runtime.InteropServices; public static class U { [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e); [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint k, uint t); [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder t, int n); }'; ${script}`], { encoding: 'utf8' }).trim();

const KEYS = { right: ['Right', 0x27], f11: ['F11', 0x7a], close: ['alt+F4', 0x73] } as const;
function key(which: keyof typeof KEYS, how: 'press' | 'down' | 'up' = 'press') {
  const [linux, code] = KEYS[which];
  if (!WINDOWS) return void execFileSync('xdotool', [{ press: 'key', down: 'keydown', up: 'keyup' }[how], linux]);
  const EXTENDED = which === 'right' ? 1 : 0;
  // Avec sa place sur le clavier, comme une vraie touche : c'est elle que le jeu lit.
  const send = (k: number, flags: number) => `[U]::keybd_event(${k}, [byte][U]::MapVirtualKey(${k}, 0), ${flags}, [UIntPtr]::Zero);`;
  const down = send(code, EXTENDED);
  const up = send(code, EXTENDED | 2);
  const pressed = { press: down + up, down, up }[how];
  powershell(which === 'close' ? send(0x12, 0) + pressed + send(0x12, 2) : pressed);
}
const activeWindow = () => (WINDOWS ? powershell('$t = New-Object Text.StringBuilder 300; [void][U]::GetWindowText([U]::GetForegroundWindow(), $t, 300); $t.ToString()') : execFileSync('xdotool', ['getactivewindow', 'getwindowname'], { encoding: 'utf8' }).trim());
/** Une photo de tout l'écran, comme la voit le joueur ; renvoie le nombre de couleurs différentes sur une grille de 40 × 22 points. */
async function screen(file: string): Promise<number> {
  // Le temps que l'image arrive à l'écran.
  await wait(1000);
  const path = join(shots!, `${file}.png`);
  if (WINDOWS) powershell(`$b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0, 0, 0, 0, $i.Size); $i.Save('${path}')`);
  else execFileSync('import', ['-window', 'root', path]);
  const colours = WINDOWS
    ? powershell(`$i = New-Object Drawing.Bitmap '${path}'; $s = @{}; foreach ($x in 0..39) { foreach ($y in 0..21) { $s[$i.GetPixel([int](($x + 0.5) * $i.Width / 40), [int](($y + 0.5) * $i.Height / 22)).ToArgb()] = 1 } }; $s.Count`)
    : execFileSync('convert', [path, '-sample', '40x22!', '-format', '%k', 'info:'], { encoding: 'utf8' });
  console.log(`écran « ${file} » : ${colours} couleurs`);
  return Number(colours);
}

// ---------------------------------------------------------------- Le jeu et sa page

interface Opened {
  /** Lit la page : le résultat de cette expression. */
  read(expression: string): Promise<unknown>;
  /** Le jeu est fermé pour de bon. */
  closed(): Promise<void>;
}

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-joueur-')));
const downloads = WINDOWS ? join(homedir(), 'Downloads') : join(home, 'Téléchargements');
if (!WINDOWS) {
  mkdirSync(downloads);
  mkdirSync(join(home, '.config'));
  writeFileSync(join(home, '.config', 'user-dirs.dirs'), 'XDG_DOWNLOAD_DIR="$HOME/Téléchargements"\n');
}
const env: NodeJS.ProcessEnv = { ...process.env };
if (WINDOWS) env.LOCALAPPDATA = home;
else for (const k of ['XDG_DATA_HOME', 'XDG_CONFIG_HOME']) delete env[k];
if (!WINDOWS) env.HOME = home;

const POLICY = 'HKLM:\\Software\\Policies\\Microsoft\\Edge\\WebView2';
const ELEVATED = WINDOWS && powershell('([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)') === 'True';
/**
 * Un réglage de WebView2 pour ce seul programme, le temps de l'essai. Lancé en administrateur, comme
 * sur les machines de GitHub, WebView2 (150 et plus) n'écoute plus les variables d'environnement,
 * seulement les réglages de la machine : ils sont alors posés, puis retirés.
 */
function tune(program: string, setting: 'AdditionalBrowserArguments' | 'BrowserExecutableFolder', value: string | null) {
  if (!ELEVATED) return;
  const [key, name] = [`${POLICY}\\${setting}`, basename(program).replaceAll("'", "''")];
  powershell(value === null ? `Remove-ItemProperty -LiteralPath '${key}' -Name '${name}' -ErrorAction SilentlyContinue` : `if (-not (Test-Path '${key}')) { [void](New-Item '${key}' -Force) }; [void](New-ItemProperty -LiteralPath '${key}' -Name '${name}' -Value '${value}' -Force)`);
}

/** Ce que montre Windows quand le jeu ne répond pas : la fenêtre de devant, et le navigateur lancé. */
async function explain(program: string) {
  console.log('fenêtre de devant :', activeWindow());
  console.log(powershell(`Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe' or Name='${basename(program)}'" | ForEach-Object { $_.Name + ' ' + $_.ProcessId + ' ' + $_.CommandLine }`).slice(0, 6000));
  await screen('probleme');
}

async function openWindows(program: string, port: number): Promise<Opened> {
  // Edge ne dessine en 3D sans carte graphique, comme sur ces machines, que si on le lui demande.
  const args = `--remote-debugging-port=${port} --enable-unsafe-swiftshader`;
  tune(program, 'AdditionalBrowserArguments', args);
  const child = spawn(program, [], { env: { ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: args }, stdio: 'inherit' });
  const url = await until('la page du jeu', async () => {
    assert.equal(child.exitCode, null, 'le jeu s’est fermé tout seul');
    const pages = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
    return pages.find((p) => p.type === 'page' && p.url === 'https://jeu.localhost/')?.webSocketDebuggerUrl;
  }).catch(async (problem) => {
    await explain(program);
    throw problem;
  }).finally(() => tune(program, 'AdditionalBrowserArguments', null));
  const socket = new WebSocket(url);
  await new Promise((done, fail) => ((socket.onopen = done), (socket.onerror = fail)));
  type Answer = { id: number; result?: { result?: { value?: unknown }; exceptionDetails?: { exception?: { description?: string } } } };
  const waiting = new Map<number, (answer: Answer) => void>();
  socket.onmessage = (m) => {
    const answer = JSON.parse(String(m.data)) as Answer;
    waiting.get(answer.id)?.(answer);
  };
  let id = 0;
  return {
    read: async (expression) => {
      const { result } = await new Promise<Answer>((done) => {
        waiting.set(++id, done);
        socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
      });
      if (result?.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description);
      return result?.result?.value;
    },
    closed: async () => void (await until('la fermeture du jeu', () => child.exitCode !== null, 15_000)),
  };
}

async function openLinux(program: string, port: number): Promise<Opened> {
  const driver: ChildProcess = spawn('WebKitWebDriver', [`--port=${port}`], { env: { ...env, FORGE_LECTEUR_ESSAI: '1' }, stdio: 'inherit' });
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    const { value } = (await response.json()) as { value: unknown };
    if (!response.ok) throw new Error(JSON.stringify(value).slice(0, 500));
    return value;
  };
  await until('WebDriver', () => call('GET', '/status'), 10_000);
  const { sessionId } = (await call('POST', '/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: program, args: [] } } } })) as { sessionId: string };
  const running = () => execFileSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).split('\n').some((line) => line.startsWith(program));
  assert.ok(running());
  return {
    read: (expression) => call('POST', `/session/${sessionId}/execute/async`, { script: `const done = arguments[0]; Promise.resolve(${expression}).then(done, (e) => done('ERREUR ' + e));`, args: [] }),
    closed: async () => {
      await until('la fermeture du jeu', () => !running(), 15_000);
      driver.kill();
    },
  };
}

const at = (id: string) => `document.querySelector('[data-testid="${id}"]')`;
let port = 4480;
async function open(program: string): Promise<Opened> {
  const start = Date.now();
  const game = await (WINDOWS ? openWindows : openLinux)(program, port++);
  await until('le jeu prêt', async () => (await game.read(`${at('player')}?.dataset.playerState`)) === 'ready');
  console.log(`forge-lecteur: prêt en ${Date.now() - start} ms (${String(await game.read(`${at('player')}.dataset.playerApi`))})`);
  return game;
}

// ---------------------------------------------------------------- La partie

const files = readdirSync(published);
let program: string;
if (WINDOWS) {
  program = join(published, files.find((f) => f.endsWith('.exe'))!);
  const info = JSON.parse(powershell(`(Get-Item -LiteralPath '${program.replaceAll("'", "''")}').VersionInfo | Select-Object ProductName,FileDescription,ProductVersion,FileVersionRaw,OriginalFilename | ConvertTo-Json`)) as Record<string, unknown>;
  console.log('Propriétés lues par Windows :', JSON.stringify(info));
  assert.deepEqual([info.ProductName, info.FileDescription, info.ProductVersion, info.OriginalFilename], [name, name, version, `${name}.exe`]);
  powershell(`[Drawing.Icon]::ExtractAssociatedIcon('${program.replaceAll("'", "''")}').ToBitmap().Save('${join(shots, 'icone.png')}')`);
} else {
  const box = mkdtempSync(join(tmpdir(), 'forge-archive-'));
  execFileSync('tar', ['-xzf', join(published, files.find((f) => f.endsWith('.tar.gz'))!), '-C', box]);
  program = join(box, name, name);
  assert.ok(existsSync(join(box, name, 'LISEZ-MOI.txt')));
}

const first = await open(program);
// Le nom du jeu est celui de la fenêtre, et elle a le clavier dès l'ouverture.
await until('la fenêtre du jeu devant', () => activeWindow() === name, 10_000);
await until('le clavier donné à la page', () => first.read('document.hasFocus()') as Promise<boolean>, 10_000);
assert.equal(await first.read('isSecureContext && typeof indexedDB'), 'object');
await screen('ouverture');

// Aucune adresse d'Internet : ni demande, ni page, ni fenêtre.
assert.equal(await first.read(`fetch('https://example.com/').then(() => 'reçu', () => 'refusé')`), 'refusé');
await first.read(`(window.open('https://example.com/'), location.href = 'https://example.com/', 1)`);
await wait(1500);
assert.match(String(await first.read('location.href')), /^(jeu:\/\/localhost\/|https:\/\/jeu\.localhost\/)$/);

await first.read(`(addEventListener('keydown', (e) => (globalThis.touches = [...(globalThis.touches ?? []), e.code]), true), ${at('level-next')}.click(), 1)`);
await wait(300);
key('right', 'down');
await until('la partie gagnée', async () => (await first.read(`${at('play-end')}?.dataset.win`)) === 'true', 30_000).catch(async (problem) => {
  console.log('touches reçues :', await first.read(`[document.hasFocus(), document.activeElement?.tagName, ...(globalThis.touches ?? [])].join()`));
  await screen('probleme');
  throw problem;
});
key('right', 'up');
await screen('gagne');

const full = () => first.read('[!!document.fullscreenElement, innerWidth === screen.width && innerHeight === screen.height].join()');
key('f11');
await until('le plein écran', async () => (await full()) === 'true,true', 10_000);
await screen('plein-ecran');
key('f11');
await until('la fenêtre', async () => (await full()) === 'false,false', 10_000);

const before = new Set(readdirSync(downloads));
await first.read(`(${at('player-photo')}.click(), 1)`);
const photo = await until('la photo dans « Téléchargements »', () => readdirSync(downloads).find((f) => !before.has(f) && f.endsWith('.png')), 15_000);
await wait(500);
const png = readFileSync(join(downloads, photo));
assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [960, 540]);
assert.match(photo, /photo/);

key('close');
await first.closed();

const again = await open(program);
assert.equal(await again.read(`[${at('opening-title')}?.innerText, ${at('opening-where')}?.innerText, ${at('opening-record')}?.innerText].join(' / ')`), 'Te revoilà ! / Niveau 3/3 : La cave · Score : 1 / 🏆 Record · Score : 1');
await screen('reprise');
key('close');
await again.closed();
console.log('forge-lecteur: gagné, photographié, plein écran, fermé, repris');

// ---------------------------------------------------------------- Quand quelque chose manque

/** Une fenêtre de message s'ouvre, avec ce titre ; puis le programme est arrêté. */
async function says(what: string, title: string, program: string, extra: NodeJS.ProcessEnv = {}) {
  const child = spawn(program, [], { env: { ...env, ...extra }, stdio: 'inherit' });
  await until(what, () => activeWindow() === title, 20_000).catch(async (problem) => {
    await explain(program);
    throw problem;
  });
  await screen(what);
  child.kill();
}
if (WINDOWS) {
  // Un ordinateur sans WebView2 : le système le cherche dans un dossier où il n'est pas.
  const nowhere = join(home, 'rien');
  tune(program, 'BrowserExecutableFolder', nowhere);
  await says('sans-webview2', 'Il manque un composant de Windows', program, { WEBVIEW2_BROWSER_EXECUTABLE_FOLDER: nowhere }).finally(() => tune(program, 'BrowserExecutableFolder', null));
  if (reader) await says('lecteur-vide', 'Lecteur de Forge', reader);
}
console.log('✅ Le jeu publié par Forge se joue, comme sur l’ordinateur d’un joueur.');
process.exit(0);
