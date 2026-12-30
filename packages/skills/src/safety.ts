import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const git = promisify(execFile);

/** PROTECT_CORE est actif par défaut ; seule la valeur « false » le coupe. */
export function protectCoreEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.PROTECT_CORE?.trim().toLowerCase() !== 'false';
}

export class CoreProtectedError extends Error {
  constructor(path: string) {
    super(`Forge Core est protégé (PROTECT_CORE) : écriture refusée dans « ${path} ».`);
    this.name = 'CoreProtectedError';
  }
}

/** Seuls les fichiers du dossier des skills sont modifiables par Forge tant que la protection est active. */
export function assertWritable(path: string, skillsDir: string, env: Record<string, string | undefined> = process.env): void {
  if (!protectCoreEnabled(env)) return;
  const sep = skillsDir.endsWith('/') ? '' : '/';
  if (!path.startsWith(skillsDir + sep)) throw new CoreProtectedError(path);
}

const slug = (task: string) => task.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'tache';

/**
 * Point de sauvegarde sans toucher à l'arbre de travail : une branche `auto-upgrade/<tâche>-<date>`
 * pointant sur HEAD, ou sur un commit qui contient aussi les changements non validés.
 */
export async function checkpoint(repoRoot: string, task: string, now = new Date()): Promise<string> {
  const run = async (...args: string[]) => (await git('git', args, { cwd: repoRoot })).stdout.trim();
  const stamp = now.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const base = `auto-upgrade/${slug(task)}-${stamp}`;
  const dirty = await run('stash', 'create');
  for (let n = 1; ; n++) {
    const branch = n === 1 ? base : `${base}-${n}`;
    if (await run('branch', '--list', branch)) continue;
    await run('branch', branch, dirty || 'HEAD');
    return branch;
  }
}
