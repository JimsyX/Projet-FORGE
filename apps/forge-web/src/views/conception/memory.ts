import { familyPlan, isHexColor, MATERIAL_IDS, MAX_LEARNED_CHARS, stemPhrase, type FamilyPrefs, type LearnedWords, type Library, type Plan, type RoleMaterial } from '@eco/architect';

/**
 * Ce que la Conception 3D apprend de toi (14f-3), gardé **sur cet appareil** :
 *
 * - les **mots** : « pouf » n'était pas connu, tu as choisi « Tabouret » ; la prochaine fois,
 *   « un pouf en cuir » donne directement un tabouret ;
 * - les **réglages par défaut** d'une famille : « Garder ces réglages » fait commencer les
 *   prochaines chaises avec tes mesures et tes matières (la phrase garde le dernier mot).
 *
 * Ce ne sont que des données, relues et vérifiées à chaque ouverture. Un mot ou un réglage d'une
 * famille absente (bibliothèque modifiée) est gardé, sans servir, tant qu'on ne l'oublie pas.
 */
export const MEMORY_KEY = 'forge.conception.memory.v1';
export const MEMORY_FORMAT = 'forge-conception-memory';
export const MEMORY_VERSION = 1;
/** Au-delà, le mot appris le plus ancien est oublié. */
export const MAX_LEARNED = 300;
/** Au plus autant de familles avec des réglages à toi. */
export const MAX_PREFS = 200;

export interface Memory {
  /** Expression (normalisée, au singulier) → famille ; dans l'ordre où on les a apprises. */
  words: Readonly<Record<string, string>>;
  /** Famille → ses réglages par défaut à toi. */
  prefs: Readonly<Record<string, FamilyPrefs>>;
}

export const EMPTY_MEMORY: Memory = { words: {}, prefs: {} };

type Reader = Pick<Storage, 'getItem'> | undefined;
type Writer = Pick<Storage, 'setItem' | 'removeItem'> | undefined;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const FAMILY_ID = /^[a-z][a-z0-9-]{0,39}$/;
const PARAM_ID = /^[a-z][a-zA-Z0-9]{0,39}$/;

/** Une expression qu'on peut retenir : déjà normalisée et au singulier, assez courte. */
export function learnable(word: string): boolean {
  return word.length >= 2 && word.length <= MAX_LEARNED_CHARS && stemPhrase(word) === word && !/^\d/.test(word);
}

function checkPrefs(raw: unknown): FamilyPrefs | null {
  if (!isObject(raw)) return null;
  const params: Record<string, number> = {};
  if (isObject(raw.params)) {
    for (const [id, v] of Object.entries(raw.params).slice(0, 30)) if (PARAM_ID.test(id) && typeof v === 'number' && Number.isFinite(v)) params[id] = v;
  }
  const materials: Record<string, Partial<RoleMaterial>> = {};
  if (isObject(raw.materials)) {
    for (const [role, m] of Object.entries(raw.materials).slice(0, 12)) {
      if (!PARAM_ID.test(role) || !isObject(m)) continue;
      const choice: Partial<RoleMaterial> = {};
      if (typeof m.material === 'string' && MATERIAL_IDS.has(m.material)) choice.material = m.material;
      if (isHexColor(m.color)) choice.color = m.color;
      if (choice.material !== undefined || choice.color !== undefined) materials[role] = choice;
    }
  }
  if (!Object.keys(params).length && !Object.keys(materials).length) return null;
  return { params, materials };
}

/** Relit ce qui a été appris ; une entrée abîmée est laissée de côté. */
export function loadMemory(storage: Reader = globalThis.localStorage): Memory {
  let raw: unknown;
  try {
    const text = storage?.getItem(MEMORY_KEY);
    if (!text) return EMPTY_MEMORY;
    raw = JSON.parse(text);
  } catch {
    return EMPTY_MEMORY;
  }
  if (!isObject(raw) || raw.format !== MEMORY_FORMAT || raw.version !== MEMORY_VERSION) return EMPTY_MEMORY;
  const words: Record<string, string> = {};
  if (isObject(raw.words)) {
    for (const [word, family] of Object.entries(raw.words).slice(-MAX_LEARNED)) if (learnable(word) && typeof family === 'string' && FAMILY_ID.test(family)) words[word] = family;
  }
  const prefs: Record<string, FamilyPrefs> = {};
  if (isObject(raw.prefs)) {
    for (const [family, p] of Object.entries(raw.prefs).slice(0, MAX_PREFS)) {
      const checked = FAMILY_ID.test(family) ? checkPrefs(p) : null;
      if (checked) prefs[family] = checked;
    }
  }
  return { words, prefs };
}

