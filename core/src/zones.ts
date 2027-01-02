/**
 * Zones de Forge (dogfooding, phase 12 ; Core ouvert : ADR-178) : ce que Forge a le droit de modifier en lui-même.
 *
 *   - Builder : les outils de création (interface, studios, agents, domaine, modules, moteur graphique).
 *   - Core ouvert : le reste du code de Forge qui ne touche ni aux droits, ni aux clés, ni aux mises à jour.
 *     Forge peut proposer de le modifier ; un test de ce code supprimé ou désactivé bloque la proposition.
 *   - Coffre : permissions, clés, mises à jour, confidentialité, isolation, dépendances, et l'arbitre lui-même
 *     (Forge Lab, la garde, cette carte). Forge ne le modifie jamais.
 *
 * Règle de base : un chemin est au coffre sauf s'il est explicitement ailleurs. Un fichier inconnu, un nouveau
 * dossier ou un chemin mal formé est donc fermé. Dans tous les cas, c'est un humain qui fusionne.
 *
 * Ce fichier ne dépend de rien et n'utilise que du TypeScript « effaçable » : la garde GitHub
 * l'exécute tel quel avec Node, depuis la branche main, sans installer de dépendances.
 */

export type Zone = 'vault' | 'core' | 'builder';

export interface ZoneMap {
  format: 2;
  /** Les outils de création : « dossier/ » (tout son contenu) ou « chemin/exact.ext ». Respecte la casse. */
  builder: string[];
  /** Le Core ouvert : même écriture. Forge peut proposer de le modifier, sous le contrôle des tests. */
  core: string[];
  /**
   * Toujours au coffre, même à l'intérieur d'un dossier ouvert : « chemin/exact.ext », « dossier/ » ou « ** /nom »
   * (ce nom de fichier à n'importe quelle profondeur). Comparé sans tenir compte de la casse, pour qu'une
   * variante (« security.md ») ne puisse pas remplacer le fichier protégé sur un disque insensible à la casse.
   */
  protect: string[];
  /** Qui est « Forge » pour la garde GitHub. */
  guard: { forgeBranches: string[]; forgeAuthors: string[] };
}

export interface ZoneVerdict {
  path: string;
  zone: Zone;
  reason: string;
}

/** Un changement de fichier ; `previousPath` pour un renommage (les deux chemins doivent être autorisés). */
export interface FileChange {
  path: string;
  previousPath?: string;
  /** Le fichier disparaît. */
  removed?: boolean;
  /** Les lignes qui changent (différences de GitHub) ; absentes si elles sont trop longues pour être listées. */
  patch?: string;
}

// ── Chemins ──────────────────────────────────────────────────────────────────

/** Raison pour laquelle un chemin est refusé, ou null s'il est bien formé (relatif, « / », sans « . » ni « .. »). */
export function pathProblem(path: string): string | null {
  if (typeof path !== 'string' || path.length === 0) return 'chemin vide';
  if (path.length > 4096) return 'chemin trop long';
  if (/[\u0000-\u001f\u007f\\]/.test(path)) return 'caractère interdit dans le chemin';
  if (path.startsWith('/')) return 'chemin absolu';
  for (const seg of path.split('/')) {
    if (seg === '') return 'segment vide dans le chemin';
    if (seg === '.' || seg === '..') return 'segment « . » ou « .. » dans le chemin';
    if (/[. ]$/.test(seg)) return 'segment terminé par un point ou une espace';
    if (seg.toLowerCase() === '.git') return 'dossier .git';
  }
  return null;
}

function patternProblem(pattern: string): string | null {
  if (typeof pattern !== 'string') return 'motif non textuel';
  const body = pattern.startsWith('**/') ? pattern.slice(3) : pattern.endsWith('/') ? pattern.slice(0, -1) : pattern;
  if (pattern.startsWith('**/') && body.includes('/')) return `« ${pattern} » : après « **/ », un seul nom de fichier`;
  if (body.includes('*')) return `« ${pattern} » : seuls « dossier/ », « chemin exact » et « **/nom » sont acceptés`;
  const p = pathProblem(body);
  return p ? `« ${pattern} » : ${p}` : null;
}

