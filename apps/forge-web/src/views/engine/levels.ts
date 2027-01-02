/**
 * Les niveaux d'un projet de jeu, gardés sur l'appareil (14n-1).
 *
 * En clair : avant, un projet avait une seule scène, rangée dans localStorage (5 Mo pour tout Forge).
 * Un jeu de seize grands niveaux n'y tient pas. Chaque projet a donc un **carnet** (ses niveaux dans
 * l'ordre, ce qui ouvre le suivant, le niveau ouvert) et une scène par niveau, dans IndexedDB.
 *
 * IndexedDB met un instant à écrire. Pour qu'une page fermée juste après un geste ne perde rien, chaque
 * écriture est d'abord notée dans localStorage, tout de suite ; la note est retirée une fois l'écriture
 * confirmée, et reprise à la prochaine ouverture si elle ne l'a pas été. Sans IndexedDB, les notes
 * restent : elles servent d'armoire.
 *
 * La scène d'un projet d'avant 14n-1 devient son premier niveau ; l'ancienne copie n'est retirée
 * qu'après relecture de la nouvelle. La scène du Laboratoire reste où elle est (une seule, sans projet).
 */
import { canEnd, checkFlow, checkRecord, cleanName, DEFAULT_FLOW, deviceStore, GAME_LIMITS, hasPlay, loadLocalSceneData, MAX_CARRY, playSoundKeys, projectSceneKey, readScene, sceneModelKeys, writeSceneFile, type DeviceStore, type Game, type GameFlow, type GameRecord, type GameScene, type PlayGait, type PlaySetup, type SceneData } from '@eco/engine';

export const LEVELS_DB = 'forge-engine-scenes';
/** Les écritures pas encore confirmées, dans localStorage. */
export const LEVELS_NOTE = 'forge.engine.levels.v1:';
export const MAX_LEVELS = GAME_LIMITS.maxScenes;
export const MAX_LEVEL_NAME = 60;
/** Le premier niveau, et la seule scène d'un jeu simple. */
export const MAIN_SCENE = { id: 'main', name: 'Scène principale' } as const;

export interface LevelInfo {
  id: string;
  name: string;
}

/** Le carnet d'un projet. */
export interface LevelBook {
  /** Dans l'ordre du jeu ; au moins un. */
  levels: LevelInfo[];
  flow: GameFlow;
  /** Le compteur dont le jeu garde le meilleur résultat (14n-2). */
  record?: GameRecord;
  /** Le niveau ouvert dans l'éditeur. */
  open: string;
  /** Le jeu prêt à modifier dont il vient (14p), tant que ses idées sont montrées. */
  ready?: string;
}

export type LevelScene = Omit<SceneData, 'version'>;

const NEW_BOOK: LevelBook = { levels: [{ ...MAIN_SCENE }], flow: DEFAULT_FLOW, open: MAIN_SCENE.id };
const LEVEL_ID = /^[a-z0-9-]{1,40}$/;

const isLevel = (v: unknown): v is LevelInfo => {
  const l = v as Partial<LevelInfo> | null;
  return typeof l === 'object' && l !== null && typeof l.id === 'string' && LEVEL_ID.test(l.id) && cleanName(l.name, GAME_LIMITS.maxNameChars);
};