/** Garde ce qui a été appris ; `false` si le stockage refuse (plein, ou navigation privée). */
export function saveMemory(memory: Memory, storage: Writer = globalThis.localStorage): boolean {
  try {
    if (!Object.keys(memory.words).length && !Object.keys(memory.prefs).length) storage?.removeItem(MEMORY_KEY);
    else storage?.setItem(MEMORY_KEY, JSON.stringify({ format: MEMORY_FORMAT, version: MEMORY_VERSION, words: memory.words, prefs: memory.prefs }));
    return true;
  } catch {
    return false;
  }
}

/** Ce qui sert avec cette bibliothèque (les familles absentes sont mises de côté). */
export function usable(memory: Memory, library: Library): { learned: LearnedWords; prefs: Readonly<Record<string, FamilyPrefs>> } {
  const learned = Object.fromEntries(Object.entries(memory.words).filter(([, f]) => library.family(f)));
  const prefs = Object.fromEntries(Object.entries(memory.prefs).filter(([f]) => library.family(f)));
  return { learned, prefs };
}

/** Retient qu'une expression désigne une famille (la plus récente en dernier). */
export function learnWord(memory: Memory, word: string, family: string): Memory {
  if (!learnable(word) || !FAMILY_ID.test(family)) return memory;
  const words = Object.entries(memory.words).filter(([w]) => w !== word);
  words.push([word, family]);
  return { ...memory, words: Object.fromEntries(words.slice(-MAX_LEARNED)) };
}

export function forgetWord(memory: Memory, word: string): Memory {
  if (!Object.hasOwn(memory.words, word)) return memory;
  return { ...memory, words: Object.fromEntries(Object.entries(memory.words).filter(([w]) => w !== word)) };
}

/** Oublie tout ce qui concerne une famille (quand on la supprime de sa bibliothèque). */
export function forgetFamily(memory: Memory, family: string): Memory {
  const prefs = Object.fromEntries(Object.entries(memory.prefs).filter(([f]) => f !== family));
  return { words: Object.fromEntries(Object.entries(memory.words).filter(([, f]) => f !== family)), prefs };
}

/**
 * Les réglages d'un plan qui diffèrent de ceux d'origine (famille et variante) : ce qu'on garde
 * avec « Garder ces réglages ». `null` : le plan est celui d'origine.
 */
export function prefsFromPlan(plan: Plan, library: Library): FamilyPrefs | null {
  const base = familyPlan(library, plan.family, { variant: plan.variant });
  if (!base) return null;
  const params: Record<string, number> = {};
  for (const [id, v] of Object.entries(plan.params)) if (base.params[id] !== v) params[id] = v;
  const materials: Record<string, RoleMaterial> = {};
  for (const [role, m] of Object.entries(plan.materials)) {
    const b = base.materials[role];
    if (!b || b.material !== m.material || b.color !== m.color) materials[role] = { material: m.material, color: m.color };
  }
  return Object.keys(params).length || Object.keys(materials).length ? { params, materials } : null;
}

/** Les prochaines créations de cette famille commencent avec les réglages de ce plan. */
export function keepPrefs(memory: Memory, plan: Plan, library: Library): Memory {
  const kept = prefsFromPlan(plan, library);
  const others = Object.entries(memory.prefs).filter(([f]) => f !== plan.family);
  if (kept) others.push([plan.family, kept]);
  return { ...memory, prefs: Object.fromEntries(others.slice(-MAX_PREFS)) };
}

export function resetPrefs(memory: Memory, family: string): Memory {
  if (!Object.hasOwn(memory.prefs, family)) return memory;
  return { ...memory, prefs: Object.fromEntries(Object.entries(memory.prefs).filter(([f]) => f !== family)) };
}

/** Le plan a-t-il déjà les réglages par défaut de sa famille (ceux d'origine ou les tiens) ? */
export function isFamilyDefault(plan: Plan, memory: Memory, library: Library): boolean {
  const base = familyPlan(library, plan.family, { variant: plan.variant, prefs: memory.prefs });
  if (!base) return false;
  const same = (a: object, b: object) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
  return same(plan.params, base.params) && same(plan.materials, base.materials);
}
