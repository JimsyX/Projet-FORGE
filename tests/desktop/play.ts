/**
 * Un jeu publié par Forge pour Windows et Linux, lancé pour de vrai (14l-2) :
 *
 *   node --experimental-transform-types tests/desktop/play.ts <dossier publié> <dossier des captures> [lecteur vide]
 *
 * Le dossier publié vient des vrais boutons de Forge (tests/e2e/desktop-app.engine.spec.ts). Le jeu
 * est ouvert, gagné, photographié, mis en plein écran, fermé, puis rouvert : la partie est reprise.
 * (Le clavier, l'écran et la page du jeu : driver.ts.)
 *
 * Linux sans écran : xvfb-run -a -s "-screen 0 1600x900x24" bash -c 'openbox & node … ', avec
 * xdotool, openbox et WebKitWebDriver.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { activeWindow, downloads, env, explain, home, key, launch, name, reader, receivedProgram, screen, tune, until, wait, WINDOWS, type Opened } from './driver.ts';

const at = (id: string) => `document.querySelector('[data-testid="${id}"]')`;
async function open(program: string): Promise<Opened> {
  const start = Date.now();
  const game = await launch(program);
  await until('le jeu prêt', async () => (await game.read(`${at('player')}?.dataset.playerState`)) === 'ready');
  console.log(`forge-lecteur: prêt en ${Date.now() - start} ms (${String(await game.read(`${at('player')}.dataset.playerApi`))})`);
  return game;
}

// ---------------------------------------------------------------- La partie

const program = receivedProgram();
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
