import { ArchiveError, openArchive, type ArchiveFile, type ArchiveLimits } from './archive.ts';
import { extensionOf, INDEX, isPage, isScript, isStyle, typeOf } from './address.ts';
import { inspect, type Compatibility } from './compatibility.ts';

/**
 * Un projet web prêt à ouvrir : ses fichiers, et ce qu'on sait de lui (nom, image, ce qui marchera).
 *
 * Il vient d'un `.zip` **construit** : ce que donne « npm run build » (le dossier `dist`), et pas le code
 * que l'on modifie. Un `.zip` de code (celui que Google AI Studio donne à télécharger) est reconnu, et
 * refusé avec la marche à suivre.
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
  /** `source` : c'est le code du projet, pas encore construit. */
  constructor(
    message: string,
    readonly why: 'source' | 'refused' = 'refused',
  ) {
    super(message);
  }
}

const MIB = 1024 * 1024;
export const WEB_APP_LIMITS: ArchiveLimits = { maxBytes: 150 * MIB, maxFiles: 5000, maxUnpacked: 250 * MIB };

/** Ce qui traîne dans un `.zip` sans faire partie du projet. */
const CLUTTER = /(^|\/)(__MACOSX|\.git|\.github|node_modules)\/|(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/;

const SOURCE_HELP =
  'Ce fichier contient le code du projet, pas encore construit : le navigateur ne sait pas le lire tel quel. ' +
  'Il faut le .zip du dossier « dist », que fabrique « npm run build » (ou GitHub, tout seul, quand le projet y est rangé).';

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const attribute = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag)?.slice(1).find((v) => v !== undefined);
const tags = (html: string, name: string) => html.replace(/<!--[\s\S]*?-->/g, '').match(new RegExp(`<${name}\\b[^>]*>`, 'gi')) ?? [];

/** Les programmes qu'une page appelle dans son propre dossier. */
const localScripts = (html: string) =>
  tags(html, 'script')
    .map((tag) => attribute(tag, 'src'))
    .filter((src): src is string => Boolean(src) && !/^(?:[a-z]+:|\/\/)/i.test(src!))
    .map((src) => src.replace(/[?#].*$/, '').replace(/^(?:\.?\/)+/, ''));

const UNBUILT = /\.(?:tsx?|jsx)$/i;

/** L'accueil construit d'un `.zip`, et le dossier où il est rangé. */
function findHome(pages: Map<string, string>, has: (path: string) => boolean): { home: string; folder?: string } {
  let source = false;
  const homes: { home: string; folder?: string; depth: number }[] = [];
  for (const [path, html] of pages) {
    const at = path.slice(0, path.length - INDEX.length);
    const scripts = localScripts(html);
    if (scripts.some((s) => UNBUILT.test(s))) {
      source = true;
      continue;
    }
    // « /Mon-Jeu/assets/index.js » alors que le fichier est « assets/index.js » : le projet est prévu pour un dossier.
    const folders = new Set<string>();
    const found = scripts.every((script) => {
      if (has(at + script)) return true;
      for (let cut = script.indexOf('/'); cut > 0; cut = script.indexOf('/', cut + 1)) {
        if (!has(at + script.slice(cut + 1))) continue;
        folders.add(script.slice(0, cut + 1));
        return true;
      }
      return false;
    });
    if (found) homes.push({ home: path, depth: at.split('/').length, ...(folders.size === 1 ? { folder: [...folders][0]! } : {}) });
  }
  homes.sort((a, b) => a.depth - b.depth || a.home.localeCompare(b.home));
  const [first] = homes;
  if (first) return first;
  if (source) throw new WebAppError(SOURCE_HELP, 'source');
  if (pages.size) throw new WebAppError('La page d’accueil de ce projet appelle un programme qui n’est pas dans le .zip : il manque des fichiers.');
  throw new WebAppError('Ce .zip n’a pas de page d’accueil (index.html) : ce n’est pas un projet web construit.');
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

/** Un `.zip` est-il un projet web ? (Un `.forgejeu` est aussi un `.zip` : il a une fiche `game.json`, pas de page.) */
export async function looksLikeWebApp(zip: Blob): Promise<boolean> {
  try {
    return (await openArchive(zip, WEB_APP_LIMITS)).some((f) => isPage(f.path) || f.path.endsWith('package.json'));
  } catch {
    return false;
  }
}

/** Lit un projet web : tout est vérifié, ou {@link WebAppError} est levée et rien n'est pris. */
export async function readWebApp(zip: Blob, fileName = ''): Promise<WebApp> {
  let list: ArchiveFile[];
  const contents = new Map<string, Uint8Array>();
  try {
    list = (await openArchive(zip, WEB_APP_LIMITS)).filter((f) => !CLUTTER.test(f.path));
    const names = new Set(list.map((f) => f.path));
    const pages = new Map<string, string>();
    for (const f of list) if (f.path === INDEX || f.path.endsWith(`/${INDEX}`)) pages.set(f.path, text(await f.read()));
    const { home, folder } = findHome(pages, (path) => names.has(path));
    const at = home.slice(0, home.length - INDEX.length);

    const files: WebFile[] = [];
    const codes = new Map<string, string>();
    let keys = 0;
    for (const f of list) {
      // Les cartes du code (« .map ») ne servent qu'à le relire : elles ne partent pas avec le projet.
      if (!f.path.startsWith(at) || extensionOf(f.path) === 'map') continue;
      const path = f.path.slice(at.length);
      let bytes = await f.read();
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

    const html = codes.get(INDEX)!;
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
      name: manifest.name || title || clean(fileName.replace(/\.zip$/i, '').replace(/[-_]+/g, ' '), 80) || 'Projet web',
      description: manifest.description || clean(plain(attribute(meta ?? '', 'content') ?? ''), 280),
      entry: INDEX,
      files,
      ...(folder ? { folder } : {}),
      ...(icon ? { icon } : {}),
      bytes: files.reduce((n, f) => n + f.blob.size, 0),
      print: await printOf(files, contents),
      compatibility: inspect(codes, files.map((f) => f.path), keys > 0),
    };
  } catch (e) {
    if (e instanceof ArchiveError) throw new WebAppError(`Ce fichier ne peut pas être ouvert : ${e.message}.`);
    throw e;
  }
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
