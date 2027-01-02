import { HubRefusal } from '@eco/ai-hub';
import { diffTrees, noSecretsCheck, syntaxCheck, type FileTree } from '@eco/evolution';
import type { AgentToolbox } from './toolbox.ts';

/**
 * Le Développeur (phase 12e, ADR-109) : à partir d'un objectif et des fichiers que tu lui montres,
 * il propose des modifications. La proposition est vérifiée (fichiers autorisés, secrets, syntaxe)
 * et ne va dans le brouillon qu'après ton clic. Il n'intègre jamais, n'exécute rien, ne supprime rien
 * et ne touche ni aux dépendances ni, pour Forge, au coffre.
 */

export const DEVELOPER_LIMITS = { files: 8, contextBytes: 24_000, fileBytes: 100_000 } as const;

export interface DeveloperFile {
  path: string;
  /** Contenu actuel dans le brouillon (absent : nouveau fichier). */
  before?: string;
  after: string;
}

export interface DeveloperProposal {
  goal: string;
  summary: string;
  files: DeveloperFile[];
  /** Ce qui empêche de mettre la proposition dans le brouillon. Vide : elle peut y aller. */
  problems: string[];
  /** Ce qui mérite ton attention, sans bloquer. */
  warnings: string[];
}

const FORMAT =
  'Réponds uniquement avec un objet JSON de cette forme : ' +
  '{"summary": "ce que tu as changé et pourquoi, en 2 ou 3 phrases", "files": [{"path": "chemin/du/fichier", "content": "contenu COMPLET du fichier après modification"}]}. ' +
  `Au plus ${DEVELOPER_LIMITS.files} fichiers. Ne renvoie que les fichiers modifiés ou créés. Ne supprime aucun fichier.`;

