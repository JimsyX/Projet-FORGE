/**
 * BoréalFX · Ludothèque pour Ubuntu, essayée comme le ferait une personne, sur un Ubuntu neuf (ubuntu.ts) :
 *
 *   node --experimental-transform-types tests/linux/make-games.ts <dossier des jeux>
 *   node --experimental-transform-types tests/linux/ludotheque.ts <paquet.deb> <dossier des jeux> <dossier des captures> [version d'Ubuntu]
 *
 * Installer, ouvrir, ajouter un jeu de Forge avec la vraie fenêtre « Ouvrir un fichier », y jouer au clavier, ajouter
 * un jeu web, qui essaie toutes ses technologies, fermer en pleine partie et la retrouver, mettre à jour, jouer à un jeu
 * Flash, un jeu LÖVE et un projet Scratch, désinstaller.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { freshUbuntu, until, wait } from './ubuntu.ts';

const [deb = '', games = '', shots = '', ubuntu = '24.04'] = process.argv.slice(2);
if (!deb || !games || !shots) throw new Error('usage : ludotheque.ts <paquet.deb> <dossier des jeux> <dossier des captures> [version d’Ubuntu]');
const TITLE = 'BoréalFX · Ludothèque';
const ICON = 'borealfx-ludotheque';
const { version, say, root, camille, leave, install, photo, windows, close, open, finish } = await freshUbuntu({
  deb, shots, ubuntu, program: 'borealfx-ludotheque', packageName: 'borealfx-ludotheque', title: TITLE, pilot: 'FORGE_LECTEUR_ESSAI=1',
  files: { 'mini-jeux.forgejeu': join(games, 'mini-jeux.forgejeu') },
});
root(`desktop-file-validate /usr/share/applications/${ICON}.desktop; test -s /usr/share/icons/hicolor/scalable/apps/${ICON}.svg`);

const ADD = `[...document.querySelectorAll('button')].find((b) => b.innerText.includes('Ajouter un jeu'))`;
const library = async (simple = false) => {
  const start = Date.now();
  const page = await open(simple);
  await page.see('la ludothèque', 'h1');
  await until('ses jeux', () => page.read<boolean>(`!document.querySelector('main').innerText.includes('Chargement…')`));
  say(`ouverte en ${((Date.now() - start) / 1000).toFixed(1)} s${simple ? ', en affichage simple' : ''}`);
  return page;
};

let page = await library();
assert.match(await page.read<string>(`document.querySelector('main').innerText`), /Aucun jeu/);
// Rien n'en sort : ni Internet, ni les fichiers de l'ordinateur.
for (const away of ['https://example.com/', 'file:///etc/passwd', 'ludotheque://localhost/../../../../etc/passwd']) {
  assert.equal(await page.read(`fetch(${JSON.stringify(away)}).then((r) => (r.ok ? 'lu' : 'refusé'), () => 'refusé')`), 'refusé', away);
}
const [x, y] = await page.read<[number, number]>(`(() => { const r = ${ADD}.getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]; })()`);
await until('l’accueil dessiné', async () => photo('ludotheque-vide') > 20);
await page.close();

// Comme une personne, sans outil d'essai : la souris, puis la fenêtre « Ouvrir un fichier » du système.
leave('exec borealfx-ludotheque');
await until('la fenêtre', async () => windows() === 1);
await wait(2500);
// Ubuntu rattache la fenêtre à son icône par ce nom.
assert.match(camille('wmctrl -lx'), new RegExp(` ${/^StartupWMClass=(.+)$/m.exec(root(`cat /usr/share/applications/${ICON}.desktop`))![1]}\\.`));
camille(`w=$(xdotool search --onlyvisible --name "^${TITLE}$" | tail -1); xdotool windowactivate --sync $w; xdotool mousemove --window $w ${x} ${y} click 1`);
const dialogs = () => Number(camille('wmctrl -l | wc -l')) - windows();
await until('la fenêtre pour choisir un fichier', async () => dialogs() === 1, 15_000);
await wait(800);
photo('ludotheque-choisir');
// Le premier « / » fait apparaître le champ du chemin : ce qui suit attend qu'il soit là.
camille('xdotool type /; sleep 0.8; xdotool type --delay 40 paquets/mini-jeux.forgejeu; sleep 0.6; xdotool key Return');
await until('le fichier choisi', async () => dialogs() === 0, 15_000);
await wait(2500);
photo('ludotheque-ajoute');
// La rouvrir ramène celle qui est déjà là : deux en même temps se marcheraient dessus.
camille('timeout 10 borealfx-ludotheque');
assert.equal(windows(), 1);
await close();
say('jeu ajouté à la souris ; une seule ludothèque à la fois');

page = await library();
const cards = () => page.read<number>(`document.querySelectorAll('[data-game-id]').length`);
await until('le jeu ajouté', async () => (await cards()) === 1, 10_000);
const press = async (what: string, text: string) => {
  const button = `[...document.querySelectorAll('button')].find((b) => (b.ariaLabel ?? b.innerText).startsWith(${JSON.stringify(text)}))`;
  await until(what, () => page.read<boolean>(`!!${button}`));
  await page.read(`(${button}.click(), 1)`);
};
/** Joue au jeu de Forge : la flèche droite mène à la pièce, qui fait gagner. */
async function win(name: string, again = false) {
  await press('le bouton Jouer', 'Jouer à « Mini-jeux »');
  await page.see('le jeu prêt', '[data-testid="player"][data-player-state="ready"]');
  // Déjà commencé, le jeu propose de continuer ou de recommencer.
  if (again) await press('le bouton Recommencer', '⏮ Recommencer');
  await wait(500);
  camille(`xdotool search --onlyvisible --name "^${TITLE}$" windowfocus; xdotool keydown Right`);
  await page.see('la fin de la partie', '[data-testid="play-end"][data-win="true"]', 40_000);
  camille('xdotool keyup Right');
  assert.ok(photo(name) > 20, 'L’image du jeu est presque vide.');
  say(`jeu de Forge dessiné par ${await page.read<string>(`document.querySelector('[data-testid="player"]').dataset.playerApi`)}, gagné au clavier`);
}
await win('ludotheque-jeu');
await page.close();

