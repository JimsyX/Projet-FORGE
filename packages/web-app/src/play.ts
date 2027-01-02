import { isPage, isScript, isStyle, type Root } from './address.ts';
import { KEEP_LIMIT, LEAVING, MARK, type AppNote, type BoxNote, type KeptBase, type OpenMessage } from './box/protocol.ts';
import { BASES_LIMIT, MAX_BASES, weigh } from './box/weight.ts';
import type { Pad, PadWish } from './keys.ts';
import { prepareModule, preparePage } from './modules.ts';
import { withPlayer, type PlayerSource } from './players.ts';
import type { WebApp } from './web-app.ts';

/**
 * Ouvrir un projet web dans sa boîte.
 *
 * En clair : la boîte est un cadre fermé par le navigateur. Le projet y a son écran, ses sons, le clavier,
 * la souris, les doigts et la manette, mais ni Internet, ni les données de Forge ou de Boreal, ni les
 * autres projets. Ce qu'il garde (sa progression) passe par ici, et reste rangé avec lui.
 */

/**
 * Les droits du cadre. `allow-same-origin` n'y est pas, et n'y sera jamais : c'est lui qui donnerait au
 * projet les données de l'application. `allow-forms` laisse marcher les formulaires de la page ; les
 * envoyer reste interdit (`form-action`).
 */
const SANDBOX = 'allow-scripts allow-forms allow-modals allow-pointer-lock allow-orientation-lock';
// L'étoile désigne « ce qui s'ouvre dans ce cadre », et seule la boîte s'y ouvre. Sans elle, Firefox ne reconnaît
// pas la boîte (un cadre isolé n'a pas d'origine) et lui refuse la manette et le plein écran.
const ALLOW = ['autoplay', 'fullscreen', 'gamepad', 'screen-wake-lock', 'accelerometer', 'gyroscope', 'magnetometer'].map((name) => `${name} *`).join('; ');

/** Sans signe de la boîte après ce temps, elle ne s'ouvrira pas. */
const READY_MS = 15_000;
/** Un jeu peut garder sa partie plusieurs fois par seconde : on écrit au plus tous les quarts de seconde. */
const WRITE_MS = 250;
/** Le temps laissé au projet pour garder sa partie quand on le ferme. La plupart répondent aussitôt. */
const LEAVE_MS = 1000;
/** Le projet a quitté sa page : sans nouveau signe de la boîte après ce temps, il est ailleurs, et on le ramène. */
const ASTRAY_MS = 3_000;
/** Ramené autant de fois de suite, il repartirait sans fin : on le dit. */
const MAX_RETURNS = 3;
/** Resté ouvert ce temps-là, il ne tourne pas en rond. */
const SETTLED_MS = 10_000;

/** Ce qu'un projet a gardé (`localStorage`), et où le ranger. */
export type Kept = Record<string, string>;
export interface KeepPlace {
  read(): Promise<Kept | undefined>;
  write(kept: Kept): Promise<void>;
  /** Ses bases de données (`indexedDB`), chacune rangée à part. */
  readBases(): Promise<KeptBase[]>;
  writeBase(name: string, base: KeptBase | undefined): Promise<void>;
}

export interface WebAppState {
  /** `opening` : le projet se prépare. `open` : sa page est chargée. `failed` : la boîte ne s'ouvre pas. */
  stage: 'opening' | 'open' | 'failed';
  /** La première erreur du projet, telle que le navigateur la dit. */
  error?: string;
  /** Les fichiers demandés et absents du `.zip`. */
  missing: string[];
  /** Les adresses d'Internet demandées, et refusées. */
  refused: string[];
}

export interface WebAppPlayer {
  readonly frame: HTMLIFrameElement;
  readonly state: WebAppState;
  /** Change les touches à l'écran. Sans effet si le projet s'est ouvert sans elles. */
  setPad(pad: Pad): void;
  /** Ferme le projet ; terminé quand sa progression est rangée. */
  stop(): Promise<void>;
}

export interface OpenOptions {
  /** L'adresse de la page de la boîte (voir vite.ts). */
  page?: string;
  keep?: KeepPlace;
  onState?: (state: WebAppState) => void;
  /** Une progression n'a pas pu être rangée (l'appareil est plein…). */
  onKeepFailed?: (error: unknown) => void;
  /** Les touches à l'écran (voir box/pad.ts), pour un appareil qui se touche. */
  pad?: Pad;
  /** D'où viennent les lecteurs Flash, LÖVE et Scratch, si ce n'est pas d'à côté de l'application. */
  players?: PlayerSource;
  /** Le joueur les demande, les cache, ou veut en choisir d'autres. L'application répond avec `setPad`. */
  onPadWish?: (wish: PadWish) => void;
}

