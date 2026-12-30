import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readRegistry, SKILL_NAME, type SkillEntry } from './registry.ts';
import { runInSandbox, type SandboxOptions } from './sandbox.ts';

/**
 * Exécute les skills à la demande, sans redémarrer Forge. Un skill ne tourne jamais dans le processus de
 * Forge : chaque appel passe par le bac à sable (voir sandbox.ts). Le fichier doit correspondre à l'empreinte
 * approuvée dans le registre, sinon il est refusé.
 */
export class SkillLoader {
  constructor(
    private readonly skillsDir: string,
    private readonly sandbox: SandboxOptions = {},
  ) {}

  async list(): Promise<SkillEntry[]> {
    return (await readRegistry(this.skillsDir)).skills;
  }

  async run(name: string, input?: unknown): Promise<unknown> {
    if (!SKILL_NAME.test(name)) throw new Error(`Nom de skill invalide : « ${name} ».`);
    const entry = (await this.list()).find((s) => s.name === name);
    if (!entry) throw new Error(`Skill inconnu : « ${name} ».`);
    const file = join(this.skillsDir, entry.file);
    const actual = createHash('sha256').update(await readFile(file)).digest('hex');
    if (actual !== entry.sha256) throw new Error(`Skill « ${name} » modifié hors de Forge (empreinte différente) : refusé.`);

    const result = await runInSandbox(file, 'run', input ?? null, this.sandbox);
    if (!result.ok) throw new Error(`Skill « ${name} » en échec : ${result.error}`);
    return result.value;
  }
}