page = await library();
await page.see('le record gardé', '[data-testid="game-records"]');

// Un jeu web, qui essaie dans sa boîte toutes les technologies d'un jeu d'aujourd'hui.
const add = (file: string) =>
  page.read(
    `(() => { const all = new DataTransfer(); all.items.add(new File([Uint8Array.from(atob(arguments[0]), (c) => c.charCodeAt(0))], arguments[1])); const input = document.querySelector('input[type=file]'); input.files = all.files; input.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`,
    readFileSync(join(games, file)).toString('base64'),
    file,
  );
await add('essai-web.zip');
await until('le jeu web ajouté', async () => (await cards()) === 2);
const webName = await page.read<string>(`[...document.querySelectorAll('[data-game-id] h3')].map((h) => h.firstChild.data.trim()).find((n) => n !== 'Mini-jeux')`);
/** Rend ce que le jeu avait gardé : combien de fois il a été ouvert, et ce qu'il a noté en partant. */
async function playWeb(name: string): Promise<string> {
  await press('le bouton Jouer', `Jouer à « ${webName} »`);
  await page.see('le jeu web ouvert', '[data-testid="web-player"][data-web-state="open"]');
  const pads = await page.read<boolean>(`'getGamepads' in navigator`);
  await page.inside('[data-testid="web-player"] iframe');
  await page.see('le bilan', '#bilan[data-fini="true"]', 40_000);
  const all = await page.read<[string, string][]>(`[...document.querySelectorAll('[data-essai]')].map((e) => [e.dataset.essai, e.dataset.resultat])`);
  const refused = all.filter(([, result]) => result !== 'oui');
  const seen = await page.read<string>(`localStorage.getItem('ouvertures') + ' ' + localStorage.getItem('depart')`);
  await page.inside();
  photo(name);
  assert.ok(all.length > 30 && refused.length === 0, `${all.length} essais, sans réussite : ${JSON.stringify(refused)}`);
  say(`jeu web « ${webName} » : ${all.length} essais réussis${pads ? '' : ' (pas de manette dans cet Ubuntu)'}`);
  return seen;
}
assert.equal(await playWeb('ludotheque-web'), '1 null');
// Fermer la fenêtre en pleine partie : le jeu garde ce qu'il ne garde qu'en partant.
await page.close();