/** Tout ce que la boîte reçoit, sauf ce que le projet a gardé. */
async function pack(app: WebApp, root: Root, page: URL, players: PlayerSource | undefined): Promise<Omit<OpenMessage, 'kept' | 'bases' | 'entry' | 'pad'>> {
  const all = app.player ? await withPlayer(app.files, app.player, players ?? page) : app.files;
  const paths = new Set(all.map((f) => f.path));
  const has = (path: string) => paths.has(path);
  const texts = await Promise.all(all.filter((f) => isScript(f.path) || isStyle(f.path) || isPage(f.path)).map(async (f) => [f.path, await f.blob.text()] as [string, string]));
  return {
    mark: MARK,
    kind: 'open',
    root,
    files: all.map(({ path, blob }) => ({ path, blob })),
    modules: texts.filter(([path]) => isScript(path)).map(([path, code]) => ({ path, ...prepareModule(code, path, root, has) })),
    texts: texts.filter(([path]) => !isScript(path)).map(([path, text]) => ({ path, text: isPage(path) ? preparePage(text, path, root, has) : text })),
  };
}

/** Le poids d'une base gardée, compté une seule fois. */
const weights = new WeakMap<KeptBase, number>();
const weightOf = (base: KeptBase) => {
  if (!weights.has(base)) weights.set(base, weigh(base));
  return weights.get(base)!;
};
const sizeOf = (kept: ReadonlyMap<string, string>) => [...kept].reduce((n, [k, v]) => n + k.length + v.length, 0);

