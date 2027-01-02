/**
 * L'IA du téléphone (ADR-171) dans Forge installé, sur l'émulateur Android (emulator.sh) : le vrai moteur, avec un
 * modèle d'essai officiel de LiteRT-LM, minuscule (32 Mo) et rempli au hasard. Ses réponses ne veulent rien dire ;
 * tout le chemin, lui, est le vrai : la page, le backend, le greffon Android, le moteur.
 *
 *   node --experimental-transform-types tests/android/phone-ai.ts sans-modele|parler|revenir|supprimer
 */
import { check, finish, read, until } from './page.ts';

const NAME = 'gemma-4-e2b';
const step = process.argv[2];
const main = `document.querySelector('main').innerText`;
const button = (text: string) => `[...document.querySelectorAll('button')].find((b) => b.innerText.startsWith(${JSON.stringify(text)}))`;
const press = async (text: string) => {
  await until(`le bouton « ${text} »`, button(text));
  await read(`${button(text)}.click()`);
};

interface Said {
  lines: { message?: { content: string }; done?: boolean; done_reason?: string; error?: string; eval_count?: number }[];
  refused?: string;
}
/** Demande une réponse courte au moteur du téléphone, par le même canal que la page. */
const say = (id: string, texts: string[], tokens: number, stop = false) =>
  read<Said>(`(async () => {
    const { invoke, transformCallback } = window.__TAURI_INTERNALS__;
    const lines = [];
    const id = transformCallback(({ message }) => message && lines.push(JSON.parse(message)));
    const onLine = { id, toJSON: () => '__CHANNEL__:' + id };
    const messages = ${JSON.stringify(texts.map((content, i) => ({ role: (texts.length - i) % 2 ? 'user' : 'assistant', content })))};
    const body = { model: '${NAME}', stream: true, options: { num_predict: ${tokens} }, messages };
    const answer = invoke('ai_local_stream', { request: { id: '${id}', engine: 'telephone', path: '/api/chat', body }, onLine });
    // Répété, comme dans la page : la demande peut arriver un instant avant que la réponse commence.
    const stop = () => void invoke('ai_local_stop', { id: '${id}' });
    if (${stop}) stop();
    const again = ${stop} && setInterval(stop, 20);
    const refused = await answer.then(() => undefined, (e) => e.message ?? String(e));
    clearInterval(again);
    // Les dernières lignes arrivent par un autre chemin que la réponse : on les laisse finir.
    for (let i = 0; !refused && i < 100 && !lines.some((l) => l.done || l.error); i++) await new Promise((r) => setTimeout(r, 50));
    return { lines, refused };
  })()`);
const textOf = ({ lines }: Said) => lines.map((l) => l.message?.content ?? '').join('');

await read(`void (location.hash = '#/assistant')`);

if (step === 'sans-modele') {
  // Un téléphone trop juste le sait avant de télécharger 2,5 Go, et Forge répond quand même sans IA.
  await until('la raison', `/demande un téléphone avec \\d+ Go/.test(${main})`);
  check(!(await read<boolean>(`!!${button('Télécharger')}`)), 'Le téléchargement est proposé à un téléphone trop juste.');
  console.log(`forge: ${await read<string>(`${main}.match(/[^\\n]*demande un téléphone[^\\n]*/)[0]`)}`);
} else if (step === 'parler') {
  await until('le modèle', `document.querySelector('.where')?.innerText.includes('${NAME}')`);
  const start = Date.now();
  // Un émoji, dans ton message ou dans l'historique, fermait toute l'application (LiteRT-LM 0.21).
  const first = await say('essai-1', ['Un dragon 🐉, c’est « l’ami » du héros → raconte…'], 24);
  check(textOf(first).length > 0 && first.lines.at(-1)?.done === true, `Pas de réponse : ${JSON.stringify(first)}`);
  console.log(`forge: réponse du téléphone en ${Date.now() - start} ms, ${first.lines.length - 1} morceaux, ${first.lines.at(-1)!.eval_count} jetons, fin « ${first.lines.at(-1)!.done_reason} »`);
  const next = await say('essai-2', ['Bonjour 🚀', `${textOf(first).slice(0, 20)} 🐉`, 'Et après ?'], 24);
  check(textOf(next).length > 0, `Pas de suite : ${JSON.stringify(next)}`);
  const stopped = await say('essai-3', ['Une longue histoire'], 100, true);
  check(!!stopped.refused && !stopped.lines.some((l) => l.done), `Pas arrêtée : ${JSON.stringify(stopped)}`);
  console.log(`forge: réponse arrêtée (${stopped.refused})`);

  // Par la page : ce modèle d'essai ne lit que 160 jetons, moins que les consignes de Forge. Il le dit, sans tomber.
  await read(`(() => { const t = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, 'Raconte-moi une longue histoire de dragon pour mon prochain jeu, avec une fin surprenante'); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await press('Envoyer');
  await until('la raison', `${main}.includes('trop long pour lui')`);
  // Ce refus sort le modèle de la mémoire (BrainPlugin) : la question suivante doit le recharger, et répondre.
  const after = await say('essai-3b', ['Et maintenant ?'], 24);
  check(textOf(after).length > 0, `Pas de réponse après un texte trop long : ${JSON.stringify(after)}`);
  console.log('forge: un texte trop long est refusé clairement, et Forge répond à la question suivante');
} else if (step === 'revenir') {
  // Revenu dans Forge : le modèle se recharge et répond.
  const again = await say('essai-4', ['Me revoilà'], 8);
  check(textOf(again).length > 0, `Pas de réponse au retour : ${JSON.stringify(again)}`);
  console.log('forge: de retour, le téléphone répond à nouveau');
  // La fenêtre d'accord est celle du système : c'est emulator.sh qui y répond, au doigt.
  const settings = `[...document.querySelectorAll('details.chat-settings')].find((d) => d.querySelector('summary')?.innerText === 'Réglages de l’IA')`;
  await until('les réglages de l’IA', settings);
  await read(`${settings}.open = true`);
  await press('Supprimer le modèle');
} else if (step === 'supprimer') {
  await until('sans IA', `document.querySelector('.where')?.innerText.startsWith('Sans IA')`);
  console.log('forge: modèle supprimé, Forge répond sans IA');
} else throw new Error('usage : phone-ai.ts sans-modele|parler|revenir|supprimer');
finish();
