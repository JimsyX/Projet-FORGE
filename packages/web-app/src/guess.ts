import { isPage, isScript } from './address.ts';
import { openArchive, WEB_APP_LIMITS } from './archive.ts';
import { KEY_NAMES, MAX_BUTTONS, type Move, type PadKeys } from './keys.ts';
import { scratchSheet } from './scratch.ts';
import type { WebApp } from './web-app.ts';

/**
 * Deviner de quelles touches un jeu se sert (B4), en lisant ses fichiers. Rien n'est exécuté ici, et rien n'est sûr :
 * le joueur peut toujours en choisir d'autres.
 */
export interface KeysGuess {
  /**
   * `needed` : sans clavier, on n'y joue sans doute pas. `maybe` : il écoute le clavier, ou on ne sait pas.
   * `none` : il ne s'en sert pas.
   */
  use: 'needed' | 'maybe' | 'none';
  keys: PadKeys;
}

/** Ce que l'on propose quand le jeu ne dit rien : presque tous les jeux de clavier se contentent de cela. */
const USUAL: PadKeys = { move: 'arrows', buttons: ['Space', 'Enter'] };
/** Au-delà, ce ne sont plus les touches du jeu, mais la liste de toutes celles que connaît un outil qu'il emporte. */
const TOO_MANY = 14;

const ARROWS = ['Up', 'Left', 'Down', 'Right'];
const LETTERS: [Move, string][] = [['wasd', 'WASD'], ['zqsd', 'ZQSD']];

/** Range des touches trouvées : les directions dans la croix, les autres à côté. */
export function arrange(found: ReadonlySet<string>): PadKeys {
  const rest = new Set(found);
  const take = (names: Iterable<string>, least: number) => {
    const all = [...names];
    if (all.filter((name) => found.has(name)).length < least) return false;
    for (const name of all) rest.delete(name);
    return true;
  };
  // Un jeu qui accepte les flèches et ZQSD n'a pas besoin des deux. Une ou deux de ces lettres sont des touches comme les autres.
  let move: Move | null = take(ARROWS, 1) ? 'arrows' : null;
  for (const [name, letters] of LETTERS) if (take(letters, 3)) move ??= name;
  return { move, buttons: KEY_NAMES.filter((name) => rest.has(name)).slice(0, MAX_BUTTONS) };
}

/** Le nom d'une touche, dit à la façon de Scratch, de LÖVE, de Flash ou du navigateur. */
const NAMES: Record<string, string> = {
  ' ': 'Space', space: 'Space', spacebar: 'Space',
  enter: 'Enter', return: 'Enter', kpenter: 'Enter',
  shift: 'Shift', lshift: 'Shift', rshift: 'Shift', shiftleft: 'Shift', shiftright: 'Shift',
  control: 'Control', lctrl: 'Control', rctrl: 'Control', ctrl: 'Control', controlleft: 'Control', controlright: 'Control',
  escape: 'Escape', esc: 'Escape', tab: 'Tab',
  up: 'Up', left: 'Left', down: 'Down', right: 'Right',
  arrowup: 'Up', arrowleft: 'Left', arrowdown: 'Down', arrowright: 'Right',
  'up arrow': 'Up', 'left arrow': 'Left', 'down arrow': 'Down', 'right arrow': 'Right',
};
const CODES: Record<string, string> = { 9: 'Tab', 13: 'Enter', 16: 'Shift', 17: 'Control', 27: 'Escape', 32: 'Space', 37: 'Left', 38: 'Up', 39: 'Right', 40: 'Down' };

function nameOf(said: string): string | undefined {
  const name = said.toLowerCase();
  if (Object.hasOwn(NAMES, name)) return NAMES[name];
  return /^(?:key[a-z]|digit\d|[a-z\d])$/.test(name) ? name.slice(-1).toUpperCase() : undefined;
}
const codeOf = (code: string): string | undefined => CODES[code] ?? (/^(?:4[89]|5[0-7]|6[5-9]|[78]\d|90)$/.test(code) ? String.fromCharCode(Number(code)) : undefined);

/** Toutes les touches que ces écritures désignent dans un texte. */
function search(text: string, signs: readonly RegExp[], read = nameOf): Set<string> {
  const found = new Set<string>();
  for (const sign of signs)
    for (const match of text.matchAll(sign)) {
      const name = read(match.slice(1).find((part) => part !== undefined) ?? '');
      if (name) found.add(name);
    }
  return found;
}

const some = (use: 'needed' | 'maybe', found: ReadonlySet<string>): KeysGuess => (found.size && found.size <= TOO_MANY ? { use, keys: arrange(found) } : { use: 'maybe', keys: USUAL });

// ---- Scratch : ses blocs disent exactement lesquelles

