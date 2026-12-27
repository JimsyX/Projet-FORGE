/**
 * « Mes personnages » (14q-3b) : les personnages gardés **sur cet appareil**. On ne garde que leur recette (leurs
 * réglages, quelques centaines d'octets) : le personnage est refait à l'identique quand on le rouvre. Une petite
 * photo de chacun est rangée à part ; si elle se perd, rien d'important ne se perd.
 */
import { checkRecipe, printOf, type Recipe } from '@eco/characters';
import { deviceStore, type DeviceStore } from '@eco/engine';

export const CHARACTERS_KEY = 'forge.characters.v1';
export const CHARACTER_PLACE_KEY = 'forge.characters.place.v1';
export const CHARACTER_PHOTOS_DB = 'forge-characters';
export const MAX_CHARACTERS = 200;
export const MAX_CHARACTER_NAME = 24;

export interface Character {
  id: string;
  name: string;
  recipe: Recipe;
  /** Horodatages (millisecondes). */
  created: number;
  updated: number;
}

/** Ce qu'un jeu retient d'un personnage : lequel, dans quelle version, et ses mesures (mètres). */
export interface CharacterStamp {
  id: string;
  print: string;
  extent: [number, number, number];
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined;
const ID = /^[a-z0-9-]{1,64}$/;

/** Un nom court, sans caractère invisible ; vide : « Sans nom ». */
export const cleanCharacterName = (name: unknown): string => {
  const text = typeof name === 'string' ? name.replace(/\p{Cc}+/gu, ' ').replace(/\s+/g, ' ').trim() : '';
  return [...text].slice(0, MAX_CHARACTER_NAME).join('').trim() || 'Sans nom';
};

const newId = (): string => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.floor(Math.random() * 2 ** 32).toString(36)}`;

/** Relit les personnages gardés, le plus récent en tête ; un personnage illisible est laissé de côté. */
export function loadCharacters(storage: Store = globalThis.localStorage): Character[] {
  let raw: unknown;
  try {
    raw = JSON.parse(storage?.getItem(CHARACTERS_KEY) ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const time = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
  const seen = new Set<string>();
  const out: Character[] = [];
  for (const item of raw.slice(0, MAX_CHARACTERS) as Partial<Character>[]) {
    if (typeof item?.id !== 'string' || !ID.test(item.id) || seen.has(item.id) || typeof item.recipe !== 'object' || item.recipe === null) continue;
    seen.add(item.id);
    out.push({ id: item.id, name: cleanCharacterName(item.name), recipe: checkRecipe(item.recipe), created: time(item.created), updated: time(item.updated) });
  }
  return out.sort((a, b) => b.updated - a.updated);
}

/** Garde la liste ; `false` si l'appareil refuse (plein). */
export function saveCharacters(list: readonly Character[], storage: Store = globalThis.localStorage): boolean {
  try {
    storage?.setItem(CHARACTERS_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** Ajoute un personnage ; `null` : il y en a trop, ou l'appareil refuse. */
export function addCharacter(name: string, recipe: Recipe, storage: Store = globalThis.localStorage, now = Date.now()): Character | null {
  const list = loadCharacters(storage);
  if (list.length >= MAX_CHARACTERS) return null;
  const character: Character = { id: newId(), name: cleanCharacterName(name), recipe: checkRecipe(recipe), created: now, updated: now };
  return saveCharacters([character, ...list], storage) ? character : null;
}

/** Garde les changements d'un personnage ; `false` si l'appareil refuse, ou s'il a été supprimé entre-temps. */
export function keepCharacter(id: string, change: { name?: string; recipe?: Recipe }, storage: Store = globalThis.localStorage, now = Date.now()): boolean {
  const list = loadCharacters(storage);
  const found = list.find((c) => c.id === id);
  if (!found) return false;
  if (change.name !== undefined) found.name = cleanCharacterName(change.name);
  if (change.recipe) found.recipe = checkRecipe(change.recipe);
  found.updated = now;
  return saveCharacters(list, storage);
}

/** Retire un personnage et le renvoie, pour pouvoir annuler. Les jeux où il est gardent le leur. */
export function removeCharacter(id: string, storage: Store = globalThis.localStorage): Character | null {
  const list = loadCharacters(storage);
  const found = list.find((c) => c.id === id);
  return found && saveCharacters(list.filter((c) => c.id !== id), storage) ? found : null;
}

export function restoreCharacter(character: Character, storage: Store = globalThis.localStorage): boolean {
  const list = loadCharacters(storage).filter((c) => c.id !== character.id);
  return saveCharacters([...list, character], storage);
}

/** Met un personnage en attente : l'éditeur de scène le posera en s'ouvrant. */
export function queueCharacter(id: string, storage: Store = globalThis.localStorage): boolean {
  try {
    storage?.setItem(CHARACTER_PLACE_KEY, id);
    return true;
  } catch {
    return false;
  }
}

/** Prend le personnage en attente, une seule fois. */
export function takeCharacter(storage: Store = globalThis.localStorage): Character | null {
  let id: string | null = null;
  try {
    id = storage?.getItem(CHARACTER_PLACE_KEY) ?? null;
    storage?.removeItem(CHARACTER_PLACE_KEY);
  } catch {
    // Le stockage refuse : rien à placer.
  }
  return id === null ? null : (loadCharacters(storage).find((c) => c.id === id) ?? null);
}

/** Une version gardée dans un jeu, relue prudemment. */
export function checkStamp(raw: unknown): CharacterStamp | null {
  const s = raw as Partial<CharacterStamp> | null | undefined;
  if (typeof s !== 'object' || s === null || typeof s.id !== 'string' || !ID.test(s.id) || typeof s.print !== 'string' || s.print.length > 40) return null;
  const { extent } = s;
  if (!Array.isArray(extent) || extent.length !== 3 || !extent.every((v) => typeof v === 'number' && v > 0 && v < 1e6)) return null;
  return { id: s.id, print: s.print, extent: [extent[0]!, extent[1]!, extent[2]!] };
}

export const stampOf = (character: Pick<Character, 'id' | 'recipe'>, extent: readonly [number, number, number]): CharacterStamp => ({ id: character.id, print: printOf(character.recipe), extent: [...extent] });

let photos: DeviceStore<string> | null = null;
/** Les petites photos (une adresse `data:` par personnage). */
export const characterPhotos = () => (photos ??= deviceStore<string>(CHARACTER_PHOTOS_DB));
