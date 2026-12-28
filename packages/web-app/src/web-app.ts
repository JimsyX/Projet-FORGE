import { ArchiveError, openArchive, unpackServed, WEB_APP_LIMITS, writeArchive, zipInProgram, type ArchiveFile } from './archive.ts';
import { extensionOf, INDEX, isPage, isScript, isStyle, typeOf } from './address.ts';
import { inspect, type Compatibility } from './compatibility.ts';
import { flashInPage, flashInProgram, flashNotes, mainSwf, readSwf } from './flash.ts';
import { loveFolder, readLove } from './love.ts';
import { PLAYER_PAGE, type PlayerKind } from './players.ts';
import { isZipped, refusalOf, whatIs } from './recognize.ts';
import { readScratch, scratchSheet } from './scratch.ts';

/**
 * Un projet web prêt à ouvrir : ses fichiers, et ce qu'on sait de lui (nom, image, ce qui marchera).
 *
 * Il vient d'un `.zip` **construit** : ce que donne « npm run build » (le dossier `dist`) ou « exporter pour
 * le web » (Unity, Godot, Construct…), et pas le code que l'on modifie. Une page seule (`.html`) convient
 * aussi, si elle contient tout. Un `.zip` de code (celui que Google AI Studio donne à télécharger) est
 * reconnu, et refusé avec la marche à suivre.
 *
 * Un jeu Flash (`.swf`), LÖVE (`.love`) ou Scratch (`.sb3`) n'est pas une page : une application qui a leurs
 * lecteurs l'ouvre aussi (voir players.ts).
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
  /**
   * Un jeu Flash, LÖVE ou Scratch : son lecteur, et le fichier à lui donner. `files` n'a alors que le jeu : le lecteur et
   * la page à ouvrir (`entry`) sont à l'application, qui les ajoute à l'ouverture.
   */
  player?: { kind: PlayerKind; file: string };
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

const pageTitle = (html: string) => clean(plain(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? ''), 80);
/** Un nom à montrer, tiré de celui du fichier. */
const titleOf = (fileName: string) => clean(fileName.replace(/\.(?:zip|html?|apk|swf|love|sb[23]?|exe)$/i, '').replace(/[-_]+/g, ' '), 80);
const MAX_ICON = 2 * MIB;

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

/** Le même projet, avec d'autres fichiers : son poids et son empreinte sont refaits. */
export async function refreshed(app: WebApp, files: WebFile[]): Promise<WebApp> {
  const contents = new Map(await Promise.all(files.map(async (f) => [f.path, new Uint8Array(await f.blob.arrayBuffer())] as const)));
  return { ...app, files, bytes: files.reduce((n, f) => n + f.blob.size, 0), print: await printOf(files, contents) };
}

export interface ReadOptions {
  /** L'application a les lecteurs Flash, LÖVE et Scratch (voir vite.ts) : elle prend aussi ces jeux-là. */
  players?: boolean;
}

/**
 * Lit un projet web, donné en `.zip` ou en une seule page (`.html`) : tout est vérifié, ou {@link WebAppError}
 * est levée et rien n'est pris. Un fichier d'un autre genre (`.exe`, `.7z`…) est refusé en disant ce qu'il est.
 */
export async function readWebApp(file: Blob, fileName = '', { players = false }: ReadOptions = {}): Promise<WebApp> {
  const kind = await whatIs(file, fileName);
  try {
    const heavy = file.size > WEB_APP_LIMITS.maxBytes;
    if (heavy && (kind === 'page' || kind === 'flash' || kind === 'old-scratch')) throw new ArchiveError(`fichier trop lourd (${WEB_APP_LIMITS.maxBytes / MIB} Mo au plus)`);
    if (kind === 'page') return await assemble([{ path: INDEX, read: async () => new Uint8Array(await file.arrayBuffer()) }], fileName);
    if (players && kind === 'flash') return await flashApp(file, fileName);
    if (players && kind === 'old-scratch') return await scratchGame(file, fileName, []);
    const hidden = players && kind === 'program' && !heavy ? await gameInProgram(file, fileName) : undefined;
    if (hidden) return hidden;
    if (!isZipped(kind)) throw new WebAppError(refusalOf(kind)!);
    return await readArchive(file, fileName, players);
  } catch (e) {
    if (e instanceof ArchiveError) throw new WebAppError(`Ce fichier ne peut pas être ouvert : ${e.message}.`);
    // Rien à ouvrir dans ce .zip : c'est peut-être une application Android, un jeu LÖVE… On dit laquelle.
    if (e instanceof WebAppError && e.why === 'homeless' && kind === 'scratch' && players) throw new WebAppError('Ce fichier ressemble à un projet Scratch, mais sa fiche (project.json) ne se lit pas : il est abîmé, ou fait par un autre outil.', e.why);
    if (e instanceof WebAppError && e.why === 'homeless') throw new WebAppError(refusalOf(kind) ?? e.message, e.why);
    throw e;
  }
}

