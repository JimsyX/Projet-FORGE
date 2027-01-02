// Forge Lab, niveau 2 (phase 12d) : l'envoi d'une amélioration autorisée sur GitHub, et son suivi.
// L'envoi lui-même est fait par le backend Rust (le jeton GitHub ne quitte jamais le trousseau du système) ;
// ce fichier prépare la demande, calcule son empreinte (la même qu'en Rust) et lit les résultats.
import { PATCH_PATH, sha256Hex, type PatchTree } from './patch.ts';

export const LAB_BRANCH_PREFIX = 'forge/lab/';
/** Une branche de Forge Lab : `forge/lab/` puis des minuscules, chiffres et tirets (même règle en Rust). */
export const LAB_BRANCH = /^forge\/lab\/[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
export const MAX_PUSH_FILES = 200;
export const MAX_PUSH_FILE_BYTES = 1_000_000;

/** Noms des vérifications sur GitHub (construction « Forge Lab » et CI habituelle). */
export const CHECKS = {
  guard: 'Garde du noyau',
  web: 'Web · types, tests, build, parcours complets',
  compare: 'Forge Lab · comparaison',
  apk: 'Forge Lab · APK',
  /** La nouvelle version de Forge, construite sur main après ta fusion (android.yml). */
  release: 'APK Android (téléphones ARM 64 et 32 bits)',
} as const;

const slug = (title: string) =>
  title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '') || 'amelioration';

/** Nom de branche d'une amélioration : son titre, puis le début de l'empreinte du patch autorisé. */
export function labBranch(title: string, sha256: string): string {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('Empreinte invalide.');
  return `${LAB_BRANCH_PREFIX}${slug(title)}-${sha256.slice(0, 8)}`;
}

/** Un fichier envoyé : son contenu, ou `null` pour une suppression. */
export interface PushFile {
  path: string;
  content: string | null;
}

export interface PushRequest {
  /** Commit de départ (40 caractères). */
  base: string;
  branch: string;
  title: string;
  /** Texte de la demande de fusion (rapport de Forge Lab). */
  body: string;
  /** Empreinte du .patch autorisé (niveau 1). */
  sha256: string;
  /** Triés par chemin, sans doublon. */
  files: PushFile[];
}

export interface PushResult {
  branch: string;
  commit: string;
  pr: number;
  url: string;
}

/** Les fichiers qui changent entre l'arbre de départ et l'arbre proposé, triés. */
export function changedFiles(base: PatchTree, next: PatchTree): PushFile[] {
  const paths = [...new Set([...Object.keys(base), ...Object.keys(next)])].sort();
  return paths.filter((p) => base[p] !== next[p]).map((p) => ({ path: p, content: next[p] ?? null }));
}

/** Problèmes d'une demande d'envoi (les mêmes règles sont revérifiées par le backend). */
export function pushProblems(req: PushRequest, allowed: (path: string) => boolean): string[] {
  const problems: string[] = [];
  if (!/^[0-9a-f]{40}$/.test(req.base)) problems.push('commit de départ invalide');
  if (!/^[0-9a-f]{64}$/.test(req.sha256)) problems.push('empreinte invalide');
  if (!LAB_BRANCH.test(req.branch)) problems.push(`nom de branche refusé : ${req.branch}`);
  if (!req.title.trim() || req.title.length > 200 || /[\u0000-\u001f\u007f]/.test(req.title)) problems.push('titre vide, trop long ou avec un caractère de contrôle');
  if (!req.files.length) problems.push('aucun fichier à envoyer');
  if (req.files.length > MAX_PUSH_FILES) problems.push(`trop de fichiers (${req.files.length}, au plus ${MAX_PUSH_FILES})`);
  req.files.forEach((f, i) => {
    if (i > 0 && req.files[i - 1]!.path >= f.path) problems.push('fichiers non triés ou en double');
    if (!PATCH_PATH.test(f.path)) problems.push(`chemin refusé : ${f.path}`);
    else if (!allowed(f.path)) problems.push(`fichier au coffre de Forge : ${f.path}`);
    if (f.content !== null && (f.content.includes('\u0000') || new TextEncoder().encode(f.content).byteLength > MAX_PUSH_FILE_BYTES)) {
      problems.push(`fichier binaire ou trop gros : ${f.path}`);
    }
  });
  return problems;
}

