import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Rien ne part vers Forge, BoréalFX, Prisme, Shield ou Hope tant que `main` n'est pas au vert (ADR-192). */
const dir = resolve(import.meta.dirname, '../../.github/workflows');
const PUBLISHES = /gh release (create|upload|edit|delete)|action-gh-release|gh-pages|deploy-pages|(npm|pnpm|cargo) publish/;
const LOCK = 'Attendre que main soit au vert';
const ONLY_MAIN = "if: github.ref == 'refs/heads/main'";

/** Les étapes d'un fichier, dans l'ordre, avec leur travail. */
function steps(text: string) {
  let job = '';
  const all: { job: string; text: string }[] = [];
  for (const line of text.split('\n')) {
    const name = /^ {2}([\w-]+):\s*$/.exec(line);
    if (name) job = name[1]!;
    if (/^ {6}- /.test(line)) all.push({ job, text: '' });
    const last = all.at(-1);
    if (last) last.text += `${line}\n`;
  }
  return all;
}

describe('publication', () => {
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
  const found = files.flatMap((file) => {
    const all = steps(readFileSync(resolve(dir, file), 'utf8'));
    return all.map((step, i) => ({ file, step, before: all.slice(0, i).filter((s) => s.job === step.job) }));
  });
  const publishing = found.filter(({ step }) => PUBLISHES.test(step.text));

  it('chaque publication attend la réussite des vérifications de main', () => {
    expect(publishing.length).toBeGreaterThanOrEqual(2);
    for (const { file, step, before } of publishing) {
      const where = `${file} · ${step.job}`;
      expect(step.text, where).toContain(ONLY_MAIN);
      const lock = before.find((s) => s.text.includes(LOCK))?.text ?? '';
      expect(lock, `${where} : publie sans attendre`).toContain(ONLY_MAIN);
      expect(lock, where).toMatch(/--workflow ci\.yml --commit "\$GITHUB_SHA"/);
      expect(lock, where).toContain('"completed success") echo "main est au vert."; exit 0');
      // Ni réussite, ni fin à temps : on s'arrête.
      expect(lock.match(/exit 1\b/g)?.length, where).toBe(2);
      expect(lock, where).not.toContain('continue-on-error');
    }
  });
});
