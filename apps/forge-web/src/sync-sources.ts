import { namespaced, type StorageAdapter } from '@eco/core';
import type { Sensitivity } from '@eco/contracts';
import { MemoryRepository } from '@eco/evolution';
import { MAX_FILE_BYTES, MAX_FILES, pathProblem } from '@eco/code-studio';
import { validateProject, type ForgeCoreAPI, type Project } from '@eco/forge';
import type { HistoryContent, SyncSource } from '@eco/sync';
import { KEYS, SPACES } from './project-spaces.ts';

/**
 * Les trois sources de données synchronisables de Forge (projets, historiques, brouillons).
 * Tout le reste (Control, IA, journaux, clés) n'est **jamais** synchronisé.
 * Sans dépendance au navigateur : l'application (sync.ts) et les tests d'intégration
 * les construisent de la même façon.
 */
export interface ForgeSyncDeps {
  /** Le stockage de l'application (racine, clés « eco:forge:… »). */
  storage: StorageAdapter;
  core: () => Pick<ForgeCoreAPI, 'projects'>;
  /** Oublie les instances chargées d'un projet après une écriture reçue. */
  forget: (projectId: string) => void;
  /** Fonctions de @eco/sync (chargées avec le moteur, dans un fichier séparé). */
  sync: {
    validateHistory(content: unknown): string | null;
    mergeHistories(local: HistoryContent, remote: HistoryContent, stamp: string): ReturnType<NonNullable<SyncSource['merge']>>;
  };
}

const PROJECT = /^prj_[A-Za-z0-9_-]{4,60}$/;
const idOf = (itemId: string) => {
  const id = itemId.slice(itemId.indexOf(':') + 1);
  if (!PROJECT.test(id)) throw new Error(`Identifiant refusé : ${itemId}`);
  return id;
};
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Sensibilité des données d'un projet, d'après la politique de l'IA (lue sans charger le Hub). */
async function sensitivities(storage: StorageAdapter): Promise<(projectId: string) => Sensitivity> {
  let brand: Sensitivity | undefined;
  let projects: Record<string, { dataSensitivity?: Sensitivity }> = {};
  try {
    const raw = await storage.get(`${SPACES.ai}:${KEYS.aiPolicy}`);
    const d = raw ? (JSON.parse(raw) as { d?: { brand?: { dataSensitivity?: Sensitivity }; projects?: typeof projects } }).d : undefined;
    brand = d?.brand?.dataSensitivity;
    projects = d?.projects ?? {};
  } catch {
    // Politique illisible : on reste prudent, tout est traité comme confidentiel.
    return () => 'confidential';
  }
  return (id) => projects[id]?.dataSensitivity ?? brand ?? 'internal';
}

export function forgeSyncSources({ storage, core, forget, sync }: ForgeSyncDeps): SyncSource[] {
  const listProjects = () => core().projects.list();
  const evo = (id: string) => namespaced(storage, SPACES.evolution(id));
  const draftKey = (id: string) => `${SPACES.code(id)}:${KEYS.draft}`;

  const project: SyncSource = {
    kind: 'project',
    async list() {
      const level = await sensitivities(storage);
      return (await listProjects()).map((p) => ({ id: `project:${p.id}`, label: `Projet « ${p.name} »`, content: p, sensitivity: level(p.id) }));
    },
    validate: (content, itemId) => validateProject(content, idOf(itemId)),
    async write(itemId, content) {
      const id = idOf(itemId);
      await core().projects.adopt(content as Project, { note: 'Reçu par synchronisation' });
      forget(id);
    },
  };

  const history: SyncSource = {
    kind: 'history',
    async list() {
      const level = await sensitivities(storage);
      const out = [];
      for (const p of await listProjects()) {
        const repo = evo(p.id);
        const refsRaw = await repo.get(KEYS.evolutionRefs);
        if (!refsRaw) continue;
        const commits = await new MemoryRepository(repo).exportCommits();
        out.push({ id: `history:${p.id}`, label: `Historique de « ${p.name} »`, content: { refs: JSON.parse(refsRaw), commits }, sensitivity: level(p.id) });
      }
      return out;
    },
    validate: (content, itemId) => {
      idOf(itemId);
      return sync.validateHistory(content);
    },
    async write(itemId, content) {
      const id = idOf(itemId);
      const { refs, commits } = content as { refs: Record<string, string>; commits: HistoryContent['commits'] };
      const repo = evo(id);
      // Les versions d'abord (immuables), les références ensuite : jamais de référence vers une version absente.
      await new MemoryRepository(repo).importCommits(commits);
      await repo.set(KEYS.evolutionRefs, JSON.stringify(refs));
      forget(id);
    },
    merge: (local, remote, stamp) => sync.mergeHistories(local as HistoryContent, remote as HistoryContent, stamp),
  };

  const draft: SyncSource = {
    kind: 'draft',
    async list() {
      const level = await sensitivities(storage);
      const out = [];
      for (const p of await listProjects()) {
        const raw = await storage.get(draftKey(p.id));
        if (!raw) continue;
        const content = JSON.parse(raw) as unknown;
        out.push({ id: `draft:${p.id}`, label: `Brouillon du Code Studio de « ${p.name} »`, content, sensitivity: level(p.id) });
      }
      return out;
    },
    validate: (content, itemId) => {
      idOf(itemId);
      if (!isRecord(content) || content.v !== 1 || !isRecord(content.d)) return 'brouillon illisible';
      const d = content.d;
      if (!(d.base === null || (typeof d.base === 'string' && /^[0-9a-f]{64}$/.test(d.base)))) return 'brouillon illisible (version de départ)';
      for (const field of ['changes', 'original'] as const) {
        const files = d[field];
        if (!isRecord(files) || Object.keys(files).length > MAX_FILES) return 'brouillon illisible (fichiers)';
        for (const [path, value] of Object.entries(files)) {
          const problem = pathProblem(path);
          if (problem) return `brouillon refusé : ${problem}`;
          if (!(value === null || (typeof value === 'string' && value.length <= MAX_FILE_BYTES))) return `brouillon refusé : ${path} illisible ou trop gros`;
        }
      }
      return null;
    },
    async write(itemId, content) {
      const id = idOf(itemId);
      await storage.set(draftKey(id), JSON.stringify(content));
      forget(id);
    },
  };
  return [project, history, draft];
}
