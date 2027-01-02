import { plain } from '@eco/ai-conductor';
import { containsSecret, namespaced, type StorageAdapter } from '@eco/core';
import { MemoryRepository, type FileTree } from '@eco/evolution';
import map from '../../../PRISME_ECOSYSTEM.md?raw';
import { KEYS, SPACES } from './project-spaces.ts';
import { SELF_ID } from './self-project.ts';

/**
 * Chercher un mot dans tous les projets, un projet à la fois (ADR-188). Dans l'application, un petit index SQLite
 * dit où regarder ; dans un navigateur, chaque projet est lu puis oublié. Tout reste sur l'appareil, et un fichier
 * qui contient une clé ou un mot de passe n'est ni indexé, ni montré.
 */
export interface Found {
  source: string;
  name: string;
  path: string;
  line: number;
  text: string;
  /** La page où ce projet s'ouvre, s'il en a une. */
  open?: string;
}

export interface FileIndex {
  versions(): Promise<Record<string, string>>;
  put(source: string, version: string, files: { path: string; text: string }[]): Promise<void>;
  drop(source: string): Promise<void>;
  search(query: string, limit: number): Promise<{ source: string; path: string; line: number }[]>;
}

const MAP_ID = 'prisme';
const MAX = 12;
/** Le même morceau que dans l'index (apps/forge-desktop/src-tauri/src/finder.rs). */
const CHUNK = 40;

/** Sans accents, sans « s » ni « x » du pluriel : « couleurs » trouve « couleur ». */
export const wordsOf = (query: string): string[] =>
  plain(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((w) => (w.length > 3 ? w.replace(/[sx]$/, '') : w))
    .slice(0, 8);

interface Source {
  id: string;
  name: string;
  open?: string;
  version(): Promise<string>;
  tree(): Promise<FileTree>;
}

/** Un projet, lu directement là où il est rangé (le format de VersionedStore pour le brouillon) : sa version stable, puis ce qui change dans le brouillon. */
function stored(storage: StorageAdapter, id: string, name: string, open: string, first: FileTree = {}): Source {
  const versions = namespaced(storage, SPACES.evolution(id));
  const code = namespaced(storage, SPACES.code(id));
  return {
    id,
    name,
    open,
    async version() {
      const text = `${await versions.get(KEYS.evolutionRefs)}|${await code.get(KEYS.draft)}|${JSON.stringify(first)}`;
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
      return [...hash.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
    },
    async tree() {
      const repo = new MemoryRepository(versions);
      const head = await repo.resolve('main');
      const tree: FileTree = head ? { ...(await repo.readTree(head)) } : { ...first };
      const draft = JSON.parse((await code.get(KEYS.draft)) ?? 'null') as { d?: { changes?: Record<string, string | null> } } | null;
      for (const [path, text] of Object.entries(draft?.d?.changes ?? {})) {
        if (text === null) delete tree[path];
        else tree[path] = text;
      }
      return tree;
    },
  };
}

const safe = (tree: FileTree) => Object.entries(tree).filter(([path, text]) => !/(^|\/)\.env/.test(path) && !containsSecret(text));

/** La ligne du fichier qui contient le plus de mots cherchés, à partir de `from`. */
function best(text: string, words: string[], from: number, count: number): { line: number; text: string; score: number } {
  let top = { line: from, text: '', score: 0 };
  text.split('\n').slice(from - 1, from - 1 + count).forEach((l, i) => {
    const p = plain(l);
    const score = words.filter((w) => p.includes(w)).length;
    if (score > top.score) top = { line: from + i, text: l.trim().slice(0, 160), score };
  });
  return top;
}

export interface FinderOptions {
  storage: StorageAdapter;
  /** `first` : les fichiers d'un projet jamais ouvert, dont l'historique n'existe pas encore. */
  projects: readonly { id: string; name: string; first?: FileTree }[];
  /** Absent dans un navigateur : chaque projet est alors relu à chaque recherche. */
  index?: FileIndex;
}

export async function findInProjects(query: string, { storage, projects, index }: FinderOptions): Promise<Found[]> {
  const words = wordsOf(query);
  if (!words.length) return [];
  const sources: Source[] = [
    { id: MAP_ID, name: 'Prisme', version: async () => String(map.length), tree: async () => ({ 'PRISME_ECOSYSTEM.md': map }) },
    ...projects.map((p) => stored(storage, p.id, p.name, `#/projet/${p.id}`, p.first)),
    stored(storage, SELF_ID, 'Forge', '#/forge'),
  ];
  const seen = new Set<string>();
  const out: Found[] = [];
  const add = (s: Source, path: string, text: string, from: number, count: number) => {
    const at = best(text, words, from, count);
    // Trouvé par le nom du fichier : montrer son début.
    const shown = at.score ? at : { line: 1, text: text.trim().split('\n')[0]!.slice(0, 160) };
    if (seen.has(`${s.id}:${path}`)) return;
    seen.add(`${s.id}:${path}`);
    out.push({ source: s.id, name: s.name, path, line: shown.line, text: shown.text, ...(s.open && { open: s.open }) });
  };

  if (!index) {
    for (const s of sources) {
      for (const [path, text] of safe(await s.tree())) {
        const all = plain(`${path}\n${text}`);
        if (words.every((w) => all.includes(w))) add(s, path, text, 1, Infinity);
        if (out.length >= MAX) return out;
      }
    }
    return out;
  }

  // Un projet à la fois, et seulement s'il a changé : le reste ne quitte pas le disque.
  const known = await index.versions();
  for (const s of sources) {
    const version = await s.version();
    if (known[s.id] !== version) await index.put(s.id, version, safe(await s.tree()).map(([path, text]) => ({ path, text })));
    delete known[s.id];
  }
  for (const gone of Object.keys(known)) await index.drop(gone);

  const hits = (await index.search(words.join(' '), MAX * 3)).slice(0, MAX * 3);
  const trees = new Map<string, FileTree>();
  for (const h of hits) {
    const s = sources.find((x) => x.id === h.source);
    if (!s || out.length >= MAX) continue;
    let tree = trees.get(s.id);
    if (!tree) trees.set(s.id, (tree = await s.tree()));
    const text = tree[h.path];
    if (text !== undefined) add(s, h.path, text, h.line, CHUNK);
  }
  return out;
}