/** Relit un carnet ; `null` s'il est abîmé. */
export function readBook(text: string): LevelBook | null {
  try {
    const { levels, flow, record, open, ready } = JSON.parse(text) as Record<string, unknown>;
    if (!Array.isArray(levels) || levels.length === 0 || levels.length > MAX_LEVELS || !levels.every(isLevel)) return null;
    const clean = levels.map(({ id, name }) => ({ id, name }));
    if (new Set(clean.map((l) => l.id)).size !== clean.length) return null;
    return { levels: clean, flow: checkFlow(flow) ?? DEFAULT_FLOW, ...(checkRecord(record) ? { record: checkRecord(record)! } : {}), open: clean.some((l) => l.id === open) ? (open as string) : clean[0]!.id, ...(typeof ready === 'string' && LEVEL_ID.test(ready) ? { ready } : {}) };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------------------------------ */
/* Ranger les niveaux (sans écran ni stockage)                                                */
/* ------------------------------------------------------------------------------------------ */

/** Un numéro de niveau jamais utilisé dans ce carnet. */
export function newLevelId(levels: readonly LevelInfo[]): string {
  const used = levels.map((l) => Number(/^niveau-(\d+)$/.exec(l.id)?.[1] ?? 1));
  return `niveau-${Math.max(1, ...used) + 1}`;
}

/** Le premier nom libre : « Niveau 3 », ou « Le parc (copie) ». */
function freeName(levels: readonly LevelInfo[], make: (n: number) => string, from: number): string {
  for (let n = from; ; n++) {
    const name = make(n);
    if (!levels.some((l) => l.name === name)) return name;
  }
}

/** Au deuxième niveau, « Scène principale » devient « Niveau 1 » : le joueur va lire ces noms. */
const numbered = (levels: readonly LevelInfo[]): LevelInfo[] => (levels.length === 1 && levels[0]!.name === MAIN_SCENE.name ? [{ ...levels[0]!, name: 'Niveau 1' }] : [...levels]);

/** Ajoute un niveau après celui qui est ouvert, et l'ouvre ; `copy` : son nom vient du niveau ouvert. */
export function addLevel(book: LevelBook, copy = false): LevelBook {
  if (book.levels.length >= MAX_LEVELS) return book;
  const levels = numbered(book.levels);
  const at = levels.findIndex((l) => l.id === book.open);
  const id = newLevelId(levels);
  const from = [...levels[at]!.name].slice(0, MAX_LEVEL_NAME - 12).join('').trim();
  const name = copy ? freeName(levels, (n) => (n === 1 ? `${from} (copie)` : `${from} (copie ${n})`), 1) : freeName(levels, (n) => `Niveau ${n}`, levels.length + 1);
  levels.splice(at + 1, 0, { id, name });
  return { ...book, levels, open: id };
}

/** Change le nom d'un niveau ; le même carnet si ce nom est refusé. */
export function renameLevel(book: LevelBook, id: string, name: string): LevelBook {
  const next = name.trim();
  return cleanName(next, MAX_LEVEL_NAME) ? { ...book, levels: book.levels.map((l) => (l.id === id ? { id, name: next } : l)) } : book;
}

/** Avance ou recule un niveau d'une place. */
export function moveLevel(book: LevelBook, id: string, by: -1 | 1): LevelBook {
  const from = book.levels.findIndex((l) => l.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= book.levels.length) return book;
  const levels = [...book.levels];
  [levels[from], levels[to]] = [levels[to]!, levels[from]!];
  return { ...book, levels };
}

/** Retire un niveau (jamais le dernier qui reste) ; s'il était ouvert, son voisin s'ouvre. */
export function removeLevel(book: LevelBook, id: string): LevelBook {
  const at = book.levels.findIndex((l) => l.id === id);
  if (at < 0 || book.levels.length === 1) return book;
  const levels = book.levels.filter((l) => l.id !== id);
  return { ...book, levels, open: book.open === id ? levels[Math.min(at, levels.length - 1)]!.id : book.open };
}

/**
 * Reçoit les niveaux d'un jeu ouvert : à la suite de ceux du projet, ou à leur place si le projet est
 * encore vide. Renvoie le carnet et les scènes à garder ; `null` s'il y aurait trop de niveaux.
 */
export function joinLevels(book: LevelBook, game: Pick<Game, 'scenes' | 'flow' | 'record'>, empty: boolean): { book: LevelBook; scenes: { id: string; scene: LevelScene }[] } | null {
  if (!empty && book.levels.length + game.scenes.length > MAX_LEVELS) return null;
  const levels = empty ? [] : numbered(book.levels);
  const scenes: { id: string; scene: LevelScene }[] = [];
  for (const { id: own, name, ...scene } of game.scenes) {
    const id = empty ? own : newLevelId(levels);
    levels.push({ id, name });
    scenes.push({ id, scene });
  }
  const flow = game.flow ?? DEFAULT_FLOW;
  const carry = [...new Set([...book.flow.carry, ...flow.carry])].slice(0, MAX_CARRY);
  // Un projet vide prend le record du jeu ouvert ; un projet déjà commencé garde le sien.
  const record = empty ? game.record : (book.record ?? game.record);
  return { book: { levels, flow: empty ? flow : { order: book.flow.order, carry }, ...(record ? { record } : {}), open: scenes[0]!.id }, scenes };
}

/** Ce que l'éditeur retient de chaque niveau, sans garder sa scène entière. */
export interface LevelFacts {
  objects: number;
  /** Les noms de ses compteurs. */
  counters: string[];
  /** Comment il finit : aucune règle (une visite), jamais, seulement perdu, ou gagné. */
  ends: 'visit' | 'never' | 'lose' | 'win';
  /** Ses personnages bougent (14p-4) ; absent : ce n'est pas encore un jeu. */
  lively?: boolean;
  /** Comment on y marche (14q-4) ; absent : comme avant, ou ce n'est pas encore un jeu. */
  gait?: PlayGait;
}

export const levelFacts = ({ objects, play }: Pick<LevelScene, 'objects' | 'play'>): LevelFacts => ({
  objects: objects.length,
  counters: [...new Set((play?.counters ?? []).map((c) => c.name))],
  ends: !play?.rules.length ? 'visit' : canEnd(play, true) ? 'win' : canEnd(play) ? 'lose' : 'never',
  ...(hasPlay(play) ? { lively: play.lively === true, ...(play.gait ? { gait: play.gait } : {}) } : {}),
});

/**
 * Comment on bouge (14p-4) et marche (14q-4) dans les autres niveaux : un niveau neuf fera comme eux.
 * `undefined` : aucun n'est encore un jeu, celui-ci est vraiment neuf.
 */
export function othersMove({ levels }: Pick<LevelBook, 'levels'>, id: string, facts: Readonly<Record<string, LevelFacts>>): Pick<PlaySetup, 'lively' | 'gait'> | undefined {
  const others = levels.flatMap((l) => (l.id !== id && facts[l.id]?.lively !== undefined ? [facts[l.id]!] : []));
  if (others.length === 0) return undefined;
  const gait = others.find((f) => f.gait)?.gait;
  return { lively: others.some((f) => f.lively), ...(gait ? { gait } : {}) };
}

/**
 * Quand le record se garde (14n-2), en une phrase : cela dépend du jeu, pas d'un réglage de plus. Les
 * mêmes règles que le lecteur (`GameRun.score`).
 */
export function recordHint({ levels, flow, record }: Pick<LevelBook, 'levels' | 'flow'> & { record: GameRecord }, facts: Readonly<Record<string, LevelFacts>>): string {
  const own = levels.flatMap((l) => (facts[l.id]?.counters.includes(record.counter) ? [facts[l.id]!] : []));
  if (own.length > 0 && own.every((f) => f.ends === 'never' || f.ends === 'visit')) return 'Aucune partie ne finit encore : ajoute une règle « … alors fin de partie », et le record se gardera à ce moment-là.';
  const when = record.best === 'high' ? 'à chaque fin de partie, gagnée ou perdue' : 'quand la partie est gagnée (perdre vite n’est pas un record)';
  if (levels.length === 1) return `Gardé ${when}.`;
  if (!flow.carry.includes(record.counter)) return `Un record par niveau, parce que « ${record.counter} » repart à chaque niveau. Gardé ${when}.`;
  return record.best === 'high' ? `Un record pour tout le jeu. Gardé ${when}.` : 'Un record pour tout le jeu. Gardé quand on finit le dernier niveau.';
}

/* ------------------------------------------------------------------------------------------ */
/* L'armoire                                                                                  */
/* ------------------------------------------------------------------------------------------ */

type Local = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
/** Dans une note, un contenu retiré (une scène n'est jamais un texte vide). */
const GONE = '';

export class LevelShelf {
  /** Les écritures en cours : `null`, un contenu à retirer. */
  readonly #recent = new Map<string, string | null>();
  readonly #queue = new Map<string, Promise<boolean>>();

  constructor(
    private readonly store: DeviceStore<string> & { persistent?: boolean } = deviceStore<string>(LEVELS_DB),
    private readonly local: Local | undefined = globalThis.localStorage,
  ) {}

  /** Le carnet d'un projet ; sa scène d'avant 14n-1, s'il en a une, devient son premier niveau. */
  async book(project: string): Promise<LevelBook> {
    const text = await this.#read(project);
    if (text) {
      const book = readBook(text);
      if (book) return book;
      // Un carnet abîmé ne fait perdre aucune scène : elles sont remises à la suite.
      const ids = (await this.#keys()).filter((k) => k.startsWith(`${project}/`)).map((k) => k.slice(project.length + 1));
      if (ids.length) return { ...NEW_BOOK, levels: ids.slice(0, MAX_LEVELS).map((id, i) => ({ id, name: `Niveau ${i + 1}` })), open: ids[0]! };
      return NEW_BOOK;
    }
    await this.#adopt(project);
    return NEW_BOOK;
  }

  saveBook(project: string, book: LevelBook): Promise<boolean> {
    return this.#write(project, JSON.stringify(book));
  }

  /** La scène d'un niveau (vide s'il est neuf). Lève une `EditorError` si elle est illisible. */
  async scene(project: string, level: string): Promise<LevelScene> {
    const text = await this.#read(`${project}/${level}`);
    if (text) {
      const { version: _version, ...scene } = readScene(text, { strict: false });
      return scene;
    }
    // L'ancienne scène n'a pas pu être rangée ici (appareil plein) : elle sert encore.
    return level === MAIN_SCENE.id ? loadLocalSceneData(this.local, projectSceneKey(project)) : { objects: [] };
  }

  /** Garde la scène d'un niveau ; `false` si l'appareil refuse (plein). */
  saveScene(project: string, level: string, scene: LevelScene): Promise<boolean> {
    let text: string;
    try {
      text = writeSceneFile(scene.objects, scene.play, scene.look, scene.matters, scene.map);
    } catch {
      return Promise.resolve(false);
    }
    return this.#write(`${project}/${level}`, text);
  }

  removeScene(project: string, level: string): Promise<boolean> {
    return this.#write(`${project}/${level}`, null);
  }

  /** Tous les niveaux d'un projet, dans l'ordre, prêts à devenir un jeu. */
  async levels(project: string): Promise<{ levels: GameScene[]; flow: GameFlow; record?: GameRecord; open: string }> {
    const book = await this.book(project);
    const levels = await Promise.all(book.levels.map(async (l) => ({ ...l, ...(await this.scene(project, l.id)) })));
    return { levels, flow: book.flow, ...(book.record ? { record: book.record } : {}), open: book.open };
  }

  /** Le projet a quelque chose à jouer. */
  async playable(project: string): Promise<boolean> {
    const { levels } = await this.book(project);
    for (const l of levels) {
      const scene = await this.scene(project, l.id).catch(() => null);
      if (scene?.objects.length || scene?.map) return true;
    }
    return false;
  }

  /** Retire tout ce qu'un projet supprimé avait gardé ici. */
  async remove(project: string): Promise<void> {
    const own = (await this.#keys()).filter((k) => k === project || k.startsWith(`${project}/`));
    await Promise.all(own.map((k) => this.#write(k, null)));
    this.local?.removeItem(projectSceneKey(project));
  }

  /**
   * Les modèles et les sons dont se servent toutes les scènes de l'appareil, celle du Laboratoire
   * comprise. Une scène illisible lève une erreur : on ne saurait pas ce qu'elle utilise.
   */
  async modelKeys(): Promise<Set<string>> {
    const used = sceneModelKeys(this.local);
    for (const key of await this.#keys()) {
      if (!key.includes('/')) continue;
      const text = await this.#read(key);
      if (!text) continue;
      const { objects, play } = readScene(text, { strict: false });
      for (const o of objects) if (o.kind === 'asset' && o.asset) used.add(o.asset);
      for (const sound of playSoundKeys(play)) used.add(sound);
    }
    return used;
  }

  /** La scène d'un projet d'avant 14n-1 devient son premier niveau. */
  async #adopt(project: string): Promise<void> {
    const old = this.#note(projectSceneKey(project), '');
    const key = `${project}/${MAIN_SCENE.id}`;
    if (!old || (await this.#read(key))) return;
    // L'ancienne copie ne part que si la nouvelle est bien dans l'armoire, et la même.
    await this.#write(key, old);
    const kept = this.store.persistent === false ? this.#note(key) : await this.store.get(key).catch(() => null);
    if (kept === old) this.local?.removeItem(projectSceneKey(project));
  }

  async #read(key: string): Promise<string | null> {
    const recent = this.#recent.get(key);
    if (recent !== undefined) return recent;
    const note = this.#note(key);
    if (note !== null) {
      const text = note === GONE ? null : note;
      // Une écriture interrompue (page fermée) : elle est reprise.
      if (this.store.persistent !== false) void this.#write(key, text);
      return text;
    }
    return (await this.store.get(key)) ?? null;
  }

  async #keys(): Promise<string[]> {
    const keys = new Set(await this.store.keys());
    for (let i = 0; i < (this.local?.length ?? 0); i++) {
      const name = this.local!.key(i);
      if (name?.startsWith(LEVELS_NOTE)) keys.add(name.slice(LEVELS_NOTE.length));
    }
    for (const [key, text] of this.#recent) if (text !== null) keys.add(key);
    const kept: string[] = [];
    for (const key of [...keys].sort()) if ((await this.#read(key)) !== null) kept.push(key);
    return kept;
  }

  #note(key: string, prefix = LEVELS_NOTE): string | null {
    try {
      return this.local?.getItem(prefix + key) ?? null;
    } catch {
      return null;
    }
  }

  /** Note l'écriture tout de suite, puis la confie à l'armoire ; seule la plus récente compte. */
  #write(key: string, text: string | null): Promise<boolean> {
    this.#recent.set(key, text);
    try {
      this.local?.setItem(LEVELS_NOTE + key, text ?? GONE);
    } catch {
      // Plus de place pour la note : une note plus ancienne ne doit pas passer pour la dernière.
      this.local?.removeItem(LEVELS_NOTE + key);
    }
    const turn = (this.#queue.get(key) ?? Promise.resolve(true)).then(async () => {
      const last = this.#recent.get(key);
      if (last === undefined) return true;
      const noted = this.#note(key) === (last ?? GONE);
      if (this.store.persistent === false) {
        // Pas d'IndexedDB : la note reste, elle est l'armoire.
        if (noted) this.#recent.delete(key);
        if (noted && last === null) this.local?.removeItem(LEVELS_NOTE + key);
        return noted;
      }
      try {
        await (last === null ? this.store.delete(key) : this.store.put(key, last));
      } catch {
        return noted;
      }
      if (this.#recent.get(key) === last) {
        this.#recent.delete(key);
        this.local?.removeItem(LEVELS_NOTE + key);
      }
      return true;
    });
    this.#queue.set(key, turn);
    void turn.then(() => this.#queue.get(key) === turn && this.#queue.delete(key));
    return turn;
  }
}

let shelf: LevelShelf | null = null;
/** L'armoire des niveaux de cet appareil. */
export const levelShelf = () => (shelf ??= new LevelShelf());
