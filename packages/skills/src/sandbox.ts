import { execFile } from 'node:child_process';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface SandboxOptions {
  timeoutMs?: number;
  /**
   * Avant Node 25, le modèle de permissions ne coupe pas le réseau : l'exécution est alors refusée,
   * sauf si l'appelant accepte explicitement ce risque.
   */
  allowUnrestrictedNetwork?: boolean;
}

export type SandboxResult = { ok: true; value: unknown; log: string } | { ok: false; error: string; log: string };

export class SandboxUnavailableError extends Error {
  constructor() {
    super('Node ≥ 25 est nécessaire pour couper le réseau d’un skill. Passe allowUnrestrictedNetwork pour l’accepter explicitement.');
    this.name = 'SandboxUnavailableError';
  }
}

const major = () => Number(process.versions.node.split('.')[0]);

/** Le réseau est-il coupé par le modèle de permissions de ce Node ? */
export const networkIsolated = (): boolean => major() >= 25;

const MARK = '\n@@FORGE_SKILL_RESULT@@';
const MAX_OUTPUT = 1 << 20;

const RUNNER = `
const chunks = [];
for await (const c of process.stdin) chunks.push(c);
const { url, mode, input } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
let out;
try {
  const m = await import(url);
  if (typeof m.run !== 'function') throw new Error('Le skill doit exporter une fonction run().');
  if (mode === 'selftest') {
    if (typeof m.selfTest === 'function') await m.selfTest();
    out = { ok: true, value: null };
  } else {
    const value = await m.run(input);
    out = { ok: true, value: value === undefined ? null : JSON.parse(JSON.stringify(value)) };
  }
} catch (e) {
  out = { ok: false, error: String(e && e.message ? e.message : e).slice(0, 2000) };
}
process.stdout.write(${JSON.stringify(MARK)} + JSON.stringify(out));
`;

/**
 * Exécute un skill dans un processus Node séparé, jamais dans celui de Forge : lecture seule du dossier du
 * skill, aucune écriture, aucun processus enfant ni travailleur, aucun réseau (Node ≥ 25), environnement vide
 * (aucun secret), mémoire et durée bornées. Entrée et sortie : JSON.
 */
export function runInSandbox(file: string, mode: 'selftest' | 'run', input: unknown, options: SandboxOptions = {}): Promise<SandboxResult> {
  if (!networkIsolated() && !options.allowUnrestrictedNetwork) return Promise.reject(new SandboxUnavailableError());
  const flag = major() >= 24 ? '--permission' : '--experimental-permission';
  const args = [flag, `--allow-fs-read=${dirname(file)}`, '--max-old-space-size=128', '--disallow-code-generation-from-strings', '--input-type=module', '-e', RUNNER];
  return new Promise((resolve) => {
    const child = execFile(process.execPath, args, { timeout: options.timeoutMs ?? 10_000, env: {}, maxBuffer: MAX_OUTPUT }, (error, stdout, stderr) => {
      const at = stdout.lastIndexOf(MARK);
      const log = `${at < 0 ? stdout : stdout.slice(0, at)}${stderr}`.trim().slice(0, 4000);
      if (at >= 0) {
        try {
          const parsed = JSON.parse(stdout.slice(at + MARK.length)) as { ok: boolean; value?: unknown; error?: string };
          return resolve(parsed.ok ? { ok: true, value: parsed.value, log } : { ok: false, error: parsed.error ?? 'échec', log });
        } catch {
          /* sortie illisible : traitée comme un échec ci-dessous */
        }
      }
      resolve({ ok: false, error: error ? (error.killed ? 'délai dépassé' : error.message.split('\n')[0]!) : 'sortie illisible', log });
    });
    child.stdin?.end(JSON.stringify({ url: pathToFileURL(file).href, mode, input }));
  });
}
