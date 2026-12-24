/**
 * Les demandes de fichiers d'un projet (`fetch`, `XMLHttpRequest`, `Worker`), servies depuis la mémoire.
 * Le même code sert à la page et à ses workers. Tout ce qui n'est pas un fichier du projet suit le chemin
 * normal, où la politique de sécurité de la boîte le refuse.
 */
export interface Lookup {
  /** Le fichier désigné (`undefined` : pas un fichier du projet), et de quoi le lire s'il existe. */
  (address: string): { path: string; url?: string; address: string } | undefined;
}

type Scope = typeof globalThis;

export function serveRequests(scope: Scope, look: Lookup, missing: (path: string) => void): void {
  const nativeFetch = scope.fetch;
  scope.fetch = async function fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const asked = input instanceof Request ? input.url : String(input);
    const found = look(asked);
    if (!found) return nativeFetch.call(scope, input, init);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    signal?.throwIfAborted();
    let response: Response;
    if (!found.url || (method !== 'GET' && method !== 'HEAD')) {
      // Un hébergeur répondrait « absent » (404), et beaucoup de projets savent quoi en faire.
      if (!found.url) missing(found.path);
      response = new Response(found.url ? null : 'Absent', { status: found.url ? 405 : 404, statusText: found.url ? 'Method Not Allowed' : 'Not Found', headers: { 'content-type': 'text/plain' } });
    } else {
      const file = await nativeFetch.call(scope, found.url, signal ? { signal } : {});
      response = method === 'HEAD' ? new Response(null, { status: 200, headers: file.headers }) : file;
    }
    Object.defineProperty(response, 'url', { value: found.address, configurable: true });
    return response;
  };

  const { open } = XMLHttpRequest.prototype;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, address: string | URL, ...rest: unknown[]) {
    const found = look(String(address));
    if (found && !found.url) missing(found.path);
    return (open as (...args: unknown[]) => void).call(this, method, found?.url ?? address, ...(rest.length ? rest : [true]));
  } as typeof open;

  scope.WebSocket = new Proxy(scope.WebSocket, {
    construct(target, given: [string | URL, (string | string[])?], newTarget) {
      try {
        return Reflect.construct(target, given, newTarget) as WebSocket;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'SyntaxError') throw error;
        return failedSocket(scope, String(given[0]));
      }
    },
  });
}

/**
 * Une connexion qui échoue comme sans Internet : « error », puis « close ». Chrome fait de même quand la boîte la
 * refuse ; Firefox arrête le programme sur place, et un jeu qui se joue très bien seul ne démarrerait pas.
 */
function failedSocket(scope: Scope, address: string): WebSocket {
  let readyState = 0;
  const own = { url: address, bufferedAmount: 0, extensions: '', protocol: '', binaryType: 'blob', onopen: null, onmessage: null, onerror: null, onclose: null, send() {}, close() {} };
  const socket = Object.setPrototypeOf(new scope.EventTarget(), scope.WebSocket.prototype) as WebSocket;
  for (const [name, value] of Object.entries(own)) Object.defineProperty(socket, name, { value, writable: true, configurable: true });
  Object.defineProperty(socket, 'readyState', { get: () => readyState });
  setTimeout(() => {
    readyState = 3;
    for (const event of [new Event('error'), new CloseEvent('close', { code: 1006 })]) {
      (socket[`on${event.type as 'error'}`] as ((e: Event) => void) | null)?.call(socket, event);
      socket.dispatchEvent(event);
    }
  });
  return socket;
}

/** Les petits fichiers que le projet fabrique lui-même (`URL.createObjectURL`) et peut donner à un worker. */
export function rememberBlobs(scope: Scope): (url: string) => Blob | undefined {
  const made = new Map<string, Blob>();
  const { createObjectURL, revokeObjectURL } = scope.URL;
  scope.URL.createObjectURL = function (thing: Blob | MediaSource) {
    const url = createObjectURL.call(scope.URL, thing);
    if (thing instanceof Blob) made.set(url, thing);
    return url;
  };
  scope.URL.revokeObjectURL = function (url: string) {
    made.delete(url);
    revokeObjectURL.call(scope.URL, url);
  };
  return (url) => made.get(url);
}

/**
 * Remplace `Worker` : le programme demandé est lancé depuis la mémoire, avec la même préparation que la page.
 *
 * Chrome refuse, dans un cadre isolé, un worker écrit en module et venu de la mémoire. Un worker ordinaire
 * démarre, prépare le terrain, puis charge le module lui-même.
 */
export function serveWorkers(scope: Scope, options: { look: (address: string) => { program?: string; address: string } | undefined; blobOf: (url: string) => Blob | undefined; prelude: () => string; url: (blob: Blob) => string }): void {
  scope.Worker = new Proxy(scope.Worker, {
    construct(target, [address, settings]: [string | URL, WorkerOptions?], newTarget) {
      const own = options.blobOf(String(address));
      const found = own ? undefined : options.look(String(address));
      if (!own && !found?.program) return Reflect.construct(target, [address, settings], newTarget);
      const prelude = JSON.stringify(options.prelude());
      const parts: BlobPart[] = [`importScripts(${prelude});self.__boite.here(${JSON.stringify(found?.address ?? '')},${prelude});`];
      if (settings?.type === 'module') parts.push(`self.__boite.start(${JSON.stringify(own ? options.url(own) : found!.program)});`);
      else parts.push(own ?? `importScripts(${JSON.stringify(found!.program)});`);
      return Reflect.construct(target, [options.url(new Blob(parts, { type: 'text/javascript' })), { ...settings, type: 'classic' }], newTarget);
    },
  });
}
