import { canonicalJson, sha256Fast, type StorageAdapter } from '@eco/core';
import { ConflictError, type CommitInfo, type FileTree, type Repository } from './types.ts';

/** Une version entière : ce que désigne son identifiant, et ce qui voyage d'un appareil à l'autre. */
export interface StoredCommit {
  parent: string | null;
  tree: FileTree;
  message: string;
  author: string;
  at: string;
}

/**
 * Comment une version est rangée : seulement ce qui change depuis la précédente. L'identifiant reste celui de la
 * version entière : rien ne change pour l'historique, la synchronisation ou les versions déjà enregistrées.
 */
interface DeltaCommit extends Omit<StoredCommit, 'tree'> {
  v: 2;
  parent: string;
  set: FileTree;
  del: string[];
  /** Versions à remonter avant d'en trouver une entière, et poids de ce chemin. */
  depth: number;
  weight: number;
}
type AtRest = StoredCommit | DeltaCommit;

const KEY = 'evo.commit.';
/** Au-delà, on range une version entière : rouvrir un projet ne demande jamais une longue remontée. */
const MAX_DEPTH = 100;
/** Versions gardées ouvertes : la stable, celle qu'on prépare, et celle qu'on compare. */
const OPEN = 3;
const isDelta = (c: AtRest): c is DeltaCommit => 'v' in c;
const entire = (c: StoredCommit): StoredCommit => ({ parent: c.parent, tree: c.tree, message: c.message, author: c.author, at: c.at });

/**
 * Dépôt en base (web, tests) : commits immuables identifiés par leur empreinte SHA-256,
 * références modifiées uniquement par comparaison-échange.
 */
