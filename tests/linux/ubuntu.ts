/**
 * Un Ubuntu neuf dans un conteneur, avec un écran, un clavier, un haut-parleur et une personne, Camille : de quoi
 * essayer un paquet comme elle le ferait. Sert à essai.ts (Forge), à
 * ludotheque.ts (BoréalFX · Ludothèque) et à prisme.ts (Prisme, Shield et Hope).
 * Il faut Docker. Rien n'est installé sur la machine qui lance l'essai.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
export async function until<T>(what: string, read: () => Promise<T>, ms = 60_000): Promise<T> {
  let last: unknown;
  for (const end = Date.now() + ms; Date.now() < end; await wait(200)) {
    const value = await read().catch((e: unknown) => void (last = e));
    if (value) return value;
  }
  throw new Error(`Trop long : ${what}${last ? ` (${String(last)})` : ''}`);
}

/** `program` : le nom du programme et de son paquet ; `title` : celui de sa fenêtre ; `pilot` : ce qui permet de lire sa page. */
export async function freshUbuntu({ deb, shots, ubuntu, program, packageName, title, pilot, files = {} }: { deb: string; shots: string; ubuntu: string; program: string; packageName: string; title: string; pilot: string; files?: Record<string, string> }) {
  mkdirSync(shots, { recursive: true });
  const began = Date.now();
  const seconds = () => Math.round((Date.now() - began) / 1000);
  const say = (what: string) => console.log(`${String(seconds()).padStart(4)} s · Ubuntu ${ubuntu} · ${what}`);

  // Deux paquets : le vrai, et le même avec un numéro plus ancien, pour essayer la mise à jour.
  const box = mkdtempSync(join(tmpdir(), 'essai-ubuntu-'));
  copyFileSync(resolve(deb), join(box, 'neuf.deb'));
  for (const [name, path] of Object.entries(files)) copyFileSync(path, join(box, name));
  execFileSync('bash', ['-ec', 'dpkg-deb -R neuf.deb avant && sed -i "s/^Version: .*/Version: 0.0.0/" avant/DEBIAN/control && dpkg-deb -b --root-owner-group -Zgzip -z1 avant avant.deb && rm -r avant && chmod -R a+rX .'], { cwd: box, stdio: 'ignore' });
  const version = execFileSync('dpkg-deb', ['-f', join(box, 'neuf.deb'), 'Version'], { encoding: 'utf8' }).trim();

  // Le réseau de la machine : WebDriver s'y joint. Un écran et un port par version, pour en essayer plusieurs à la fois.
  const place = Number(ubuntu.slice(0, 2));
  const [display, port] = [`:${place + 100}`, 4400 + place];
  const id = execFileSync('docker', ['run', '--rm', '-d', '--network', 'host', '--ipc', 'private', '-v', `${box}:/paquets:ro`, `ubuntu:${ubuntu}`, 'sleep', '1200'], { encoding: 'utf8' }).trim();
  process.once('exit', () => {
    execFileSync('docker', ['kill', id], { stdio: 'ignore' });
    rmSync(box, { recursive: true });
  });
  /** Une commande dans cet Ubuntu, en administrateur. */
  const root = (script: string) => {
    try {
      return execFileSync('docker', ['exec', '-e', 'DEBIAN_FRONTEND=noninteractive', '-e', 'LC_ALL=C.UTF-8', id, 'bash', '-ec', script], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    } catch (e) {
      const { stdout, stderr } = e as { stdout?: string; stderr?: string };
      throw new Error(`${script}\n${stdout?.slice(-2000)}\n${stderr?.slice(-2000)}`);
    }
  };
  const SESSION = `export HOME=/home/camille XDG_RUNTIME_DIR=/run/user/1000 DISPLAY=${display} LC_ALL=fr_CA.UTF-8 LIBGL_ALWAYS_SOFTWARE=1 DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus; cd`;
  const args = (script: string) => ['exec', '-u', 'camille', id, 'bash', '-ec', `${SESSION}; ${script}`];
  /** Une commande dans la session de Camille, sans droit particulier. */
  const camille = (script: string) => execFileSync('docker', args(script), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  /** La même, qui reste ouverte. Ce que disent ces programmes va dans un fichier, à lire si l'essai échoue. */
  const noise = openSync(join(shots, `${ubuntu}-programmes.txt`), 'w');
  const leave = (script: string) => spawn('docker', args(script), { stdio: ['ignore', 'ignore', noise] });

  const install = (file: 'avant.deb' | 'neuf.deb') => root(`apt-get install -y /paquets/${file}`);
  root('apt-get update -qq');
  install('avant.deb');
  // Ce que le paquet demande suffit : aucune bibliothèque ne manque.
  const missing = root(`ldd /usr/bin/${program} | grep "not found" || true`);
  if (missing) throw new Error(`Il manque : ${missing}`);
  say(`installé : ${root(`dpkg-query -W -f '\${Version}, \${Installed-Size} ko' ${packageName}`)}`);

  // WebDriver a changé de paquet avec Ubuntu 26.04.
  root(`apt-get install -y --no-install-recommends xvfb openbox xdotool wmctrl imagemagick dbus pulseaudio pulseaudio-utils desktop-file-utils locales ${place >= 26 ? 'webkitgtk-webdriver' : 'webkit2gtk-driver'}`);
  // En français du Canada. Un Ubuntu nu dit parler « C » : ce n'est pas une langue, et le lecteur Flash la refuse.
  root('locale-gen fr_CA.UTF-8');
  root('useradd -m -u 1000 camille 2>/dev/null || usermod -l camille -d /home/camille -m ubuntu; install -d -o 1000 -m 700 /run/user/1000');
  leave(`Xvfb ${display} -screen 0 1440x900x24`);
  leave('dbus-daemon --session --nofork --address=$DBUS_SESSION_BUS_ADDRESS');
  await until('l’écran', async () => camille('xdotool getdisplaygeometry'), 15_000);
  leave('openbox');
  // Un haut-parleur qui n'existe pas : ce qui en sort peut être enregistré.
  camille('pulseaudio --daemonize --exit-idle-time=-1; pactl load-module module-null-sink sink_name=essai; pactl set-default-sink essai');

  const photo = (name: string) => {
    camille(`import -window root /tmp/${name}.png`);
    execFileSync('docker', ['cp', '-q', `${id}:/tmp/${name}.png`, join(shots, `${ubuntu}-${name}.png`)]);
    return Number(camille(`convert /tmp/${name}.png -sample 40x22! -format %k info:`));
  };
  /** Le nombre de couleurs, au point près, à l'intérieur de la fenêtre : 1 quand elle est vide. Pour les pages sobres. */
  const inside = (name: string) => {
    photo(name);
    return Number(camille(`convert /tmp/${name}.png -gravity center -crop 600x600+0+0 +repage -format %k info:`));
  };
  const windows = () => Number(camille(`wmctrl -l | grep -c -F "${title}" || true`));
  /** Fermer, comme avec la croix de la fenêtre ; le programme s'arrête pour de bon. */
  const close = async (app = { program, title }) => {
    const { program, title } = app;
    camille(`wmctrl -F -c "${title}"`);
    await until('la fermeture', async () => camille(`pgrep -f ^/usr/bin/${program} || pgrep -f ^${program} || echo fermé`) === 'fermé', 20_000);
  };
  /** Ouvre l'application distribuée (ou une autre du même écosystème), et rend de quoi lire sa page et y appuyer. */
  async function open(simple = false, app = { program, title }) {
    const { program } = app;
    const driver = leave(`${pilot} ${simple ? 'WEBKIT_DISABLE_DMABUF_RENDERER=1 ' : ''}exec WebKitWebDriver --port=${port}`);
    const call = async (path: string, body?: unknown, method = body ? 'POST' : 'GET') => {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
      const { value } = (await response.json()) as { value: any };
      if (!response.ok) throw new Error(JSON.stringify(value).slice(0, 600));
      return value;
    };
    await until('WebDriver', () => call('/status'), 15_000);
    const { sessionId } = await call('/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: `/usr/bin/${program}`, args: [] } } } });
    // ADR-176 : avant sa version 2.52, WebKit reçoit le réglage qui évite l'arrêt net du moteur ; après, rien.
    const webkit = root("dpkg-query -W -f '${Version}' libwebkit2gtk-4.1-0");
    const older = /^2\.(\d+)\./.exec(webkit);
    assert.ok(older, `Version de WebKit illisible : ${webkit}`);
    const given = await until('la page de WebKit', async () => camille(`tr '\\0' '\\n' < /proc/$(pgrep -n WebKitWebProces)/environ`), 15_000);
    const calm = given.split('\n').filter((line) => line.startsWith('JSC_')).join(' ') || 'aucun';
    assert.equal(calm, Number(older[1]) < 52 ? 'JSC_useConcurrentJIT=false' : 'aucun', `Réglage de WebKit ${webkit}`);
    const read = <T>(expression: string, ...given: unknown[]) => call(`/session/${sessionId}/execute/async`, { script: `const done = arguments[arguments.length - 1]; Promise.resolve(${expression}).then(done, (e) => done('ERREUR ' + e));`, args: given }) as Promise<T>;
    const see = (what: string, selector: string, ms?: number) => until(what, () => read<boolean>(`!!document.querySelector(${JSON.stringify(selector)})`), ms);
    return {
      read,
      see,
      click: async (what: string, selector: string) => {
        await see(what, selector);
        await read(`(document.querySelector(${JSON.stringify(selector)}).click(), 1)`);
      },
      /** Lit ensuite l'intérieur de ce cadre, ou de nouveau la page. */
      inside: async (selector?: string) => {
        const frame = selector && (await call(`/session/${sessionId}/element`, { using: 'css selector', value: selector }));
        await call(`/session/${sessionId}/frame`, { id: frame ?? null });
      },
      close: async () => {
        await close(app);
        driver.kill();
        camille('pkill WebKitWebDriver || true');
      },
    };
  }
  const finish = () => {
    writeFileSync(join(shots, `${ubuntu}.txt`), `réussi en ${seconds()} s\n`);
    process.exit(0);
  };
  return { ubuntu, version, display, say, root, camille, args, leave, install, photo, inside, windows, close, open, finish };
}
export type Page = Awaited<ReturnType<Awaited<ReturnType<typeof freshUbuntu>>['open']>>;
