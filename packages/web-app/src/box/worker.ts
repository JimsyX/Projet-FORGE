/**
 * Ce qui prépare un worker du projet, avant son propre programme : ses fichiers viennent de la mémoire,
 * comme dans la page. La page de la boîte le range dans un petit fichier, avec sa liste de fichiers.
 */
import { addressOf, INDEX, isAddress, pathOf } from '../address.ts';
import { rememberBlobs, serveRequests, serveWorkers } from './network.ts';
import type { WorkerSetup } from './protocol.ts';

declare const __SETUP__: WorkerSetup;

{
  const scope = globalThis as unknown as typeof globalThis & { __boite: unknown };
  const { root, files, programs } = __SETUP__;
  let prelude = '';
  const has = (path: string) => Object.hasOwn(files, path);
  let here = addressOf(root, INDEX);
  const look = (address: string, from = here) => {
    const path = pathOf(address, from, root, has);
    return path === undefined ? undefined : { path, address: addressOf(root, path), ...(has(path) ? { url: files[path]! } : {}) };
  };
  const program = (address: string, from?: string) => {
    const found = look(address, from);
    return found && { address: found.address, ...(programs[found.path] ? { program: programs[found.path]! } : {}) };
  };
  const NativeURL = URL;
  const blobOf = rememberBlobs(scope);
  const metas = new Map<string, { url: string }>();

  // Absentes plutôt que refusées, comme dans la page : un programme sait alors faire sans. (Les bases gardées de la
  // boîte sont à la page : un worker n'en a pas.)
  for (const name of ['indexedDB', 'caches']) Object.defineProperty(scope, name, { configurable: true, value: undefined });
  serveRequests(scope, look, () => undefined);
  serveWorkers(scope, { look: program, blobOf, prelude: () => prelude, url: (blob) => NativeURL.createObjectURL(blob) });
  const load = (scope as unknown as { importScripts: (...urls: string[]) => void }).importScripts;
  Object.defineProperty(scope, 'importScripts', { configurable: true, writable: true, value: (...urls: string[]) => load.call(scope, ...urls.map((u) => program(String(u))?.program ?? u)) });

  /** Le vrai emplacement d'un worker de la boîte est « blob:… » : aucune adresse ne peut en partir. */
  const settle = () => {
    const place = new NativeURL(here);
    Object.defineProperty(scope, 'location', {
      configurable: true,
      value: Object.freeze({ href: place.href, origin: place.origin, protocol: place.protocol, host: place.host, hostname: place.hostname, port: place.port, pathname: place.pathname, search: '', hash: '', toString: () => place.href }),
    });
  };
  settle();

  scope.__boite = {
    here(address: string, self: string) {
      prelude = self;
      if (address) here = address;
      settle();
    },
    meta: (url: string) => metas.get(url) ?? (metas.set(url, { url }), metas.get(url)!),
    find: (address: unknown, from: string) => (isAddress(String(address)) && program(String(address), from)?.program) || address,
    /** Charge un module. Les messages reçus pendant ce temps attendent qu'il soit prêt à les lire. */
    start(url: string) {
      const held: MessageEvent[] = [];
      const hold = (e: Event) => {
        e.stopImmediatePropagation();
        held.push(e as MessageEvent);
      };
      scope.addEventListener('message', hold);
      import(url).then(
        () => {
          scope.removeEventListener('message', hold);
          for (const { data, ports } of held) scope.dispatchEvent(new MessageEvent('message', { data, ports: [...ports] }));
        },
        (error: unknown) => setTimeout(() => {
          throw error;
        }),
      );
    },
  };
}
