import { ArchiveError, openArchive, unpackServed, WEB_APP_LIMITS } from './archive.ts';
import { extensionOf, INDEX, isPage, isScript, isStyle, typeOf } from './address.ts';
import { inspect, type Compatibility } from './compatibility.ts';
import { isZipped, refusalOf, whatIs } from './recognize.ts';

/**
 * Un projet web prêt à ouvrir : ses fichiers, et ce qu'on sait de lui (nom, image, ce qui marchera).
 *
 * Il vient d'un `.zip` **construit** : ce que donne « npm run build » (le dossier `dist`) ou « exporter pour
 * le web » (Unity, Godot, Construct…), et pas le code que l'on modifie. Une page seule (`.html`) convient
 * aussi, si elle contient tout. Un `.zip` de code (celui que Google AI Studio donne à télécharger) est
 * reconnu, et refusé avec la marche à suivre.
 */
export interface WebFile {
  path: string;
  type: string;
  blob: Blob;
}

/** Comment un projet se tient : couché, debout, ou comme la personne tient son appareil. */
export type WebScreen = 'landscape' | 'portrait' | 'any';

export interface WebApp {
  format: 1;
  name: string;
  description: string;
  /** La page à ouvrir d'abord. */
  entry: string;
  files: WebFile[];
  /** Le dossier prévu à la construction (« Mon-Jeu/ »), s'il y en a un. */
  folder?: string;
  /** Le fichier de son image, parmi `files`. */
  icon?: string;
  bytes: number;
  /** L'empreinte de ses fichiers : le même projet donne toujours la même. */
  print: string;
  compatibility: Compatibility;
}

export class WebAppError extends Error {
  override name = 'WebAppError';
  /** `source` : c'est le code du projet, pas encore construit. `homeless` : aucune page à ouvrir. */
  constructor(
    message: string,
    readonly why: 'source' | 'homeless' | 'refused' = 'refused',
  ) {
    super(message);
  }
}

const MIB = 1024 * 1024;

