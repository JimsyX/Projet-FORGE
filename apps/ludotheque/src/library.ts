import { compareVersions, containsSecret, createKernel, parseVersion, defaultStorage, namespaced, VersionedStore, type Best, type Saved, type SaveShelf, type StorageAdapter } from '@eco/core';
import { deviceStore, GAME_LIMITS, GameFileError, hasPlay, readGame, type DeviceStore, type Game, type GameRecord, type RunProgress } from '@eco/engine';
import { guessKeys, readWebApp, WebAppError, WebAppShelf, type KeepPlace, type KeysGuess, type PadKeys, type Kept, type Saved as WebSaved, type WebApp } from '@eco/web-app';
import { gameSaves, type GameSave } from './saves.ts';

/**
 * La ludothèque, dans l'application BoréalFX et dans l'onglet de Forge ({@link GameLibrary} : le même code ;
 * chacune a ses propres rangements, et aucune ne lit ceux de l'autre).
 *
 * Celle de BoréalFX : les jeux ajoutés depuis Forge, rangés dans l'espace de la marque BOREAL
 * (`eco:boreal:…`). Ni Forge ni Hope n'y ont accès, et Boreal ne lit pas leurs données : un jeu entre
 * dans Boreal uniquement quand l'utilisateur lui donne le fichier exporté par Forge.
 *
 * Deux fichiers sont acceptés : l'archive du projet (`.forge.json`, sa fiche seulement) et, depuis
 * 14g, le jeu lui-même (`.forgejeu`), que le lecteur universel lance. Les octets des jeux et leurs
 * images de couverture vont dans la base d'appareil de Boreal (`eco-boreal-games`), à part de Forge ;
 * les parties et les records (14n-2), dans la leur (voir `saves.ts`).
 *
 * Depuis 15-1, un jeu web fait ailleurs (un `.zip` construit, par exemple avec Google AI Studio) entre
 * aussi. Il a ses propres bases, et ne s'ouvre que dans la boîte fermée de `@eco/web-app`.
 */
export const GAMES_DB = 'eco-boreal-games';
export const WEB_GAMES_DB = 'eco-boreal-web';
export const WEB_SAVES_DB = 'eco-boreal-web-saves';

export const webGames = () => new WebAppShelf(deviceStore<WebApp>(WEB_GAMES_DB), deviceStore<Kept>(WEB_SAVES_DB));

/** Ce qui rend un jeu jouable : son fichier `.forgejeu`, gardé sur l'appareil. */
export interface PlayableInfo {
  /** La version du jeu gardé (une archive plus récente peut avoir mis la fiche à jour depuis). */
  version: string;
  bytes: number;
  objects: number;
  models: number;
  cover: boolean;
  /** Combien de niveaux (14n-1) ; absent : un seul. */
  levels?: number;
  /** Ce que compte son record (14n-2) ; absent : il n'en a pas. */
  record?: GameRecord;
  /** Un jeu web (15-1) : l'empreinte de ses fichiers. Absent : un jeu de Forge. */
  web?: string;
}

/** Ce que Boreal a gardé d'un jeu, pour sa carte (14n-2). */
export interface GameTrace {
  /** Les records du jeu, tel qu'il est aujourd'hui : un, ou un par niveau. */
  records: Best[];
  /** Il y a une partie ou un record à effacer. */
  any: boolean;
}

export interface LibraryGame {
  id: string;
  name: string;
  version: string;
  /** Type de projet Forge (`game` ou `engine`). */
  type: 'game' | 'engine';
  /** Résumé tiré du README du projet. */
  summary: string;
  technologies: string[];
  addedAt: string;
  updatedAt: string;
  /** Versions remplacées, de la plus récente à la plus ancienne (10 au plus). */
  previousVersions: string[];
  favorite: boolean;
  /** Le jeu peut être lancé (un `.forgejeu` a été ajouté). */
  play?: PlayableInfo;
  /** Les touches à l'écran d'un jeu web (B4). Absent d'un jeu ajouté avant : elles se devinent à la prochaine partie. */
  pad?: GamePad;
}

