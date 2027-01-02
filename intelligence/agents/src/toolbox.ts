import type { HubRequest, HubResult } from '@eco/ai-hub';
import type { AgentRole } from '@eco/contracts';
import { BLUEPRINT_FILE, type StagedChange, type VerificationReport } from '@eco/evolution';
import { AGENTS, type AgentTool } from './roles.ts';

/** Un agent a tenté un outil qui ne fait pas partie de son rôle : rien n'a été fait. */
export class AgentToolDenied extends Error {
  override name = 'AgentToolDenied';
  constructor(
    readonly role: AgentRole,
    readonly tool: AgentTool | string,
  ) {
    super(`L’agent « ${AGENTS[role].label} » n’a pas accès à l’outil « ${tool} ».`);
  }
}

/** Ce que l'application met à disposition. Chaque agent n'en reçoit qu'une partie. */
export interface AgentDeps {
  projectId: string;
  /** Le Blueprint stable du projet (texte JSON). */
  readBlueprint(): Promise<string>;
  /** L'Intelligence Hub (facultatif : sans lui, les agents restent déterministes). */
  hub?: { run(request: HubRequest, signal?: AbortSignal): Promise<HubResult> };
  /** Evolution du projet : seule la préparation est exposée, jamais l'intégration. */
  evolution?: {
    prepare(input: { title: string; author: string; changes: Record<string, string | null> }): Promise<StagedChange>;
    verify(change: StagedChange): Promise<VerificationReport>;
  };
  /**
   * Le brouillon du Code Studio (Développeur) : lecture, et écriture des fichiers que `canWrite` accepte.
   * Pour le projet « Forge », le brouillon refuse en plus lui-même tout fichier du coffre.
   */
  draft?: {
    files(): string[];
    read(path: string): string | undefined;
    write(path: string, content: string): Promise<void>;
    canWrite?(path: string): boolean;
  };
}

/** Fichiers de dépendances et de configuration des outils : jamais écrits par un agent (ADR-109). */
export const DEPENDENCY_FILE =
  /(^|\/)(package\.json|package-lock\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|\.npmrc|\.yarnrc(\.yml)?|Cargo\.toml|Cargo\.lock|requirements[^/]*\.txt|pyproject\.toml|Pipfile(\.lock)?|go\.mod|go\.sum|Gemfile(\.lock)?|composer\.(json|lock)|build\.gradle(\.kts)?|settings\.gradle(\.kts)?|vite\.config\.[cm]?[jt]s|tsconfig[^/]*\.json)$/;

/** Un agent a voulu écrire un fichier qui lui est interdit : rien n'a été écrit. */
export class AgentWriteDenied extends Error {
  override name = 'AgentWriteDenied';
  constructor(
    readonly path: string,
    why: string,
  ) {
    super(`« ${path} » : ${why}. Rien n’a été écrit.`);
  }
}

export interface AgentToolbox {
  readonly role: AgentRole;
  /** Auteur inscrit dans les propositions et le journal. */
  readonly author: string;
  readonly projectId: string;
  readonly hasAI: boolean;
  readBlueprint(): Promise<string>;
  ask(request: Omit<HubRequest, 'agent' | 'projectId'>, signal?: AbortSignal): Promise<HubResult>;
  /** Prépare une proposition qui ne touche que le Blueprint ; renvoie aussi sa vérification. */
  proposeBlueprint(title: string, content: string): Promise<{ change: StagedChange; report: VerificationReport }>;
  /** Fichiers du brouillon (lecture). */
  draftFiles(): string[];
  readFiles(paths: readonly string[]): Record<string, string | undefined>;
  /** Pourquoi ce fichier ne peut pas être écrit par l'agent (null : il peut). */
  writeProblem(path: string): string | null;
  /** Écrit dans le brouillon : tout ou rien (chaque fichier est vérifié avant la première écriture). */
  writeDraft(files: Record<string, string>): Promise<void>;
}

/**
 * La boîte à outils d'un agent : uniquement les outils de son rôle, avec son identité imposée
 * (il ne peut ni parler au nom d'un autre agent, ni viser un autre projet, ni intégrer).
 */
export function toolbox(role: AgentRole, deps: AgentDeps): AgentToolbox {
  const def = AGENTS[role];
  const need = (tool: AgentTool) => {
    if (def.status !== 'active' || !def.tools.includes(tool)) throw new AgentToolDenied(role, tool);
  };
  const author = `agent:${role}`;
  return {
    role,
    author,
    projectId: deps.projectId,
    hasAI: def.tools.includes('ai.ask') && !!deps.hub,
    async readBlueprint() {
      need('blueprint.read');
      return deps.readBlueprint();
    },
    async ask(request, signal) {
      need('ai.ask');
      if (!deps.hub) throw new Error('Aucune IA n’est branchée.');
      return deps.hub.run({ ...request, system: request.system ?? def.instructions, agent: role, projectId: deps.projectId }, signal);
    },
    draftFiles() {
      need('code.read');
      if (!deps.draft) throw new Error('Le brouillon du Code Studio n’est pas ouvert.');
      return deps.draft.files();
    },
    readFiles(paths) {
      need('code.read');
      if (!deps.draft) throw new Error('Le brouillon du Code Studio n’est pas ouvert.');
      return Object.fromEntries(paths.map((p) => [p, deps.draft!.read(p)]));
    },
    writeProblem(path) {
      if (!def.tools.includes('draft.write')) return 'cet agent n’écrit pas dans le brouillon';
      if (!/^[A-Za-z0-9._-][A-Za-z0-9._/-]*$/.test(path) || path.split('/').some((s) => s === '' || s === '.' || s === '..')) return 'chemin invalide';
      if (DEPENDENCY_FILE.test(path)) return 'fichier de dépendances ou de configuration : jamais modifié par un agent';
      if (deps.draft?.canWrite && !deps.draft.canWrite(path)) return 'fichier en lecture seule pour cet agent';
      return null;
    },
    async writeDraft(files) {
      need('draft.write');
      if (!deps.draft) throw new Error('Le brouillon du Code Studio n’est pas ouvert.');
      const entries = Object.entries(files);
      for (const [path] of entries) {
        const why = this.writeProblem(path);
        if (why) throw new AgentWriteDenied(path, why);
      }
      for (const [path, content] of entries) await deps.draft.write(path, content);
    },
    async proposeBlueprint(title, content) {
      need('evolution.prepare');
      if (!deps.evolution) throw new Error('Le versionnage du projet n’est pas disponible.');
      const change = await deps.evolution.prepare({ title, author, changes: { [BLUEPRINT_FILE]: content } });
      return { change, report: await deps.evolution.verify(change) };
    },
  };
}
