/**
 * Le programme de la boîte (`boite.html`) : il reçoit un projet web, prépare le terrain, puis l'ouvre.
 *
 * En clair : la page vit dans un cadre isolé. Elle n'a pas de réseau, pas d'accès à l'application qui
 * l'ouvre, ni à ses données. Elle reçoit les fichiers du projet, se fait passer pour un hébergeur (toute
 * demande d'un fichier du projet est servie depuis la mémoire) et rend au projet ce que l'isolement lui
 * retire (`localStorage`, `indexedDB`, les cookies). Le projet s'ouvre ensuite comme une page normale.
 *
 * L'isolement ne dépend pas de ce programme : c'est le navigateur qui le tient (`sandbox` et la politique
 * de sécurité écrite dans la page). Un projet qui contournerait ce qui suit se retrouverait sans fichiers,
 * jamais avec plus de droits.
 */
import { addressOf, isAddress, isPage, isScript, isStyle, pathOf } from '../address.ts';
import { makeBases } from './bases.ts';
import { makeStorage } from './keep.ts';
import { rememberBlobs, serveRequests, serveWorkers } from './network.ts';
import { makePad } from './pad.ts';
import { LEAVING, MARK, type AppNote, type BoxNote, type OpenMessage, type WorkerSetup } from './protocol.ts';
import WORKER_PRELUDE from 'eco-boite:worker';

