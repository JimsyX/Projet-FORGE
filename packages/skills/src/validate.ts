import { execFile } from 'node:child_process';
import { runInSandbox, type SandboxOptions } from './sandbox.ts';

export interface Validation {
  ok: boolean;
  step: 'syntax' | 'selftest' | 'ok';
  output: string;
}

/**
 * Valide un skill avant son inscription : syntaxe (`node --check`), puis `selfTest()` s'il existe,
 * dans le même bac à sable que l'exécution réelle.
 */
export async function validateSkillFile(file: string, options: SandboxOptions = {}): Promise<Validation> {
  const syntax = await new Promise<{ code: number; output: string }>((resolve) =>
    execFile(process.execPath, ['--check', file], { timeout: options.timeoutMs ?? 10_000, env: {} }, (error, stdout, stderr) =>
      resolve({ code: error ? 1 : 0, output: `${stdout}${stderr}`.trim().slice(0, 4000) }),
    ),
  );
  if (syntax.code !== 0) return { ok: false, step: 'syntax', output: syntax.output };

  const test = await runInSandbox(file, 'selftest', null, options);
  return test.ok ? { ok: true, step: 'ok', output: test.log } : { ok: false, step: 'selftest', output: `${test.error}\n${test.log}`.trim() };
}