export class MemoryRepository implements Repository {
  private refsCache: Record<string, string> | null = null;
  private readonly open = new Map<string, StoredCommit>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly storage: StorageAdapter) {}

  private async loadRefs(): Promise<Record<string, string>> {
    if (!this.refsCache) {
      const raw = await this.storage.get('evo.refs');
      this.refsCache = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    }
    return this.refsCache;
  }

  private async record(id: string): Promise<AtRest> {
    const raw = await this.storage.get(`${KEY}${id}`);
    if (!raw) throw new Error(`Commit introuvable : ${id}`);
    return JSON.parse(raw) as AtRest;
  }

  /** La version entière, reconstruite puis comparée à son empreinte : un commit modifié dans le stockage est refusé. */
  private async load(id: string): Promise<StoredCommit> {
    const known = this.open.get(id);
    if (known) return known;
    const first = await this.record(id);
    const steps: DeltaCommit[] = [];
    let tree: FileTree | undefined;
    for (let cur: AtRest = first; !tree; ) {
      if (!isDelta(cur)) {
        tree = cur.tree;
        break;
      }
      if (steps.push(cur) > MAX_DEPTH) throw new Error(`Commit altéré : ${id}`);
      tree = this.open.get(cur.parent)?.tree;
      if (!tree) cur = await this.record(cur.parent);
    }
    if (steps.length) {
      tree = { ...tree };
      for (const step of steps.reverse()) {
        for (const path of step.del) delete tree[path];
        Object.assign(tree, step.set);
      }
    }
    const c = entire({ ...first, tree });
    // Une ancienne version garde ses champs tels quels : le moindre ajout change l'empreinte.
    if ((await sha256Fast(canonicalJson(isDelta(first) ? c : first))) !== id) throw new Error(`Commit altéré : ${id}`);
    return this.keep(id, c);
  }

  private keep(id: string, c: StoredCommit): StoredCommit {
    this.open.delete(id);
    this.open.set(id, c);
    if (this.open.size > OPEN) this.open.delete(this.open.keys().next().value!);
    return c;
  }

  /** Ce qui change depuis la version précédente ; la version entière si c'est plus court, ou si la remontée devient longue. */
  private async shrink(c: StoredCommit, full: number): Promise<AtRest> {
    if (!c.parent || !(await this.storage.get(`${KEY}${c.parent}`))) return c;
    const before = (await this.load(c.parent)).tree;
    const last = await this.record(c.parent);
    const from = isDelta(last) ? last : { depth: 0, weight: 0 };
    const set: FileTree = {};
    for (const [path, text] of Object.entries(c.tree)) if (!Object.hasOwn(before, path) || before[path] !== text) set[path] = text;
    const del = Object.keys(before).filter((path) => !Object.hasOwn(c.tree, path));
    const weight = from.weight + JSON.stringify(set).length + JSON.stringify(del).length;
    if (from.depth >= MAX_DEPTH || weight >= full) return c;
    const { tree: _, ...rest } = c;
    return { ...rest, v: 2, parent: c.parent, set, del, depth: from.depth + 1, weight };
  }

  async resolve(ref: string): Promise<string | null> {
    const refs = await this.loadRefs();
    if (ref in refs) return refs[ref]!;
    if (/^[0-9a-f]{64}$/.test(ref) && (await this.storage.get(`${KEY}${ref}`))) return ref;
    return null;
  }

  async readTree(commit: string): Promise<FileTree> {
    return { ...(await this.load(commit)).tree };
  }

  async commit(input: StoredCommit): Promise<string> {
    const c = entire({ ...input, tree: { ...input.tree } });
    const text = canonicalJson(c);
    const id = await sha256Fast(text);
    await this.storage.set(`${KEY}${id}`, JSON.stringify(await this.shrink(c, text.length)));
    this.keep(id, c);
    return id;
  }

  /** Toutes les versions, entières : ce que la synchronisation envoie, le même format depuis toujours. */
  async exportCommits(): Promise<Record<string, StoredCommit>> {
    const out: Record<string, StoredCommit> = {};
    for (const key of await this.storage.keys(KEY)) {
      const id = key.slice(KEY.length);
      out[id] = await this.load(id);
    }
    return out;
  }

  /** Range des versions reçues, déjà vérifiées ; chacune après la précédente, pour n'en garder que ce qui change. */
  async importCommits(commits: Record<string, StoredCommit>): Promise<void> {
    const done = new Set((await this.storage.keys(KEY)).map((key) => key.slice(KEY.length)));
    for (const start of Object.keys(commits)) {
      const line: string[] = [];
      for (let id: string | null = start; id && !done.has(id) && Object.hasOwn(commits, id); id = commits[id]!.parent) {
        done.add(id);
        line.push(id);
      }
      for (const id of line.reverse()) {
        const got = await this.commit(commits[id]!);
        if (got !== id) throw new Error(`Commit altéré : ${id}`);
      }
    }
  }

  setRef(name: string, commit: string | null, expected: string | null): Promise<void> {
    // Les mises à jour de références sont faites l'une après l'autre.
    const run = this.queue.then(async () => {
      const refs = { ...(await this.loadRefs()) };
      const current = refs[name] ?? null;
      if (current !== expected) throw new ConflictError(`La référence « ${name} » a changé entre-temps`);
      if (commit === null) delete refs[name];
      else refs[name] = commit;
      await this.storage.set('evo.refs', JSON.stringify(refs));
      this.refsCache = refs;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  async refs(prefix = ''): Promise<Record<string, string>> {
    return Object.fromEntries(Object.entries(await this.loadRefs()).filter(([k]) => k.startsWith(prefix)));
  }

  async info(id: string): Promise<CommitInfo> {
    // Le contenu n'est ni reconstruit ni vérifié ici : il l'est dès qu'on le lit (readTree), donc avant tout retour en arrière.
    const c = await this.record(id);
    return { id, parent: c.parent, message: c.message, author: c.author, at: c.at };
  }

  async log(from: string, limit = 100): Promise<CommitInfo[]> {
    const out: CommitInfo[] = [];
    let id: string | null = await this.resolve(from);
    while (id && out.length < limit) {
      const info = await this.info(id);
      out.push(info);
      id = info.parent;
    }
    return out;
  }
}
