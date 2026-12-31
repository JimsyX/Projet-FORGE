// Instantané d'un dépôt GitHub public à un commit précis (phase 12b : Forge s'ouvre lui-même).
//
// 1. le commit d'une branche, 2. l'arbre complet de ce commit, 3. chaque fichier retenu, lu à ce
// commit précis. Chaque fichier est vérifié par son empreinte Git (SHA-1 de l'objet « blob »,
// donnée par l'arbre) : un seul fichier différent et tout l'import est refusé. Un arbre tronqué
// est refusé aussi (instantané incomplet). Rien n'est exécuté : ce ne sont que des textes.
import { pathProblem } from '@eco/core';
import type { FileTree } from './types.ts';

/** Accès réseau fourni par la plateforme (fetch sur le web, backend Rust limité au dépôt sur desktop). */
export interface SnapshotTransport {
  /**
   * GET ; `bytes` est le contenu exact (pour vérifier l'empreinte), `text` son décodage UTF-8. `binary` : le contenu
   * n'est pas du texte (`text` est alors vide) ; le fichier est ignoré, et dit, sans arrêter le reste.
   */
  get(url: string): Promise<{ status: number; text: string; bytes?: Uint8Array; binary?: boolean }>;
}

export interface SnapshotOptions {
  /** « propriétaire/dépôt ». */
  repo: string;
  /** Branche (ou commit) à copier. */
  ref: string;
  /** Les chemins à copier (les autres sont ignorés sans bruit). */
  select(path: string): boolean;
  /** Taille maximale d'un fichier (octets). Défaut : 512 Ko. */
  maxFileBytes?: number;
  /** Téléchargements simultanés. Défaut : 6. */
  concurrency?: number;
  onProgress?(done: number, total: number): void;
}

export interface Snapshot {
  repo: string;
  ref: string;
  commit: string;
  committedAt: string;
  message: string;
  tree: FileTree;
  /** Fichiers retenus mais non copiés, avec la raison. */
  skipped: { path: string; reason: string }[];
}

export const API_BASE = 'https://api.github.com';
export const RAW_BASE = 'https://raw.githubusercontent.com';

const SHA = /^[0-9a-f]{40}$/;
const REPO = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
const REF = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/;
/** Ce qu'on sait d'avance ne pas être du texte : inutile de le télécharger. Le reste est reconnu en le lisant. */
const BINARY = /\.(glb|ktx2?|basis|bin|png|jpe?g|gif|webp|ico|icns|bmp|svgz|woff2?|ttf|otf|eot|pdf|zip|gz|tgz|jar|jks|keystore|p12|so|a|dll|exe|wasm|mp3|m4a|mp4|wav|ogg|flac|webm|forgejeu|apk|deb)$/i;

/** Encode un segment de chemin pour une adresse (seuls lettres, chiffres et « . _ ~ - » restent tels quels). */
export function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export const commitUrl = (repo: string, ref: string) => `${API_BASE}/repos/${repo}/commits/${ref}`;
export const treeUrl = (repo: string, tree: string) => `${API_BASE}/repos/${repo}/git/trees/${tree}?recursive=1`;
export const rawUrl = (repo: string, commit: string, path: string) => `${RAW_BASE}/${repo}/${commit}/${path.split('/').map(encodeSegment).join('/')}`;