const SCRATCH = [/"KEY_OPTION":\s*\[\s*"([^"]+)"/g, /\[\s*"(?:whenKeyPressed|keyPressed:)"\s*,\s*"([^"]+)"/g];

function inScratch(sheet: string): KeysGuess {
  const found = search(sheet, SCRATCH);
  // « n'importe laquelle » : une suffit.
  if (!found.size && SCRATCH.some((sign) => [...sheet.matchAll(sign)].some(([, name]) => name === 'any'))) found.add('Space');
  return found.size ? some('needed', found) : { use: 'none', keys: USUAL };
}

// ---- LÖVE : ses programmes Lua sont en clair

const LUA_KEYS = [/==\s*["']([\w ]+)["']/g, /["']([\w ]+)["']\s*==/g, /["'](?:key|sc):(\w+)["']/g];

function inLove(programs: readonly string[]): KeysGuess {
  const code = programs.map((text) => text.replace(/--\[(=*)\[[\s\S]*?\]\1\]|--[^\n]*/g, '')).join('\n');
  const found = search(code, LUA_KEYS);
  for (const [, names] of code.matchAll(/\bis(?:Scancode)?Down\s*\(([^)]*)\)/g)) for (const name of search(names!, [/["']([\w ]+)["']/g])) found.add(name);
  return /\blove\.keyboard\b|\bkeypressed\b|\bkeyreleased\b|["'](?:key|sc):/.test(code) ? some('needed', found) : { use: 'none', keys: USUAL };
}

// ---- Flash : déjà traduit, mais les noms y restent (« Key.LEFT »). Pas les lettres, qui y sont des nombres.

/** Un jeu plus lourd a surtout des images et des sons : on en lit le début. */
const MAX_FLASH = 24 * 1024 * 1024;

async function inFlash(swf: Blob): Promise<KeysGuess> {
  const packed = (await swf.slice(0, 1).text()) === 'C';
  const body = packed ? swf.slice(8).stream().pipeThrough(new DecompressionStream('deflate')) : swf.slice(8).stream();
  const text = new TextDecoder('latin1');
  const found = new Set<string>();
  let listens = false;
  let read = 0;
  let end = '';
  const reader = body.getReader();
  try {
    while (read < MAX_FLASH) {
      const { done, value } = await reader.read();
      if (done) break;
      read += value.length;
      const part = end + text.decode(value, { stream: true });
      listens ||= /\b(?:isDown|getCode|getAscii|KeyboardEvent|keyCode)\b/.test(part);
      for (const name of search(part, [/\b(LEFT|RIGHT|UP|DOWN|SPACE|ENTER|SHIFT|CONTROL|ESCAPE|TAB)\b/g])) found.add(name);
      // Un mot peut être à cheval sur deux morceaux.
      end = part.slice(-16);
    }
  } catch {
    // Abîmé, ou compressé autrement : on garde ce qu'on a lu.
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  return some(listens ? 'needed' : 'maybe', listens ? found : new Set());
}

// ---- Une page web

const LISTENS = /\b(?:on)?key(?:down|up|press)\b/i;
/** Une page qui sait déjà jouer au doigt ou à la souris. */
const POINTS = /\b(?:touchstart|touchend|pointerdown|pointerup|mousedown|mouseup|mousemove|onclick|ontouchstart|onpointerdown|onmousedown)\b|["'`]click["'`]/i;
const WEB_KEYS = [
  /["'`](Arrow(?:Up|Down|Left|Right)|Space|Spacebar|Enter|Escape|Shift(?:Left|Right)?|Control(?:Left|Right)?|Key[A-Z]|Digit\d)["'`]/g,
  /\b(Arrow(?:Up|Down|Left|Right)|Key[A-Z])\b/g,
  // « e.key === 'z' », « 'z' === e.key », « keys['z'] »
  /\bkey\b[^=\n;"'`]{0,24}={2,3}\s*["'`]([a-zA-Z\d ])["'`]/g,
  /["'`]([a-zA-Z\d ])["'`]\s*={2,3}\s*[\w.]+\.key\b/g,
  /\bkeys?\w*\[\s*["'`]([a-zA-Z\d ])["'`]\s*\]/gi,
];
/** « e.keyCode == 37 », « 37 === e.which » */
const WEB_CODES = [/\b(?:keyCode|which)\s*={2,3}\s*(\d{1,2})\b/g, /\b(\d{1,2})\s*={2,3}\s*[\w.]+\.(?:keyCode|which)\b/g];

function inPage(texts: readonly string[]): KeysGuess {
  const listens = texts.filter((text) => LISTENS.test(text));
  if (!listens.length) return { use: 'none', keys: USUAL };
  const found = new Set(listens.flatMap((text) => [...search(text, WEB_KEYS), ...search(text, WEB_CODES, codeOf)]));
  return some(texts.some((text) => POINTS.test(text)) ? 'maybe' : 'needed', found);
}

/** Les touches de ce projet. Un fichier illisible n'empêche rien : on propose alors les plus courantes. */
export async function guessKeys(app: WebApp): Promise<KeysGuess> {
  const { player } = app;
  try {
    if (!player) return inPage(await Promise.all(app.files.filter((f) => isScript(f.path) || isPage(f.path)).map((f) => f.blob.text())));
    const game = app.files.find((f) => f.path === player.file)!.blob;
    if (player.kind === 'flash') return await inFlash(game);
    const files = await openArchive(game, WEB_APP_LIMITS);
    const read = async (path: string) => new TextDecoder().decode(await files.find((f) => f.path === path)!.read());
    if (player.kind === 'love') return inLove(await Promise.all(files.filter((f) => /\.lua$/i.test(f.path)).map((f) => read(f.path))));
    const sheet = scratchSheet(files.map((f) => f.path), isPage);
    return sheet ? inScratch(await read(sheet)) : { use: 'maybe', keys: USUAL };
  } catch {
    return { use: 'maybe', keys: USUAL };
  }
}
