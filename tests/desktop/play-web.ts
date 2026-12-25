/**
 * Un jeu web publié par Forge pour Windows et Linux, lancé pour de vrai (15-2) :
 *
 *   node --experimental-transform-types tests/desktop/play-web.ts <dossier publié> <dossier des captures>
 *
 * Le jeu est le projet d'essai (packages/web-app/test/app), publié par les vrais boutons de Forge
 * (tests/e2e/web-publish.engine.spec.ts). Il essaie ses 39 technologies dans son cadre fermé, reçoit le
 * clavier, prend tout l'écran, est fermé comme par un joueur, puis rouvert : sa partie est là, y compris ce
 * qu'il n'a gardé qu'en partant. Un cadre fermé ne se lit pas de l'extérieur : son bilan se lit dans ce que
 * l'application a rangé.
 */
import assert from 'node:assert/strict';
import { activeWindow, key, launch, name, receivedProgram, screen, until, wait, type Opened } from './driver.ts';

/** La partie gardée (packages/web-app/src/alone.ts). L'armoire est ouverte comme le fait la page, au cas où elle ne l'est pas encore. */
const KEPT = `new Promise((done, fail) => {
  const opening = indexedDB.open('eco-jeu-web', 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore('partie');
  opening.onerror = () => fail(opening.error);
  opening.onsuccess = () => {
    const db = opening.result;
    const asked = db.transaction('partie').objectStore('partie').get('seule');
    asked.onsuccess = () => (db.close(), done(asked.result ?? {}));
  };
})`;
const kept = (game: Opened) => game.read(KEPT) as Promise<Record<string, string>>;

/** Ouvre le jeu et attend le bilan de ses essais, pour cette ouverture-là. */
async function open(program: string, turn: number): Promise<Opened> {
  const start = Date.now();
  const game = await launch(program);
  await until('le jeu ouvert', () => game.read(`document.title === ${JSON.stringify(name)} && document.querySelector('.dit').hidden`) as Promise<boolean>).catch(async (problem) => {
    console.log('la page dit :', await game.read(`document.body?.innerText`));
    await screen('probleme');
    throw problem;
  });
  console.log(`forge-lecteur: jeu web ouvert en ${Date.now() - start} ms`);
  const report = await until('le bilan des essais', async () => {
    const now = await kept(game);
    return now.ouvertures === String(turn) && (turn === 1 || now.depart) && now.bilan ? now : undefined;
  });
  assert.equal(report.bilan, 'tous réussis');
  return game;
}

const program = receivedProgram();
const first = await open(program, 1);
await until('la fenêtre du jeu devant', () => activeWindow() === name, 10_000);
await screen('ouverture');

// Autour du cadre, la page n'a que trois fichiers, et aucune adresse d'Internet.
const status = (address: string) => first.read(`fetch(${JSON.stringify(address)}).then((r) => r.status, () => 'refusé')`);
assert.deepEqual([await status('./boite.html'), await status('./jeu.forgeweb'), await status('./autre.html'), await status('https://example.com/')], [200, 200, 404, 'refusé']);
await first.read(`(window.open('https://example.com/'), location.href = 'https://example.com/', 1)`);
await wait(1500);
assert.match(String(await first.read('location.href')), /^(jeu:\/\/localhost\/|https:\/\/jeu\.localhost\/)$/);

// Le clavier va au jeu, sans avoir cliqué. F11 aussi : c'est le cadre du jeu qui prend tout l'écran, puis le rend.
key('right');
const full = () => first.read(`[document.fullscreenElement?.tagName, innerWidth === screen.width && innerHeight === screen.height].join()`);
key('f11');
await until('le plein écran', async () => (await full()) === 'IFRAME,true', 10_000);
await screen('plein-ecran');
key('f11');
await until('la fenêtre', async () => (await full()) === ',false', 10_000);
key('right');
await wait(300);

const closing = Date.now();
key('close');
await first.closed();
console.log(`forge-lecteur: fermé en ${Date.now() - closing} ms`);

const again = await open(program, 2);
assert.equal((await kept(again)).depart, '2 touche(s)');
await screen('reprise');
key('close');
await again.closed();
console.log('✅ Le jeu web publié par Forge se joue, garde sa partie et la reprend, comme sur l’ordinateur d’un joueur.');
process.exit(0);
