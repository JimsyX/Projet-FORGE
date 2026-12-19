import { checkPlan, type Library, type Plan } from '@eco/architect';

/**
 * La collection de la Conception 3D (14f) : les créations gardées **sur cet appareil**, rien
 * n'est envoyé ailleurs. On ne garde que le plan de chaque objet (quelques centaines d'octets) :
 * le modèle 3D est reconstruit à l'identique quand on le rouvre.
 */
export const COLLECTION_KEY = 'forge.conception.collection.v1';
export const COLLECTION_FORMAT = 'forge-collection';
export const COLLECTION_VERSION = 1;
/** Au-delà, la plus ancienne création cède sa place. */
export const MAX_CREATIONS = 200;

export interface Creation {
  id: string;
  plan: Plan;
  /** Horodatages (millisecondes). */
  created: number;
  updated: number;
}

type Reader = Pick<Storage, 'getItem'> | undefined;
type Writer = (Pick<Storage, 'setItem' | 'removeItem'> & Partial<Pick<Storage, 'getItem'>>) | undefined;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const ID = /^[a-z0-9-]{1,64}$/;

/** Un identifiant de création (aléatoire, lisible dans une adresse). */
export function newCreationId(random: () => number = Math.random, now: () => number = Date.now): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return uuid;
  return `${now().toString(36)}-${Math.floor(random() * 2 ** 32).toString(36)}`;
}

/** Les entrées gardées, telles quelles (format vérifié). */
function storedItems(storage: Reader | Writer): unknown[] {
  let raw: unknown;
  try {
    const text = storage?.getItem?.(COLLECTION_KEY);
    if (!text) return [];
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  if (!isObject(raw) || raw.format !== COLLECTION_FORMAT || raw.version !== COLLECTION_VERSION || !Array.isArray(raw.creations)) return [];
  return raw.creations.slice(0, MAX_CREATIONS);
}

const familyOf = (item: unknown): string | null => (isObject(item) && typeof item.id === 'string' && ID.test(item.id) && isObject(item.plan) && typeof item.plan.family === 'string' ? item.plan.family : null);

/**
 * Relit la collection. Chaque plan est revérifié avec la bibliothèque (cotes ramenées dans
 * leurs limites, matières inconnues remplacées) ; une création illisible est laissée de côté.
 */
export function loadCollection(library: Library, storage: Reader = globalThis.localStorage): Creation[] {
  const seen = new Set<string>();
  const out: Creation[] = [];
  for (const item of storedItems(storage)) {
    if (!isObject(item) || typeof item.id !== 'string' || !ID.test(item.id) || seen.has(item.id)) continue;
    let plan: Plan;
    try {
      plan = checkPlan(item.plan, library);
    } catch {
      continue;
    }
    const time = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
    seen.add(item.id);
    out.push({ id: item.id, plan, created: time(item.created), updated: time(item.updated) });
  }
  return out;
}

/**
 * Garde la collection ; `false` si le stockage est plein ou refusé.
 *
 * Avec la bibliothèque : les créations gardées dont la famille y manque (une famille à toi
 * refusée après une mise à jour, par exemple) sont gardées telles quelles, après les autres. Elles
 * reviennent quand la famille revient ; seule la suppression de la famille les efface.
 */
export function saveCollection(creations: readonly Creation[], storage: Writer = globalThis.localStorage, library?: Library): boolean {
  try {
    const ids = new Set(creations.map((c) => c.id));
    const asleep = library
      ? storedItems(storage).filter((item) => {
          const family = familyOf(item);
          return family !== null && !library.family(family) && !ids.has((item as { id: string }).id);
        })
      : [];
    const all = [...creations, ...asleep].slice(0, MAX_CREATIONS);
    if (all.length === 0) storage?.removeItem(COLLECTION_KEY);
    else storage?.setItem(COLLECTION_KEY, JSON.stringify({ format: COLLECTION_FORMAT, version: COLLECTION_VERSION, creations: all }));
    return true;
  } catch {
    return false;
  }
}

/** Combien de créations gardées sont de cette famille. */
export function countFamilyCreations(family: string, storage: Reader = globalThis.localStorage): number {
  return storedItems(storage).filter((item) => familyOf(item) === family).length;
}

/** Efface pour de bon les créations d'une famille (on supprime la famille) ; `false` si le stockage refuse. */
export function purgeFamilyCreations(family: string, storage: Writer = globalThis.localStorage): boolean {
  const items = storedItems(storage);
  const kept = items.filter((item) => familyOf(item) !== family);
  if (kept.length === items.length) return true;
  try {
    if (kept.length === 0) storage?.removeItem(COLLECTION_KEY);
    else storage?.setItem(COLLECTION_KEY, JSON.stringify({ format: COLLECTION_FORMAT, version: COLLECTION_VERSION, creations: kept }));
    return true;
  } catch {
    return false;
  }
}

/** Ajoute une création (en tête) ou remplace celle qui a cet identifiant. */
export function putCreation(creations: readonly Creation[], id: string, plan: Plan, now: number = Date.now()): Creation[] {
  const index = creations.findIndex((c) => c.id === id);
  if (index >= 0) {
    const next = [...creations];
    next[index] = { ...creations[index]!, plan, updated: now };
    return next;
  }
  return [{ id, plan, created: now, updated: now }, ...creations].slice(0, MAX_CREATIONS);
}

/** Une création supprimée, avec sa place : de quoi l'annuler. */
export interface Removed {
  creation: Creation;
  index: number;
}

export function removeCreation(creations: readonly Creation[], id: string): { creations: Creation[]; removed: Removed | null } {
  const index = creations.findIndex((c) => c.id === id);
  if (index < 0) return { creations: [...creations], removed: null };
  return { creations: creations.filter((c) => c.id !== id), removed: { creation: creations[index]!, index } };
}

/** Annule une suppression : la création revient à sa place (si elle n'est pas déjà revenue). */
export function restoreCreation(creations: readonly Creation[], removed: Removed): Creation[] {
  if (creations.some((c) => c.id === removed.creation.id)) return [...creations];
  const next = [...creations];
  next.splice(Math.min(removed.index, next.length), 0, removed.creation);
  return next.slice(0, MAX_CREATIONS);
}
