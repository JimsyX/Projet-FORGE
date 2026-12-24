/**
 * Progression d'un projet (phase 13c) : étapes du plan et vérifications cochées.
 * Elle est gardée **sur l'appareil**, à part du projet : cocher une case ne crée pas de version
 * et ne demande pas d'autorisation (ADR-098). Elle n'est donc pas synchronisée pour l'instant.
 */
import { useSyncExternalStore } from 'react';

export interface StageLike {
  id: string;
  title: string;
  tasks: readonly { title: string; tool?: string }[];
}
export interface CheckGroupLike {
  name: string;
  checks: readonly string[];
}

export interface Item {
  id: string;
  title: string;
  group: string;
  tool?: string;
}

export interface Progress {
  done: number;
  total: number;
  /** Entre 0 et 1. */
  ratio: number;
  /** La prochaine étape du plan que l'on peut faire aujourd'hui, s'il en reste. */
  next?: Item;
  /** Les étapes pas encore faites qui attendent un outil que Forge n'a pas encore. */
  waiting: Item[];
}

export const stepId = (stage: string, task: string) => `step:${stage}:${task}`;
export const checkId = (group: string, check: string) => `check:${group}:${check}`;

/** Fait d'office : le projet existe, donc le questionnaire a été rempli. */
export const AUTO_DONE = new Set([stepId('prepare', 'Répondre au questionnaire')]);

export function steps(plan: readonly StageLike[]): Item[] {
  return plan.flatMap((s) => s.tasks.map((t) => ({ id: stepId(s.id, t.title), title: t.title, group: s.title, tool: t.tool })));
}

export function checks(groups: readonly CheckGroupLike[]): Item[] {
  return groups.flatMap((g) => g.checks.map((c) => ({ id: checkId(g.name, c), title: c, group: g.name })));
}

export const isDone = (done: ReadonlySet<string>, id: string) => AUTO_DONE.has(id) || done.has(id);

/**
 * Calcule la progression : étapes du plan puis vérifications ; la prochaine étape suit l'ordre du plan.
 * `canDo` écarte de la « prochaine étape » celles qui attendent un outil pas encore dans Forge : elles
 * restent dans le plan et dans le compte (rien n'est coché à ta place), mais ne te bloquent plus.
 */
export function progressOf(plan: readonly StageLike[], groups: readonly CheckGroupLike[], done: ReadonlySet<string>, canDo: (step: Item) => boolean = () => true): Progress {
  const s = steps(plan);
  const all = [...s, ...checks(groups)];
  const count = all.filter((i) => isDone(done, i.id)).length;
  const todo = s.filter((i) => !isDone(done, i.id));
  return { done: count, total: all.length, ratio: all.length ? count / all.length : 1, next: todo.find(canDo), waiting: todo.filter((i) => !canDo(i)) };
}

// ————————————————————————————————————————————————————————————————
// Mémoire de l'appareil
// ————————————————————————————————————————————————————————————————

export const PROGRESS_KEY = 'forge.progress.v1';
type Store = Record<string, string[]>;

const listeners = new Set<() => void>();
let cache: Store | null = null;
const EMPTY: ReadonlySet<string> = new Set();
const sets = new Map<string, ReadonlySet<string>>();

function read(): Store {
  if (cache) return cache;
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(PROGRESS_KEY) ?? '{}') as unknown;
    cache = {};
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [k, v] of Object.entries(raw)) if (Array.isArray(v)) cache[k] = v.filter((x): x is string => typeof x === 'string').slice(0, 2000);
    }
  } catch {
    cache = {};
  }
  return cache;
}

function write(next: Store): boolean {
  cache = next;
  sets.clear();
  let kept = true;
  try {
    globalThis.localStorage?.setItem(PROGRESS_KEY, JSON.stringify(next));
  } catch {
    // Stockage plein ou interdit : la progression reste en mémoire jusqu'à la fermeture.
    kept = false;
  }
  listeners.forEach((l) => l());
  return kept;
}

/** Ce qui est coché pour un projet. */
export function doneFor(projectId: string): ReadonlySet<string> {
  let s = sets.get(projectId);
  if (!s) {
    const list = read()[projectId];
    s = list?.length ? new Set(list) : EMPTY;
    sets.set(projectId, s);
  }
  return s;
}

/** Coche ou décoche ; renvoie `false` si l'appareil n'a pas pu le garder (la case reste cochée jusqu'à la fermeture). */
export function setDone(projectId: string, id: string, on: boolean): boolean {
  const current = new Set(doneFor(projectId));
  if (on) current.add(id);
  else current.delete(id);
  return write({ ...read(), [projectId]: [...current] });
}

/** Un projet supprimé emporte ses cases cochées. */
export function dropDone(projectId: string): void {
  const { [projectId]: gone, ...rest } = read();
  if (gone) write(rest);
}

/** Oublie la mémoire en cache (tests, ou stockage modifié ailleurs). */
export function resetProgressCache(): void {
  cache = null;
  sets.clear();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === PROGRESS_KEY) {
      resetProgressCache();
      cb();
    }
  };
  globalThis.addEventListener?.('storage', onStorage);
  return () => {
    listeners.delete(cb);
    globalThis.removeEventListener?.('storage', onStorage);
  };
}

/** Ce qui est coché pour un projet ; se redessine quand cela change. */
export function useDone(projectId: string): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => doneFor(projectId));
}