install('neuf.deb');
assert.equal(root('dpkg-query -W -f "\\${Version}" borealfx-ludotheque'), version);
page = await library();
await until('les jeux gardés', async () => (await cards()) === 2);
assert.equal(await playWeb('ludotheque-web-2'), '2 0 touche(s)');
say(`mise à jour en ${version} : jeux, record et partie retrouvés`);

const back = async () => {
  await press('le retour', '← Ludothèque');
  // Le jeu garde sa partie avant de rendre la place.
  await until('le jeu fermé', () => page.read<boolean>(`!document.querySelector('[data-testid="web-player"]')`));
};
await back();

/** Les jeux aux carrés : ce que l'on voit à l'écran dit combien de fois ils ont été ouverts, et ce qu'ils ont entendu. */
async function squares(name: string, times: number, ...heard: string[]): Promise<string> {
  const picture = `ludotheque-${name}`;
  return until(`${name}, ouvert ${times} fois, ${heard.join(' et ') || 'sans rien toucher'}`, async () => {
    photo(picture);
    return execFileSync(process.execPath, ['--experimental-transform-types', '--no-warnings', join(import.meta.dirname, '../android/played-games.ts'), 'voir', join(shots, `${ubuntu}-${picture}.png`), String(times), ...heard], { encoding: 'utf8', stdio: 'pipe' }).trim();
  });
}
for (const [name, file] of [['flash', 'Carres-Flash.swf'], ['love', 'Carres-LOVE.love'], ['scratch', 'Carres-Scratch.sb3']] as const) {
  const known = await page.read<string[]>(`[...document.querySelectorAll('[data-game-id]')].map((c) => c.dataset.gameId)`);
  await add(file);
  const id = await until(`${file} ajouté`, () => page.read<string | undefined>(`[...document.querySelectorAll('[data-game-id]')].map((c) => c.dataset.gameId).find((id) => !arguments[0].includes(id))`, known));
  const play = () => page.click('le bouton Jouer', `[data-game-id="${id}"] button[aria-label^="Jouer à"]`);
  await play();
  const spot = await squares(name, 1);
  camille(`xdotool mousemove ${spot} mousedown 1; sleep 0.2; xdotool mouseup 1`);
  await squares(name, 1, 'clic');
  camille('xdotool keydown space; sleep 0.2; xdotool keyup space');
  await squares(name, 1, 'clic', 'touche');
  await back();
  await play();
  await squares(name, 2);
  await back();
  say(`${file} : dessiné, joué à la souris et au clavier, partie gardée`);
}
await page.close();

page = await library(true);
await win('ludotheque-simple', true);
await page.close();

// Désinstaller retire le programme, jamais les jeux.
root('apt-get remove -y borealfx-ludotheque');
assert.equal(root(`ls -d /usr/bin/borealfx-ludotheque /usr/share/borealfx-ludotheque /usr/share/applications/${ICON}.desktop 2>/dev/null || true`), '');
assert.ok(root('find /home/camille/.local/share/borealfx-ludotheque -type f -size +0 | head -1'), 'Les jeux ont disparu avec le programme.');
say('désinstallée, jeux gardés');
finish();
