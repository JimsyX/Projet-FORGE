// Le projet « Forge » : le code de Forge, ouvert dans Forge pour l'améliorer (phase 12b).
// Ce fichier est au coffre (voir forge.zones.json) : il décide ce qui est copié, ce qui est
// modifiable et quels contrôles s'appliquent. Il ne dépend pas du navigateur (testé dans tests/integration).
import { canPropose, namespaced, parseZoneMap, zoneOf, type Gate, type StorageAdapter, type Zone } from '@eco/core';
import { BUILDER_MODULES_DIR, checkBuilderModule, newBuilderModule, type NewBuilderModuleInput } from '@eco/contracts';
import { CodeWorkspace, normalizePath } from '@eco/code-studio';
import { downloadSnapshot, Evolution, MemoryRepository, noSecretsCheck, syntaxCheck, zonesCheck, coreTestsCheck, type Check, type FileTree, type Snapshot, type SnapshotTransport, type StagedChange } from '@eco/evolution';
import { buildPatch, changedFiles, labBranch, prBody, pushDigest, pushProblems, pushTarget, reportSummary, runLab, trackLab, type LabGitHubStatus, type LabReport, type LabTrack, type PushRequest, type PushResult } from '@eco/lab';
import zonesText from '../../../forge.zones.json?raw';
import { SPACES } from './project-spaces.ts';

/** Identifiant du projet « Forge » dans le stockage (jamais celui d'un projet de l'utilisateur, « prj_… »). */
export const SELF_ID = 'forge.self';
export const SELF_REPO = 'JimsyX/Projet-FORGE';
export const SELF_REF = 'main';
const AUTHOR = `github:${SELF_REPO}`;

/**
 * Carte des zones de CETTE version de Forge, embarquée à la construction. Celle du code téléchargé
 * n'est jamais utilisée pour décider : une copie modifiée ne peut pas élargir ce que Forge peut toucher.
 */
export const ZONES = parseZoneMap(JSON.parse(zonesText));

/** Fichiers du coffre copiés pour le contexte (liens Blueprint ↔ code, carte des zones) : lecture seule. */
export const CONTEXT_FILES = ['forge.blueprint.json', 'forge.zones.json'] as const;

export const zoneOfPath = (path: string): Zone => zoneOf(path, ZONES).zone;
/**
 * Copié : Forge Builder, le Core ouvert si l'appareil peut le garder, plus les fichiers de contexte.
 * Le coffre n'est même pas téléchargé.
 */
export const selectSelf = (path: string, openCore: boolean) => canChange(path, openCore) || (CONTEXT_FILES as readonly string[]).includes(path);
/** Modifiable dans le brouillon de cet appareil. */
export const canChange = (path: string, openCore: boolean) => zoneOfPath(path) === 'builder' || (openCore && zoneOfPath(path) === 'core');

export interface SelfSource {
  repo: string;
  ref: string;
  commit: string;
  committedAt: string;
  message: string;
  importedAt: string;
  files: number;
  skipped: Snapshot['skipped'];
}

/** Une proposition éprouvée par Forge Lab. */
export interface LabRecord {
  change: StagedChange;
  report: LabReport;
  status: 'tested' | 'approved';
  /** Empreinte SHA-256 des différences du .patch autorisé. */
  sha256?: string;
  approvedAt?: string;
  /** Envoyée sur GitHub (Forge Lab, niveau 2). */
  sent?: PushResult & { sentAt: string; digest: string };
}

export interface LabExport {
  filename: string;
  text: string;
  sha256: string;
}

const slug = (title: string) =>
  title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'amelioration';

export class CoreLockedError extends Error {
  override name = 'CoreLockedError';
  constructor(path: string) {
    super(
      zoneOfPath(path) === 'core'
        ? `« ${path} » fait partie du Core ouvert : il se modifie dans l’application Forge installée, pas dans un navigateur.`
        : `« ${path} » est au coffre de Forge : lecture seule.`,
    );
  }
}

/** Méthodes du brouillon qui modifient un fichier, et la position de leurs chemins. */
const MUTATORS: Record<string, number[]> = { write: [0], create: [0], remove: [0], rename: [0, 1] };

