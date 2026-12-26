import type { CompatibilityNote } from './compatibility.ts';

/**
 * Lire ce qu'un jeu LÖVE (`.love` : un `.zip` de programmes Lua) dit de lui-même, avant de le donner à son
 * lecteur (love.js, voir players.ts). Rien n'est exécuté ici.
 */

/** Le dossier du jeu parmi ces fichiers (« » : la racine) ; `undefined` : ce n'est pas un jeu LÖVE. */
export function loveFolder(paths: readonly string[], isPage: (path: string) => boolean): string | undefined {
  const depth = (path: string) => path.split('/').length;
  const [main] = paths.filter((path) => /(?:^|\/)main\.lua$/.test(path)).sort((a, b) => depth(a) - depth(b));
  // « main.lua » est aussi un nom ordinaire, à côté d'une page ; une page plus loin est une notice.
  if (!main || paths.some((path) => isPage(path) && depth(path) <= depth(main))) return undefined;
  return main.slice(0, -'main.lua'.length);
}

export interface LoveFacts {
  title: string;
  /** Son image, telle que le jeu la désigne. */
  icon?: string;
  notes: CompatibilityNote[];
}

/** Lua déjà traduit pour LuaJIT, que la version web de LÖVE n'a pas. */
const COMPILED = '\x1bLJ';

const quoted = (code: string, before: string) => new RegExp(`${before}\\s*(?:"([^"\\n]*)"|'([^'\\n]*)'|\\[\\[([^\\]]*)\\]\\])`).exec(code)?.slice(1).find((v) => v !== undefined) ?? '';

/** `programs` : tous les `.lua`, par leur nom. `undefined` : aucun ne parle de LÖVE (d'autres outils ont aussi un « main.lua »). */
export function readLove(programs: ReadonlyMap<string, string>): LoveFacts | undefined {
  // Les lignes en commentaire ne comptent pas.
  const code = new Map([...programs].map(([path, text]) => [path, text.replace(/--\[(=*)\[[\s\S]*?\]\1\]|--[^\n]*/g, '')]));
  const compiled = [...programs.values()].some((text) => text.startsWith(COMPILED));
  const some = (sign: RegExp) => [...code.values()].some((text) => sign.test(text));
  if (!compiled && !some(/\blove\s*\./)) return undefined;

  const conf = code.get('conf.lua') ?? '';
  const main = code.get('main.lua') ?? '';
  const title = quoted(conf, '\\bwindow\\.title\\s*=') || quoted(conf, '\\btitle\\s*=') || quoted(main, '\\bsetTitle\\s*\\(');
  const icon = quoted(conf, '\\bicon\\s*=') || quoted(main, '\\bsetIcon\\s*\\(\\s*love\\.image\\.newImageData\\s*\\(');
  const version = /\bversion\s*=\s*["'](\d+)\.(\d+)/.exec(conf);

  const notes: CompatibilityNote[] = [];
  const add = (level: CompatibilityNote['level'], text: string) => notes.push({ level, text });
  if (compiled) add('missing', 'Ce jeu est livré déjà traduit pour l’ordinateur (LuaJIT), et son lecteur ici ne sait pas le lire. Demande à son auteur la version « .love » avec ses programmes d’origine.');
  if (version && Number(version[1]) < 11) add('limited', `Ce jeu a été fait pour une version plus ancienne de LÖVE (${version[1]}.${version[2]}) : ses couleurs sont adaptées, mais il peut s’arrêter s’il se sert de choses disparues depuis.`);
  if (version && Number(version[1]) > 11) add('limited', `Ce jeu a été fait pour une version plus récente de LÖVE (${version[1]}.${version[2]}) que celle de son lecteur (11.4) : il peut s’arrêter.`);
  if (some(/\brequire\s*\(?\s*["']ffi["']/)) add('limited', 'Ce jeu se sert d’une technique réservée à l’ordinateur (FFI) : il peut s’arrêter dès le début.');
  if (some(/::\s*[A-Za-z_]\w*\s*::/)) add('limited', 'Ce jeu utilise une écriture que son lecteur ici ne connaît pas (« goto ») : il s’arrêtera sans doute dès le début.');
  if (some(/\brequire\s*\(?\s*["'](?:enet|https?|socket(?:\.\w+)?|sock|grease[\w.]*)["']/)) add('limited', 'Jouer à plusieurs en ligne ne marchera pas : cela demande un serveur. Jouer seul reste possible si le jeu le propose.');
  return { title: title.replace(/\s+/g, ' ').trim().slice(0, 80), ...(icon ? { icon } : {}), notes };
}