/** Ce qui traîne dans un `.zip` sans faire partie du projet. */
const CLUTTER = /(^|\/)(__MACOSX|\.git|\.github|node_modules)\/|(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/;

const SOURCE_HELP =
  'Ce fichier contient le code du projet, pas encore construit : le navigateur ne sait pas le lire tel quel. ' +
  'Il faut le .zip du dossier « dist », que fabrique « npm run build » (ou GitHub, tout seul, quand le projet y est rangé).';

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const attribute = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag)?.slice(1).find((v) => v !== undefined);
const tags = (html: string, name: string) => html.replace(/<!--[\s\S]*?-->/g, '').match(new RegExp(`<${name}\\b[^>]*>`, 'gi')) ?? [];

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** Les programmes qu'une page appelle dans son propre dossier. */
const localScripts = (html: string) =>
  tags(html, 'script')
    .map((tag) => attribute(tag, 'src'))
    .filter((src): src is string => Boolean(src) && !/^(?:[a-z]+:|\/\/)/i.test(src!))
    .map((src) => written(src.replace(/[?#].*$/, '')).replace(/^(?:\.?\/)+/, ''));

/** « Mon%20Jeu.js » désigne le fichier « Mon Jeu.js ». */
const written = (address: string) => {
  try {
    return decodeURIComponent(address);
  } catch {
    return address;
  }
};

const UNBUILT = /\.(?:tsx?|jsx)$/i;
/** Au-delà, ce ne sont plus des pages d'accueil possibles : on ne lit pas toute une documentation. */
const MAX_PAGES = 50;

interface Home {
  /** La page à ouvrir. */
  home: string;
  /** Le dossier prévu à la construction (« Mon-Jeu/ »), s'il y en a un. */
  folder?: string;
}

/**
 * La page à ouvrir parmi celles d'un `.zip`. « index.html » d'abord ; sinon une page qui lance un programme,
 * comme celles de Godot (« Mon Jeu.html ») ou de PICO-8. La plus proche de la racine gagne.
 */
function findHome(pages: Map<string, string>, has: (path: string) => boolean): Home {
  let source = false;
  let lost: string | undefined;
  const homes: (Home & { index: boolean; depth: number })[] = [];
  for (const [path, html] of pages) {
    const index = nameOf(path).toLowerCase() === INDEX;
    if (!html.trim() || (!index && !tags(html, 'script').length)) continue;
    const at = path.slice(0, path.length - nameOf(path).length);
    const scripts = localScripts(html);
    if (scripts.some((s) => UNBUILT.test(s))) {
      source = true;
      continue;
    }
    // « /Mon-Jeu/assets/index.js » alors que le fichier est « assets/index.js » : le projet est prévu pour un dossier.
    const folders = new Set<string>();
    const found = scripts.filter((script) => {
      if (has(at + script)) return true;
      for (let cut = script.indexOf('/'); cut > 0; cut = script.indexOf('/', cut + 1)) {
        if (!has(at + script.slice(cut + 1))) continue;
        folders.add(script.slice(0, cut + 1));
        return true;
      }
      return false;
    });
    // Un programme absent (un compteur de visites…) n'empêche pas le reste ; s'il n'en reste aucun, si.
    if (scripts.length && !found.length) lost ??= scripts[0];
    else homes.push({ home: path, index, depth: at.split('/').length, ...(folders.size === 1 ? { folder: [...folders][0]! } : {}) });
  }
  homes.sort((a, b) => Number(b.index) - Number(a.index) || a.depth - b.depth || a.home.localeCompare(b.home));
  const [first] = homes;
  if (first) return first;
  if (source) throw new WebAppError(SOURCE_HELP, 'source');
  if (lost) throw new WebAppError(`La page d’accueil de ce projet appelle un programme qui n’est pas avec elle (${lost.slice(0, 80)}) : il manque des fichiers. Donne le .zip du dossier entier.`);
  throw new WebAppError('Ce .zip n’a pas de page d’accueil (index.html) : ce n’est pas un projet web construit.', 'homeless');
}

const clean = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const plain = (html: string) => html.replace(/&(?:#(\d+)|(\w+));/g, (all, code?: string, name?: string) => (code ? String.fromCodePoint(Math.min(Number(code), 0x10ffff)) : (entities[name!] ?? all)));

/** Un fichier désigné par la page, s'il est dans le projet. */
const localFile = (has: (path: string) => boolean, folder?: string) => (src: string) => {
  const path = src.replace(/[?#].*$/, '').replace(/^(?:\.?\/)+/, '');
  return has(path) ? path : folder && path.startsWith(folder) && has(path.slice(folder.length)) ? path.slice(folder.length) : undefined;
};
const links = (html: string, rel: RegExp) => tags(html, 'link').filter((tag) => rel.test(attribute(tag, 'rel') ?? '')).map((tag) => attribute(tag, 'href') ?? '');
const manifestFile = (html: string, has: (path: string) => boolean, folder?: string) => links(html, /^manifest$/i).map(localFile(has, folder)).find(Boolean) ?? ['manifest.webmanifest', 'manifest.json'].find(has);

/** La fiche d'une application web (« manifest ») : son nom, ses images, et comment elle veut l'écran. */
function readManifest(json: string | undefined): { name: string; description: string; icons: { src: string; size: number }[]; screen: WebScreen } {
  try {
    const m = JSON.parse(json ?? '{}') as { name?: unknown; short_name?: unknown; description?: unknown; icons?: unknown; orientation?: unknown };
    const icons = Array.isArray(m.icons) ? (m.icons as { src?: unknown; sizes?: unknown }[]) : [];
    return {
      name: clean(m.name, 80) || clean(m.short_name, 80),
      description: clean(m.description, 280),
      icons: icons.flatMap((i) => (typeof i?.src === 'string' ? [{ src: i.src, size: Number.parseInt(String(i.sizes ?? ''), 10) || 0 }] : [])),
      screen: (/^(landscape|portrait)/.exec(clean(m.orientation, 40))?.[1] as WebScreen | undefined) ?? 'any',
    };
  } catch {
    return { name: '', description: '', icons: [], screen: 'any' };
  }
}

/** Comment le projet dit vouloir l'écran, dans sa fiche ; `any` s'il ne dit rien. */
export async function screenOf(app: Pick<WebApp, 'entry' | 'files' | 'folder'>): Promise<WebScreen> {
  const read = async (path: string | undefined) => app.files.find((f) => f.path === path)?.blob.text();
  const has = (path: string) => app.files.some((f) => f.path === path);
  return readManifest(await read(manifestFile((await read(app.entry)) ?? '', has, app.folder))).screen;
}

async function printOf(files: readonly WebFile[], contents: Map<string, Uint8Array>): Promise<string> {
  const lines: string[] = [];
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', contents.get(f.path)! as BufferSource));
    lines.push(`${f.path}\n${[...hash].map((b) => b.toString(16).padStart(2, '0')).join('')}`);
  }
  const all = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(lines.join('\n'))));
  return [...all].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Lit un projet web, donné en `.zip` ou en une seule page (`.html`) : tout est vérifié, ou {@link WebAppError}
 * est levée et rien n'est pris. Un fichier d'un autre genre (`.exe`, `.7z`…) est refusé en disant ce qu'il est.
 */
export async function readWebApp(file: Blob, fileName = ''): Promise<WebApp> {
  const kind = await whatIs(file, fileName);
  try {
    if (kind === 'page') {
      if (file.size > WEB_APP_LIMITS.maxBytes) throw new ArchiveError(`fichier trop lourd (${WEB_APP_LIMITS.maxBytes / MIB} Mo au plus)`);
      return await assemble([{ path: INDEX, read: async () => new Uint8Array(await file.arrayBuffer()) }], fileName);
    }
    if (!isZipped(kind)) throw new WebAppError(refusalOf(kind)!);
    return await readArchive(file, fileName);
  } catch (e) {
    if (e instanceof ArchiveError) throw new WebAppError(`Ce fichier ne peut pas être ouvert : ${e.message}.`);
    // Rien à ouvrir dans ce .zip : c'est peut-être une application Android, un jeu LÖVE… On dit laquelle.
    if (e instanceof WebAppError && e.why === 'homeless') throw new WebAppError(refusalOf(kind) ?? e.message, e.why);
    throw e;
  }
}

type Part = { path: string; read(): Promise<Uint8Array> };

/** Un `.zip` dans un `.zip` (« version web.zip » à côté de la version Windows, ou ce que GitHub donne à télécharger). */
const INNER = /\.(?:zip|nw)$/i;
const MAX_INNER = 5;

async function readArchive(zip: Blob, fileName: string, inside = false): Promise<WebApp> {
  const list = (await openArchive(zip, WEB_APP_LIMITS)).filter((f) => !CLUTTER.test(f.path));
  try {
    return await assemble(list, fileName);
  } catch (e) {
    if (inside || !(e instanceof WebAppError) || e.why !== 'homeless') throw e;
    const web = (path: string) => Number(/web|html/i.test(path));
    const inner = list.filter((f) => INNER.test(f.path)).sort((a, b) => web(b.path) - web(a.path));
    for (const f of inner.slice(0, MAX_INNER)) {
      const app = await readArchive(new Blob([(await f.read()) as BlobPart]), fileName, true).catch(() => undefined);
      if (app) return app;
    }
    throw e;
  }
}

/** Les fichiers que Unity compresse d'avance ; son lanceur (« jeu.loader.js ») est à côté. */
function servedByUnity(paths: Iterable<string>): (path: string) => boolean {
  const folder = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
  const folders = new Set([...paths].filter((path) => /\.loader\.js$/i.test(path)).map(folder));
  return (path) => /\.(?:br|gz)$/i.test(path) && folders.has(folder(path));
}

async function assemble(list: readonly Part[], fileName: string): Promise<WebApp> {
  const names = new Set(list.map((f) => f.path));
  const pages = new Map<string, string>();
  const near = list.filter((f) => isPage(f.path)).sort((a, b) => a.path.split('/').length - b.path.split('/').length);
  for (const f of near.slice(0, MAX_PAGES)) pages.set(f.path, text(await f.read()));
  const { home, folder } = findHome(pages, (path) => names.has(path));
  const entry = nameOf(home);
  const at = home.slice(0, home.length - entry.length);
  const packed = servedByUnity(names);

  const files: WebFile[] = [];
  const contents = new Map<string, Uint8Array>();
  const codes = new Map<string, string>();
  let keys = 0;
  let left = WEB_APP_LIMITS.maxUnpacked;
  for (const f of list) {
    // Les cartes du code (« .map ») ne servent qu'à le relire : elles ne partent pas avec le projet.
    if (!f.path.startsWith(at) || extensionOf(f.path) === 'map') continue;
    const path = f.path.slice(at.length);
    let bytes = await f.read();
    if (packed(f.path)) bytes = await unpackServed(bytes, path, left);
    left -= bytes.length;
    if (isScript(path) || isStyle(path) || isPage(path) || extensionOf(path) === 'json') {
      const kept = withoutKeys(text(bytes));
      if (kept.removed) {
        bytes = new TextEncoder().encode(kept.text);
        keys++;
      }
      codes.set(path, kept.text);
    }
    contents.set(path, bytes);
    files.push({ path, type: typeOf(path), blob: new Blob([bytes as BlobPart], { type: typeOf(path) }) });
  }

  const html = codes.get(entry)!;
  const has = (path: string) => contents.has(path);
  const manifestPath = manifestFile(html, has, folder);
  const manifest = readManifest(manifestPath && contents.has(manifestPath) ? text(contents.get(manifestPath)!) : undefined);
  const title = clean(plain(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? ''), 80);
  const meta = tags(html, 'meta').find((tag) => /^description$/i.test(attribute(tag, 'name') ?? ''));
  const icon = [...manifest.icons.sort((a, b) => b.size - a.size).map((i) => i.src), ...links(html, /apple-touch-icon/i), ...links(html, /\bicon\b/i)]
    .map(localFile(has, folder))
    .find((path) => path && /^image\/(?:png|jpeg|webp|svg\+xml)$/.test(typeOf(path)) && contents.get(path)!.length <= 2 * MIB);

  return {
    format: 1,
    name: manifest.name || title || clean(fileName.replace(/\.(?:zip|html?|apk)$/i, '').replace(/[-_]+/g, ' '), 80) || 'Projet web',
    description: manifest.description || clean(plain(attribute(meta ?? '', 'content') ?? ''), 280),
    entry,
    files,
    ...(folder ? { folder } : {}),
    ...(icon ? { icon } : {}),
    bytes: files.reduce((n, f) => n + f.blob.size, 0),
    print: await printOf(files, contents),
    compatibility: inspect(codes, files.map((f) => f.path), entry, keys > 0),
  };
}

/**
 * Les clés d'accès reconnaissables à coup sûr. Un projet d'AI Studio peut contenir celle de Gemini, écrite
 * en clair à la construction : elle ne doit être ni gardée ni partagée avec le projet.
 */
const KEYS = [
  /(?<![\w/+-])AIza[\w-]{35}(?![\w/+=-])/g,
  /(?<![\w/+-])sk-(?:ant|proj)-[\w-]{16,}/g,
  /(?<![\w/+-])(?:gh[opusr]_[A-Za-z0-9]{36,}|github_pat_\w{22,})/g,
  /(?<![\w/+-])AKIA[0-9A-Z]{16}(?![\w/+=-])/g,
];
export const REMOVED_KEY = 'CLE-RETIREE';

function withoutKeys(code: string): { text: string; removed: boolean } {
  let out = code;
  for (const key of KEYS) out = out.replace(key, REMOVED_KEY);
  return { text: out, removed: out !== code };
}