type Part = Pick<ArchiveFile, 'path' | 'read'>;

/** Un `.zip` dans un `.zip` (« version web.zip » à côté de la version Windows, ou ce que GitHub donne à télécharger). */
const INNER = /\.(?:zip|nw)$/i;
/** Et un jeu LÖVE ou Scratch. LÖVE est souvent collé à la fin d'un programme : presque tous ceux qu'on télécharge « pour Windows ». */
const INNER_PLAYED = /\.(?:zip|nw|love|sb[23]?|exe)$/i;
const MAX_INNER = 5;

async function readArchive(zip: Blob, fileName: string, players: boolean, inside = false): Promise<WebApp> {
  const list = (await openArchive(zip, WEB_APP_LIMITS)).filter((f) => !CLUTTER.test(f.path));
  const played = players ? ((await loveApp(list, fileName, zip)) ?? (await scratchApp(list, fileName, zip)) ?? (await flashSite(list))) : undefined;
  if (played) return played;
  try {
    return await assemble(list, fileName);
  } catch (e) {
    if (!(e instanceof WebAppError) || e.why !== 'homeless') throw e;
    const swf = players ? mainSwf(list) : undefined;
    if (swf) return flashFolder(list, swf, fileName);
    // La page n'était qu'une notice.
    const love = players ? await loveApp(list, fileName, zip, () => false) : undefined;
    if (love) return love;
    if (inside) throw e;
    const web = (path: string) => Number(/web|html/i.test(path)) * 2 + Number(!/\.exe$/i.test(path));
    const inner = list.filter((f) => (players ? INNER_PLAYED : INNER).test(f.path)).sort((a, b) => web(b.path) - web(a.path));
    for (const f of inner.slice(0, MAX_INNER)) {
      const content = new Blob([(await f.read()) as BlobPart]);
      const app = await readInner(content, nameOf(f.path), fileName, players).catch(() => undefined);
      if (app) return app;
    }
    throw e;
  }
}

/** Un fichier trouvé dans un `.zip`. Un jeu LÖVE ou Scratch y a son propre nom ; un `.zip`, souvent celui de sa plateforme. */
async function readInner(content: Blob, name: string, outer: string, players: boolean): Promise<WebApp | undefined> {
  if (/\.exe$/i.test(name)) return gameInProgram(content, name);
  if (/\.sb$/i.test(name)) return (await whatIs(content)) === 'old-scratch' ? scratchGame(content, name, []) : undefined;
  return readArchive(content, /\.(?:zip|nw)$/i.test(name) ? outer : name, players, true);
}

// ---------------------------------------------------------------------- Les jeux Flash et LÖVE (B2), et Scratch (B3)

/** Le nom d'un jeu seul dans son fichier. Toujours le même : sa partie est rangée sous ce nom. */
const LONE: Record<PlayerKind, string> = { flash: 'jeu.swf', love: 'jeu.love', scratch: 'jeu.sb3' };

/** Ce que tous ces jeux ont en commun, une fois leurs fichiers choisis. */
async function playedApp(kind: PlayerKind, file: string, contents: Map<string, Uint8Array>, name: string, notes: Compatibility['notes'], icon?: string): Promise<WebApp> {
  const files = [...contents].map(([path, bytes]) => ({ path, type: typeOf(path), blob: new Blob([bytes as BlobPart], { type: typeOf(path) }) }));
  const technology = { flash: 'Flash', love: 'LÖVE', scratch: 'Scratch' }[kind];
  return {
    format: 1,
    name: name || `Jeu ${technology}`,
    description: '',
    entry: PLAYER_PAGE,
    files,
    ...(icon ? { icon } : {}),
    bytes: files.reduce((n, f) => n + f.blob.size, 0),
    print: await printOf(files, contents),
    compatibility: { technologies: [technology], notes },
    player: { kind, file },
  };
}

async function flashGame(contents: Map<string, Uint8Array>, main: string, name: string): Promise<WebApp> {
  const facts = await readSwf(new Blob([contents.get(main) as BlobPart]));
  if (!facts) throw new ArchiveError('jeu Flash abîmé');
  if (facts.size > WEB_APP_LIMITS.maxUnpacked) throw new ArchiveError(`trop lourd une fois ouvert (${WEB_APP_LIMITS.maxUnpacked / MIB} Mo au plus)`);
  return playedApp('flash', main, contents, name, flashNotes(facts));
}

const flashApp = async (swf: Blob, fileName: string) => flashGame(new Map([[LONE.flash, new Uint8Array(await swf.arrayBuffer())]]), LONE.flash, titleOf(fileName));

/** Un jeu Flash en plusieurs fichiers : tout son dossier vient avec lui, sauf le lecteur pour ordinateur qui l'accompagne souvent. */
async function flashFolder(list: readonly Part[], swf: string, fileName: string, title = ''): Promise<WebApp> {
  const at = swf.slice(0, swf.length - nameOf(swf).length);
  const contents = new Map<string, Uint8Array>();
  for (const f of list) if (f.path.startsWith(at) && !/\.(?:exe|dll|html?)$/i.test(f.path)) contents.set(f.path.slice(at.length), await f.read());
  return flashGame(contents, nameOf(swf), title || titleOf(fileName));
}