/** Brouillon dont les fichiers fermés ne peuvent être ni modifiés, ni créés, ni supprimés, ni renommés. */
export function lockCore(ws: CodeWorkspace, openCore: boolean): CodeWorkspace {
  return new Proxy(ws, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value !== 'function') return value;
      const positions = typeof prop === 'string' ? MUTATORS[prop] : undefined;
      if (!positions) return (value as (...a: unknown[]) => unknown).bind(target);
      return (...args: unknown[]) => {
        for (const i of positions) {
          const raw = args[i];
          let path: string;
          try {
            path = normalizePath(String(raw));
          } catch {
            return Promise.reject(new CoreLockedError(String(raw)));
          }
          if (!canChange(path, openCore)) return Promise.reject(new CoreLockedError(path));
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

export interface SelfDeps {
  storage: StorageAdapter;
  /** Porte de Forge Control de l'utilisateur local. */
  gate: Gate;
  /**
   * Ouvre l'accès réseau après l'accord. `token` : autorisation à usage unique quand le backend
   * la consomme lui-même (desktop, Android) ; absent sur le web.
   */
  connect(token: string | undefined): Promise<{ transport: SnapshotTransport; close(): Promise<void> }>;
  /** Le backend consomme l'autorisation (desktop, Android). */
  backendConsumes: boolean;
  /**
   * Copier aussi le Core ouvert. Applications installées seulement : la mémoire d'un navigateur (environ 5 Mo)
   * est déjà presque remplie par Forge Builder.
   */
  openCore: boolean;
  /** Qui autorise (l'humain de cet appareil). */
  approver?: string;
  /**
   * Forge Lab, niveau 2 : envoi sur GitHub par le backend Rust, qui garde le jeton dans le trousseau
   * du système (ordinateur seulement). Absent : seul le niveau 1 (.patch) est proposé.
   */
  github?: {
    push(grant: string, request: PushRequest): Promise<PushResult>;
    status(branch: string): Promise<LabGitHubStatus>;
  };
  now?: () => Date;
}

/** Contrôle « Modules de Builder » : chaque dossier `modules/<nom>/` touché doit respecter sa fiche (ADR-108). */
export function builderModulesCheck(): Check {
  const MODULE = /^modules\/([^/]+)\/(.+)$/;
  return {
    name: 'Modules de Builder',
    run({ proposed, diff }) {
      const folders = new Set(diff.files.map((f) => MODULE.exec(f.path)?.[1]).filter((x): x is string => !!x));
      const issues = [];
      for (const folder of [...folders].sort()) {
        const prefix = `${BUILDER_MODULES_DIR}/${folder}/`;
        const files = Object.fromEntries(Object.entries(proposed).filter(([p]) => p.startsWith(prefix)).map(([p, c]) => [p.slice(prefix.length), c]));
        if (Object.keys(files).length === 0) continue; // module supprimé
        for (const p of checkBuilderModule(folder, files).problems) issues.push({ level: 'error' as const, message: `${p.path} : ${p.message}` });
      }
      return issues;
    },
  };
}

const sameTree = (a: FileTree, b: FileTree) => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
};

/** « de Forge Builder », ou le nombre de fichiers du Core ouvert : toujours dit au moment de demander ton accord. */
function coreNote(paths: string[]): string {
  const n = paths.filter((p) => zoneOfPath(p) === 'core').length;
  return n ? `, dont ${n} du Core ouvert` : ' de Forge Builder';
}

export function createSelfProject(deps: SelfDeps) {
  const now = deps.now ?? (() => new Date());
  const space = namespaced(deps.storage, SPACES.self);
  const repo = new MemoryRepository(namespaced(deps.storage, SPACES.evolution(SELF_ID)));
  const evolution = new Evolution({
    repo,
    gate: deps.gate,
    target: SELF_ID,
    label: 'Forge (code de Forge)',
    // Le Blueprint du dépôt décrit tout l'écosystème : ici, seuls comptent les zones, les secrets et la syntaxe.
    checks: [zonesCheck(ZONES), coreTestsCheck(ZONES), noSecretsCheck(), syntaxCheck(), builderModulesCheck()],
    now,
  });
  let workspace: Promise<CodeWorkspace> | null = null;

  async function source(): Promise<SelfSource | null> {
    const raw = await space.get('source');
    return raw ? (JSON.parse(raw) as SelfSource) : null;
  }

  async function records(): Promise<LabRecord[]> {
    const raw = await space.get('lab');
    return raw ? (JSON.parse(raw) as LabRecord[]) : [];
  }
  async function saveRecord(record: LabRecord): Promise<void> {
    const list = (await records()).filter((r) => r.change.id !== record.change.id);
    await space.set('lab', JSON.stringify([...list, record]));
  }

  /** Forge Lab : les six étapes sur une proposition préparée (rien n'est exécuté, rien n'est intégré). */
  async function trial(change: StagedChange): Promise<LabRecord> {
    const src = await source();
    const head = await repo.resolve('main');
    if (!src || !head) throw new Error('Le code de Forge n’est pas encore téléchargé.');
    const [baseTree, proposed, checks] = await Promise.all([repo.readTree(change.base), repo.readTree(change.commit), evolution.verify(change)]);
    const report = runLab({
      title: change.title,
      author: change.author,
      repo: src.repo,
      base: { commit: src.commit, tree: baseTree },
      proposed,
      checks,
      zones: ZONES,
      now: now(),
    });
    if (change.base !== head) {
      // Préparée sur une version antérieure du code de Forge : le patch ne correspondrait pas au commit annoncé.
      const step = report.steps[0]!;
      step.status = 'fail';
      step.summary = 'Cette proposition a été préparée sur une version antérieure du code de Forge.';
      step.details = ['Reprends tes changements dans le Code Studio et propose à nouveau à partir de la version actuelle.'];
      report.ready = false;
      report.steps[4] = { ...report.steps[4]!, status: 'fail', summary: 'Bloquée à l’étape 1 : propose à nouveau à partir de la version actuelle.' };
      report.steps[5] = { ...report.steps[5]!, status: 'fail', summary: 'Impossible tant que l’amélioration est bloquée.' };
    }
    const record: LabRecord = { change, report, status: 'tested' };
    await saveRecord(record);
    return record;
  }

  function openWorkspace(): Promise<CodeWorkspace> {
    if (!workspace) {
      workspace = (async () => {
        if (!(await repo.resolve('main'))) throw new Error('Le code de Forge n’est pas encore téléchargé.');
        // Sans augmentation automatique de version : forge.blueprint.json est Core (gestionnaire des versions).
        return lockCore(await CodeWorkspace.open({ evolution, storage: namespaced(deps.storage, SPACES.code(SELF_ID)), versionBump: false }), deps.openCore);
      })();
      workspace.catch(() => (workspace = null));
    }
    return workspace;
  }

  return {
    evolution,
    source,

    /**
     * Télécharge le code de Forge (branche main), après ton accord « Télécharger depuis Internet ».
     * La version de référence du projet « Forge » devient ce commit ; ton brouillon est conservé
     * (un fichier changé des deux côtés t’est présenté comme un conflit).
     */
    async importSource(onProgress?: (done: number, total: number) => void): Promise<SelfSource> {
      const request = {
        kind: 'net.download' as const,
        target: `github.com/${SELF_REPO}`,
        reason: `Télécharger le code de Forge (branche ${SELF_REF}) pour l’améliorer. Seuls les fichiers ${deps.openCore ? 'de Forge Builder et du Core ouvert' : 'de Forge Builder'}, la carte des zones et le Blueprint sont copiés, chacun vérifié par son empreinte Git.`,
      };
      const token = await deps.gate.authorize(deps.backendConsumes ? { ...request, consumeLater: true } : request);
      if (deps.backendConsumes && typeof token !== 'string') throw new Error('Autorisation manquante.');
      const { transport, close } = await deps.connect(typeof token === 'string' ? token : undefined);
      let snap: Snapshot;
      try {
        snap = await downloadSnapshot(transport, { repo: SELF_REPO, ref: SELF_REF, select: (path) => selectSelf(path, deps.openCore), ...(onProgress && { onProgress }) });
      } finally {
        await close().catch(() => undefined);
      }
      if (!Object.keys(snap.tree).some((p) => zoneOfPath(p) === 'builder')) throw new Error('Aucun fichier de Forge Builder reçu : import refusé.');

      const message = `Code de Forge au commit ${snap.commit.slice(0, 7)} (${snap.message})`;
      const head = await repo.resolve('main');
      if (!head) await evolution.init(snap.tree, AUTHOR, message);
      else if (!sameTree(await repo.readTree(head), snap.tree)) {
        const id = await repo.commit({ parent: head, tree: snap.tree, message, author: AUTHOR, at: now().toISOString() });
        await repo.setRef('main', id, head);
      }
      const info: SelfSource = {
        repo: snap.repo,
        ref: snap.ref,
        commit: snap.commit,
        committedAt: snap.committedAt,
        message: snap.message,
        importedAt: now().toISOString(),
        files: Object.keys(snap.tree).length,
        skipped: snap.skipped,
      };
      await space.set('source', JSON.stringify(info));
      if (workspace) await (await workspace).refresh();
      return info;
    },

    /** Forge Lab, niveau 1 : éprouver, présenter, attendre ton autorisation, produire le .patch. */
    lab: {
      /** Propositions préparées dans le projet « Forge », avec leur dernier rapport s'il existe. */
      async list(): Promise<{ change: StagedChange; record: LabRecord | null }[]> {
        const all = await records();
        return (await evolution.staged()).map((change) => ({ change, record: all.find((r) => r.change.id === change.id) ?? null }));
      },
      trial,
      /**
       * Ton autorisation (« Approuver une amélioration de Forge », toujours demandée) sur le contenu
       * exact du patch, dont l'empreinte est montrée dans la demande ; puis le .patch est produit.
       * Rien n'est intégré ici : l'intégration se fait sur GitHub, par la fusion.
       */
      async approve(change: StagedChange): Promise<LabExport> {
        const record = await trial(change);
        if (!record.report.ready) throw new Error('Cette amélioration est bloquée : elle ne peut pas être autorisée.');
        const src = (await source())!;
        const [baseTree, proposed] = await Promise.all([repo.readTree(change.base), repo.readTree(change.commit)]);
        const files = record.report.files;
        const core = coreNote(files.map((f) => f.path));
        // Le contenu autorisé est celui de la proposition (immuable) : fichiers et commit sont montrés dans la demande.
        await deps.gate.authorize({
          kind: 'lab.approve',
          target: SELF_ID,
          reason: `Autoriser l’amélioration « ${change.title} » de Forge (${files.length} fichier${files.length > 1 ? 's' : ''}${core}). Un fichier .patch sera produit pour GitHub : rien n’est intégré ici.`,
          details: {
            commit: src.commit,
            files: files.map((f) => `${f.status} ${f.path} (+${f.added} −${f.removed})`),
          },
        });
        const approvedAt = now().toISOString();
        const approvedBy = deps.approver ?? 'humain:local';
        const patch = await buildPatch(
          { title: change.title, author: change.author, repo: src.repo, base: src.commit, report: reportSummary(record.report), approvedBy, approvedAt },
          baseTree,
          proposed,
        );
        await saveRecord({ ...record, status: 'approved', sha256: patch.sha256, approvedAt });
        return { filename: `forge-lab-${approvedAt.slice(0, 10)}-${slug(change.title)}.patch`, text: patch.text, sha256: patch.sha256 };
      },
      /** Le niveau 2 (envoi sur GitHub) est-il disponible sur cet appareil ? */
      canSend: !!deps.github,
      /**
       * Forge Lab, niveau 2 : envoie l'amélioration déjà autorisée sur GitHub (branche `forge/lab/…` et
       * demande de fusion vers main). Une seconde autorisation, « Envoyer une amélioration sur GitHub »
       * (toujours demandée, humaine seulement), est donnée pour l'empreinte exacte de l'envoi ; le backend
       * la recalcule. Rien n'est fusionné : c'est toi qui fusionnes, sur GitHub.
       */
      async send(change: StagedChange): Promise<PushResult> {
        if (!deps.github) throw new Error('L’envoi sur GitHub est disponible dans l’application Forge pour ordinateur. Ici, exporte le .patch.');
        const previous = (await records()).find((r) => r.change.id === change.id);
        if (previous?.status !== 'approved' || !previous.sha256 || !previous.approvedAt) throw new Error('Autorise d’abord cette amélioration (« Autoriser et exporter le .patch »).');
        if (previous.sent) throw new Error(`Déjà envoyée : demande de fusion n°${previous.sent.pr}.`);
        // Éprouvée à nouveau : le code de Forge n'a pas changé depuis, et rien n'est bloquant.
        const record = await trial(change);
        if (!record.report.ready) throw new Error('Cette amélioration est bloquée : elle ne peut pas être envoyée.');
        const src = (await source())!;
        const [baseTree, proposed] = await Promise.all([repo.readTree(change.base), repo.readTree(change.commit)]);
        const files = changedFiles(baseTree, proposed);
        const request: PushRequest = {
          base: src.commit,
          branch: labBranch(change.title, previous.sha256),
          title: change.title,
          body: prBody({ report: reportSummary(record.report), sha256: previous.sha256, base: src.commit, files, approvedAt: previous.approvedAt, core: files.map((f) => f.path).filter((p) => zoneOfPath(p) === 'core') }),
          sha256: previous.sha256,
          files,
        };
        const problems = pushProblems(request, (p) => canPropose(p, ZONES));
        if (problems.length) throw new Error(`Envoi refusé : ${problems.join(' ; ')}.`);
        const digest = await pushDigest(request);
        const grant = await deps.gate.authorize({
          kind: 'github.push',
          target: pushTarget(SELF_REPO, digest),
          reason: `Envoyer l’amélioration « ${change.title} » sur GitHub : nouvelle branche ${request.branch} et demande de fusion vers main (${files.length} fichier${files.length > 1 ? 's' : ''}${coreNote(files.map((f) => f.path))}). Rien n’est fusionné : c’est toi qui décides, sur GitHub.`,
          details: {
            branche: request.branch,
            commit: request.base,
            fichiers: files.map((f) => `${f.content === null ? 'supprimé' : 'envoyé'} ${f.path}`),
            empreinte: digest,
          },
          consumeLater: true,
        });
        if (typeof grant !== 'string') throw new Error('Autorisation manquante.');
        const result = await deps.github.push(grant, request);
        await saveRecord({ ...previous, report: record.report, sent: { ...result, sentAt: now().toISOString(), digest } });
        return result;
      },
      /** Où en est une amélioration envoyée : Garde du noyau, tests, comparaison, APK, ta décision. */
      async track(record: LabRecord): Promise<LabTrack> {
        if (!deps.github || !record.sent) throw new Error('Cette amélioration n’a pas été envoyée sur GitHub.');
        return trackLab(await deps.github.status(record.sent.branch));
      },
      /** Abandonner une proposition (la version de référence ne change pas). */
      async discard(change: StagedChange): Promise<void> {
        await evolution.discard(change);
        await space.set('lab', JSON.stringify((await records()).filter((r) => r.change.id !== change.id)));
      },
    },

    /** Brouillon du Code Studio sur le code de Forge : les fichiers du coffre sont en lecture seule. */
    workspace: openWorkspace,

    /** Ce fichier est-il modifiable dans le brouillon, sur cet appareil ? */
    writable: (path: string) => canChange(path, deps.openCore),
    openCore: deps.openCore,

    /**
     * Assistant « Nouveau module » (12e) : met dans le brouillon les fichiers d'un module créé avec
     * Forge Builder (fiche, code, notice, test). Rien n'est activé : le module passe par Forge Lab,
     * ta fusion, puis ton accord « Activer un module créé avec Forge ».
     */
    async newModule(input: NewBuilderModuleInput): Promise<string[]> {
      const files = newBuilderModule(input);
      const ws = await openWorkspace();
      const dir = `${BUILDER_MODULES_DIR}/${input.folder.trim()}/`;
      if (ws.files().some((p) => p.startsWith(dir))) throw new Error(`Un module « ${input.folder.trim()} » existe déjà dans le brouillon.`);
      for (const [path, content] of Object.entries(files)) await ws.create(path, content);
      return Object.keys(files);
    },
  };
}

export type SelfProject = ReturnType<typeof createSelfProject>;