/** Les touches devinées dans les fichiers d'un jeu, et ce que le joueur a changé. */
export type GamePad = KeysGuess & PadChoice;
export interface PadChoice {
  chosen?: PadKeys;
  shown?: boolean;
}

export class ImportRefusedError extends Error {
  override name = 'ImportRefusedError';
}

const PLAYABLE_TYPES = ['game', 'engine'] as const;
const MAX_ARCHIVE_BYTES = 20 * 1024 * 1024;
const MAX_GAMES = 500;

interface LibraryState {
  games: LibraryGame[];
}

const isVersion = (v: string): boolean => v.length <= 64 && parseVersion(v) !== null;

function slug(name: string): string {
  return name.normalize('NFD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 60) || 'jeu';
}

/** Premières lignes utiles du README (sans titres), 280 caractères au plus. */
function summarize(readme: string): string {
  const text = readme
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('>') && !l.startsWith('|') && !l.startsWith('```'))
    .join(' ')
    .replace(/[*_`]/g, '');
  return text.length > 280 ? `${text.slice(0, 277)}…` : text;
}

/** Lit une archive `.forge.json` exportée par Forge ; refuse tout ce qui n'est pas un jeu. */
export function readForgeArchive(text: string): Omit<LibraryGame, 'id' | 'addedAt' | 'updatedAt' | 'previousVersions' | 'favorite'> {
  if (text.length > MAX_ARCHIVE_BYTES) throw new ImportRefusedError('Archive trop volumineuse (20 Mo au plus).');
  let archive: unknown;
  try {
    archive = JSON.parse(text);
  } catch {
    throw new ImportRefusedError('Ce fichier n’est pas une archive de Forge (JSON illisible).');
  }
  const files = (archive as { $forgeBundle?: unknown; files?: unknown })?.files;
  if ((archive as { $forgeBundle?: unknown })?.$forgeBundle !== 1 || !Array.isArray(files)) {
    throw new ImportRefusedError('Ce fichier n’est pas une archive de Forge (« Télécharger l’archive » dans Forge).');
  }
  const file = (path: string) => {
    const f = files.find((x: unknown) => (x as { path?: unknown })?.path === path) as { content?: unknown } | undefined;
    return typeof f?.content === 'string' ? f.content : undefined;
  };
  const rawManifest = file('forge.json');
  if (!rawManifest) throw new ImportRefusedError('L’archive ne contient pas de forge.json.');
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(rawManifest) as Record<string, unknown>;
  } catch {
    throw new ImportRefusedError('Le forge.json de l’archive est illisible.');
  }
  if (manifest.$forge !== 1) throw new ImportRefusedError('Version de forge.json inconnue.');
  const { name, version, type, technologies } = manifest;
  if (typeof name !== 'string' || !name.trim() || name.length > 120) throw new ImportRefusedError('Le projet n’a pas de nom valide.');
  if (typeof version !== 'string' || !isVersion(version)) throw new ImportRefusedError('Le projet n’a pas de version valide.');
  if (!PLAYABLE_TYPES.includes(type as (typeof PLAYABLE_TYPES)[number])) {
    throw new ImportRefusedError(`« ${name} » n’est pas un jeu (type « ${String(type)} ») : la ludothèque n’accueille que les jeux créés avec Forge.`);
  }
  const summary = summarize(file('README.md') ?? '');
  // Rien de ce qui ressemble à un secret n'entre dans la ludothèque.
  const safeSummary = containsSecret(summary) ? '' : summary;
  return {
    name: name.trim(),
    version,
    type: type as LibraryGame['type'],
    summary: safeSummary,
    technologies: Array.isArray(technologies) ? technologies.filter((t): t is string => typeof t === 'string').slice(0, 30) : [],
  };
}

/** Une ligne pour la carte d'un jeu lancé depuis son fichier. */
function describeGame(game: Game, objects: number, models: number): string {
  const how = game.scenes.some((s) => hasPlay(s.play)) ? 'À jouer.' : 'À visiter : tourne autour, approche-toi.';
  if (game.scenes.length > 1) return `Un jeu en ${game.scenes.length} niveaux, fait avec ${game.madeWith ?? 'Forge'}. ${how}`;
  const parts = [`${objects} objet${objects > 1 ? 's' : ''}`];
  if (models) parts.push(`${models} modèle${models > 1 ? 's' : ''} 3D`);
  return `Une scène de ${parts.join(', ')}, faite avec ${game.madeWith ?? 'Forge'}. ${how}`;
}

/** Lit un jeu `.forgejeu` (vérifié de bout en bout) ; tout refus devient un message clair. */
export function readGameFile(bytes: Uint8Array): { game: Game; play: PlayableInfo } {
  if (bytes.length > GAME_LIMITS.maxBytes) throw new ImportRefusedError(`Ce jeu est trop lourd (${Math.round(GAME_LIMITS.maxBytes / 1024 / 1024)} Mo au plus).`);
  let game: Game;
  try {
    game = readGame(bytes);
  } catch (e) {
    throw new ImportRefusedError(e instanceof GameFileError ? e.message : 'Ce fichier n’est pas un jeu de Forge.');
  }
  if (!isVersion(game.version)) throw new ImportRefusedError('Le jeu n’a pas de version valide.');
  const objects = game.scenes.reduce((n, s) => n + s.objects.length, 0);
  return { game, play: { version: game.version, bytes: bytes.length, objects, ...(game.scenes.length > 1 ? { levels: game.scenes.length } : {}), ...(game.record ? { record: game.record } : {}), models: game.assets.filter((a) => a.kind === 'model').length, cover: Boolean(game.cover) } };
}

/** Un jeu de Forge et un jeu web ne se remplacent pas l'un l'autre : leurs parties n'ont rien de commun. */
const sameName = (name: string) => `La ludothèque a déjà un autre jeu qui s’appelle « ${name} ». Retire-le d’abord, ou change le nom de celui-ci.`;

const gameKey = (id: string) => `game:${id}`;
const coverKey = (id: string) => `cover:${id}`;

export class GameLibrary {
  private readonly state: VersionedStore<LibraryState>;
  /** Les fichiers et la partie d'un jeu retiré, le temps de pouvoir « Annuler ». */
  private readonly trash = new Map<string, { game?: Uint8Array; web?: WebApp; kept?: WebSaved; cover?: Uint8Array; saved: Saved<RunProgress> }>();

  constructor(
    /** L'espace de l'application qui la contient : les fiches des jeux. */
    space: StorageAdapter,
    private readonly now: () => Date,
    private readonly files: DeviceStore<Uint8Array>,
    private readonly saves: SaveShelf<RunProgress>,
    private readonly web: WebAppShelf,
  ) {
    this.state = new VersionedStore<LibraryState>(namespaced(space, 'library'), 'games', { version: 1, defaults: () => ({ games: [] }) });
  }

  async list(): Promise<LibraryGame[]> {
    const { games } = await this.state.load();
    return [...games].sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.updatedAt.localeCompare(a.updatedAt));
  }

  /**
   * Ajoute un jeu depuis une archive de Forge. Un jeu déjà présent (même nom) passe à la nouvelle
   * version, l'ancienne est notée ; une version plus ancienne que celle de la ludothèque est refusée.
   */
  async importArchive(text: string): Promise<{ game: LibraryGame; status: 'added' | 'updated' | 'same' }> {
    const info = readForgeArchive(text);
    const at = this.now().toISOString();
    const id = `game_${slug(info.name)}`;
    let result!: { game: LibraryGame; status: 'added' | 'updated' | 'same' };
    await this.state.update((s) => {
      const existing = s.games.find((g) => g.id === id);
      if (!existing) {
        if (s.games.length >= MAX_GAMES) throw new ImportRefusedError('La ludothèque est pleine (500 jeux).');
        const game: LibraryGame = { id, ...info, addedAt: at, updatedAt: at, previousVersions: [], favorite: false };
        result = { game, status: 'added' };
        return { games: [...s.games, game] };
      }
      const order = compareVersions(info.version, existing.version);
      if (order < 0) throw new ImportRefusedError(`La ludothèque a déjà « ${existing.name} » ${existing.version}, plus récent que ${info.version}.`);
      if (order === 0) {
        result = { game: existing, status: 'same' };
        return s;
      }
      const game: LibraryGame = { ...existing, ...info, updatedAt: at, previousVersions: [existing.version, ...existing.previousVersions].slice(0, 10) };
      result = { game, status: 'updated' };
      return { games: s.games.map((g) => (g.id === id ? game : g)) };
    });
    return result;
  }

  /**
   * Ajoute un jeu `.forgejeu` : il devient jouable. Même règle de versions que les archives ; le même
   * jeu, déjà là mais pas encore jouable, le devient. Ses octets sont gardés sur l'appareil.
   */
  async importGameFile(bytes: Uint8Array): Promise<{ game: LibraryGame; status: 'added' | 'updated' | 'same' | 'playable' }> {
    const { game: file, play } = readGameFile(bytes);
    const at = this.now().toISOString();
    const id = `game_${slug(file.name)}`;
    const existing = (await this.state.load()).games.find((g) => g.id === id);
    if (existing?.play?.web) throw new ImportRefusedError(sameName(existing.name));
    const order = existing ? compareVersions(file.version, existing.version) : 1;
    if (existing && order < 0) throw new ImportRefusedError(`La ludothèque a déjà « ${existing.name} » ${existing.version}, plus récent que ${file.version}.`);
    if (existing && order === 0 && existing.play?.version === file.version) return { game: existing, status: 'same' };
    if (!existing && (await this.state.load()).games.length >= MAX_GAMES) throw new ImportRefusedError('La ludothèque est pleine (500 jeux).');
    // Les fichiers d'abord : une fiche ne dit jamais « jouable » sans son jeu.
    try {
      await this.files.put(gameKey(id), bytes);
      if (file.cover) await this.files.put(coverKey(id), file.cover);
      else await this.files.delete(coverKey(id));
    } catch {
      throw new ImportRefusedError('Il n’y a plus de place sur cet appareil pour garder ce jeu.');
    }
    let result!: { game: LibraryGame; status: 'added' | 'updated' | 'playable' };
    await this.state.update((s) => {
      const current = s.games.find((g) => g.id === id);
      const summary = current?.summary || describeGame(file, play.objects, play.models);
      if (!current) {
        const game: LibraryGame = { id, name: file.name, version: file.version, type: 'game', summary, technologies: ['BoréalFX'], addedAt: at, updatedAt: at, previousVersions: [], favorite: false, play };
        result = { game, status: 'added' };
        return { games: [...s.games, game] };
      }
      const newer = compareVersions(file.version, current.version) > 0;
      const game: LibraryGame = {
        ...current,
        name: file.name,
        version: file.version,
        summary,
        play,
        updatedAt: at,
        previousVersions: newer ? [current.version, ...current.previousVersions].slice(0, 10) : current.previousVersions,
      };
      result = { game, status: newer ? 'updated' : 'playable' };
      return { games: s.games.map((g) => (g.id === id ? game : g)) };
    });
    return result;
  }

  /**
   * Ajoute un jeu web (15-1), depuis un `.zip` construit. Un projet web n'a pas de numéro de version :
   * les mêmes fichiers sont le même jeu, d'autres fichiers sous le même nom en sont une nouvelle version,
   * qui garde la progression.
   */
  async importWebGame(zip: Blob, fileName: string): Promise<{ game: LibraryGame; status: 'added' | 'updated' | 'same'; notes: string[] }> {
    let app: WebApp;
    try {
      app = await readWebApp(zip, fileName, { players: true });
    } catch (e) {
      throw e instanceof WebAppError ? new ImportRefusedError(e.message) : e;
    }
    const notes = app.compatibility.notes.map((n) => n.text);
    const at = this.now().toISOString();
    const id = `game_${slug(app.name)}`;
    const { games } = await this.state.load();
    const existing = games.find((g) => g.id === id);
    if (existing && !existing.play?.web) throw new ImportRefusedError(sameName(existing.name));
    if (existing?.play?.web === app.print) return { game: existing, status: 'same', notes };
    if (!existing && games.length >= MAX_GAMES) throw new ImportRefusedError('La ludothèque est pleine (500 jeux).');
    const icon = app.files.find((f) => f.path === app.icon)?.blob;
    const cover = icon && (await icon.arrayBuffer().then((b) => new Uint8Array(b)));
    try {
      await this.web.put(id, app);
      if (cover) await this.files.put(coverKey(id), cover);
      else await this.files.delete(coverKey(id));
    } catch {
      throw new ImportRefusedError('Il n’y a plus de place sur cet appareil pour garder ce jeu.');
    }
    const [major = 1, minor = 0] = existing?.version.split('.').map(Number) ?? [];
    const version = existing ? `${major}.${minor + 1}.0` : '1.0.0';
    const play: PlayableInfo = { version, bytes: app.bytes, objects: 0, models: 0, cover: Boolean(cover), web: app.print };
    // Une nouvelle version peut avoir d'autres touches ; celles du joueur restent.
    const { chosen, shown } = existing?.pad ?? {};
    const pad: GamePad = { ...(await guessKeys(app)), chosen, shown };
    const info = { name: app.name, version, summary: containsSecret(app.description) ? '' : app.description, technologies: app.compatibility.technologies, play, pad, updatedAt: at };
    const game: LibraryGame = existing
      ? { ...existing, ...info, previousVersions: [existing.version, ...existing.previousVersions].slice(0, 10) }
      : { id, type: 'game', addedAt: at, previousVersions: [], favorite: false, ...info };
    await this.state.update((s) => ({ games: s.games.some((g) => g.id === id) ? s.games.map((g) => (g.id === id ? game : g)) : [...s.games, game] }));
    return { game, status: existing ? 'updated' : 'added', notes };
  }

  /** Le jeu web à ouvrir, où il garde sa progression, et ses touches à l'écran. */
  async loadWebGame(id: string): Promise<{ app: WebApp; keep: KeepPlace; pad: GamePad }> {
    const app = await this.web.get(id);
    if (!app) throw new ImportRefusedError('Les fichiers de ce jeu ne sont plus sur cet appareil : ajoute-le de nouveau.');
    let pad = (await this.state.load()).games.find((g) => g.id === id)?.pad;
    if (!pad) await this.setPad(id, (pad = await guessKeys(app)));
    return { app, keep: this.web.keep(id), pad };
  }

  /** Le joueur montre, cache ou choisit les touches à l'écran de ce jeu : c'est gardé avec lui. */
  async setPad(id: string, pad: GamePad): Promise<void> {
    await this.change(id, { pad });
  }

  private async change(id: string, what: Partial<LibraryGame>): Promise<void> {
    await this.state.update((s) => ({ games: s.games.map((g) => (g.id === id ? { ...g, ...what } : g)) }));
  }

  /** Le jeu à lancer (relu et revérifié : le fichier gardé a pu être abîmé). */
  async loadGame(id: string): Promise<Game> {
    const bytes = await this.files.get(gameKey(id));
    if (!bytes) throw new ImportRefusedError('Le fichier de ce jeu n’est plus sur cet appareil : ajoute-le de nouveau.');
    return readGameFile(bytes).game;
  }

  /** L'image de couverture d'un jeu (PNG), s'il en a une. */
  async cover(id: string): Promise<Uint8Array | undefined> {
    try {
      return await this.files.get(coverKey(id));
    } catch {
      return undefined;
    }
  }

  /** La partie et les records de ce jeu (14n-2). */
  save(id: string): Promise<GameSave> {
    return this.saves.open(id);
  }

  /** Ce qui est gardé de ce jeu. Un record d'une version qui comptait autre chose ne se montre plus. */
  async trace(game: LibraryGame): Promise<GameTrace> {
    if (game.play?.web) return { records: [], any: await this.web.hasSaved(game.id) };
    const save = await this.save(game.id);
    const now = game.play?.record;
    return { records: now ? save.bests().filter((b) => b.name === now.counter && b.goal === now.best) : [], any: !save.empty };
  }

  /** Efface la partie et les records de ce jeu ; rend de quoi les remettre. */
  async erase(game: LibraryGame): Promise<() => Promise<void>> {
    if (game.play?.web) {
      const before = await this.web.saved(game.id);
      await this.web.erase(game.id);
      return () => this.web.restore(game.id, before);
    }
    const save = await this.save(game.id);
    const before = save.copy();
    await save.erase();
    return async () => void (await save.restore(before));
  }

  async setFavorite(id: string, favorite: boolean): Promise<void> {
    await this.change(id, { favorite });
  }

  async remove(id: string): Promise<LibraryGame | undefined> {
    let removed: LibraryGame | undefined;
    await this.state.update((s) => {
      removed = s.games.find((g) => g.id === id);
      return { games: s.games.filter((g) => g.id !== id) };
    });
    if (removed?.play) {
      // Gardés en mémoire le temps d'« Annuler », puis retirés de l'appareil.
      const save = await this.save(id);
      this.trash.set(id, { game: await this.files.get(gameKey(id)), web: await this.web.get(id), kept: await this.web.saved(id), cover: await this.cover(id), saved: save.copy() });
      if (!save.empty) await save.erase();
      await this.web.remove(id);
      await this.files.delete(gameKey(id));
      await this.files.delete(coverKey(id));
    }
    return removed;
  }

  /** Remet un jeu retiré (bouton « Annuler »). */
  async restore(game: LibraryGame): Promise<void> {
    const kept = this.trash.get(game.id);
    this.trash.delete(game.id);
    if (kept?.game) await this.files.put(gameKey(game.id), kept.game);
    if (kept?.web) await this.web.put(game.id, kept.web);
    if (kept?.kept) await this.web.restore(game.id, kept.kept);
    if (kept?.cover) await this.files.put(coverKey(game.id), kept.cover);
    if (kept && (kept.saved.progress || Object.keys(kept.saved.bests).length)) await (await this.save(game.id)).restore(kept.saved);
    // Sans son fichier (page rechargée entre-temps), le jeu revient, mais plus jouable.
    const back: LibraryGame = kept?.game || kept?.web ? game : { ...game, play: undefined };
    await this.state.update((s) => (s.games.some((g) => g.id === game.id) ? s : { games: [...s.games, back] }));
  }
}

/** La ludothèque de l'application BoréalFX, dans l'espace de la marque BOREAL. */
export class BorealLibrary extends GameLibrary {
  constructor(
    root: StorageAdapter = defaultStorage(),
    now: () => Date = () => new Date(),
    files: DeviceStore<Uint8Array> = deviceStore<Uint8Array>(GAMES_DB),
    saves: SaveShelf<RunProgress> = gameSaves(),
    web: WebAppShelf = webGames(),
  ) {
    super(createKernel({ app: 'boreal', storage: root }).storage, now, files, saves, web);
  }
}