/** Une page d'autrefois, dont le jeu est en Flash : c'est lui que l'on ouvre. */
async function flashSite(list: readonly ArchiveFile[]): Promise<WebApp | undefined> {
  if (!list.some((f) => extensionOf(f.path) === 'swf')) return undefined;
  const names = new Set(list.map((f) => f.path));
  for (const page of list.filter((f) => isPage(f.path)).slice(0, MAX_PAGES)) {
    const html = text(await page.read());
    const at = page.path.slice(0, page.path.length - nameOf(page.path).length);
    const swf = flashInPage(html, (path) => names.has(at + path));
    if (swf) return flashFolder(list, at + swf, '', pageTitle(html));
  }
  return undefined;
}

async function loveApp(list: readonly ArchiveFile[], fileName: string, zip: Blob, isHome = isPage): Promise<WebApp | undefined> {
  const folder = loveFolder(list.map((f) => f.path), isHome);
  if (folder === undefined) return undefined;
  const parts = list.filter((f) => f.path.startsWith(folder)).map((f) => ({ path: f.path.slice(folder.length), size: f.size, read: () => f.read() }));
  const programs = new Map<string, string>();
  for (const f of parts) if (extensionOf(f.path) === 'lua') programs.set(f.path, text(await f.read()));
  const facts = readLove(programs);
  if (!facts) return undefined;
  const contents = new Map<string, Uint8Array>();
  if (folder) {
    const files = [];
    for (const f of parts) files.push({ path: f.path, bytes: await f.read() });
    contents.set(LONE.love, await writeArchive(files));
  } else {
    // Lu en entier une fois : un jeu abîmé est refusé maintenant, pas au milieu d'une partie.
    for (const f of parts) if (!programs.has(f.path)) await f.read();
    contents.set(LONE.love, new Uint8Array(await zip.arrayBuffer()));
  }
  const image = parts.find((f) => f.path === facts.icon && /^image\/(?:png|jpeg)$/.test(typeOf(f.path)) && f.size <= MAX_ICON);
  if (image) contents.set(nameOf(image.path), await image.read());
  return playedApp('love', LONE.love, contents, facts.title || titleOf(fileName), facts.notes, image && nameOf(image.path));
}

async function scratchApp(list: readonly ArchiveFile[], fileName: string, zip: Blob): Promise<WebApp | undefined> {
  const sheet = scratchSheet(list.map((f) => f.path), isPage);
  if (!sheet) return undefined;
  const facts = readScratch(text(await list.find((f) => f.path === sheet)!.read()), new Set(list.map((f) => nameOf(f.path))));
  if (!facts) return undefined;
  // Lu en entier une fois : un projet abîmé est refusé maintenant, pas au milieu d'une partie.
  for (const f of list) if (f.path !== sheet) await f.read();
  const icon = list.find((f) => nameOf(f.path) === facts.icon && /^image\/(?:png|jpeg|svg\+xml)$/.test(typeOf(f.path)) && f.size <= MAX_ICON);
  return scratchGame(zip, fileName, facts.notes, icon);
}

async function scratchGame(project: Blob, fileName: string, notes: Compatibility['notes'], image?: ArchiveFile): Promise<WebApp> {
  const contents = new Map([[LONE.scratch, new Uint8Array(await project.arrayBuffer())]]);
  if (image) contents.set(nameOf(image.path), await image.read());
  return playedApp('scratch', LONE.scratch, contents, titleOf(fileName), notes, image && nameOf(image.path));
}

/** Le jeu Flash ou LÖVE caché dans un programme pour ordinateur ; `undefined` s'il n'y en a pas. */
async function gameInProgram(program: Blob, fileName: string): Promise<WebApp | undefined> {
  const swf = await flashInProgram(program);
  if (swf) return flashApp(swf, fileName);
  const zip = await zipInProgram(program);
  if (!zip || (await whatIs(zip)) !== 'love') return undefined;
  return loveApp(await openArchive(zip, WEB_APP_LIMITS), fileName, zip);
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
  const meta = tags(html, 'meta').find((tag) => /^description$/i.test(attribute(tag, 'name') ?? ''));
  const icon = [...manifest.icons.sort((a, b) => b.size - a.size).map((i) => i.src), ...links(html, /apple-touch-icon/i), ...links(html, /\bicon\b/i)]
    .map(localFile(has, folder))
    .find((path) => path && /^image\/(?:png|jpeg|webp|svg\+xml)$/.test(typeOf(path)) && contents.get(path)!.length <= MAX_ICON);

  return {
    format: 1,
    name: manifest.name || pageTitle(html) || titleOf(fileName) || 'Projet web',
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