/**
 * Empreinte de la demande d'envoi : commit de départ, branche, titre, texte et chaque fichier.
 * L'autorisation « Envoyer une amélioration sur GitHub » est donnée pour CETTE empreinte : le backend la
 * recalcule et refuse d'envoyer autre chose que ce qui a été montré dans la demande.
 */
export async function pushDigest(req: PushRequest): Promise<string> {
  const lines = ['forge-lab-push/1', req.base, req.branch, req.title, await sha256Hex(req.body), req.sha256];
  for (const f of req.files) lines.push(`${f.path}\t${f.content === null ? '-' : await sha256Hex(f.content)}`);
  return sha256Hex(`${lines.join('\n')}\n`);
}

/** Cible de l'autorisation : le dépôt et l'empreinte de la demande. */
export const pushTarget = (repo: string, digest: string) => `github:${repo}#${digest}`;

/** Texte de la demande de fusion. */
export function prBody(opts: { report: string; sha256: string; base: string; files: PushFile[]; approvedAt: string; core?: string[] }): string {
  return [
    'Amélioration proposée par **Forge Lab** (niveau 2) depuis l’application Forge.',
    '',
    `- Commit de départ : \`${opts.base}\``,
    `- Empreinte du patch autorisé : \`${opts.sha256}\``,
    `- Autorisée le : ${opts.approvedAt}`,
    `- Fichiers (${opts.files.length}${opts.core?.length ? `, dont ${opts.core.length} du Core ouvert` : ', tous de Forge Builder'}) :`,
    ...opts.files.slice(0, 50).map((f) => `  - \`${f.path}\`${f.content === null ? ' (supprimé)' : ''}${opts.core?.includes(f.path) ? ' — **Core ouvert**' : ''}`),
    ...(opts.files.length > 50 ? [`  - … et ${opts.files.length - 50} autre(s)`] : []),
    '',
    '### Rapport de Forge Lab (niveau 1)',
    '',
    opts.report,
    '',
    '---',
    'La Garde du noyau juge cette demande comme venant de Forge : aucun fichier du Core n’est accepté. Les tests tournent sur des machines jetables de GitHub ; rien n’est intégré sans la fusion par un humain (jamais de fusion automatique).',
  ].join('\n');
}

// ── Suivi ────────────────────────────────────────────────────────────────────

/** Ce que le backend lit sur GitHub pour une branche de Forge Lab. */
export interface LabGitHubStatus {
  pr: { number: number; url: string; state: 'open' | 'closed'; merged: boolean; mergeCommit: string | null; head: string } | null;
  checks: { name: string; status: string; conclusion: string | null; url: string }[];
  statuses: { context: string; state: string; description: string }[];
  /**
   * Après ta fusion (12e) : les constructions sur le commit de fusion, et si CETTE application
   * le contient (comparaison avec le commit embarqué à sa construction ; null : impossible à savoir).
   */
  release?: { commit: string; checks: LabGitHubStatus['checks']; installed: boolean | null } | null;
}

export type TrackState = 'ok' | 'fail' | 'running' | 'waiting';

export interface TrackStep {
  id: 'guard' | 'web' | 'compare' | 'apk' | 'merge' | 'built' | 'installed';
  title: string;
  state: TrackState;
  summary: string;
  url?: string;
}

export interface LabTrack {
  /** Où en est l'amélioration. */
  phase: 'en-cours' | 'bloquee' | 'prete' | 'fusionnee' | 'construite' | 'installee' | 'fermee';
  steps: TrackStep[];
}

function checkStep(id: TrackStep['id'], title: string, status: LabGitHubStatus, name: string, labels: { ok: string; fail: string }): TrackStep {
  const runs = status.checks.filter((c) => c.name === name);
  if (!runs.length) return { id, title, state: 'waiting', summary: 'Pas encore lancée.' };
  // Plusieurs exécutions (envoi et demande de fusion) : la plus défavorable compte.
  const failed = runs.find((r) => r.status === 'completed' && !['success', 'skipped', 'neutral'].includes(r.conclusion ?? ''));
  if (failed) return { id, title, state: 'fail', summary: labels.fail, url: failed.url };
  const running = runs.find((r) => r.status !== 'completed');
  if (running) return { id, title, state: 'running', summary: 'En cours sur GitHub…', url: running.url };
  return { id, title, state: 'ok', summary: labels.ok, url: runs[0]!.url };
}

