/**
 * Regarde dans la page d'un jeu ouvert sur l'émulateur, quand un essai échoue (B2, emulator.sh).
 *
 *   node --experimental-transform-types tests/android/inside.ts <x> <y>
 *
 * En clair : l'Android de l'émulateur laisse interroger ses pages web (jamais celui d'un vrai téléphone, pour une
 * application publiée). On note ce que le jeu reçoit d'un doigt posé en (x, y) puis d'une touche, et ce qu'il a
 * vraiment dessiné, ce que l'écran ne dit pas.
 */
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

const [x, y] = process.argv.slice(2) as [string, string];
const adb = (...args: string[]) => execFileSync('adb', args, { encoding: 'utf8' });

async function look(address: string, url: string): Promise<void> {
  const line = new WebSocket(address);
  await new Promise((done, fail) => ((line.onopen = done), (line.onerror = () => fail(new Error('La page ne répond pas.')))));
  const answers = new Map<number, (value: unknown) => void>();
  const places: { id: number; origin: string }[] = [];
  let last = 0;
  line.onmessage = ({ data }) => {
    const said = JSON.parse(String(data));
    if (said.id) answers.get(said.id)?.(said.error ?? said.result);
    if (said.method === 'Runtime.executionContextCreated') places.push(said.params.context);
    if (said.method === 'Runtime.executionContextDestroyed') places.splice(places.findIndex((p) => p.id === said.params.executionContextId), 1);
    if (said.method === 'Runtime.exceptionThrown') console.log('  erreur :', said.params.exceptionDetails.text, said.params.exceptionDetails.exception?.description?.slice(0, 300) ?? '');
  };
  const ask = (method: string, params: object = {}) =>
    new Promise<any>((done) => {
      answers.set(++last, done);
      line.send(JSON.stringify({ id: last, method, params }));
      setTimeout(() => done({ silence: method }), 5000);
    });
  await ask('Runtime.enable');
  console.log(`Page ${url} : ${places.length} documents`);
  const run = async (what: string) => {
    for (const place of places) {
      const { result, ...rest } = await ask('Runtime.evaluate', { contextId: place.id, expression: `JSON.stringify((${what})())`, returnByValue: true });
      // « # » : le fond du jeu, « O » : un carré, « . » : rien (une image faite par la carte graphique ne se relit pas).
      console.log(`  ${place.origin || 'boîte'} : ${(result?.value ?? JSON.stringify(rest).slice(0, 400)).replace(/[.#O]{40}(\/|(?="))/g, '\n      $&')}`);
    }
  };
  await run(FOLLOW);
  await wait(1000);
  await run(STATE);
  console.log(' Un doigt :');
  adb('shell', `input swipe ${x} ${y} ${x} ${y} 250`);
  await wait(2000);
  await run(STATE);
  console.log(' La touche espace :');
  adb('shell', 'input keyevent KEYCODE_SPACE');
  await wait(2000);
  await run(STATE);
  line.close();
}

// Ces deux programmes tournent dans la page.
const FOLLOW = `() => {
  const seen = (window.__vu = { images: 0, dit: [] });
  const next = () => { seen.images++; requestAnimationFrame(next); };
  next();
  for (const type of ['touchstart', 'touchend', 'touchcancel', 'pointerdown', 'pointerup', 'pointercancel', 'mousedown', 'click', 'contextmenu', 'keydown', 'keyup', 'focus', 'blur', 'error', 'pagehide'])
    window.addEventListener(type, (e) => seen.dit.push([type, e.target?.tagName ?? 'page', Math.round(e.clientX ?? -1), Math.round(e.clientY ?? -1), e.defaultPrevented ? 'retenu' : ''].join(' ').trim()), true);
  return 'suivi';
}`;
const STATE = `() => {
  const { images, dit } = window.__vu;
  const player = document.querySelector('ruffle-player');
  const canvas = (player?.shadowRoot ?? document).querySelector('canvas');
  let colors;
  if (canvas) {
    const copy = document.createElement('canvas');
    copy.width = 40; copy.height = 24;
    const pen = copy.getContext('2d');
    pen.imageSmoothingEnabled = false;
    pen.drawImage(canvas, 0, 0, 40, 24);
    const all = pen.getImageData(0, 0, 40, 24).data;
    colors = Array.from({ length: 960 }, (_, i) => (all[i * 4] > 200 ? 'O' : all[i * 4 + 2] > 40 ? '#' : '.')).join('').match(/.{40}/g).join('/');
  }
  const answer = { images, dit: dit.splice(0), visible: document.visibilityState, clavier: document.hasFocus(), choisi: document.activeElement?.tagName, cadre: [innerWidth, innerHeight, devicePixelRatio], nom: name, doigts: navigator.maxTouchPoints, pointe: ['(any-pointer: coarse)', '(pointer: coarse)', '(hover: none)'].map((q) => matchMedia(q).matches) };
  if (canvas) Object.assign(answer, { image: [canvas.width, canvas.height], dessin: colors });
  if (player) Object.assign(answer, { joue: player.isPlaying, suspendu: player.suspended, pret: player.readyState, carte: player.ruffle?.().renderer ?? player.rendererDebugInfo?.slice?.(0, 200) });
  window.__vu.images = 0;
  return answer;
}`;

const sockets = [...new Set(adb('shell', 'cat /proc/net/unix').match(/webview_devtools_remote_\d+/g))];
if (!sockets.length) throw new Error('Aucune page à interroger.');
for (const socket of sockets) {
  const port = adb('forward', 'tcp:0', `localabstract:${socket}`).trim();
  // Une application déjà fermée laisse parfois son nom, et ne répond plus.
  const answer = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(5000) }).catch(() => undefined);
  if (!answer) continue;
  const pages = (await answer.json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  for (const page of pages.filter((p) => p.type === 'page')) await look(page.webSocketDebuggerUrl, page.url);
}
process.exit(0);
