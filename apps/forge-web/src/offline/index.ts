/** Forge hors connexion, vu de la page (ADR-179). */
import { isDesktop } from '../platform.ts';

export const WORKER_FILE = 'service-worker.js';

export type OfflineState =
  /** Pas ici : l'application installée (ses fichiers sont déjà là), un navigateur sans cette possibilité. */
  | 'none'
  | 'preparing'
  | 'ready'
  /** Une nouvelle version est arrivée : elle s'ouvre en rechargeant la page. */
  | 'fresh';

let state: OfflineState = 'none';
let registration: ServiceWorkerRegistration | undefined;
const listeners = new Set<() => void>();
const change = (next: OfflineState) => {
  state = next;
  for (const tell of listeners) tell();
};
export const offlineState = (): OfflineState => state;
export const onOffline = (tell: () => void): (() => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

export const offlineAllowed = (built: boolean, desktop: boolean, secure: boolean, able: boolean): boolean => built && !desktop && secure && able;

/** À appeler au démarrage : ne retarde rien, et n'arrête jamais Forge. */
export function startOffline(): void {
  const built = typeof __FORGE_OFFLINE__ === 'boolean' && __FORGE_OFFLINE__;
  if (!offlineAllowed(built, isDesktop, globalThis.isSecureContext === true, 'serviceWorker' in navigator)) return;
  const begin = () => void prepare().catch(() => change('none'));
  if (document.readyState === 'complete') begin();
  else addEventListener('load', begin, { once: true });
}

async function prepare(): Promise<void> {
  change('preparing');
  const { serviceWorker } = navigator;
  // Déjà ouvert avec un worker : le prochain à s'installer est une nouvelle version.
  const before = serviceWorker.controller !== null;
  registration = await serviceWorker.register(`./${WORKER_FILE}`, { updateViaCache: 'none' });
  const follow = (worker: ServiceWorker | null) => {
    const look = () => {
      if (worker?.state === 'installed' && serviceWorker.controller) change('fresh');
      else if (worker?.state === 'redundant' && state === 'preparing') change('none');
    };
    worker?.addEventListener('statechange', look);
    look();
  };
  registration.addEventListener('updatefound', () => follow(registration!.installing));
  if (before) follow(registration.waiting ?? registration.installing);
  await serviceWorker.ready;
  if (state === 'preparing') change('ready');
}

/** Cherche une nouvelle version ; `true` si elle est là, prête à s'ouvrir en rechargeant la page. */
export async function lookForUpdate(): Promise<boolean> {
  if (!registration) throw new Error('La recherche de mise à jour n’est pas possible dans ce navigateur : recharge la page.');
  await registration.update();
  const coming = registration.installing;
  if (coming) await new Promise<void>((done) => coming.addEventListener('statechange', () => coming.state !== 'installing' && done()));
  return registration.waiting !== null;
}

/** Garde tout Forge sur cet appareil ; `tell` : combien de fichiers sont gardés. */
export async function keepEverything(tell: (done: number, total: number) => void): Promise<void> {
  const worker = navigator.serviceWorker.controller ?? registration?.active;
  if (!worker) throw new Error('Forge n’est pas encore prêt pour le hors connexion : réessaie dans un instant.');
  const { port1, port2 } = new MessageChannel();
  await new Promise<void>((resolve, reject) => {
    port1.onmessage = ({ data }: MessageEvent<{ done: number; total: number; failed?: boolean }>) => {
      if (data.failed) return reject(new Error('Tout n’a pas pu être gardé : vérifie la connexion et la place libre, puis réessaie. Ce qui est déjà gardé le reste.'));
      tell(data.done, data.total);
      if (data.done === data.total) resolve();
    };
    worker.postMessage('tout-garder', [port2]);
  }).finally(() => port1.close());
}