/** Lit l'état d'une amélioration envoyée : vérifications de GitHub, puis ta décision de fusion. */
export function trackLab(status: LabGitHubStatus): LabTrack {
  const guardStatus = status.statuses.find((s) => s.context === CHECKS.guard);
  const guard: TrackStep = !guardStatus
    ? { id: 'guard', title: CHECKS.guard, state: 'waiting', summary: 'Pas encore jugée.' }
    : guardStatus.state === 'success'
      ? { id: 'guard', title: CHECKS.guard, state: 'ok', summary: guardStatus.description || 'Acceptée.' }
      : guardStatus.state === 'pending'
        ? { id: 'guard', title: CHECKS.guard, state: 'running', summary: 'En cours…' }
        : { id: 'guard', title: CHECKS.guard, state: 'fail', summary: guardStatus.description || 'Refusée.' };
  const steps: TrackStep[] = [
    guard,
    checkStep('web', 'Tests et parcours complets', status, CHECKS.web, { ok: 'Tous réussis.', fail: 'Au moins une vérification a échoué.' }),
    checkStep('compare', 'Comparaison avec le départ', status, CHECKS.compare, { ok: 'Aucun test qui passait n’échoue.', fail: 'Un test qui passait échoue, ou un nouveau test échoue.' }),
    checkStep('apk', 'APK « Forge Lab »', status, CHECKS.apk, { ok: 'Prêt à installer à côté de Forge.', fail: 'La construction a échoué.' }),
  ];
  const pr = status.pr;
  const merge: TrackStep = !pr
    ? { id: 'merge', title: 'Ta décision', state: 'waiting', summary: 'Demande de fusion introuvable.' }
    : pr.merged
      ? { id: 'merge', title: 'Ta décision', state: 'ok', summary: 'Fusionnée dans main.', url: pr.url }
      : pr.state === 'closed'
        ? { id: 'merge', title: 'Ta décision', state: 'fail', summary: 'Demande fermée sans fusion.', url: pr.url }
        : { id: 'merge', title: 'Ta décision', state: 'waiting', summary: 'En attente de ta relecture et de ta fusion sur GitHub.', url: pr.url };
  steps.push(merge);
  const checks = steps.slice(0, 4);

  // Jusqu'à la nouvelle version : construite sur main, puis installée (cette application la contient).
  const release = pr?.merged ? status.release : null;
  const built: TrackStep = !pr?.merged
    ? { id: 'built', title: 'Nouvelle version construite', state: 'waiting', summary: 'Après ta fusion.' }
    : !release
      ? { id: 'built', title: 'Nouvelle version construite', state: 'waiting', summary: 'Construction pas encore visible.' }
      : checkStep('built', 'Nouvelle version construite', { ...status, checks: release.checks }, CHECKS.release, {
          ok: 'Le nouvel APK de Forge est prêt (page « Actions » › Android sur GitHub).',
          fail: 'La construction de la nouvelle version a échoué.',
        });
  const installed: TrackStep = !pr?.merged
    ? { id: 'installed', title: 'Installée', state: 'waiting', summary: 'Après la construction.' }
    : release?.installed === true
      ? { id: 'installed', title: 'Installée', state: 'ok', summary: 'Cette application contient l’amélioration.' }
      : release?.installed === false
        ? { id: 'installed', title: 'Installée', state: 'waiting', summary: 'Pas encore sur cet appareil : installe la nouvelle version.' }
        : { id: 'installed', title: 'Installée', state: 'waiting', summary: 'Impossible à savoir pour cette application (construite à partir d’un commit inconnu de GitHub).' };
  steps.push(built, installed);

  const phase: LabTrack['phase'] = pr?.merged
    ? installed.state === 'ok'
      ? 'installee'
      : built.state === 'ok'
        ? 'construite'
        : 'fusionnee'
    : pr?.state === 'closed'
      ? 'fermee'
      : checks.some((s) => s.state === 'fail')
        ? 'bloquee'
        : checks.every((s) => s.state === 'ok')
          ? 'prete'
          : 'en-cours';
  return { phase, steps };
}