/** Ouvre `app` dans `view` (son cadre le remplit). */
export function openWebApp(view: HTMLElement, app: WebApp, options: OpenOptions = {}): WebAppPlayer {
  const doc = view.ownerDocument;
  const win = doc.defaultView!;
  const page = new URL(options.page ?? './boite.html', doc.baseURI);
  const here = decodeURIComponent(page.pathname.replace(/[^/]*$/, '').slice(1));
  const root: Root = { origin: page.origin, folders: [here, app.folder ?? ''].filter(Boolean) };
  let entry = app.entry;
  let { pad } = options;
  let state: WebAppState = { stage: 'opening', missing: [], refused: [] };
  const say = (change: Partial<WebAppState>) => {
    state = { ...state, ...change };
    options.onState?.(state);
  };

  // ---- Ce que le projet garde
  const kept = new Map<string, string>();
  const bases = new Map<string, KeptBase>();
  const changedBases = new Set<string>();
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing: Promise<void> = Promise.resolve();
  const write = (): Promise<void> => {
    clearTimeout(timer);
    timer = undefined;
    const { keep } = options;
    if (!keep) return writing;
    const put = (work: () => Promise<void>) => void (writing = writing.then(work).catch((e: unknown) => options.onKeepFailed?.(e)));
    if (dirty) {
      const now = Object.fromEntries(kept);
      put(() => keep.write(now));
    }
    dirty = false;
    for (const name of changedBases) {
      const base = bases.get(name);
      put(() => keep.writeBase(name, base));
    }
    changedBases.clear();
    return writing;
  };
  const changed = (base?: string) => {
    if (base === undefined) dirty = true;
    else changedBases.add(base);
    // La page est déjà derrière (la boîte vient d'envoyer ses dernières copies) : elle peut s'arrêter à tout moment.
    if (doc.visibilityState === 'hidden') return void write();
    timer ??= setTimeout(() => void write(), WRITE_MS);
  };
  // La page passe derrière, ou se ferme : on n'attend pas.
  const hidden = () => void (doc.visibilityState === 'hidden' && write());
  doc.addEventListener('visibilitychange', hidden);
  win.addEventListener('pagehide', write);

  const ready = Promise.all([pack(app, root, page, options.players), options.keep?.read(), options.keep?.readBases()]).then(([message, before, basesBefore]) => {
    for (const [k, v] of Object.entries(before ?? {})) kept.set(k, v);
    for (const base of basesBefore ?? []) bases.set(base.name, base);
    return message;
  });

  const listen = (note: BoxNote) => {
    switch (note?.kind) {
      case 'loaded':
        openedAt = Date.now();
        // Comme dans un navigateur : une page qui ne choisit pas son fond l'a blanc. Pas avant, pour ne pas éblouir.
        frame.style.background = '#fff';
        frame.focus({ preventScroll: true });
        return say({ stage: 'open' });
      case 'left':
        return left?.();
      case 'pad':
        return pad && (note.wish === 'toggle' || note.wish === 'choose') && options.onPadWish?.(note.wish);
      case 'gone':
        clearTimeout(astray);
        astray = setTimeout(bringBack, ASTRAY_MS);
        // Son erreur s'en va avec elle.
        return state.stage === 'open' && state.error !== undefined && say({ error: undefined });
      case 'error':
        return state.error === undefined && say({ error: String(note.text).slice(0, 300) });
      case 'missing':
        return !state.missing.includes(note.path) && state.missing.length < 50 && say({ missing: [...state.missing, String(note.path).slice(0, 200)] });
      case 'refused':
        return !state.refused.includes(note.where) && state.refused.length < 50 && say({ refused: [...state.refused, String(note.where).slice(0, 200)] });
      case 'clear':
        kept.clear();
        return changed();
      case 'keep': {
        if (typeof note.key !== 'string') return;
        const before = kept.get(note.key);
        if (typeof note.value !== 'string') kept.delete(note.key);
        else {
          kept.set(note.key, note.value);
          // La boîte refuse déjà ce qui dépasse ; un projet qui parlerait directement au port n'a pas plus.
          if (sizeOf(kept) > KEEP_LIMIT) {
            if (before === undefined) kept.delete(note.key);
            else kept.set(note.key, before);
            return;
          }
        }
        return changed();
      }
      case 'base': {
        const { name, base } = note;
        if (typeof name !== 'string') return;
        if (!base) bases.delete(name);
        else {
          // Même garde que plus haut : la boîte refuse déjà ce qui dépasse.
          const others = [...bases.values()].filter((b) => b.name !== name);
          if (base.name !== name || others.length >= MAX_BASES || others.reduce((n, b) => n + weightOf(b), weightOf(base)) > BASES_LIMIT) return;
          bases.set(name, base);
        }
        return changed(name);
      }
      case 'page': {
        if (!app.files.some((f) => f.path === note.path && isPage(f.path))) return;
        entry = note.path;
        frame.src = page.href;
        return;
      }
    }
  };

  // ---- Le cadre
  const frame = doc.createElement('iframe');
  frame.title = app.name;
  frame.setAttribute('sandbox', SANDBOX);
  frame.allow = ALLOW;
  frame.referrerPolicy = 'no-referrer';
  Object.assign(frame.style, { display: 'block', width: '100%', height: '100%', border: '0' });
  let port: MessagePort | undefined;
  let left: (() => void) | undefined;
  let stopped = false;
  let openedAt = 0;
  let returns = 0;
  let astray: ReturnType<typeof setTimeout> | undefined;
  const bringBack = () => {
    if (stopped) return;
    returns = openedAt && Date.now() - openedAt > SETTLED_MS ? 1 : returns + 1;
    if (returns <= MAX_RETURNS) return void (frame.src = page.href);
    frame.src = 'about:blank';
    say({ stage: 'failed', error: 'Il quitte sa page pour une autre adresse, qui ne peut pas s’ouvrir ici.' });
  };
  // L'adresse qu'il voulait : ce cadre ne s'ouvre que sur l'application elle-même (voir vite.ts).
  const blocked = (e: SecurityPolicyViolationEvent) => {
    const where = e.effectiveDirective === 'frame-src' && /^\w+:\/\/([^/?#]+)/.exec(e.blockedURI)?.[1];
    if (where) listen({ kind: 'refused', where });
  };
  doc.addEventListener('securitypolicyviolation', blocked);
  const receive = (e: MessageEvent) => {
    if (e.source !== frame.contentWindow || (e.data as { mark?: unknown } | null)?.mark !== MARK) return;
    clearTimeout(late);
    clearTimeout(astray);
    // À chaque ouverture (le projet peut se recharger lui-même), un port neuf et les dernières données.
    port?.close();
    const channel = new MessageChannel();
    port = channel.port1;
    port.onmessage = (m: MessageEvent<BoxNote>) => !stopped && listen(m.data);
    void ready.then(
      (message) => !stopped && frame.contentWindow?.postMessage({ ...message, entry, kept: [...kept], bases: [...bases.values()], ...(pad && { pad }) } satisfies OpenMessage, '*', [channel.port2]),
      (error: unknown) => say({ stage: 'failed', error: error instanceof Error ? error.message : String(error) }),
    );
  };
  win.addEventListener('message', receive);
  const late = setTimeout(() => say({ stage: 'failed', error: 'La boîte des projets web ne répond pas.' }), READY_MS);
  frame.src = page.href;
  view.append(frame);

  return {
    frame,
    get state() {
      return state;
    },
    setPad(next) {
      if (!pad) return;
      pad = next;
      port?.postMessage({ pad } satisfies AppNote);
    },
    async stop() {
      if (stopped) return writing;
      if (port && frame.isConnected) {
        const gone = new Promise<void>((done) => (left = done));
        port.postMessage(LEAVING satisfies AppNote);
        await Promise.race([gone, new Promise((done) => setTimeout(done, LEAVE_MS))]);
      }
      stopped = true;
      clearTimeout(late);
      clearTimeout(astray);
      doc.removeEventListener('securitypolicyviolation', blocked);
      win.removeEventListener('message', receive);
      win.removeEventListener('pagehide', write);
      doc.removeEventListener('visibilitychange', hidden);
      port?.close();
      frame.remove();
      await write();
    },
  };
}
