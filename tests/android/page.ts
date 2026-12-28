/**
 * La page de Forge installé, sur l'émulateur Android : ce que l'écran montre, et ses gestes.
 *
 * L'Android de l'émulateur laisse interroger ses pages web (jamais celui d'un vrai téléphone, pour une application
 * publiée) : on y lit ce que l'écran montre. PAGE=http://127.0.0.1:<port> essaie la même chose dans un Chromium
 * d'ordinateur ouvert avec --remote-debugging-port.
 */
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

export const adb = (...args: string[]) => execFileSync('adb', args, { encoding: 'utf8' }).trim();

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
/** Les erreurs apparues dans la page depuis le début. */
export const errors: string[] = [];
let last = 0;
line.onmessage = ({ data }) => {
  const said = JSON.parse(String(data));
  if (said.id) answers.get(said.id)?.(said);
  if (said.method === 'Runtime.exceptionThrown') errors.push(said.params.exceptionDetails.exception?.description ?? said.params.exceptionDetails.text);
};
export const ask = (method: string, params: object = {}) =>
  new Promise<any>((done, fail) => {
    answers.set(++last, (said) => (said.error ? fail(new Error(`${method} : ${said.error.message}`)) : done(said.result)));
    line.send(JSON.stringify({ id: last, method, params }));
    setTimeout(() => fail(new Error(`${method} : pas de réponse`)), 30_000).unref();
  });
/** La valeur de cette expression dans la page. */
export async function read<T>(expression: string): Promise<T> {
  const { result, exceptionDetails } = await ask('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (exceptionDetails) throw new Error(`${expression} : ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
  return result.value;
}
export async function until(what: string, expression: string, seconds = 60): Promise<number> {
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
export const check = (right: boolean, what: string) => {
  if (!right) throw new Error(what);
};
/** Fini : la page n'a eu aucune erreur. */
export function finish(): never {
  check(errors.length === 0, `Erreurs dans la page :\n${errors.join('\n')}`);
  line.close();
  process.exit(0);
}

await ask('Runtime.enable');
