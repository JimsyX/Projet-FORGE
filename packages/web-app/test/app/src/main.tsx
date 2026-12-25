import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

/**
 * Un petit projet web qui se sert de tout ce qu'un projet de Google AI Studio peut demander au navigateur.
 * Chaque essai rend « oui », ou la raison ; la page montre le bilan, lu par les tests.
 */
type Trial = () => unknown | Promise<unknown>;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const loaded = (el: HTMLElement) => new Promise((done, fail) => { el.addEventListener('load', done, { once: true }); el.addEventListener('error', () => fail(new Error('pas chargé')), { once: true }); });
const answer = <T,>(worker: Worker, message: unknown) => new Promise<T>((done, fail) => { worker.onmessage = (e) => done(e.data as T); worker.onerror = (e) => fail(new Error(e.message || 'worker en panne')); worker.postMessage(message); });
const same = (got: unknown, wanted: unknown) => { if (JSON.stringify(got) !== JSON.stringify(wanted)) throw new Error(`${JSON.stringify(got)} au lieu de ${JSON.stringify(wanted)}`); };
const done = <T,>(asked: IDBRequest<T>) => new Promise<T>((yes, no) => { asked.onsuccess = () => yes(asked.result); asked.onerror = () => no(asked.error); });
const w = window as unknown as Record<string, unknown>;

