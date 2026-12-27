/**
 * « Mes personnages » (14q-3b) dans Forge installé, sur l'émulateur Android (emulator.sh) : on crée un personnage,
 * on modèle son visage d'un vrai doigt, on change son corps et sa peau (14q-3c), puis on rouvre Forge et il est
 * toujours là.
 *
 *   node --experimental-transform-types tests/android/characters.ts creer|retrouver
 *
 * L'Android de l'émulateur laisse interroger ses pages web (jamais celui d'un vrai téléphone, pour une application
 * publiée) : on y lit ce que l'écran montre. PAGE=http://127.0.0.1:<port> essaie la même chose dans un Chromium
 * d'ordinateur ouvert avec --remote-debugging-port.
 */
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

const step = process.argv[2];
if (step !== 'creer' && step !== 'retrouver') throw new Error('usage : characters.ts creer|retrouver');
const adb = (...args: string[]) => execFileSync('adb', args, { encoding: 'utf8' }).trim();

/** L'adresse où interroger la page de Forge. */
async function address(): Promise<string> {
  const base = process.env.PAGE ?? `http://127.0.0.1:${adb('forward', 'tcp:0', `localabstract:webview_devtools_remote_${adb('shell', 'pidof app.ecosysteme.forge').split(' ')[0]}`)}`;
  const pages = (await (await fetch(`${base}/json`, { signal: AbortSignal.timeout(10_000) })).json()) as { type: string; webSocketDebuggerUrl: string }[];
  const page = pages.find((p) => p.type === 'page');
  if (!page) throw new Error('La page de Forge ne répond pas.');
  return page.webSocketDebuggerUrl;
}

const line = new WebSocket(await address());
await new Promise((done, fail) => ((line.onopen = done), (line.onerror = () => fail(new Error('La page de Forge ne répond pas.')))));
const answers = new Map<number, (value: any) => void>();
const errors: string[] = [];
let last = 0;
line.onmessage = ({ data }) => {
  const said = JSON.parse(String(data));
  if (said.id) answers.get(said.id)?.(said);
  if (said.method === 'Runtime.exceptionThrown') errors.push(said.params.exceptionDetails.exception?.description ?? said.params.exceptionDetails.text);
};
const ask = (method: string, params: object = {}) =>
  new Promise<any>((done, fail) => {
    answers.set(++last, (said) => (said.error ? fail(new Error(`${method} : ${said.error.message}`)) : done(said.result)));
    line.send(JSON.stringify({ id: last, method, params }));
    setTimeout(() => fail(new Error(`${method} : pas de réponse`)), 30_000).unref();
  });
/** La valeur de cette expression dans la page. */
async function read<T>(expression: string): Promise<T> {
  const { result, exceptionDetails } = await ask('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (exceptionDetails) throw new Error(`${expression} : ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
  return result.value;
}
async function until(what: string, expression: string, seconds = 60): Promise<number> {
  const start = Date.now();
  while (!(await read<boolean>(`!!(${expression})`))) {
    if (Date.now() - start > seconds * 1000) {
      const text = await read<string>('document.querySelector("main, .content, body").innerText.slice(0, 600)');
      throw new Error(`Pas vu en ${seconds} s : ${what}. L'écran dit :\n${text}`);
    }
    await wait(100);
  }
  return Date.now() - start;
}
const at = (id: string) => `document.querySelector('[data-testid="${id}"]')`;
const click = async (id: string) => {
  await until(id, at(id));
  await read(`${at(id)}.click()`);
};
const kept = () => read<{ name: string; recipe: { fine: Record<string, number>; height: number; veins: number; nails: string } }[]>(`JSON.parse(localStorage.getItem('forge.characters.v1') ?? '[]')`);
/** Pousse un curseur jusqu'à cette valeur. */
const push = (id: string, value: number) => read(`(() => { const s = ${at(id)}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(s, '${value}'); s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const counts = () => read<number[]>(`['full', 'light'].map((k) => Number(${at('character-view')}.dataset[k]))`);
const check = (right: boolean, what: string) => {
  if (!right) throw new Error(what);
};

await ask('Runtime.enable');
await read(`void (location.hash = '#/personnages')`);

if (step === 'creer') {
  await click('start-Inès');
  const ms = await until('le personnage', `${at('character-view')}?.dataset.ready`, 90);
  console.log(`forge: personnage montré en ${(ms / 1000).toFixed(1)} s`);

  // Un doigt posé sur son visage, glissé vers l'extérieur.
  const box = await read<{ x: number; y: number }>(`(() => { const b = ${at('character-view')}.querySelector('canvas').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height * 0.58 }; })()`);
  await wait(1500);
  await ask('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [box] });
  for (const dx of [10, 20, 30, 40]) await ask('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + dx, y: box.y }] });
  await ask('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await until('le visage modelé', `Object.keys(JSON.parse(localStorage.getItem('forge.characters.v1'))[0].recipe.fine).length > 0`, 20);
  const [{ recipe }] = (await kept()) as [Awaited<ReturnType<typeof kept>>[0]];
  console.log(`forge: visage modelé au doigt : ${Object.entries(recipe.fine).map(([id, v]) => `${id}=${v}`).join(' ')}`);

  // Son corps, en tenue de sport : il grandit sans être rechargé.
  await click('tab-corps');
  // Sans ses chaussures, il a un morceau de moins : il est rechargé une fois, puis plus jamais.
  await until('sa tenue de sport', `${at('character-view')}.dataset.full === '2' && /m$/.test(${at('character-height')}?.textContent ?? '')`);
  const small = await read<string>(`${at('character-height')}.textContent`);
  const [full] = await counts();
  await push('body-height', 0.9);
  await until('plus grand', `${at('character-height')}.textContent !== ${JSON.stringify(small)}`, 20);
  await until('gardé', `JSON.parse(localStorage.getItem('forge.characters.v1'))[0].recipe.height === 0.9`, 20);
  const [again, light] = await counts();
  check(again === full && light! > 0, `Le personnage a été rechargé en entier (${full} → ${again}) au lieu d'être remodelé (${light}).`);
  console.log(`forge: corps vu en direct : ${small} → ${await read<string>(`${at('character-height')}.textContent`)}, sans rechargement`);

  // Sa peau, vue de près : ses veines et ses ongles, toujours sans rechargement.
  await click('tab-peau');
  await click('skin-mains');
  await until('le réglage des veines', at('skin-veins'), 20);
  const [, before] = await counts();
  const start = Date.now();
  await push('skin-veins', 0.8);
  await until('sa peau refaite', `Number(${at('character-view')}.dataset.light) > ${before}`, 30);
  console.log(`forge: peau refaite en ${Date.now() - start} ms`);
  await click('nails-1f8f8f');
  await until('ses ongles', `JSON.parse(localStorage.getItem('forge.characters.v1'))[0].recipe.nails === '#1f8f8f'`, 20);
  check((await counts())[0] === full, 'Le personnage a été rechargé en entier pour sa peau.');
} else {
  await click('character-card');
  await until('le personnage', `${at('character-view')}?.dataset.ready`, 90);
  const [character] = await kept();
  check(character?.name === 'Inès' && character.recipe.height === 0.9 && character.recipe.veins === 0.8 && character.recipe.nails === '#1f8f8f' && Object.keys(character.recipe.fine).length > 0, `Le personnage n'est plus le même : ${JSON.stringify(character)}`);
  console.log('forge: personnage retrouvé, le même');
}
check(errors.length === 0, `Erreurs dans la page :\n${errors.join('\n')}`);
line.close();
process.exit(0);
