import { execFile } from 'node:child_process';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface Validation {
  ok: boolean;
  step: 'syntax' | 'selftest' | 'ok';
  output: string;
}

/** Node 22 : --experimental-permission ; Node 23.5+ : --permission. */
function permissionFlag(): string {
  return Number(process.versions.node.split('.')[0]) >= 24 ? '--permission' : '--experimental-permission';
}

function spawn(args: string[], timeoutMs: number): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    // Environnement vidé : aucun secret n'est transmis au code testé.
    execFile(process.execPath, args, { timeout: timeoutMs, env: {}, maxBuffer: 1 << 20 }, (error, stdout, stderr) => {
      const code = error ? ((error as { code?: number }).code ?? 1) : 0;
      resolve({ code: typeof code === 'number' ? code : 1, output: `${stdout}${stderr}`.trim().slice(0, 4000) });
    });
  });
}

/**
 * Valide un skill dans un sous-processus : syntaxe (`node --check`), puis `selfTest()` s'il existe,
 * lancé avec le modèle de permissions de Node (lecture seule du dossier du skill, ni écriture,
 * ni processus enfant, ni travailleur).
 */
export async function validateSkillFile(file: string, timeoutMs = 10_000): Promise<Validation> {
  const syntax = await spawn(['--check', file], timeoutMs);
  if (syntax.code !== 0) return { ok: false, step: 'syntax', output: syntax.output };

  const runner = `const m = await import(${JSON.stringify(pathToFileURL(file).href)});
if (typeof m.run !== 'function') throw new Error('Le skill doit exporter une fonction run().');
if (typeof m.selfTest === 'function') await m.selfTest();`;
  const test = await spawn([permissionFlag(), `--allow-fs-read=${dirname(file)}`, '--input-type=module', '-e', runner], timeoutMs);
  return test.code === 0 ? { ok: true, step: 'ok', output: test.output } : { ok: false, step: 'selftest', output: test.output };
}
