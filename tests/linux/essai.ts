/**
 * Forge pour Ubuntu, essayé comme le ferait une personne, sur un Ubuntu neuf (un conteneur) :
 *
 *   node --experimental-transform-types tests/linux/essai.ts <forge.deb> <dossier des captures> [version d'Ubuntu]
 *
 * Installer (avec ce que demande le paquet, et rien d'autre), ouvrir, créer un jeu, y jouer au clavier,
 * entendre un son, fermer, mettre à jour, retrouver son jeu, ouvrir en affichage simple, désinstaller.
 * L'application est celle qui est distribuée : elle est conduite par WebDriver, et le clavier est celui de l'écran.
 * Il faut Docker. Rien n'est installé sur la machine qui lance l'essai.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [deb = '', shots = '', ubuntu = '24.04'] = process.argv.slice(2);
if (!deb || !shots) throw new Error('usage : essai.ts <forge.deb> <dossier des captures> [version d’Ubuntu]');
mkdirSync(shots, { recursive: true });
const began = Date.now();
const say = (what: string) => console.log(`${String(Math.round((Date.now() - began) / 1000)).padStart(4)} s · Ubuntu ${ubuntu} · ${what}`);
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function until<T>(what: string, read: () => Promise<T>, ms = 60_000): Promise<T> {
  let last: unknown;
  for (const end = Date.now() + ms; Date.now() < end; await wait(200)) {
    const value = await read().catch((e: unknown) => void (last = e));
    if (value) return value;
  }
  throw new Error(`Trop long : ${what}${last ? ` (${String(last)})` : ''}`);
}

// ---------------------------------------------------------------- L'ordinateur neuf

// Deux paquets : le vrai, et le même avec un numéro plus ancien, pour essayer la mise à jour.
const box = mkdtempSync(join(tmpdir(), 'forge-ubuntu-'));
copyFileSync(resolve(deb), join(box, 'forge.deb'));
execFileSync('bash', ['-ec', 'dpkg-deb -R forge.deb avant && sed -i "s/^Version: .*/Version: 0.0.0/" avant/DEBIAN/control && dpkg-deb -b --root-owner-group -Zgzip -z1 avant avant.deb && rm -r avant'], { cwd: box, stdio: 'ignore' });
const version = execFileSync('dpkg-deb', ['-f', join(box, 'forge.deb'), 'Version'], { encoding: 'utf8' }).trim();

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
const SESSION = `export HOME=/home/camille XDG_RUNTIME_DIR=/run/user/1000 DISPLAY=${display} LC_ALL=C.UTF-8 LIBGL_ALWAYS_SOFTWARE=1 DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus; cd`;
const args = (script: string) => ['exec', '-u', 'camille', id, 'bash', '-ec', `${SESSION}; ${script}`];
/** Une commande dans la session de Camille, sans droit particulier. */
const camille = (script: string) => execFileSync('docker', args(script), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
/** La même, qui reste ouverte. Ce que disent ces programmes va dans un fichier, à lire si l'essai échoue. */
const noise = openSync(join(shots, `${ubuntu}-programmes.txt`), 'w');
const leave = (script: string) => spawn('docker', args(script), { stdio: ['ignore', 'ignore', noise] });

const install = (file: string) => root(`apt-get install -y /paquets/${file}`);
root('apt-get update -qq');
install('avant.deb');
// Ce que le paquet demande suffit : aucune bibliothèque ne manque.
assert.equal(root('ldd /usr/bin/forge-desktop | grep "not found" || true'), '');
say(`installé : ${root('dpkg-query -W -f "\\${Version}, \\${Installed-Size} ko" forge')}`);

// WebDriver a changé de paquet avec Ubuntu 26.04.
root(`apt-get install -y --no-install-recommends xvfb openbox xdotool wmctrl imagemagick dbus pulseaudio pulseaudio-utils desktop-file-utils ${place >= 26 ? 'webkitgtk-webdriver' : 'webkit2gtk-driver'}`);
root('useradd -m -u 1000 camille 2>/dev/null || usermod -l camille -d /home/camille -m ubuntu; install -d -o 1000 -m 700 /run/user/1000');
root('desktop-file-validate /usr/share/applications/Forge.desktop');
assert.match(root('cat /usr/share/applications/Forge.desktop'), /^Exec=forge-desktop$/m);
for (const size of ['32x32', '128x128', '256x256@2']) root(`test -s /usr/share/icons/hicolor/${size}/apps/forge-desktop.png`);
leave(`Xvfb ${display} -screen 0 1440x900x24`);
leave('dbus-daemon --session --nofork --address=$DBUS_SESSION_BUS_ADDRESS');
await until('l’écran', async () => camille('xdotool getdisplaygeometry'), 15_000);
leave('openbox');
// Un haut-parleur qui n'existe pas : ce qui en sort peut être enregistré.
camille('pulseaudio --daemonize --exit-idle-time=-1; pactl load-module module-null-sink sink_name=essai; pactl set-default-sink essai');

// ---------------------------------------------------------------- Forge, conduite comme par une personne

const photo = (name: string) => {
  camille(`import -window root /tmp/${name}.png`);
  execFileSync('docker', ['cp', '-q', `${id}:/tmp/${name}.png`, join(shots, `${ubuntu}-${name}.png`)]);
  return Number(camille(`convert /tmp/${name}.png -sample 40x22! -format %k info:`));
};
async function open(simple = false) {
  const start = Date.now();
  const driver = leave(`TAURI_WEBVIEW_AUTOMATION=true ${simple ? 'WEBKIT_DISABLE_DMABUF_RENDERER=1 ' : ''}exec WebKitWebDriver --port=${port}`);
  const call = async (path: string, body?: unknown, method = body ? 'POST' : 'GET') => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    const { value } = (await response.json()) as { value: any };
    if (!response.ok) throw new Error(JSON.stringify(value).slice(0, 600));
    return value;
  };
  await until('WebDriver', () => call('/status'), 15_000);
  const { sessionId } = await call('/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: '/usr/bin/forge-desktop', args: [] } } } });
  const page = {
    read: <T>(expression: string) => call(`/session/${sessionId}/execute/async`, { script: `const done = arguments[0]; Promise.resolve(${expression}).then(done, (e) => done('ERREUR ' + e));`, args: [] }) as Promise<T>,
    see: (what: string, selector: string, ms?: number) => until(what, () => page.read<boolean>(`!!document.querySelector(${JSON.stringify(selector)})`), ms),
    click: async (what: string, selector: string) => {
      await page.see(what, selector);
      await page.read(`(document.querySelector(${JSON.stringify(selector)}).click(), 1)`);
    },
    go: (hash: string) => page.read(`(location.hash = ${JSON.stringify(hash)}, 1)`),
    /** Fermer, comme avec la croix de la fenêtre ; Forge s'arrête pour de bon. */
    close: async () => {
      camille('wmctrl -F -c Forge');
      await until('la fermeture', async () => camille('pgrep -x forge-desktop || echo fermé') === 'fermé', 20_000);
      driver.kill();
      camille('pkill WebKitWebDriver || true');
    },
  };
  await page.see('Forge à l’écran', 'nav');
  say(`ouvert en ${((Date.now() - start) / 1000).toFixed(1)} s${simple ? ', en affichage simple' : ''}`);
  return page;
}
type Page = Awaited<ReturnType<typeof open>>;
/** Joue vraiment : la flèche du clavier mène le héros à sa première pièce. */
async function play(page: Page, project: string, name: string) {
  await page.go(`#/jouer/${project}`);
  await page.see('le jeu prêt', '[data-testid="player"][data-player-state="ready"]');
  const coins = () => page.read<number>(`Number(document.querySelector('[data-testid="play-counter"][data-counter="1"]').dataset.value)`);
  assert.equal(await coins(), 0);
  camille('xdotool search --onlyvisible --name "^Forge$" windowfocus; xdotool keydown Up');
  await until('une pièce ramassée', async () => (await coins()) >= 1, 40_000);
  camille('xdotool keyup Up');
  const colours = photo(name);
  assert.ok(colours > 40, `L'image du jeu est presque vide : ${colours} couleurs.`);
  say(`jeu dessiné par ${await page.read<string>(`document.querySelector('[data-testid="player"]').dataset.playerApi`)}, joué au clavier, une pièce ramassée`);
}

let page = await open();
assert.equal(await page.read('Object.isFrozen(Object.prototype)'), true);
await until('l’accueil dessiné', async () => photo('accueil') > 60);
await page.go('#/creer');
await page.click('un jeu prêt', '[data-ready="chasse-au-tresor"] [data-testid="ready-create"]');
await page.see('le jeu dans l’éditeur', '[data-testid="editor"][data-editor-objects="29"]');
const project = decodeURIComponent(/#\/moteur\/editeur\/([^/]+)/.exec(await page.read<string>('location.hash'))![1]!);
await play(page, project, 'jeu');

// Le son : une note de 440 Hz sort par le haut-parleur de l'ordinateur. (Les jeux passent par le même chemin.)
const heard = spawn('docker', args('timeout 6 parec -d essai.monitor --format=s16le --rate=44100 --channels=1 || true'), { stdio: ['ignore', 'pipe', 'inherit'] });
const parts: Buffer[] = [];
heard.stdout.on('data', (d: Buffer) => parts.push(d));
await wait(1000);
await page.read(`(() => { const c = new AudioContext(), o = c.createOscillator(); o.frequency.value = 440; o.connect(c.destination); o.start(); o.stop(c.currentTime + 3); return c.resume(); })()`);
await new Promise((done) => heard.once('close', done));
const sound = Buffer.concat(parts);
const wave = Array.from({ length: sound.length >> 1 }, (_, i) => sound.readInt16LE(i * 2));
const loud = wave.filter((v) => Math.abs(v) > 3000).length / 44100;
assert.ok(loud > 1.5, `Presque rien d'entendu : ${loud.toFixed(2)} s.`);
// La hauteur, sur une seconde en plein milieu de la note : le nombre de fois où l'onde repasse par zéro en montant.
const first = wave.findIndex((v) => Math.abs(v) > 3000) + 22_050;
const middle = wave.slice(first, first + 44_100);
const pitch = middle.filter((v, i) => i > 0 && middle[i - 1]! < 0 && v >= 0).length;
say(`son entendu : ${loud.toFixed(1)} s, ${pitch} Hz`);
assert.ok(Math.abs(pitch - 440) <= 3, `Le son est déformé : ${pitch} Hz au lieu de 440.`);
await page.close();

// La mise à jour s'installe par-dessus, et le jeu est toujours là.
install('forge.deb');
assert.equal(root('dpkg-query -W -f "\\${Version}" forge'), version);
page = await open();
assert.ok(await page.read<boolean>(`(location.hash = '#/projets', new Promise((r) => setTimeout(() => r(document.querySelector('main').innerText.includes('trésor')), 2500)))`), 'Le jeu a disparu après la mise à jour.');
photo('projets');
say(`mis à jour en ${version}, jeu retrouvé`);
await page.close();

// « Affichage simple », dans le menu de l'icône, pour les cartes graphiques qui laissent la fenêtre blanche.
page = await open(true);
await play(page, project, 'simple');
await page.close();

// Désinstaller retire le programme, jamais les créations.
root('apt-get remove -y forge');
assert.equal(root('ls /usr/bin/forge-desktop /usr/share/applications/Forge.desktop 2>/dev/null || true'), '');
const kept = root('find /home/camille -name forge.sqlite -size +0');
assert.ok(kept, 'Les créations ont disparu avec le programme.');
say('désinstallé, créations gardées');
writeFileSync(join(shots, `${ubuntu}.txt`), `réussi en ${Math.round((Date.now() - began) / 1000)} s\n`);
process.exit(0);
