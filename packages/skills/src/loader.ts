import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readRegistry, SKILL_NAME, type SkillEntry } from './registry.ts';

export interface Skill {
  run(input?: unknown): unknown | Promise<unknown>;
  selfTest?(): void | Promise<void>;
}

/**
 * Charge les skills à la demande, sans redémarrer : l'import est lié à l'empreinte du fichier,
 * donc une nouvelle version du code est rechargée, et une version inchangée reste en cache.
 */
export class SkillLoader {
  private cache = new Map<string, { sha256: string; skill: Skill }>();

  constructor(private readonly skillsDir: string) {}

  async list(): Promise<SkillEntry[]> {
    return (await readRegistry(this.skillsDir)).skills;
  }

  async load(name: string): Promise<Skill> {
    if (!SKILL_NAME.test(name)) throw new Error(`Nom de skill invalide : « ${name} ».`);
    const entry = (await this.list()).find((s) => s.name === name);
    if (!entry) throw new Error(`Skill inconnu : « ${name} ».`);
    const cached = this.cache.get(name);
    if (cached?.sha256 === entry.sha256) return cached.skill;

    const file = join(this.skillsDir, entry.file);
    const actual = createHash('sha256').update(await readFile(file)).digest('hex');
    if (actual !== entry.sha256) throw new Error(`Skill « ${name} » modifié hors de Forge (empreinte différente) : refusé.`);

    const module = (await import(`${pathToFileURL(file).href}?v=${entry.sha256}`)) as Partial<Skill>;
    if (typeof module.run !== 'function') throw new Error(`Skill « ${name} » sans fonction run().`);
    const skill = module as Skill;
    this.cache.set(name, { sha256: entry.sha256, skill });
    return skill;
  }

  async run(name: string, input?: unknown): Promise<unknown> {
    return (await this.load(name)).run(input);
  }
}
