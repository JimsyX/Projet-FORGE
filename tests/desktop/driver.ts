/**
 * Lancer pour de vrai un jeu publié par Forge pour Windows ou Linux, et le conduire comme un joueur (14l-2) :
 * les touches sont envoyées à l'écran, comme par un clavier. La page est lue par l'outil de diagnostic du
 * système (celui d'Edge sous Windows, WebDriver sous Linux) : le jeu testé est exactement celui qu'un joueur
 * recevrait. Sert à play.ts (un jeu de Forge) et à play-web.ts (un jeu web, 15-2).
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

export const WINDOWS = process.platform === 'win32';
export const [published = '', shots = '', reader] = process.argv.slice(2).map((p) => resolve(p));
if (!published || !shots) throw new Error('usage : <dossier publié> <dossier des captures> [lecteur vide]');
mkdirSync(shots, { recursive: true });
export const { name, version } = JSON.parse(readFileSync(join(published, 'jeu.json'), 'utf8')) as { name: string; version: string };

export const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
export async function until<T>(what: string, read: () => Promise<T | false | undefined> | T | false | undefined, ms = 60_000): Promise<T> {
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

/** Un texte dans une commande PowerShell. Il prend aussi les apostrophes courbes (« d’ailleurs ») pour la fin du texte : chacune est doublée. */
const quoted = (text: string) => `'${text.replace(/['‘’‚‛]/g, '$&$&')}'`;
/** Windows : une commande PowerShell, avec les quelques fonctions du système utiles ici. */
export const powershell = (script: string) =>
  execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Drawing,System.Windows.Forms; Add-Type 'using System; using System.Text; using System.Runtime.InteropServices; public static class U { [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e); [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint k, uint t); [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder t, int n); }'; ${script}`], { encoding: 'utf8' }).trim();

const KEYS = { right: ['Right', 0x27], f11: ['F11', 0x7a], close: ['alt+F4', 0x73] } as const;
export function key(which: keyof typeof KEYS, how: 'press' | 'down' | 'up' = 'press') {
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
export const activeWindow = () => (WINDOWS ? powershell('$t = New-Object Text.StringBuilder 300; [void][U]::GetWindowText([U]::GetForegroundWindow(), $t, 300); $t.ToString()') : execFileSync('xdotool', ['getactivewindow', 'getwindowname'], { encoding: 'utf8' }).trim());
/** Une photo de tout l'écran, comme la voit le joueur ; renvoie le nombre de couleurs différentes sur une grille de 40 × 22 points. */
export async function screen(file: string): Promise<number> {
  // Le temps que l'image arrive à l'écran.
  await wait(1000);
  const path = join(shots, `${file}.png`);
  if (WINDOWS) powershell(`$b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0, 0, 0, 0, $i.Size); $i.Save(${quoted(path)})`);
  else execFileSync('import', ['-window', 'root', path]);
  const colours = WINDOWS
    ? powershell(`$i = New-Object Drawing.Bitmap ${quoted(path)}; $s = @{}; foreach ($x in 0..39) { foreach ($y in 0..21) { $s[$i.GetPixel([int](($x + 0.5) * $i.Width / 40), [int](($y + 0.5) * $i.Height / 22)).ToArgb()] = 1 } }; $s.Count`)
    : execFileSync('convert', [path, '-sample', '40x22!', '-format', '%k', 'info:'], { encoding: 'utf8' });
  console.log(`écran « ${file} » : ${colours} couleurs`);
  return Number(colours);
}

// ---------------------------------------------------------------- Le jeu et sa page

export interface Opened {
  /** Lit la page : le résultat de cette expression. */
  read(expression: string): Promise<unknown>;
  /** Le jeu est fermé pour de bon. */
  closed(): Promise<void>;
}

export const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-joueur-')));
export const downloads = WINDOWS ? join(homedir(), 'Downloads') : join(home, 'Téléchargements');
if (!WINDOWS) {
  mkdirSync(downloads);
  mkdirSync(join(home, '.config'));
  writeFileSync(join(home, '.config', 'user-dirs.dirs'), 'XDG_DOWNLOAD_DIR="$HOME/Téléchargements"\n');
}
export const env: NodeJS.ProcessEnv = { ...process.env };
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
export function tune(program: string, setting: 'AdditionalBrowserArguments' | 'BrowserExecutableFolder', value: string | null) {
  if (!ELEVATED) return;
  const [key, name] = [`'${POLICY}\\${setting}'`, quoted(basename(program))];
  powershell(value === null ? `Remove-ItemProperty -LiteralPath ${key} -Name ${name} -ErrorAction SilentlyContinue` : `if (-not (Test-Path ${key})) { [void](New-Item ${key} -Force) }; [void](New-ItemProperty -LiteralPath ${key} -Name ${name} -Value ${quoted(value)} -Force)`);
}

/** Ce que montre Windows quand le jeu ne répond pas : la fenêtre de devant, et le navigateur lancé. */
export async function explain(program: string) {
  console.log('fenêtre de devant :', activeWindow());
  console.log(powershell(`Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe' or Name='${basename(program).replaceAll("'", "\\'")}'" | ForEach-Object { $_.Name + ' ' + $_.ProcessId + ' ' + $_.CommandLine }`).slice(0, 6000));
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
  // Même si l'essai échoue, l'outil ne reste pas ouvert derrière lui.
  process.once('exit', () => driver.kill());
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    const { value } = (await response.json()) as { value: unknown };
    if (!response.ok) throw new Error(JSON.stringify(value).slice(0, 500));
    return value;
  };
  await until('WebDriver', () => call('GET', '/status'), 10_000);
  const { sessionId } = (await call('POST', '/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: program, args: [] } } } })) as { sessionId: string };
  const running = () => execFileSync('ps', ['-ewwo', 'args'], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C.UTF-8' } }).split('\n').some((line) => line.startsWith(program));
  assert.ok(running());
  return {
    read: (expression) => call('POST', `/session/${sessionId}/execute/async`, { script: `const done = arguments[0]; Promise.resolve(${expression}).then(done, (e) => done('ERREUR ' + e));`, args: [] }),
    closed: async () => {
      await until('la fermeture du jeu', () => !running(), 15_000);
      driver.kill();
    },
  };
}

let port = 4480;
/** Ouvre le programme ; `read` lit sa page. */
export const launch = (program: string): Promise<Opened> => (WINDOWS ? openWindows : openLinux)(program, port++);

// ---------------------------------------------------------------- Le programme publié

/** Le jeu, tel que le joueur le reçoit : ses propriétés sous Windows, son archive ouverte sous Linux. */
export function receivedProgram(): string {
  const files = readdirSync(published);
  let program: string;
  if (WINDOWS) {
    program = join(published, files.find((f) => f.endsWith('.exe'))!);
    const info = JSON.parse(powershell(`(Get-Item -LiteralPath ${quoted(program)}).VersionInfo | Select-Object ProductName,FileDescription,ProductVersion,FileVersionRaw,OriginalFilename | ConvertTo-Json`)) as Record<string, unknown>;
    console.log('Propriétés lues par Windows :', JSON.stringify(info));
    assert.deepEqual([info.ProductName, info.FileDescription, info.ProductVersion, info.OriginalFilename], [name, name, version, `${name}.exe`]);
    powershell(`[Drawing.Icon]::ExtractAssociatedIcon(${quoted(program)}).ToBitmap().Save(${quoted(join(shots, 'icone.png'))})`);
  } else {
    const box = mkdtempSync(join(tmpdir(), 'forge-archive-'));
    execFileSync('tar', ['-xzf', join(published, files.find((f) => f.endsWith('.tar.gz'))!), '-C', box]);
    program = join(box, name, name);
    assert.ok(existsSync(join(box, name, 'LISEZ-MOI.txt')));
  }
  return program;
}
