import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface SkillEntry {
  name: string;
  description: string;
  /** Fichier relatif au dossier des skills. */
  file: string;
  /** Empreinte SHA-256 du code : sert aussi à recharger à chaud quand il change. */
  sha256: string;
  updatedAt: string;
}

export interface SkillRegistry {
  format: 1;
  skills: SkillEntry[];
}

export const REGISTRY_FILE = 'skills_registry.json';
export const SKILL_NAME = /^[a-z][a-z0-9_-]{0,47}$/;

export async function readRegistry(skillsDir: string): Promise<SkillRegistry> {
  try {
    const data = JSON.parse(await readFile(join(skillsDir, REGISTRY_FILE), 'utf8')) as SkillRegistry;
    if (data.format !== 1 || !Array.isArray(data.skills)) throw new Error('format inconnu');
    return data;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { format: 1, skills: [] };
    throw new Error(`${REGISTRY_FILE} illisible : ${(error as Error).message}`);
  }
}

export async function writeRegistry(skillsDir: string, registry: SkillRegistry): Promise<void> {
  const sorted = { ...registry, skills: [...registry.skills].sort((a, b) => a.name.localeCompare(b.name)) };
  await writeFile(join(skillsDir, REGISTRY_FILE), `${JSON.stringify(sorted, null, 2)}\n`);
}
