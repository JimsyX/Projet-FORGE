/**
 * Le « service worker » de Forge dans un navigateur (jamais dans l'application installée, dont les fichiers sont déjà
 * sur l'appareil). Il garde Forge pour l'ouvrir sans connexion, et ne peut pas faire durer une ancienne version : la
 * page d'accueil vient toujours du réseau quand il répond. Fabriqué par `offline.ts`, qui écrit les deux listes.
 */
import { answerFor, outdated, worthKeeping } from './rules.ts';

/** Tous les fichiers de cette version ; `FIRST` : ceux qu'il faut pour l'accueil. */
declare const FILES: string[];
declare const FIRST: string[];

interface LaterEvent extends Event {
  waitUntil(work: Promise<unknown>): void;
}
interface FetchLike extends LaterEvent {
  request: Request;
  respondWith(answer: Promise<Response>): void;
}
const sw = self as unknown as {
  registration: { scope: string };
  clients: { claim(): Promise<void> };
  addEventListener(kind: 'install' | 'activate', act: (e: LaterEvent) => void): void;
  addEventListener(kind: 'fetch', act: (e: FetchLike) => void): void;
  addEventListener(kind: 'message', act: (e: LaterEvent & { data: unknown; ports: readonly MessagePort[] }) => void): void;
};

const STORE = 'forge-hors-connexion';
/** Un réseau qui ne répond pas ne retient pas l'accueil plus longtemps. */
const PATIENCE_MS = 5000;
const files = new Set(FILES);
const { scope } = sw.registration;
const at = (path: string) => scope + path;

sw.addEventListener('install', (e) =>
  e.waitUntil(
    (async () => {
      const store = await caches.open(STORE);
      const pages = await Promise.all(FIRST.map(async (path) => [path, await fetch(at(path), { cache: path.startsWith('assets/') ? 'default' : 'reload' })] as const));
      for (const [path, page] of pages) if (!worthKeeping(path, page)) throw new Error(`Fichier de Forge introuvable : ${path}`);
      // L'accueil en dernier : il n'est gardé qu'avec tout ce qu'il demande.
      for (const [path, page] of pages) if (path !== 'index.html') await store.put(at(path), page);
      await store.put(at('index.html'), pages.find(([path]) => path === 'index.html')![1]);
    })(),
  ),
);

// Une nouvelle version prend sa place quand plus aucune page de l'ancienne n'est ouverte : ses fichiers partent alors.
sw.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      const store = await caches.open(STORE);
      const kept = (await store.keys()).map((r) => r.url.slice(scope.length));
      await Promise.all(outdated(kept, files).map((path) => store.delete(at(path))));
      await sw.clients.claim();
    })(),
  ),
);

async function fetchAndKeep(request: Request | string, key: string): Promise<Response> {
  const response = await fetch(request);
  if (worthKeeping(key, response)) {
    const copy = response.clone();
    // Plus de place : Forge marche quand même, avec le réseau.
    await caches.open(STORE).then((store) => store.put(at(key), copy)).catch(() => undefined);
  }
  return response;
}

const kept = async (key: string) => (await caches.open(STORE)).match(at(key));

async function fromNetwork(request: Request, key: string): Promise<Response> {
  const copy = await kept(key);
  if (!copy) return fetch(request);
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), PATIENCE_MS);
  try {
    const response = await fetch(request, { signal: stop.signal });
    // Le serveur est en panne : la copie vaut mieux qu'une page d'erreur.
    return response.status >= 500 ? copy : response;
  } catch {
    return copy;
  } finally {
    clearTimeout(timer);
  }
}

sw.addEventListener('fetch', (e) => {
  const answer = answerFor(e.request, scope, files);
  if (!answer) return;
  e.respondWith(answer.from === 'network' ? fromNetwork(e.request, answer.key) : kept(answer.key).then((copy) => copy ?? fetchAndKeep(e.request, answer.key)));
});

// « Tout garder » : le reste de Forge, un fichier après l'autre, sans gêner ce que l'utilisateur fait.
sw.addEventListener('message', (e) => {
  const port = e.ports[0];
  if (e.data !== 'tout-garder' || !port) return;
  e.waitUntil(
    (async () => {
      let done = 0;
      for (const path of FILES) {
        try {
          if (!(path.startsWith('assets/') && (await kept(path)))) {
            const response = await fetchAndKeep(at(path), path);
            if (!worthKeeping(path, response) || !(await kept(path))) throw new Error(path);
          }
        } catch {
          port.postMessage({ done, total: FILES.length, failed: true });
          return;
        }
        port.postMessage({ done: ++done, total: FILES.length });
      }
    })(),
  );
});