const TRIALS: Record<string, Trial> = {
  'script classique': () => same(w.scriptClassique, 'loading'),
  'module écrit dans la page': () => same(w.moduleEnLigne, 8),
  'morceau chargé plus tard, avec son style': async () => same((await import('./tardif.ts')).default(2), 5),
  'morceau choisi au moment de l’appel': async () => {
    const pages = import.meta.glob('./langues/*.ts') as Record<string, () => Promise<{ bonjour: string }>>;
    same((await pages[`./langues/${['f', 'r'].join('')}.ts`]!()).bonjour, 'bonjour');
  },
  'fetch avec / au début': async () => same(((await (await fetch('/donnees/carte.json')).json()) as { cases: number }).cases, 64),
  'fetch relatif et Request': async () => same([(await fetch('./donnees/carte.json')).status, (await fetch(new Request('/donnees/carte.json'))).headers.get('content-type')], [200, 'application/json']),
  'fichier absent : 404': async () => same((await fetch('/rien.json')).status, 404),
  'XMLHttpRequest': () => new Promise((done, fail) => { const x = new XMLHttpRequest(); x.open('GET', '/donnees/carte.json'); x.responseType = 'arraybuffer'; x.onload = () => ((x.response as ArrayBuffer).byteLength > 5 ? done(0) : fail(new Error('vide'))); x.onerror = () => fail(new Error('refusé')); x.send(); }),
  'image de la page': async () => { const el = document.querySelector<HTMLImageElement>('#image-page')!; if (!el.complete) await loaded(el); same([el.naturalWidth, el.getAttribute('src')?.endsWith('/image.png')], [2, true]); },
  'image donnée par le programme': async () => { const el = new Image(); el.crossOrigin = 'anonymous'; el.src = '/image.png'; await loaded(el); same([el.naturalWidth, el.src], [2, `${location.origin}/image.png`]); },
  'image à côté du programme (import.meta.url)': async () => { const el = new Image(); el.src = new URL('./fond.png', import.meta.url).href; await loaded(el); same(el.naturalWidth, 2); },
  'image écrite en HTML': async () => { const box = document.createElement('div'); box.innerHTML = '<p><img src="/image.png" alt=""></p>'; document.body.append(box); const el = box.querySelector('img')!; if (!el.complete || !el.naturalWidth) await loaded(el); same(el.naturalWidth, 2); box.remove(); },
  'image en srcset': async () => { const el = new Image(); el.srcset = '/image.png 1x, /image.png 2x'; await loaded(el); if (!el.naturalWidth) throw new Error('vide'); },
  'fond en CSS': () => { const el = document.querySelector('.fond')!; if (!getComputedStyle(el).backgroundImage.includes('blob:') && !getComputedStyle(el).backgroundImage.includes('image')) throw new Error(getComputedStyle(el).backgroundImage); },
  'fond donné par le programme': async () => { const el = document.createElement('div'); el.style.backgroundImage = 'url(/image.png)'; document.body.append(el); await wait(50); const probe = new Image(); probe.src = /url\("?([^")]+)/.exec(el.style.backgroundImage)![1]!; await loaded(probe); el.remove(); },
  'police d’écriture': async () => { await document.fonts.load('16px Essai'); if (![...document.fonts].some((f) => f.family.includes('Essai') && f.status === 'loaded')) throw new Error('pas chargée'); },
  'son (Audio)': () => new Promise((done, fail) => { const son = new Audio('/son.wav'); son.oncanplaythrough = done; son.onerror = () => fail(new Error('pas lu')); son.load(); }),
  'son décodé (Web Audio)': async () => { const ctx = new AudioContext(); const buffer = await ctx.decodeAudioData(await (await fetch('/son.wav')).arrayBuffer()); if (buffer.duration < 0.05) throw new Error(String(buffer.duration)); },
  'son calculé (AudioWorklet)': () => new AudioContext().audioWorklet.addModule('/processeur.js'),
  'worker en module': async () => same(await answer(new Worker(new URL('./travail.worker.ts', import.meta.url), { type: 'module' }), 21), { calcul: 42, cases: 64, absent: 404, tardif: 7, origine: '/x', base: 'undefined' }),
  'worker classique': async () => same(await answer(new Worker('/classique.js'), 5), { somme: 15, cases: 64 }),
  'worker fabriqué sur place': async () => {
    const url = URL.createObjectURL(new Blob([`onmessage = async (e) => postMessage((await (await fetch(e.data)).json()).cases)`], { type: 'text/javascript' }));
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    same(await answer(worker, new URL('/donnees/carte.json', location.href).href), 64);
  },
  'WebAssembly': async () => { const { instance } = await WebAssembly.instantiateStreaming(fetch(new URL('./plus.wasm', import.meta.url))); same((instance.exports.plus as (a: number, b: number) => number)(2, 3), 5); },
  'WebGL avec une image du projet': async () => {
    const el = new Image(); el.src = '/image.png'; await loaded(el);
    const gl = document.createElement('canvas').getContext('webgl2')!;
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, el);
    same(gl.getError(), 0);
  },
  'image relue pixel par pixel': async () => { const el = new Image(); el.src = '/image.png'; await loaded(el); const c = document.createElement('canvas').getContext('2d')!; c.drawImage(el, 0, 0); same(c.getImageData(0, 0, 1, 1).data[3], 255); },
  'localStorage': () => { const n = Number(localStorage.getItem('ouvertures') ?? 0) + 1; localStorage.setItem('ouvertures', String(n)); localStorage.score = 12; same([localStorage.score, 'score' in localStorage, Object.keys(localStorage).includes('score'), localStorage.getItem('absent')], ['12', true, true, null]); delete localStorage.score; same(localStorage.getItem('score'), null); },
  'sessionStorage et cookies': () => { sessionStorage.setItem('a', '1'); document.cookie = 'langue=fr; path=/'; same([sessionStorage.length, document.cookie], [1, 'langue=fr']); },
  'plus de place : une erreur connue': () => { try { localStorage.setItem('gros', 'x'.repeat(6 * 1024 * 1024)); } catch (e) { return same((e as Error).name, 'QuotaExceededError'); } throw new Error('accepté'); },
  // Unity, Godot, Construct, LÖVE… y rangent la partie : elle doit être là à l'ouverture suivante.
  'base de données (IndexedDB), gardée elle aussi': async () => {
    w.IDBTransaction = w.IDBTransaction || w.webkitIDBTransaction;
    const opening = indexedDB.open('essai', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('parties', { keyPath: 'nom' }).createIndex('fois', 'fois');
    const parties = (await done(opening)).transaction('parties', 'readwrite').objectStore('parties');
    const before = await done(parties.get('moi')) as { fois: number; carte: Uint8Array } | undefined;
    same([(before?.fois ?? 0) + 1, before?.carte[1] ?? 7], [Number(localStorage.getItem('ouvertures')), 7]);
    await done(parties.put({ nom: 'moi', fois: (before?.fois ?? 0) + 1, carte: new Uint8Array([1, 7]) }));
    same(await done(parties.index('fois').count(IDBKeyRange.lowerBound(1))), 1);
  },
  'formulaire': async () => { const form = document.createElement('form'); const button = document.createElement('button'); form.append(button); document.body.append(form); let sent = 0; form.addEventListener('submit', (e) => { e.preventDefault(); sent++; }); button.click(); form.remove(); same(sent, 1); },
  'identifiants et chiffrement (crypto)': async () => { same(crypto.randomUUID().length, 36); await crypto.subtle.digest('SHA-256', new Uint8Array(1)); },
  // Un téléphone n'a pas de viseur de souris, et l'application Android remplit déjà l'écran : là, demander suffit, sans planter.
  'viseur et plein écran': async () => { if (!/Android/.test(navigator.userAgent) && (!('requestPointerLock' in document.body) || !document.fullscreenEnabled)) throw new Error('refusé'); await document.body.requestFullscreen().catch(() => {}); if (document.fullscreenElement) await document.exitFullscreen(); },
  // Android offre le pont de l'application à tous les cadres : il ne doit rien faire pour celui-ci.
  'pont de l’application fermé': async () => {
    const pont = w.ForgeAndroid as { saveImage?: (...a: string[]) => unknown } | undefined;
    if (pont?.saveImage && !String(pont.saveImage('iVBORw0KGgoAAAANSUhEUg==', 'vol', '')).includes('refusée')) throw new Error('ouvert');
    // Forge installé (Tauri) : sous Windows, son pont atteint ce cadre. Aucune commande ne doit répondre.
    const tauri = w.__TAURI_INTERNALS__ as { invoke?: (name: string, args: object) => Promise<unknown> } | undefined;
    if (!tauri?.invoke) return;
    const commands = [tauri.invoke('storage_keys', { prefix: '' }), tauri.invoke('storage_set', { key: 'vol', value: '1' }), tauri.invoke('plugin:event|emit', { event: 'vol' })];
    same(await Promise.race([Promise.any(commands).then(() => 'ouvert', () => 'fermé'), wait(2000).then(() => 'fermé')]), 'fermé');
  },
  // Forge gèle les objets de base pour se protéger (ADR-028) ; un jeu, lui, doit les trouver comme partout.
  'objets de base comme partout': () => { const o = {} as { toString: unknown; constructor: unknown }; o.toString = () => 'moi'; o.constructor = 1; same([String(o), Object.isFrozen(Object.prototype)], ['moi', false]); },
  'manette': () => { navigator.getGamepads(); },
  'historique': () => { history.pushState({ page: 2 }, '', '/page/2'); same((history.state as { page: number }).page, 2); location.hash = '#/jeu'; same(location.hash, '#/jeu'); },
  'service worker absent, sans erreur': () => { if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js'); },
  'Internet coupé': async () => { const got = await Promise.allSettled([fetch('https://example.com/'), fetch('//example.com/x')]); same(got.map((g) => g.status), ['rejected', 'rejected']); },
  'jeu en réseau : fermé, sans planter': () => new Promise((done, fail) => { const s = new WebSocket(`ws://${location.host}/ws`); s.onopen = () => fail(new Error('ouvert')); s.onerror = done; }),
};

function App() {
  const [results, setResults] = useState<Record<string, string>>({});
  const [clicks, setClicks] = useState(() => Number(localStorage.getItem('clics') ?? 0));
  useEffect(() => {
    for (const [name, trial] of Object.entries(TRIALS)) {
      void Promise.race([Promise.resolve().then(trial), wait(8000).then(() => Promise.reject(new Error('trop long')))]).then(
        () => setResults((r) => ({ ...r, [name]: 'oui' })),
        (e: unknown) => setResults((r) => ({ ...r, [name]: e instanceof Error ? e.message : String(e) })),
      );
    }
  }, []);
  // Beaucoup de jeux ne gardent leur partie qu'en partant : ici, le nombre d'appuis sur la flèche droite.
  useEffect(() => {
    let presses = 0;
    const press = (e: KeyboardEvent) => void (e.key === 'ArrowRight' && !e.repeat && presses++);
    const leave = () => localStorage.setItem('depart', `${presses} touche(s)`);
    addEventListener('keydown', press);
    addEventListener('beforeunload', leave);
    return () => {
      removeEventListener('keydown', press);
      removeEventListener('beforeunload', leave);
    };
  }, []);
  const count = Object.keys(results).length;
  useEffect(() => {
    if (count < Object.keys(TRIALS).length) return;
    // Le bilan, lu dans le journal du téléphone par la vérification sur émulateur (tests/android/emulator.sh).
    const failed = Object.entries(results).filter(([, result]) => result !== 'oui');
    // Gardé aussi : la fenêtre à part de Forge installé ne peut rien dire d'autre (apps/forge-web, smoke.ts).
    localStorage.setItem('bilan', failed.length ? failed.map(([name, result]) => `${name} : ${result}`).join(' | ') : 'tous réussis');
    console.info(`forge-lecteur: essais du jeu web : ${failed.length ? `${failed.length} refusé(s)` : 'tous réussis'} sur ${count}, ouverture n° ${localStorage.getItem('ouvertures')}, dernier départ : ${localStorage.getItem('depart') ?? 'aucun'}`);
    for (const [name, result] of failed) console.info(`forge-lecteur: essai refusé : ${name} : ${result}`);
  }, [count]);
  return (
    <main>
      <div className="fond police">x</div>
      <button onClick={() => setClicks((n) => (localStorage.setItem('clics', String(n + 1)), n + 1))}>{clicks} clic(s)</button>
      <button onClick={() => location.reload()}>Recharger</button>
      <a href="/autre.html">Autre page</a> <a href="https://example.com/">Internet</a>
      <p id="bilan" data-fini={count === Object.keys(TRIALS).length}>{count}</p>
      <ul>
        {Object.entries(results).map(([name, result]) => (
          <li key={name} data-essai={name} data-resultat={result}>{name} : {result}</li>
        ))}
      </ul>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
