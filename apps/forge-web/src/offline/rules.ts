/**
 * Forge dans un navigateur, hors connexion (ADR-179) : ce que le « service worker » garde, et ce qu'il fait de chaque
 * demande. Séparé du worker pour être vérifié sans navigateur.
 */

/** Les fichiers dont le nom porte l'empreinte : le même nom, c'est toujours le même contenu. */
const HASHED = 'assets/';

export type Answer =
  /** Un fichier qui ne change jamais : la copie gardée, sinon le réseau, qui la remplit. */
  | { from: 'kept'; key: string }
  /** Ce qui change d'une version à l'autre : toujours le réseau ; la copie seulement s'il ne répond pas. */
  | { from: 'network'; key: string };

export interface Asked {
  method: string;
  url: string;
  mode: string;
}

/**
 * Que faire de cette demande ? `null` : rien, le navigateur s'en charge comme d'habitude (autre site, envoi, fichier
 * inconnu). `scope` : l'adresse de Forge, terminée par « / ». `files` : ses fichiers.
 */
export function answerFor(asked: Asked, scope: string, files: ReadonlySet<string>): Answer | null {
  if (asked.method !== 'GET' || !asked.url.startsWith(scope)) return null;
  const path = asked.url.slice(scope.length).split(/[?#]/)[0]!;
  if (asked.mode === 'navigate') return path === '' || path === 'index.html' ? { from: 'network', key: 'index.html' } : files.has(path) ? { from: 'network', key: path } : null;
  // Un fichier d'une version plus récente que ce worker en fait partie : son nom suffit.
  if (path.startsWith(HASHED)) return { from: 'kept', key: path };
  return files.has(path) ? { from: 'network', key: path } : null;
}

/** Une réponse à garder : un vrai fichier de Forge, pas une page d'erreur ni l'accueil rendu à sa place. */
export function worthKeeping(key: string, response: { ok: boolean; type: string; headers: { get(name: string): string | null } }): boolean {
  if (!response.ok || response.type !== 'basic') return false;
  return !key.startsWith(HASHED) || !/^text\/html\b/i.test(response.headers.get('content-type') ?? '');
}

/** Les copies d'une version passée. */
export const outdated = (kept: readonly string[], files: ReadonlySet<string>): string[] => kept.filter((path) => !files.has(path));
