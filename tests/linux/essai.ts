/**
 * Forge pour Ubuntu, essayé comme le ferait une personne, sur un Ubuntu neuf (un conteneur) :
 *
 *   node --experimental-transform-types tests/linux/essai.ts <forge.deb> <dossier des captures> [version d'Ubuntu]
 *
 * Installer (avec ce que demande le paquet, et rien d'autre), ouvrir, créer un jeu, y jouer au clavier,
 * entendre un son, fermer, mettre à jour, retrouver son jeu, ouvrir en affichage simple, désinstaller.
 * L'application est celle qui est distribuée : elle est conduite par WebDriver, et le clavier est celui de l'écran.
 * L'ordinateur neuf est dans ubuntu.ts.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { freshUbuntu, until, wait, type Page } from './ubuntu.ts';

const [deb = '', shots = '', ubuntu = '24.04'] = process.argv.slice(2);
if (!deb || !shots) throw new Error('usage : essai.ts <forge.deb> <dossier des captures> [version d’Ubuntu]');
const { version, say, root, camille, args, install, photo, open, finish } = await freshUbuntu({ deb, shots, ubuntu, program: 'forge-desktop', packageName: 'forge', title: 'Forge', pilot: 'TAURI_WEBVIEW_AUTOMATION=true' });

root('desktop-file-validate /usr/share/applications/Forge.desktop');
assert.match(root('cat /usr/share/applications/Forge.desktop'), /^Exec=forge-desktop$/m);
for (const size of ['32x32', '128x128', '256x256@2']) root(`test -s /usr/share/icons/hicolor/${size}/apps/forge-desktop.png`);

/** Ouvre Forge, et attend de la voir. */
async function forge(simple = false) {
  const start = Date.now();
  const page = await open(simple);
  await page.see('Forge à l’écran', '.composer textarea');
  say(`ouvert en ${((Date.now() - start) / 1000).toFixed(1)} s${simple ? ', en affichage simple' : ''}`);
  return page;
}
const go = (page: Page, hash: string) => page.read(`(location.hash = ${JSON.stringify(hash)}, 1)`);
/** Joue vraiment : la flèche du clavier mène le héros à sa première pièce. */
async function play(page: Page, project: string, name: string) {
  await go(page, `#/jouer/${project}`);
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

let page = await forge();
assert.equal(await page.read('Object.isFrozen(Object.prototype)'), true);
photo('accueil');
// La preuve que la fenêtre dessine vraiment se prend ici : l'accueil, volontairement presque vide, n'a que 10 à 20 couleurs.
await go(page, '#/creer');
await until('les créations dessinées', async () => photo('creer') > 60);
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
install('neuf.deb');
assert.equal(root('dpkg-query -W -f "\\${Version}" forge'), version);
page = await forge();
assert.ok(await page.read<boolean>(`(location.hash = '#/projets', new Promise((r) => setTimeout(() => r(document.querySelector('main').innerText.includes('trésor')), 2500)))`), 'Le jeu a disparu après la mise à jour.');
photo('projets');
say(`mis à jour en ${version}, jeu retrouvé`);
await page.close();

// « Affichage simple », dans le menu de l'icône, pour les cartes graphiques qui laissent la fenêtre blanche.
page = await forge(true);
await play(page, project, 'simple');
await page.close();

// Désinstaller retire le programme, jamais les créations.
root('apt-get remove -y forge');
assert.equal(root('ls /usr/bin/forge-desktop /usr/share/applications/Forge.desktop 2>/dev/null || true'), '');
const kept = root('find /home/camille -name forge.sqlite -size +0');
assert.ok(kept, 'Les créations ont disparu avec le programme.');
say('désinstallé, créations gardées');
finish();
