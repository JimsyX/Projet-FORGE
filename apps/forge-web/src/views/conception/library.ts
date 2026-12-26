import { checkLibrary, DEFAULT_LIBRARY_FILE, defaultLibrary, GAME_FAMILIES, LibraryError, LIBRARY_FORMAT, LIBRARY_LIMITS, LIBRARY_VERSION, normalize, stem, stemPhrase, type FamilyDef, type Library, type ShapeLibraryFile } from '@eco/architect';

/**
 * La bibliothèque de formes de la Conception 3D (14f-3) : les familles de départ, plus
 * **les tiennes**, gardées sur cet appareil. Une famille à toi part toujours d'une copie (les
 * familles de départ ne changent pas) ; elle est relue et vérifiée comme un fichier importé.
 *
 * Ce ne sont que des données : des cotes, des parties, des pièces simples placées par de petites
 * formules lues par le calculateur borné de @eco/architect. Jamais de code exécuté, rien
 * n'est envoyé.
 */
export const LIBRARY_KEY = 'forge.conception.library.v1';
/** Au plus autant de familles à toi. */
export const MAX_MY_FAMILIES = 100;
/** Un fichier importé : 1 Mo au plus. */
export const MAX_IMPORT_BYTES = 1_000_000;

type Reader = Pick<Storage, 'getItem'> | undefined;
type Writer = Pick<Storage, 'setItem' | 'removeItem'> | undefined;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const BUILT_IN = new Set(DEFAULT_LIBRARY_FILE.families.map((f) => f.id));

/** Les formes de jeu (14p) sont venues plus tard : elles laissent leurs mots à tes familles. */
const GAME = new Set(GAME_FAMILIES.map((f) => f.id));

/** Une famille de départ (elle ne se modifie pas : on la duplique). */
export const isBuiltIn = (id: string): boolean => BUILT_IN.has(id);

/** Une famille à toi, telle que gardée, et ce qui ne va pas si elle est refusée. */
export interface MyFamily {
  def: FamilyDef;
  /** Vide : la famille est acceptée. */
  issues: string[];
}

/** Vérifie une famille seule, en dehors de toute bibliothèque. */
export function checkFamily(def: unknown): string[] {
  try {
    checkLibrary({ format: LIBRARY_FORMAT, version: LIBRARY_VERSION, families: [def] });
    return [];
  } catch (e) {
    return e instanceof LibraryError ? e.issues : [e instanceof Error ? e.message : String(e)];
  }
}

/**
 * Relit tes familles. Une famille refusée n'est pas jetée : elle est gardée telle quelle, avec ce
 * qui ne va pas, pour que tu puisses la corriger ou la supprimer toi-même.
 */
