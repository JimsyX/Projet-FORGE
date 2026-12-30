import { createHash } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Gate } from '@eco/core';
import { readRegistry, SKILL_NAME, writeRegistry } from './registry.ts';
import { assertWritable, checkpoint } from './safety.ts';
import type { SandboxOptions } from './sandbox.ts';
import { validateSkillFile } from './validate.ts';

export interface CreateSkillOptions {
  /** Racine du dépôt Git (pour le point de sauvegarde). */
  repoRoot: string;
  /** Dossier `skills/` (chemin absolu). */
  skillsDir: string;
  /** Forge Control : activer un skill demande l'accord d'un humain (permission « module.enable »). */
  gate: Gate;
  sandbox?: SandboxOptions;
  env?: Record<string, string | undefined>;
  /** Pour les tests : remplace la sauvegarde Git. */
  backup?: (task: string) => Promise<string>;
}

export interface CreateSkillResult {
  name: string;
  created: boolean;
  backupBranch: string;
  sha256: string;
}

export class SkillValidationError extends Error {
  constructor(readonly step: string, readonly output: string) {
    super(`Skill refusé (${step}) : ${output || 'sans détail'}`);
    this.name = 'SkillValidationError';
  }
}

/**
 * Écrit ou met à jour un skill. Ordre : sauvegarde Git → écriture à part → validation dans le bac à sable →
 * accord de Forge Control (humain, lié à l'empreinte exacte du code) → mise en place et inscription au registre.
 * En cas d'échec ou de refus, rien n'a changé.
 */
export async function createOrUpdateSkill(name: string, code: string, description: string, options: CreateSkillOptions): Promise<CreateSkillResult> {
  if (!SKILL_NAME.test(name)) throw new Error(`Nom de skill invalide : « ${name} » (a-z, 0-9, - et _, 48 caractères au plus).`);
  if (!description.trim()) throw new Error('Une description est nécessaire.');

  const { skillsDir, env } = options;
  const file = `${name}.mjs`;
  const target = join(skillsDir, file);
  const candidate = join(skillsDir, `.${name}.candidate.mjs`);
  assertWritable(target, skillsDir, env);
  assertWritable(candidate, skillsDir, env);

  const registry = await readRegistry(skillsDir);
  const existing = registry.skills.find((s) => s.name === name);
  const backupBranch = await (options.backup ?? ((task) => checkpoint(options.repoRoot, task)))(`skill-${name}`);

  await writeFile(candidate, code);
  try {
    const verdict = await validateSkillFile(candidate, options.sandbox);
    if (!verdict.ok) throw new SkillValidationError(verdict.step, verdict.output);
    await options.gate.authorize({
      kind: 'module.enable',
      target: `skill.${name}`,
      reason: `${existing ? 'Mettre à jour' : 'Activer'} le skill « ${name} » : ${description.trim()}`,
      details: { sha256: createHash('sha256').update(code).digest('hex'), update: Boolean(existing), backupBranch },
    });
    await rename(candidate, target);
  } catch (error) {
    await rm(candidate, { force: true });
    throw error;
  }

  const sha256 = createHash('sha256').update(await readFile(target)).digest('hex');
  const entry = { name, description: description.trim(), file, sha256, updatedAt: new Date().toISOString() };
  registry.skills = [...registry.skills.filter((s) => s.name !== name), entry];
  await writeRegistry(skillsDir, registry);
  return { name, created: !existing, backupBranch, sha256 };
}