/** Extrait l'objet JSON d'une réponse (avec ou sans bloc de code). */
export function readDeveloperAnswer(text: string): { summary: string; files: { path: string; content: string }[] } {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const raw = (fenced ? fenced[1]! : text).trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Réponse de l’IA illisible : aucun objet JSON. Réessaie ou reformule.');
  let data: unknown;
  try {
    data = JSON.parse(raw.slice(start, end + 1));
  } catch {
    throw new Error('Réponse de l’IA illisible : JSON invalide. Réessaie ou reformule.');
  }
  const obj = data as { summary?: unknown; files?: unknown };
  if (!Array.isArray(obj.files)) throw new Error('Réponse de l’IA incomplète : la liste « files » manque.');
  const files = obj.files.map((f, i) => {
    const file = f as { path?: unknown; content?: unknown };
    if (typeof file.path !== 'string' || typeof file.content !== 'string') throw new Error(`Réponse de l’IA incomplète : fichier n°${i + 1} sans chemin ou sans contenu.`);
    return { path: file.path.trim().replace(/^\.\//, ''), content: file.content };
  });
  return { summary: typeof obj.summary === 'string' ? obj.summary.trim() : '', files };
}

/** Vérifie une réponse du Développeur contre le brouillon actuel. */
export async function checkDeveloperAnswer(
  tools: AgentToolbox,
  goal: string,
  shown: readonly string[],
  answer: { summary: string; files: { path: string; content: string }[] },
): Promise<DeveloperProposal> {
  const problems: string[] = [];
  const warnings: string[] = [];
  const all = new Set(tools.draftFiles());
  const seen = new Set<string>();
  const files: DeveloperFile[] = [];
  if (answer.files.length === 0) problems.push('L’IA n’a proposé aucune modification.');
  if (answer.files.length > DEVELOPER_LIMITS.files) problems.push(`Trop de fichiers (${answer.files.length}, au plus ${DEVELOPER_LIMITS.files}).`);
  for (const f of answer.files) {
    if (seen.has(f.path)) {
      problems.push(`« ${f.path} » apparaît deux fois.`);
      continue;
    }
    seen.add(f.path);
    const why = tools.writeProblem(f.path);
    if (why) problems.push(`« ${f.path} » : ${why}.`);
    if (new TextEncoder().encode(f.content).byteLength > DEVELOPER_LIMITS.fileBytes) problems.push(`« ${f.path} » est trop gros.`);
    const exists = all.has(f.path);
    if (exists && !shown.includes(f.path)) problems.push(`« ${f.path} » existe mais ne lui a pas été montré : il ne le modifie pas à l’aveugle.`);
    const before = exists ? tools.readFiles([f.path])[f.path] : undefined;
    if (!exists) warnings.push(`Nouveau fichier : ${f.path}`);
    if (before !== undefined && before === f.content) continue;
    if (before !== undefined && f.content.trim() === '') problems.push(`« ${f.path} » serait vidé : le Développeur ne supprime rien.`);
    files.push({ path: f.path, ...(before !== undefined && { before }), after: f.content });
  }
  if (answer.files.length > 0 && files.length === 0 && problems.length === 0) problems.push('L’IA a renvoyé les fichiers sans changement.');

  // Mêmes contrôles qu’une proposition : aucun secret, fichiers JSON lisibles.
  const base: FileTree = Object.fromEntries(files.filter((f) => f.before !== undefined).map((f) => [f.path, f.before!]));
  const proposed: FileTree = Object.fromEntries(files.map((f) => [f.path, f.after]));
  const diff = diffTrees(base, proposed);
  for (const check of [noSecretsCheck(), syntaxCheck()]) {
    for (const issue of await check.run({ base, proposed, diff })) (issue.level === 'error' ? problems : warnings).push(`${check.name} : ${issue.message}`);
  }
  return { goal, summary: answer.summary || 'Modifications proposées par le Développeur.', files, problems, warnings };
}

/**
 * Demande une modification au Développeur. Les fichiers montrés partent vers l'IA selon la politique
 * du projet (IA locale d'abord ; données confidentielles jamais vers une IA distante sans ton accord).
 */
export async function developChange(
  tools: AgentToolbox,
  input: { goal: string; paths: readonly string[] },
  options: { signal?: AbortSignal } = {},
): Promise<DeveloperProposal> {
  const goal = input.goal.trim();
  if (goal.length < 5) throw new Error('Décris la modification en une phrase.');
  if (!tools.hasAI) throw new Error('Aucune IA n’est branchée : le Développeur a besoin d’un modèle (local de préférence) dans l’Intelligence Hub.');
  if (input.paths.length === 0) throw new Error('Choisis au moins un fichier à lui montrer.');
  const shown = tools.readFiles(input.paths);
  const missing = input.paths.filter((p) => shown[p] === undefined);
  if (missing.length) throw new Error(`Introuvable dans le brouillon : ${missing.join(', ')}`);
  const size = Object.values(shown).reduce((n, t) => n + new TextEncoder().encode(t!).byteLength, 0);
  if (size > DEVELOPER_LIMITS.contextBytes) throw new Error('Trop de code à montrer d’un coup : choisis moins de fichiers.');
  const readOnly = input.paths.filter((p) => tools.writeProblem(p));

  let text: string;
  try {
    const result = await tools.ask(
      {
        parts: [
          { label: 'consigne', text: FORMAT, sensitivity: 'public' },
          ...(readOnly.length ? [{ label: 'lecture seule', text: `Ne modifie pas : ${readOnly.join(', ')}.`, sensitivity: 'public' as const }] : []),
          ...input.paths.map((p) => ({ label: `fichier ${p}`, text: `--- ${p}\n${shown[p]}`, sensitivity: 'internal' as const })),
          { label: 'objectif', text: `Modification demandée : ${goal}` },
        ],
        json: true,
        complexity: 'complexe',
        // La réponse contient les fichiers complets : de quoi les réécrire, sans réserver plus que nécessaire.
        maxTokens: Math.min(4000, Math.ceil(size / 4) + 600),
      },
      options.signal,
    );
    text = result.text;
  } catch (e) {
    if (e instanceof HubRefusal) throw new Error(e.message);
    throw e;
  }
  return checkDeveloperAnswer(tools, goal, input.paths, readDeveloperAnswer(text));
}

/** Ton clic « Mettre dans le brouillon » : rien n'est écrit si un problème subsiste. */
export async function applyToDraft(tools: AgentToolbox, proposal: DeveloperProposal): Promise<string[]> {
  if (proposal.problems.length) throw new Error('Cette proposition a des problèmes : elle ne peut pas aller dans le brouillon.');
  await tools.writeDraft(Object.fromEntries(proposal.files.map((f) => [f.path, f.after])));
  return proposal.files.map((f) => f.path);
}