function matches(pattern: string, path: string, ignoreCase: boolean): boolean {
  const pat = ignoreCase ? pattern.toLowerCase() : pattern;
  const p = ignoreCase ? path.toLowerCase() : path;
  if (pat.startsWith('**/')) {
    const name = pat.slice(3);
    return p === name || p.endsWith(`/${name}`);
  }
  if (pat.endsWith('/')) return p.startsWith(pat);
  return p === pat;
}

// ── Carte des zones ──────────────────────────────────────────────────────────

const isStringList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** Lit et vérifie forge.zones.json. Lève une erreur claire si la carte est invalide (la garde refuse alors tout). */
export function parseZoneMap(input: unknown): ZoneMap {
  const o = input as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') throw new Error('carte des zones : objet attendu');
  if (o['format'] !== 2) throw new Error('carte des zones : format 2 attendu');
  const guard = o['guard'] as Record<string, unknown> | undefined;
  if (!isStringList(o['builder']) || !isStringList(o['core']) || !isStringList(o['protect'])) throw new Error('carte des zones : « builder », « core » et « protect » doivent être des listes de chemins');
  if (!guard || !isStringList(guard['forgeBranches']) || !isStringList(guard['forgeAuthors'])) {
    throw new Error('carte des zones : « guard.forgeBranches » et « guard.forgeAuthors » doivent être des listes');
  }
  if (guard['forgeBranches'].length === 0) throw new Error('carte des zones : au moins un préfixe de branche Forge est requis');
  for (const pattern of [...o['builder'], ...o['core'], ...o['protect']]) {
    const problem = patternProblem(pattern);
    if (problem) throw new Error(`carte des zones : ${problem}`);
  }
  for (const pattern of [...o['builder'], ...o['core']]) {
    if (pattern.startsWith('**/')) throw new Error(`carte des zones : « ${pattern} » : Builder et le Core ouvert n'acceptent que des chemins précis`);
  }
  return {
    format: 2,
    builder: [...o['builder']],
    core: [...o['core']],
    protect: [...o['protect']],
    guard: { forgeBranches: [...guard['forgeBranches']], forgeAuthors: [...guard['forgeAuthors']] },
  };
}

/** Zone d'un chemin du dépôt. */
export function zoneOf(path: string, map: ZoneMap): ZoneVerdict {
  const problem = pathProblem(path);
  if (problem) return { path, zone: 'vault', reason: problem };
  const shielded = map.protect.find((p) => matches(p, path, true));
  if (shielded) return { path, zone: 'vault', reason: `fichier protégé (${shielded})` };
  if (map.builder.some((p) => matches(p, path, false))) return { path, zone: 'builder', reason: 'Forge Builder' };
  if (map.core.some((p) => matches(p, path, false))) return { path, zone: 'core', reason: 'Core ouvert' };
  return { path, zone: 'vault', reason: 'au coffre par défaut' };
}

/** Forge peut-il proposer de modifier ce chemin ? */
export const canPropose = (path: string, map: ZoneMap): boolean => zoneOf(path, map).zone !== 'vault';

/** Les chemins d'un changement : un renommage compte pour deux. */
const pathsOf = (c: FileChange): string[] => (c.previousPath !== undefined && c.previousPath !== c.path ? [c.previousPath, c.path] : [c.path]);

const changesIn = (zone: Zone) => (changes: readonly FileChange[], map: ZoneMap): ZoneVerdict[] =>
  changes.flatMap(pathsOf).map((p) => zoneOf(p, map)).filter((v) => v.zone === zone);

/** Les changements qui touchent le coffre : interdits depuis Forge. */
export const vaultChanges = changesIn('vault');
/** Les changements qui touchent le Core ouvert : permis depuis Forge, à relire attentivement. */
export const coreChanges = changesIn('core');

