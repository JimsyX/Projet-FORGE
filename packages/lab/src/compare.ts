// Forge Lab, niveau 2 : comparer les résultats des tests d'une amélioration avec ceux de son commit de départ.
// Ce fichier n'importe rien : il est exécuté tel quel par Node depuis main (.github/scripts/lab-compare.ts),
// dans la construction « Forge Lab » de GitHub. TypeScript « effaçable » seulement.

export type TestOutcome = 'passed' | 'failed' | 'skipped';
/** Identifiant d'un test (fichier › nom complet) → résultat. */
export type TestResults = Record<string, TestOutcome>;

export interface Comparison {
  /** Passait au départ, échoue avec l'amélioration : bloquant. */
  regressions: string[];
  /** Nouveau test qui échoue : bloquant. */
  newFailures: string[];
  /** Échouait déjà au départ et échoue toujours : signalé (ce n'est pas l'amélioration). */
  stillFailing: string[];
  /** Présent au départ, absent avec l'amélioration : signalé. */
  removed: string[];
  /** Passait au départ, ignoré avec l'amélioration : signalé. */
  disabled: string[];
  /** Tests du Core supprimés (sans remplaçant dans le même fichier) ou désactivés : bloquant. */
  weakened: string[];
  /** Nouveaux tests qui passent. */
  added: string[];
  /** Échouait au départ, passe avec l'amélioration. */
  fixed: string[];
  total: { base: number; head: number };
  blocking: boolean;
  /** Raisons du blocage, en mots simples. */
  reasons: string[];
}

const SEP = ' › ';
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Chemin relatif à la racine du dépôt (les deux copies sont dans des dossiers différents). */
function relative(file: string, root: string): string {
  const f = file.replace(/\\/g, '/');
  const r = root.replace(/\\/g, '/').replace(/\/?$/, '/');
  return f.startsWith(r) ? f.slice(r.length) : f;
}

/** Résultats du rapport JSON de Vitest (`--reporter=json`). */
export function fromVitest(json: unknown, root = ''): TestResults {
  const out: TestResults = {};
  if (!isObj(json)) throw new Error('rapport Vitest illisible');
  for (const file of list(json['testResults'])) {
    if (!isObj(file)) continue;
    const name = relative(str(file['name']), root);
    for (const t of list(file['assertionResults'])) {
      if (!isObj(t)) continue;
      const status = str(t['status']);
      const outcome: TestOutcome = status === 'passed' ? 'passed' : status === 'failed' ? 'failed' : 'skipped';
      out[`${name}${SEP}${str(t['fullName']) || str(t['title'])}`] = outcome;
    }
  }
  return out;
}

/** Résultats du rapport JSON de Playwright (`--reporter=json`). */
export function fromPlaywright(json: unknown): TestResults {
  const out: TestResults = {};
  if (!isObj(json)) throw new Error('rapport Playwright illisible');
  const walk = (suite: unknown, path: string[], file: string) => {
    if (!isObj(suite)) return;
    const f = str(suite['file']) || file;
    const title = str(suite['title']);
    const here = title && title !== f ? [...path, title] : path;
    for (const spec of list(suite['specs'])) {
      if (!isObj(spec)) continue;
      for (const t of list(spec['tests'])) {
        if (!isObj(t)) continue;
        const status = str(t['status']);
        const outcome: TestOutcome = status === 'expected' || status === 'flaky' ? 'passed' : status === 'skipped' ? 'skipped' : 'failed';
        const project = str(t['projectName']);
        out[[f, ...here, str(spec['title'])].join(SEP) + (project ? ` [${project}]` : '')] = outcome;
      }
    }
    for (const child of list(suite['suites'])) walk(child, here, f);
  };
  for (const suite of list(json['suites'])) walk(suite, [], '');
  return out;
}

/** Le fichier d'un test, d'après son identifiant. */
const fileOf = (id: string) => id.split(SEP)[0]!;

/**
 * Compare les résultats de l'amélioration (`head`) avec ceux de son commit de départ (`base`).
 * `isCore` : ce fichier de test protège-t-il le Core ? Ses tests ne peuvent être ni supprimés ni désactivés.
 */
export function compareResults(base: TestResults, head: TestResults, isCore: (file: string) => boolean = () => false): Comparison {
  const c: Comparison = { regressions: [], newFailures: [], stillFailing: [], removed: [], disabled: [], weakened: [], added: [], fixed: [], total: { base: Object.keys(base).length, head: Object.keys(head).length }, blocking: false, reasons: [] };
  for (const [id, before] of Object.entries(base)) {
    const after = head[id];
    if (after === undefined) c.removed.push(id);
    else if (before === 'passed' && after === 'failed') c.regressions.push(id);
    else if (before === 'passed' && after === 'skipped') c.disabled.push(id);
    else if (before === 'failed' && after === 'failed') c.stillFailing.push(id);
    else if (before === 'failed' && after === 'passed') c.fixed.push(id);
  }
  for (const [id, after] of Object.entries(head)) {
    if (id in base) continue;
    if (after === 'failed') c.newFailures.push(id);
    else if (after === 'passed') c.added.push(id);
  }
  // Renommer un test n'est pas l'affaiblir : seules les pertes nettes d'un fichier comptent.
  for (const file of new Set(c.removed.map(fileOf))) {
    const gone = c.removed.filter((id) => fileOf(id) === file);
    if (isCore(file) && gone.length > c.added.filter((id) => fileOf(id) === file).length) c.weakened.push(...gone);
  }
  c.weakened.push(...c.disabled.filter((id) => isCore(fileOf(id))));
  for (const k of ['regressions', 'newFailures', 'stillFailing', 'removed', 'disabled', 'weakened', 'added', 'fixed'] as const) c[k].sort();
  if (c.regressions.length) c.reasons.push(`${c.regressions.length} test(s) qui passaient échouent maintenant`);
  if (c.newFailures.length) c.reasons.push(`${c.newFailures.length} nouveau(x) test(s) en échec`);
  if (c.weakened.length) c.reasons.push(`${c.weakened.length} test(s) du Core supprimé(s) ou désactivé(s)`);
  if (c.total.head === 0) c.reasons.push('aucun résultat de test pour l’amélioration');
  c.blocking = c.reasons.length > 0;
  return c;
}

/** Résumé lisible (Markdown), pour la page de la construction et pour Forge. */
export function comparisonMarkdown(c: Comparison, label: string): string {
  const section = (title: string, ids: string[], max = 30) =>
    ids.length ? [`**${title} (${ids.length})**`, ...ids.slice(0, max).map((id) => `- \`${id.replace(/`/g, "'")}\``), ...(ids.length > max ? [`- … et ${ids.length - max} autre(s)`] : []), ''] : [];
  return [
    `### ${label} : ${c.blocking ? '❌ bloqué' : '✅ aucune régression'}`,
    '',
    `Tests au départ : ${c.total.base} · avec l’amélioration : ${c.total.head}`,
    ...(c.blocking ? ['', ...c.reasons.map((r) => `- ${r}`)] : []),
    '',
    ...section('Passaient, échouent maintenant', c.regressions),
    ...section('Nouveaux tests en échec', c.newFailures),
    ...section('Tests du Core affaiblis', c.weakened),
    ...section('Supprimés', c.removed),
    ...section('Désactivés', c.disabled),
    ...section('Échouaient déjà au départ', c.stillFailing),
    ...section('Réparés', c.fixed),
    ...section('Nouveaux tests', c.added, 10),
  ].join('\n');
}