export function loadMyFamilies(storage: Reader = globalThis.localStorage): MyFamily[] {
  let raw: unknown;
  try {
    const text = storage?.getItem(LIBRARY_KEY);
    if (!text) return [];
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  if (!isObject(raw) || raw.format !== LIBRARY_FORMAT || raw.version !== LIBRARY_VERSION || !Array.isArray(raw.families)) return [];
  const out: MyFamily[] = [];
  const seen = new Set<string>();
  for (const f of raw.families.slice(0, MAX_MY_FAMILIES)) {
    if (!isObject(f) || typeof f.id !== 'string' || seen.has(f.id)) continue;
    seen.add(f.id);
    const issues = isBuiltIn(f.id) ? ['porte le nom d’une famille de départ'] : checkFamily(f);
    out.push({ def: f as unknown as FamilyDef, issues });
  }
  return out;
}

/** Garde tes familles ; `false` si le stockage refuse (plein, ou navigation privée). */
export function saveMyFamilies(families: readonly MyFamily[], storage: Writer = globalThis.localStorage): boolean {
  try {
    if (families.length === 0) storage?.removeItem(LIBRARY_KEY);
    else storage?.setItem(LIBRARY_KEY, JSON.stringify(libraryFile(families.map((f) => f.def))));
    return true;
  } catch {
    return false;
  }
}

/** Un fichier de bibliothèque (pour l'export, ou le stockage). */
export function libraryFile(families: readonly FamilyDef[]): ShapeLibraryFile {
  return { format: LIBRARY_FORMAT, version: LIBRARY_VERSION, families: families.map(tidyFamily) };
}

/** Les familles de départ, puis les tiennes qui sont acceptées, puis les formes de jeu : à mot égal, la première passe. */
export function mergeLibrary(mine: readonly MyFamily[]): Library {
  const accepted = mine.filter((f) => f.issues.length === 0).map((f) => f.def);
  if (accepted.length === 0) return defaultLibrary();
  try {
    return checkLibrary({ format: LIBRARY_FORMAT, version: LIBRARY_VERSION, families: [...DEFAULT_LIBRARY_FILE.families.filter((f) => !GAME.has(f.id)), ...accepted, ...GAME_FAMILIES] });
  } catch {
    return defaultLibrary();
  }
}

/** La bibliothèque utilisée par la Conception 3D et l'éditeur de scène. */
export function conceptionLibrary(storage: Reader = globalThis.localStorage): Library {
  return mergeLibrary(loadMyFamilies(storage));
}

/* ------------------------------------------------------------------------------------------ */
/* Créer, dupliquer, importer                                                                  */
/* ------------------------------------------------------------------------------------------ */

/** Un identifiant libre tiré d'un nom (« Chaise de comptoir » → « chaise-de-comptoir »). */
export function familyId(name: string, taken: ReadonlySet<string>): string {
  let base = normalize(name)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 34)
    .replace(/-+$/, '');
  if (!/^[a-z]/.test(base)) base = `famille${base ? `-${base}` : ''}`.slice(0, 34);
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

/** Le mot pour demander une famille, tiré de son nom (« Chaises de comptoir » → « chaise de comptoir »). */
export const wordOf = (name: string): string => stemPhrase(name).slice(0, 40).trim();

/**
 * Une copie d'une famille, sous un nouveau nom : le nom sert aussi de mot pour la demander. Les
 * variantes ne sont pas copiées (« fauteuil » reste à la famille d'origine).
 */
export function duplicateFamily(source: FamilyDef, name: string, taken: ReadonlySet<string>): FamilyDef {
  const clean = name.trim().slice(0, 60);
  const copy = structuredClone(source);
  delete copy.variants;
  return { ...copy, id: familyId(clean, taken), name: clean, words: [wordOf(clean)] };
}

/** Les noms de famille déjà pris (départ et les tiennes). */
export function takenIds(mine: readonly MyFamily[]): Set<string> {
  return new Set([...BUILT_IN, ...mine.map((f) => f.def.id)]);
}

/** Les mots d'une famille déjà pris par une autre (celle qui passe d'abord). */
export function wordClashes(def: FamilyDef, library: Library): { word: string; family: string }[] {
  const out: { word: string; family: string }[] = [];
  for (const raw of def.words ?? []) {
    const word = stem(stemPhrase(raw));
    const other = library.families.find((f) => f.def.id !== def.id && !GAME.has(f.def.id) && (f.words.includes(word) || f.variants.some((v) => v.words.includes(word))));
    if (other) out.push({ word: raw, family: other.def.name });
  }
  return out;
}

export interface ImportResult {
  families: FamilyDef[];
  notes: string[];
}

/**
 * Lit un fichier de bibliothèque (JSON) : il est vérifié en entier, puis chaque famille est
 * ajoutée aux tiennes ; un nom déjà pris est changé (« chaise » → « chaise-2 »).
 */
export function importLibrary(text: string, mine: readonly MyFamily[]): ImportResult {
  if (text.length > MAX_IMPORT_BYTES) throw new LibraryError([`fichier trop gros (plus de ${MAX_IMPORT_BYTES / 1_000_000} Mo)`]);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new LibraryError(['ce fichier n’est pas du JSON lisible']);
  }
  const checked = checkLibrary(raw);
  if (mine.length + checked.families.length > MAX_MY_FAMILIES) throw new LibraryError([`au plus ${MAX_MY_FAMILIES} familles à toi`]);
  const taken = takenIds(mine);
  const notes: string[] = [];
  const families: FamilyDef[] = [];
  for (const f of checked.families) {
    const def = structuredClone(f.def);
    if (taken.has(def.id)) {
      const id = familyId(def.id, taken);
      notes.push(`« ${def.name} » existait déjà : elle est ajoutée sous le nom « ${id} ».`);
      def.id = id;
    }
    taken.add(def.id);
    families.push(def);
  }
  return { families, notes };
}

/* ------------------------------------------------------------------------------------------ */
/* Brouillon de l'éditeur                                                                      */
/* ------------------------------------------------------------------------------------------ */

/** « 12 », « -3.5 » : un nombre écrit (sinon, c'est une formule). */
const NUMBER = /^-?\d+(\.\d+)?$/;
const tidyFormula = <T,>(v: T): T | number => (typeof v === 'string' && NUMBER.test(v.trim()) ? Number(v.trim()) : v);
const tidyTriple = (t: readonly unknown[]) => t.map(tidyFormula) as [string | number, string | number, string | number];

/** Range une famille (les formules qui ne sont qu'un nombre redeviennent des nombres). */
export function tidyFamily(def: FamilyDef): FamilyDef {
  if (!Array.isArray(def.parts)) return def;
  return {
    ...def,
    lets: def.lets?.map((l) => ({ ...l, expr: tidyFormula(l.expr) })),
    parts: def.parts.map((p) => {
      const out = { ...p, at: tidyTriple(p.at ?? []), size: tidyTriple(p.size ?? []) };
      if (p.rotate) out.rotate = tidyTriple(p.rotate);
      if (p.repeat !== undefined) out.repeat = tidyFormula(p.repeat);
      if (p.when !== undefined) out.when = tidyFormula(p.when);
      return out;
    }),
  };
}

/** Les limites rappelées dans l'éditeur. */
export const EDITOR_LIMITS = { params: LIBRARY_LIMITS.params, lets: LIBRARY_LIMITS.lets, roles: LIBRARY_LIMITS.roles, parts: LIBRARY_LIMITS.parts } as const;
