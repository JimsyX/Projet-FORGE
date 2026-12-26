// Forge Lab, niveau 2 (phase 12d, décision N-2) : une branche envoyée par Forge (« forge/… ») ne déclenche
// jamais une construction qui utilise un secret. Avec un jeton sans le droit « Workflows », Forge ne peut pas
// non plus modifier ces fichiers : les clés de signature restent hors de portée sans être déplacées.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../.github/workflows');
const WORKFLOWS = readdirSync(DIR)
  .filter((f) => /\.ya?ml$/.test(f))
  .map((f) => ({ file: f, text: readFileSync(join(DIR, f), 'utf8').replace(/^\s*#.*$/gm, '') }));

/** Les secrets utilisés (le jeton automatique de GitHub, propre à chaque construction, n'en est pas un). */
const secretsOf = (text: string) => [...text.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]!).filter((s) => s !== 'GITHUB_TOKEN');

/** Le bloc « on: » (déclencheurs) du workflow. */
function triggers(text: string): string {
  const m = /^on:\s*\n((?:[ \t]+.*\n|\s*\n)*)/m.exec(text);
  if (!m) throw new Error('bloc « on: » introuvable');
  return m[1]!;
}

/** Les motifs de branches d'un déclencheur « push » (null : toutes les branches). */
function pushBranches(on: string): string[] | null {
  const push = /^ {2}push:\s*\n((?: {4,}.*\n)*)/m.exec(on);
  if (!push) return [];
  const block = push[1]!;
  const inline = /branches:\s*\[(.*)\]/.exec(block);
  if (inline) return inline[1]!.split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, ''));
  const list = /branches:\s*\n((?: {6,}- .*\n)*)/.exec(block);
  if (list) return [...list[1]!.matchAll(/- ['"]?([^'"\n]+)['"]?/g)].map((x) => x[1]!.trim());
  return null;
}

/** Motif de branche de GitHub → expression régulière. */
const glob = (p: string) => new RegExp(`^${p.replace(/[.+?^${}()|\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*')}$`);

const FORGE_BRANCH = 'forge/lab/amelioration-0a1b2c3d';

describe('Constructions GitHub et branches de Forge (forge/…)', () => {
  it('les motifs de branches sont bien lus', () => {
    expect(pushBranches('  push:\n    branches: [main, \'claude/**\']\n')).toEqual(['main', 'claude/**']);
    expect(pushBranches('  push:\n    branches:\n      - main\n      - "forge/**"\n')).toEqual(['main', 'forge/**']);
    expect(pushBranches('  push:\n    paths-ignore: [docs]\n')).toBeNull();
    expect(glob('claude/**').test('claude/x/y')).toBe(true);
    expect(glob('forge/*').test(FORGE_BRANCH)).toBe(false);
    expect(glob('**').test(FORGE_BRANCH)).toBe(true);
  });

  for (const { file, text } of WORKFLOWS) {
    const used = secretsOf(text);
    if (!used.length) continue;
    it(`${file} utilise des secrets (${used.join(', ')}) : jamais pour une branche de Forge`, () => {
      const on = triggers(text);
      // Une demande de fusion venant d'une branche du dépôt reçoit les secrets : interdit ici.
      expect(on).not.toMatch(/^ {2}pull_request(_target)?:?/m);
      expect(on).not.toMatch(/^ {2}workflow_run:?/m);
      const branches = pushBranches(on);
      expect(branches, 'un déclencheur « push » sans liste de branches viserait aussi forge/…').not.toBeNull();
      expect(branches!.filter((b) => glob(b).test(FORGE_BRANCH))).toEqual([]);
    });
  }

  it('la CI tourne une seule fois par envoi, sur la demande de fusion que les protections de main regardent', () => {
    const on = triggers(WORKFLOWS.find((w) => w.file === 'ci.yml')!.text);
    // Une branche de travail dans « push » ferait tout tourner deux fois (ADR-154).
    expect(pushBranches(on)).toEqual(['main']);
    expect(on).toMatch(/^ {2}pull_request:\s*$/m);
    // La Garde du noyau ne part que d'une CI lancée par une demande de fusion.
    const guard = WORKFLOWS.find((w) => w.file === 'core-guard.yml')!.text;
    expect(guard).toMatch(/workflows: \[CI\]/);
    expect(guard).toContain("workflow_run.event == 'pull_request'");
  });

  it('la construction Forge Lab : aucun secret, lecture seule, script de comparaison pris sur main', () => {
    const lab = WORKFLOWS.find((w) => w.file === 'forge-lab.yml')!.text;
    expect(lab).not.toMatch(/secrets\./);
    expect(lab).not.toMatch(/:\s*write\b/);
    expect(lab).toMatch(/^permissions:\s*\n\s+contents: read\s*$/m);
    expect(pushBranches(triggers(lab))).toEqual(['forge/lab/**']);
    expect(lab).toMatch(/ref: main[\s\S]*lab-compare\.ts/);
    // APK séparé : autre identifiant, signé avec une clé temporaire.
    expect(lab).toContain('app.ecosysteme.forge.lab');
    expect(lab).not.toMatch(/ANDROID_KEYSTORE/);
  });

  it('les noms des vérifications suivies par Forge existent bien', async () => {
    const { CHECKS } = await import('../../packages/lab/src/level2.ts');
    const all = WORKFLOWS.map((w) => w.text).join('\n');
    for (const name of [CHECKS.web, CHECKS.compare, CHECKS.apk]) expect(all).toContain(`name: ${name}`);
  });
});
