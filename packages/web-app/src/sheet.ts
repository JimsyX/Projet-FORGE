import { writeArchive } from './archive.ts';
import type { WebApp, WebFile } from './web-app.ts';
import { refreshed } from './web-app.ts';

/**
 * Les fiches qu'un jeu web fait ailleurs peut mettre à sa racine pour que Forge s'occupe de lui (voir README.md) :
 * `personnages.json` (characters.ts), et ici `jeu.json` (d'où viennent ses mises à jour, et où il est installé) et
 * `rendu.json` (sa lumière et ses textures).
 */
export const GAME_SHEET = 'jeu.json';
export const LOOK_SHEET = 'rendu.json';

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

async function read(app: Pick<WebApp, 'files'>, path: string, format: string): Promise<Json | undefined> {
  try {
    const sheet: unknown = JSON.parse((await app.files.find((f) => f.path === path)?.blob.text()) ?? 'null');
    return isObject(sheet) && sheet.format === format ? sheet : undefined;
  } catch {
    return undefined;
  }
}

/** Où sont les versions construites d'un jeu : une publication GitHub, et le nom du `.zip`. */
export interface UpdateSource {
  github: string;
  tag: string;
  file: string;
}

export interface GameSheet {
  id: string;
  /** Le numéro de cette construction. */
  build: number;
  update?: UpdateSource;
  /** Son application Android, si elle sait recevoir une mise à jour de Forge. */
  android?: string;
}

const NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/;
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/;
const APP = /^[A-Za-z]\w*(?:\.[A-Za-z]\w*)+$/;
const fits = (value: unknown, rule: RegExp): value is string => typeof value === 'string' && rule.test(value);

export async function gameSheet(app: Pick<WebApp, 'files'>): Promise<GameSheet | undefined> {
  const raw = await read(app, GAME_SHEET, 'forge-jeu');
  if (!raw || !fits(raw.id, NAME)) return undefined;
  const sheet: GameSheet = { id: raw.id, build: Number.isSafeInteger(raw.build) ? (raw.build as number) : 0 };
  const from = isObject(raw.update) ? raw.update : {};
  if (fits(from.github, REPO) && fits(from.tag, NAME) && fits(from.file, NAME)) sheet.update = { github: from.github, tag: from.tag, file: from.file };
  if (fits(raw.android, APP)) sheet.android = raw.android;
  return sheet;
}

/** Les réglages de lumière et de textures que Forge connaît, de 0 à 100 ; à 50, le jeu tel qu'il a été fait. */
export const LOOK_SETTINGS = ['exposure', 'sun', 'sky', 'lamps', 'fog', 'style', 'relief', 'wet', 'grain'] as const;
export type LookSetting = (typeof LOOK_SETTINGS)[number];
export type Look = Partial<Record<LookSetting, number>>;

/** Ceux que ce jeu laisse régler ; `undefined` : aucun. */
export async function gameLook(app: Pick<WebApp, 'files'>): Promise<Look | undefined> {
  const settings = (await read(app, LOOK_SHEET, 'forge-rendu'))?.settings;
  if (!isObject(settings)) return undefined;
  const look: Look = {};
  for (const key of LOOK_SETTINGS) {
    const value = settings[key];
    if (typeof value === 'number' && value >= 0 && value <= 100) look[key] = Math.round(value);
  }
  return Object.keys(look).length ? look : undefined;
}

/** Le même jeu, avec ces réglages ; ceux qu'il n'a pas sont ignorés. */
export async function withLook(app: WebApp, look: Look): Promise<WebApp> {
  const [sheet, now] = [await read(app, LOOK_SHEET, 'forge-rendu'), await gameLook(app)];
  if (!sheet || !now) throw new Error('Ce jeu ne laisse pas régler sa lumière.');
  const settings = { ...(sheet.settings as Json) };
  for (const key of Object.keys(now) as LookSetting[]) settings[key] = look[key] ?? now[key];
  const blob = new Blob([`${JSON.stringify({ ...sheet, settings, chosen: true }, null, 2)}\n`], { type: 'application/json' });
  return refreshed(app, app.files.map((f): WebFile => (f.path === LOOK_SHEET ? { ...f, blob } : f)));
}

/** Une nouvelle version du jeu garde la lumière choisie dans Forge ; sinon, elle apporte la sienne. */
export async function keepLook(before: WebApp | undefined, next: WebApp): Promise<WebApp> {
  if (!before || !(await read(before, LOOK_SHEET, 'forge-rendu'))?.chosen || !(await gameLook(next))) return next;
  return withLook(next, (await gameLook(before)) ?? {});
}

/** Le jeu dans un `.zip`, sa page à la racine : ce que son application installée attend. */
export async function zipWebApp(app: WebApp): Promise<Uint8Array> {
  if (app.entry !== 'index.html' || app.player) throw new Error('Ce jeu ne peut pas être envoyé : sa page n’est pas « index.html ».');
  return writeArchive(await Promise.all(app.files.map(async (f) => ({ path: f.path, bytes: new Uint8Array(await f.blob.arrayBuffer()) }))));
}