/** Empreinte Git d'un fichier : SHA-1 de « blob <taille>\0<contenu> ». */
export async function gitBlobSha(bytes: Uint8Array): Promise<string> {
  const header = new TextEncoder().encode(`blob ${bytes.byteLength}\0`);
  const all = new Uint8Array(header.byteLength + bytes.byteLength);
  all.set(header);
  all.set(bytes, header.byteLength);
  const digest = await globalThis.crypto.subtle.digest('SHA-1', all);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function getJson(t: SnapshotTransport, url: string, what: string): Promise<unknown> {
  const r = await t.get(url);
  if (r.status === 403 || r.status === 429) throw new Error(`GitHub limite les requêtes pour le moment (${what}) : réessaie dans une heure.`);
  if (r.status !== 200) throw new Error(`GitHub a répondu ${r.status} (${what}).`);
  try {
    return JSON.parse(r.text) as unknown;
  } catch {
    throw new Error(`Réponse illisible de GitHub (${what}).`);
  }
}

interface TreeEntry {
  path: string;
  mode: string;
  type: string;
  sha: string;
  size?: number;
}

export async function downloadSnapshot(t: SnapshotTransport, options: SnapshotOptions): Promise<Snapshot> {
  const { repo, ref } = options;
  if (!REPO.test(repo)) throw new Error(`dépôt invalide : ${repo}`);
  if (!REF.test(ref)) throw new Error(`branche invalide : ${ref}`);
  const max = options.maxFileBytes ?? 512 * 1024;

  const c = (await getJson(t, commitUrl(repo, ref), 'commit')) as { sha?: unknown; commit?: { message?: unknown; committer?: { date?: unknown }; tree?: { sha?: unknown } } };
  const commit = typeof c.sha === 'string' ? c.sha : '';
  const treeSha = typeof c.commit?.tree?.sha === 'string' ? c.commit.tree.sha : '';
  if (!SHA.test(commit) || !SHA.test(treeSha)) throw new Error('Réponse de GitHub inattendue (commit).');

  const tr = (await getJson(t, treeUrl(repo, treeSha), 'arbre')) as { truncated?: unknown; tree?: unknown };
  if (tr.truncated !== false || !Array.isArray(tr.tree)) throw new Error('Arbre incomplet ou illisible : import refusé.');

  const skipped: Snapshot['skipped'] = [];
  const wanted: TreeEntry[] = [];
  for (const raw of tr.tree as TreeEntry[]) {
    if (typeof raw?.path !== 'string' || !options.select(raw.path)) continue;
    if (raw.type === 'tree') continue;
    if (raw.type === 'commit') skipped.push({ path: raw.path, reason: 'sous-module' });
    else if (raw.type !== 'blob' || !SHA.test(raw.sha)) skipped.push({ path: raw.path, reason: 'entrée inconnue' });
    else if (raw.mode === '120000') skipped.push({ path: raw.path, reason: 'lien symbolique' });
    else if (pathProblem(raw.path)) skipped.push({ path: raw.path, reason: `chemin non valide (${pathProblem(raw.path)})` });
    else if (BINARY.test(raw.path)) skipped.push({ path: raw.path, reason: 'fichier binaire' });
    else if (typeof raw.size === 'number' && raw.size > max) skipped.push({ path: raw.path, reason: `trop volumineux (${Math.round(raw.size / 1024)} Ko)` });
    else wanted.push(raw);
  }

  const tree: FileTree = {};
  let done = 0;
  options.onProgress?.(0, wanted.length);
  const queue = [...wanted];
  const worker = async () => {
    for (let e = queue.shift(); e; e = queue.shift()) {
      const r = await t.get(rawUrl(repo, commit, e.path));
      if (r.status !== 200) throw new Error(`GitHub a répondu ${r.status} pour ${e.path}.`);
      if (r.binary) {
        skipped.push({ path: e.path, reason: 'fichier binaire' });
        options.onProgress?.(++done, wanted.length);
        continue;
      }
      const bytes = r.bytes ?? new TextEncoder().encode(r.text);
      if ((await gitBlobSha(bytes)) !== e.sha) throw new Error(`Empreinte différente pour ${e.path} : contenu altéré, import refusé.`);
      tree[e.path] = r.text;
      options.onProgress?.(++done, wanted.length);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(options.concurrency ?? 6, wanted.length)) }, worker));

  const sorted: FileTree = {};
  for (const p of Object.keys(tree).sort()) sorted[p] = tree[p]!;
  return {
    repo,
    ref,
    commit,
    committedAt: typeof c.commit?.committer?.date === 'string' ? c.commit.committer.date : '',
    message: typeof c.commit?.message === 'string' ? c.commit.message.split('\n')[0]! : '',
    tree: sorted,
    skipped: skipped.sort((a, b) => a.path.localeCompare(b.path)),
  };
}