function open(message: OpenMessage, port: MessagePort): void {
  const { root, entry } = message;
  const tell = (note: BoxNote) => port.postMessage(note);
  const pad = message.pad && makePad((wish) => tell({ kind: 'pad', wish }));
  port.onmessage = ({ data }: MessageEvent<AppNote>) => {
    if (data !== LEAVING) {
      message.pad = data.pad;
      return pad?.set(data.pad);
    }
    // On va fermer : beaucoup de jeux gardent leur partie à ce moment-là, comme quand on ferme une page.
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    window.dispatchEvent(new Event('pagehide'));
    void bases.settle().then(() => tell({ kind: 'left' }));
  };
  const bases = makeBases(tell);
  const files = new Map(message.files.map((f) => [f.path, f.blob]));
  const modules = new Map(message.modules.map((m) => [m.path, m]));
  const texts = new Map(message.texts.map((t) => [t.path, t.text]));
  const has = (path: string) => files.has(path);
  const home = addressOf(root, entry);

  const NativeURL = URL;
  const url: (blob: Blob) => string = URL.createObjectURL.bind(URL);
  const blobOf = rememberBlobs(globalThis);

  // ------------------------------------------------------------------ Les fichiers, chacun avec son adresse

  /** Adresse en mémoire → adresse que le projet connaît. */
  const known = new Map<string, string>();
  const cached = (store: Map<string, string>, path: string, make: () => Blob) => {
    let address = store.get(path);
    if (!address) {
      address = url(make());
      store.set(path, address);
      known.set(address, addressOf(root, path));
    }
    return address;
  };
  const plain = new Map<string, string>();
  const fileUrl = (path: string) => cached(plain, path, () => files.get(path)!);

  const programs = new Map<string, string>();
  const programUrl = (path: string) => cached(programs, path, () => new Blob([modules.get(path)!.code], { type: 'text/javascript' }));

  /**
   * Un programme dont les morceaux sont désignés directement : hors de la page (workers, son), la carte des
   * imports n'existe pas. `undefined` si des morceaux ont besoin l'un de l'autre pour démarrer.
   */
  const linked = new Map<string, string>();
  const linkedUrl = (path: string, above: readonly string[] = []): string | undefined => {
    const done = linked.get(path);
    if (done) return done;
    const program = modules.get(path);
    if (!program) return has(path) ? fileUrl(path) : undefined;
    if (above.includes(path)) return undefined;
    let { code } = program;
    for (const used of program.uses) {
      const part = linkedUrl(used, [...above, path]);
      if (!part) return undefined;
      code = code.replaceAll(`"${addressOf(root, used)}"`, `"${part}"`).replaceAll(`'${addressOf(root, used)}'`, `'${part}'`);
    }
    return cached(linked, path, () => new Blob([code], { type: 'text/javascript' }));
  };

  const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]*))\s*\)|(@import\s+)(?:"([^"]*)"|'([^']*)')/g;
  const styles = new Map<string, string>();
  const styleText = (css: string, from: string) =>
    css.replace(CSS_URL, (all: string, a?: string, b?: string, c?: string, rule?: string, d?: string, e?: string) => {
      const address = a ?? b ?? c ?? d ?? e ?? '';
      const served = !address || address.startsWith('#') ? undefined : serve(address, from);
      return served ? `${rule ?? ''}url("${served}")` : all;
    });
  const styleUrl = (path: string) => {
    if (!styles.has(path)) {
      // Une feuille qui s'appelle elle-même ne tourne pas en rond.
      styles.set(path, 'data:text/css,');
      const address = url(new Blob([styleText(texts.get(path) ?? '', addressOf(root, path))], { type: 'text/css' }));
      styles.set(path, address);
      known.set(address, addressOf(root, path));
    }
    return styles.get(path)!;
  };

  const missed = new Set<string>();
  const missing = (path: string) => {
    if (missed.has(path) || missed.size >= 50) return;
    missed.add(path);
    tell({ kind: 'missing', path });
  };

  const look = (address: string, from = home) => {
    const path = pathOf(address, from, root, has);
    return path === undefined ? undefined : { path, address: addressOf(root, path), ...(has(path) ? { url: fileUrl(path) } : {}) };
  };
  /** L'adresse en mémoire d'un fichier du projet, prêt à être affiché ou exécuté ; `undefined` : rien à servir. */
  const serve = (address: string, from = home): string | undefined => {
    if (/^(?:blob:|data:|javascript:|about:|#)/i.test(address)) return undefined;
    const path = pathOf(address, from, root, has);
    if (path === undefined) return undefined;
    if (!has(path)) {
      missing(path);
      return undefined;
    }
    const mark = address.includes('#') ? address.slice(address.indexOf('#')) : '';
    return (isStyle(path) ? styleUrl(path) : isScript(path) ? programUrl(path) : fileUrl(path)) + mark;
  };
  const serveSet = (list: string) => list.replace(/(^|,\s*)([^\s,]+)/g, (all, before: string, address: string) => (serve(address) ? before + serve(address) : all));
  /** Ce que le projet relit : l'adresse qu'il connaît, pas celle en mémoire. */
  const original = (address: string) => (address.startsWith('blob:') ? (known.get(address.replace(/#.*$/, '')) ?? address) : address);

  // ------------------------------------------------------------------ Ce que l'isolement retire, rendu au projet

  const give = (target: object, name: string, value: unknown) => Object.defineProperty(target, name, { value, configurable: true });
  give(window, 'localStorage', makeStorage(message.kept, (key, value) => tell(key === null ? { kind: 'clear' } : { kind: 'keep', key, value })));
  give(window, 'sessionStorage', makeStorage([]));
  // « window.IDBTransaction = window.IDBTransaction || … », écrivent des jeux plus anciens : le navigateur le permet.
  for (const [name, value] of Object.entries(bases.globals)) Object.defineProperty(window, name, { value, configurable: true, writable: true });
  const cookies = new Map<string, string>();
  Object.defineProperty(document, 'cookie', {
    configurable: true,
    get: () => [...cookies].map(([k, v]) => `${k}=${v}`).join('; '),
    set: (line: string) => {
      const [pair = '', ...rules] = String(line).split(';');
      const at = pair.indexOf('=');
      const name = pair.slice(0, Math.max(at, 0)).trim();
      if (rules.some((r) => /^\s*max-age\s*=\s*(?:0|-)/i.test(r) || (/^\s*expires\s*=/i.test(r) && Date.parse(r.slice(r.indexOf('=') + 1)) < Date.now()))) cookies.delete(name);
      else cookies.set(name, pair.slice(at + 1).trim());
    },
  });
  // Absents plutôt que refusés : « si le navigateur sait faire… » donne alors la bonne réponse.
  delete (Navigator.prototype as { serviceWorker?: unknown }).serviceWorker;
  for (const name of ['caches', 'cookieStore', 'RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport']) give(window, name, undefined);
  for (const name of ['pushState', 'replaceState'] as const) {
    const native = history[name];
    history[name] = function (this: History, state: unknown, unused: string, address?: string | URL | null) {
      const hash = address == null ? undefined : new NativeURL(String(address), location.href).hash;
      // L'adresse de la boîte ne change pas (un rechargement ouvrirait autre chose) ; l'état et le « # », si.
      native.call(this, state, unused, hash === undefined ? undefined : hash || location.href.replace(/#.*$/, ''));
    };
  }

  // Le navigateur d'Ubuntu 26.04 ne connaît pas les manettes (ADR-174). « Aucune manette » : un jeu qui le demande sans
  // précaution, comme le lecteur LÖVE, s'arrêtait.
  if (!('getGamepads' in navigator)) give(navigator, 'getGamepads', () => []);

  // TurboWarp (notre lecteur Scratch, et les jeux Scratch qu'il change en page web) pose chaque dessin dans un cadre caché
  // pour le mesurer (ADR-152). La boîte ferme les cadres : un coin caché de la page fait le même travail.
  const frames = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentDocument')!;
  let corner: object | undefined;
  Object.defineProperty(HTMLIFrameElement.prototype, 'contentDocument', {
    ...frames,
    get(this: HTMLIFrameElement) {
      if (this.className !== 'scratch-svg-renderer-sandbox') return frames.get!.call(this) as unknown;
      if (!corner) {
        const place = document.createElement('div');
        place.style.cssText = 'all:initial;position:fixed;left:-9999px;top:0;width:0;height:0;visibility:hidden';
        const nothing = () => {};
        corner = { open: nothing, write: nothing, close: nothing, body: place.attachShadow({ mode: 'open' }).appendChild(document.createElement('div')) };
        document.body.append(place);
      }
      return corner;
    },
  });

  // ------------------------------------------------------------------ Les demandes de fichiers

  serveRequests(globalThis, look, missing);
  let prelude: string | undefined;
  serveWorkers(globalThis, {
    look: (address) => {
      const found = look(address);
      if (!found) return undefined;
      if (!found.url) missing(found.path);
      const program = linkedUrl(found.path);
      return { address: found.address, ...(program ? { program } : {}) };
    },
    blobOf,
    url,
    prelude: () => {
      if (prelude) return prelude;
      const setup: WorkerSetup = { root, files: Object.fromEntries([...files.keys()].map((p) => [p, fileUrl(p)])), programs: Object.fromEntries([...modules.keys()].flatMap((p) => (linkedUrl(p) ? [[p, linkedUrl(p)!]] : []))) };
      return (prelude = url(new Blob([`((__SETUP__)=>{${WORKER_PRELUDE}})(${JSON.stringify(setup)});`], { type: 'text/javascript' })));
    },
  });
  if (typeof AudioWorklet !== 'undefined') {
    const { addModule } = Worklet.prototype;
    Worklet.prototype.addModule = async function (address, options) {
      const found = look(String(address));
      const url = (found && linkedUrl(found.path)) ?? String(address);
      try {
        await addModule.call(this, url, options);
      } catch (error) {
        // Safari refuse ici un programme rangé en mémoire (« blob: »), et le prend écrit dans son adresse (« data: »).
        if (!url.startsWith('blob:')) throw error;
        const code = await (await fetch(url)).text();
        await addModule.call(this, `data:text/javascript;charset=utf-8,${encodeURIComponent(code)}`, options).catch(() => {
          throw error;
        });
      }
    };
  }

  const metas = new Map<string, object>();
  give(window, '__boite', {
    meta: (address: string) => metas.get(address) ?? (metas.set(address, { url: address, resolve: (name: string) => new NativeURL(name, address).href }), metas.get(address)!),
    find: (address: unknown, from: string) => (isAddress(String(address)) && serve(String(address), from)) || address,
  });

  // ------------------------------------------------------------------ Les images, les sons, les styles de la page

  const property = (type: { prototype: object }, name: string, change: (value: string) => string) => {
    const native = Object.getOwnPropertyDescriptor(type.prototype, name);
    if (!native?.set || !native.get) return;
    const { get, set } = native;
    Object.defineProperty(type.prototype, name, {
      ...native,
      get(this: Element) {
        const value = get.call(this) as unknown;
        return typeof value === 'string' ? original(value) : value;
      },
      set(this: Element, value: unknown) {
        set.call(this, value == null ? value : change(String(value)));
      },
    });
  };
  const direct = (value: string) => serve(value) ?? value;
  for (const type of [HTMLImageElement, HTMLMediaElement, HTMLSourceElement, HTMLScriptElement, HTMLTrackElement, HTMLInputElement, HTMLEmbedElement]) property(type, 'src', direct);
  for (const type of [HTMLImageElement, HTMLSourceElement]) property(type, 'srcset', serveSet);
  property(HTMLLinkElement, 'href', direct);
  property(HTMLVideoElement, 'poster', direct);
  const currentSrc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentSrc');
  if (currentSrc?.get) Object.defineProperty(HTMLMediaElement.prototype, 'currentSrc', { ...currentSrc, get(this: HTMLMediaElement) { return original(currentSrc.get!.call(this) as string); } });

  /** Les attributs qui désignent un fichier à montrer. Un lien (`<a href>`) n'en est pas un. */
  const loads = (el: Element, name: string) => {
    if (name === 'src' || name === 'poster') return !/^i?frame$/i.test(el.localName);
    if (name === 'href' || name === 'xlink:href') return /^(?:link|image|use|feImage)$/.test(el.localName);
    return name === 'srcset' || name === 'style';
  };
  const converted = (el: Element, name: string, value: string) => (!loads(el, name) ? value : name === 'srcset' ? serveSet(value) : name === 'style' ? styleText(value, home) : direct(value));
  const { setAttribute, setAttributeNS, getAttribute } = Element.prototype;
  Element.prototype.setAttribute = function (name, value) {
    setAttribute.call(this, name, converted(this, String(name).toLowerCase(), String(value)));
  };
  Element.prototype.setAttributeNS = function (space, name, value) {
    setAttributeNS.call(this, space, name, converted(this, String(name), String(value)));
  };
  Element.prototype.getAttribute = function (name) {
    const value = getAttribute.call(this, name);
    return value?.startsWith('blob:') ? original(value) : value;
  };
  window.Audio = new Proxy(Audio, { construct: (target, args: unknown[], newTarget) => Reflect.construct(target, args.length ? [direct(String(args[0]))] : [], newTarget) as object });
  window.FontFace = new Proxy(FontFace, {
    construct: (target, [family, source, rules]: [string, string | BufferSource, FontFaceDescriptors?], newTarget) => Reflect.construct(target, [family, typeof source === 'string' ? styleText(source, home) : source, ...(rules ? [rules] : [])], newTarget) as object,
  });
  const { insertRule, replaceSync, replace } = CSSStyleSheet.prototype;
  CSSStyleSheet.prototype.insertRule = function (rule, index) {
    return insertRule.call(this, styleText(rule, home), index);
  };
  CSSStyleSheet.prototype.replaceSync = function (css) {
    replaceSync.call(this, styleText(css, home));
  };
  CSSStyleSheet.prototype.replace = function (css) {
    return replace.call(this, styleText(css, home));
  };

  // ---- Une page, ou un morceau de page, écrit en texte

  const settleElement = (el: Element) => {
    for (const { name, value } of [...el.attributes]) {
      if (!loads(el, name)) continue;
      const now = converted(el, name, value);
      if (now !== value) setAttribute.call(el, name, now);
    }
    if (el.localName === 'style' && el.textContent) {
      const now = styleText(el.textContent, home);
      if (now !== el.textContent) el.textContent = now;
    }
  };
  const LOADS = '[src],[srcset],[poster],[style],link[href],image,use,style';
  const settleTree = (at: ParentNode) => {
    if (at instanceof Element) settleElement(at);
    for (const el of at.querySelectorAll(LOADS)) settleElement(el);
  };
  /** Une page sans vie : on y range du HTML sans que rien ne se charge. */
  const still = document.implementation.createHTMLDocument('');
  const settleHtml = (html: string) => {
    if (!/\b(?:src|srcset|poster|href|style)\b|<style/i.test(html)) return html;
    const box = still.createElement('template');
    nativeHtml.set!.call(box, html);
    settleTree(box.content);
    return nativeHtml.get!.call(box) as string;
  };
  const nativeHtml = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')!;
  const nativeOuter = Object.getOwnPropertyDescriptor(Element.prototype, 'outerHTML')!;
  Object.defineProperty(Element.prototype, 'innerHTML', { ...nativeHtml, set(this: Element, html: unknown) { nativeHtml.set!.call(this, html == null ? '' : settleHtml(String(html))); } });
  Object.defineProperty(Element.prototype, 'outerHTML', { ...nativeOuter, set(this: Element, html: unknown) { nativeOuter.set!.call(this, settleHtml(String(html))); } });
  const { insertAdjacentHTML } = Element.prototype;
  Element.prototype.insertAdjacentHTML = function (where, html) {
    insertAdjacentHTML.call(this, where, settleHtml(html));
  };

  /** Ce qui arrive par un autre chemin (`el.style.backgroundImage = …`) est rattrapé juste après. */
  const STYLED = ['backgroundImage', 'maskImage', 'borderImageSource', 'listStyleImage', 'cursor'] as const;
  const watch = new MutationObserver((changes) => {
    for (const change of changes) {
      const el = change.target as HTMLElement;
      if (change.type === 'childList') {
        for (const node of change.addedNodes) if (node instanceof Element) settleTree(node);
        if (el.localName === 'style') settleElement(el);
      } else if (change.attributeName !== 'style') {
        settleElement(el);
      } else if (el.style) {
        for (const name of STYLED) {
          const value = el.style[name];
          if (!value?.includes('url(') || /url\(["']?(?:blob|data):/.test(value)) continue;
          const now = styleText(value, home);
          if (now !== value) el.style[name] = now;
        }
      }
    }
  });

  // ------------------------------------------------------------------ Ouvrir la page du projet

  const page = new DOMParser().parseFromString(texts.get(entry) ?? '', 'text/html');
  const imports: Record<string, string> = {};
  const scopes: Record<string, unknown> = {};
  for (const el of page.querySelectorAll('script[type="importmap" i]')) {
    try {
      const own = JSON.parse(el.textContent ?? '{}') as { imports?: Record<string, string>; scopes?: Record<string, unknown> };
      for (const [name, address] of Object.entries(own.imports ?? {})) imports[name] = serve(address) ?? address;
      Object.assign(scopes, own.scopes);
    } catch {
      // Une carte illisible ne servirait à rien au navigateur non plus.
    }
    el.remove();
  }
  for (const path of modules.keys()) imports[addressOf(root, path)] = programUrl(path);
  for (const { uses } of modules.values()) for (const path of uses) if (!modules.has(path)) imports[addressOf(root, path)] = isStyle(path) ? styleUrl(path) : fileUrl(path);

  // Tailwind chargé en ligne n'arrivera pas ; ses réglages, écrits dans la page, ne doivent pas faire d'erreur.
  if (page.querySelector('script[src*="cdn.tailwindcss.com"]')) give(window, 'tailwind', {});

  const base = page.querySelector('base');
  base?.remove();
  for (const el of page.querySelectorAll('meta[http-equiv]')) if (/^(?:content-security-policy|refresh|x-frame-options)$/i.test(el.getAttribute('http-equiv') ?? '')) el.remove();
  // Préparatifs inutiles ici : tout est déjà en mémoire.
  for (const el of page.querySelectorAll('link[rel]')) if (/\b(?:preload|modulepreload|prefetch|preconnect|dns-prefetch|manifest|icon|apple-touch-icon)\b/i.test(el.getAttribute('rel') ?? '')) el.remove();
  for (const el of page.querySelectorAll('[integrity]')) el.removeAttribute('integrity');
  settleTree(page);

  const policy = page.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = document.querySelector<HTMLMetaElement>('meta[http-equiv="Content-Security-Policy"]')!.content;
  const map = page.createElement('script');
  map.type = 'importmap';
  map.textContent = JSON.stringify({ imports, ...(Object.keys(scopes).length ? { scopes } : {}) }).replaceAll('<', '\\u003c');
  page.head.prepend(policy, map);
  const text = `<!DOCTYPE html>${page.documentElement.outerHTML}`;

  void bases.restore(message.bases).then(() => {
    document.open();
    watch.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset', 'poster', 'href', 'style'] });
    listen();
    document.write(text);
    document.close();
  });

  function listen(): void {
    window.addEventListener('load', () => tell({ kind: 'loaded' }), { once: true });
    // Toucher le jeu lui donne le clavier, comme dans un onglet. Beaucoup de moteurs retiennent le geste, et la boîte ne
    // l'aurait pas : il resterait au bouton touché juste avant, dehors.
    window.addEventListener('pointerdown', () => window.focus(), { capture: true });
    if (message.pad) {
      pad?.listen();
      pad?.set(message.pad);
    }
    // Le projet s'en va : rechargé, il redemandera ses fichiers ; ailleurs, il faudra le ramener.
    window.addEventListener('pagehide', (e) => {
      if (!e.isTrusted) return;
      bases.flush();
      tell({ kind: 'gone' });
    });
    document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && bases.flush());
    window.addEventListener('error', (e) => {
      if (e.message) tell({ kind: 'error', text: String(e.message).slice(0, 300) });
    });
    window.addEventListener('unhandledrejection', (e) => tell({ kind: 'error', text: String((e.reason as Error)?.message ?? e.reason).slice(0, 300) }));
    const refused = new Set<string>();
    const refuse = (address: string) => {
      let where: string;
      try {
        where = new NativeURL(address).host;
      } catch {
        return;
      }
      if (!where || where === location.host || refused.has(where) || refused.size >= 50) return;
      refused.add(where);
      tell({ kind: 'refused', where });
    };
    document.addEventListener('securitypolicyviolation', (e) => refuse(e.blockedURI));
    // Un lien ne fait pas quitter la boîte : une page du projet s'ouvre dedans, le reste est refusé.
    window.addEventListener('click', (e) => {
      if (e.defaultPrevented) return;
      const link = e.composedPath().find((t): t is HTMLAnchorElement => t instanceof HTMLAnchorElement && t.hasAttribute('href'));
      const address = link?.getAttribute('href');
      if (!address || /^(?:#|blob:|data:|javascript:)/i.test(address)) return;
      e.preventDefault();
      const path = pathOf(address, home, root, has);
      if (path === undefined) refuse(new NativeURL(address, home).href);
      else if (has(path) && isPage(path)) tell({ kind: 'page', path });
      else missing(path);
    });
  }
}

if (window.parent !== window) {
  window.addEventListener('message', function receive(e: MessageEvent) {
    const message = e.data as OpenMessage | undefined;
    if (e.source !== window.parent || message?.mark !== MARK || message.kind !== 'open' || !e.ports[0]) return;
    window.removeEventListener('message', receive);
    open(message, e.ports[0]);
  });
  // Une fois la page de la boîte chargée : le projet prend ensuite sa place.
  window.addEventListener('load', () => window.parent.postMessage({ mark: MARK, kind: 'ready' }, '*'));
}