// ── Tests du Core ────────────────────────────────────────────────────────────

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
/** Un test : « it( », « test( », « it.each( »… mais pas « motif.test( » ni « test.describe( ». */
const TEST_CASE = /(?<![.\w$])(?:it|test)(?:\.(?:each|for|concurrent|sequential))*\s*[(`<]/g;
/** Un test ignoré, ou qui fait ignorer les autres (« only »). */
const MUTED = /(?<![.\w$])(?:it|test|describe|suite)(?:\.\w+)*\.(?:skip|only|todo|fixme|skipIf|runIf|fails?)\b|(?<![.\w$])x(?:it|test|describe)\s*\(/g;

const isComment = (line: string) => /^\s*(\/\/|\/?\*)/.test(line);
/** Combien de tests, et combien sont ignorés, dans ces lignes (les commentaires ne comptent pas). */
function countTests(lines: readonly string[]): { cases: number; muted: number } {
  const text = lines.filter((l) => !isComment(l)).join('\n');
  return { cases: [...text.matchAll(TEST_CASE)].length, muted: [...text.matchAll(MUTED)].length };
}

function weaker(path: string, before: readonly string[], after: readonly string[]): string[] {
  const b = countTests(before);
  const a = countTests(after);
  return [
    ...(a.cases < b.cases ? [`${path} : ${b.cases - a.cases} test(s) du Core supprimé(s)`] : []),
    ...(a.muted > b.muted ? [`${path} : ${a.muted - b.muted} test(s) du Core désactivé(s)`] : []),
  ];
}

const isCoreTest = (path: string, map: ZoneMap) => TEST_FILE.test(path) && zoneOf(path, map).zone !== 'builder';

/** Un test du Core supprimé ou désactivé, d'après les différences listées par GitHub. */
export function testProblems(changes: readonly FileChange[], map: ZoneMap): string[] {
  return changes.flatMap((c) => {
    const old = c.previousPath ?? c.path;
    if (!isCoreTest(old, map) && !isCoreTest(c.path, map)) return [];
    if (c.removed) return [`${c.path} : tests du Core supprimés`];
    if (isCoreTest(old, map) && !isCoreTest(c.path, map)) return [`${old} : tests du Core retirés (fichier renommé)`];
    if (c.patch === undefined) return old !== c.path ? [] : [`${c.path} : différences trop longues pour vérifier les tests du Core`];
    const lines = c.patch.split('\n');
    const side = (sign: string) => lines.filter((l) => l.startsWith(sign)).map((l) => l.slice(1));
    return weaker(c.path, side('-'), side('+'));
  });
}

/** La même vérification sur deux versions complètes du code (dans Forge, avant tout envoi). */
export function testProblemsIn(before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>, map: ZoneMap): string[] {
  const plain = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').split('\n');
  return Object.keys(before)
    .filter((p) => before[p] !== after[p] && isCoreTest(p, map))
    .flatMap((p) => (after[p] === undefined ? [`${p} : tests du Core supprimés`] : weaker(p, plain(before[p]!), plain(after[p]!))));
}

// ── Garde GitHub ─────────────────────────────────────────────────────────────

export interface PullRequestInfo {
  headRef: string;
  author: string;
  /** La demande vient d'une copie du dépôt (« fork ») ou d'un dépôt supprimé. */
  fromFork: boolean;
  /** Nombre de fichiers annoncé par GitHub, pour détecter une liste incomplète. */
  changedFiles: number;
}

export interface GuardDecision {
  /** La demande vient de Forge (ou d'une copie du dépôt) : des règles plus strictes s'appliquent. */
  strict: boolean;
  ok: boolean;
  /** Fichiers du coffre touchés (bloquants si strict, à relire par un humain sinon). */
  vault: ZoneVerdict[];
  /** Fichiers du Core ouvert touchés (à relire ; bloquants seulement depuis une copie du dépôt). */
  core: ZoneVerdict[];
  problems: string[];
}

/** Décision de la garde du noyau pour une demande de fusion. */
export function guardDecision(map: ZoneMap, pr: PullRequestInfo, changes: readonly FileChange[]): GuardDecision {
  const strict =
    pr.fromFork ||
    map.guard.forgeAuthors.some((a) => a.toLowerCase() === pr.author.toLowerCase()) ||
    map.guard.forgeBranches.some((prefix) => pr.headRef.startsWith(prefix));
  const vault = vaultChanges(changes, map);
  const core = coreChanges(changes, map);
  const problems: string[] = [];
  if (changes.length < pr.changedFiles) problems.push(`liste des fichiers incomplète (${changes.length} sur ${pr.changedFiles})`);
  if (strict && vault.length) problems.push(`${vault.length} fichier(s) du coffre modifié(s) par une demande venant de Forge`);
  // Le dépôt est public : une copie faite par quelqu'un d'autre n'a pas droit au Core, même ouvert.
  if (pr.fromFork && core.length) problems.push(`${core.length} fichier(s) du Core modifié(s) depuis une copie du dépôt`);
  problems.push(...testProblems(changes, map));
  return { strict, ok: !strict || problems.length === 0, vault, core, problems };
}
