// Forge Lab, niveau 1 (phase 12c) : éprouve une amélioration de Forge en six étapes et présente
// le rapport. Ce fichier est au coffre : le Lab juge les changements, il ne peut pas être modifié par ce qu'il juge.
// Rien du code proposé n'est exécuté ici : les tests de Forge tournent sur GitHub (niveau 2, 12d).
import { globToRegExp, validateBlueprint, type BlueprintV1 } from '@eco/blueprint';
import { zoneOf, type Zone, type ZoneMap } from '@eco/core';
import { BLUEPRINT_FILE, type FileTree, type VerificationReport } from '@eco/evolution';
import { gitDiff, type PatchFile } from './patch.ts';

export type StepStatus = 'ok' | 'warn' | 'fail' | 'waiting';

export interface LabStep {
  n: 1 | 2 | 3 | 4 | 5 | 6;
  title: string;
  status: StepStatus;
  summary: string;
  details: string[];
}

export interface LabImpact {
  components: { id: string; name: string }[];
  /** Suites de tests liées, et pourquoi. Au niveau 2, toute la suite de Forge est exécutée. */
  suites: { id: string; kind: string; why: string }[];
  features: { id: string; name: string }[];
  /** Fichiers modifiés qu'aucun composant du Blueprint ne décrit. */
  outside: string[];
}

export interface LabReport {
  title: string;
  author: string;
  at: string;
  repo: string;
  base: string;
  files: PatchFile[];
  steps: LabStep[];
  impact: LabImpact;
  /** Aucune étape bloquante : l'amélioration peut t’être soumise pour autorisation. */
  ready: boolean;
}

export interface LabInput {
  title: string;
  author: string;
  repo: string;
  /** Version de référence : le commit de Forge téléchargé et son arbre. */
  base: { commit: string; tree: FileTree };
  proposed: FileTree;
  /** Contrôles instantanés d'Evolution sur cette proposition. */
  checks: VerificationReport;
  zones: ZoneMap;
  now: Date;
}

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;

function readBlueprint(text: string | undefined): BlueprintV1 | undefined {
  try {
    return text ? validateBlueprint(JSON.parse(text)).blueprint : undefined;
  } catch {
    return undefined;
  }
}

/** Dossier racine d'un motif (« studio/code/src/** » → « studio/code/ »). */
const rootOf = (glob: string) => {
  const parts = glob.split('/');
  const cut = parts.findIndex((p) => /[*?]/.test(p) || p === 'src' || p === 'test' || p === 'tests');
  return cut > 0 ? `${parts.slice(0, cut).join('/')}/` : null;
};

/** Ce que l'amélioration peut toucher, d'après le Blueprint de la version de référence. */
export function impactOf(blueprintText: string | undefined, changed: string[]): LabImpact {
  const bp = readBlueprint(blueprintText);
  if (!bp || !changed.length) return { components: [], suites: [], features: [], outside: [...changed] };
  const match = (globs: string[] | undefined, path: string) => (globs ?? []).some((g) => globToRegExp(g).test(path));
  const components = (bp.architecture?.components ?? []).filter((c) => changed.some((p) => match(c.paths, p)));
  const roots = new Set(components.flatMap((c) => (c.paths ?? []).map(rootOf).filter((r): r is string => r !== null)));
  const suites: LabImpact['suites'] = [];
  for (const s of bp.tests?.suites ?? []) {
    const why = changed.some((p) => match(s.paths, p))
      ? 'fichier de test modifié'
      : s.paths.some((p) => [...roots].some((r) => p.startsWith(r)))
        ? 'même partie de Forge'
        : s.kind === 'e2e' || s.kind === 'integration'
          ? 'parcours complets'
          : null;
    if (why) suites.push({ id: s.id, kind: s.kind, why });
  }
  const direct = new Set(suites.filter((s) => s.why !== 'parcours complets').flatMap((s) => (bp.tests?.suites ?? []).find((x) => x.id === s.id)?.covers ?? []));
  return {
    components: components.map((c) => ({ id: c.id, name: c.name })),
    suites,
    features: (bp.features ?? []).filter((f) => direct.has(f.id)).map((f) => ({ id: f.id, name: f.name })),
    outside: changed.filter((p) => !components.some((c) => match(c.paths, p))),
  };
}

/** Éprouve une amélioration : les six étapes de Forge Lab, jusqu'à l'attente de ton autorisation. */
export function runLab(input: LabInput): LabReport {
  const short = input.base.commit.slice(0, 7);
  const steps: LabStep[] = [];

  steps.push({
    n: 1,
    title: 'Copie de travail',
    status: 'ok',
    summary: `Copie de travail créée à partir du commit ${short} (${plural(Object.keys(input.base.tree).length, 'fichier')}). La version de référence ne change pas.`,
    details: [],
  });

  let files: PatchFile[] = [];
  const apply: string[] = [];
  try {
    files = gitDiff(input.base.tree, input.proposed).files;
  } catch (e) {
    apply.push(e instanceof Error ? e.message : String(e));
  }
  const inZone = (zone: Zone) => files.filter((f) => zoneOf(f.path, input.zones).zone === zone).map((f) => f.path);
  const core = inZone('core');
  for (const p of inZone('vault')) apply.push(`${p} : au coffre de Forge, modification impossible depuis Forge`);
  if (!files.length && !apply.length) apply.push('aucun changement par rapport à la version de référence');
  const added = files.reduce((s, f) => s + f.added, 0);
  const removed = files.reduce((s, f) => s + f.removed, 0);
  steps.push({
    n: 2,
    title: 'Application de l’amélioration',
    status: apply.length ? 'fail' : core.length ? 'warn' : 'ok',
    summary: apply.length ? 'L’amélioration ne peut pas être appliquée telle quelle.' : `${plural(files.length, 'fichier')}${core.length ? `, dont ${core.length} du Core ouvert à relire attentivement` : ' de Forge Builder'} (+${added} −${removed} lignes).`,
    details: [...apply, ...files.map((f) => `${{ added: 'ajouté', removed: 'supprimé', modified: 'modifié' }[f.status]} : ${f.path} (+${f.added} −${f.removed})`)],
  });

  const failed = input.checks.checks.filter((c) => !c.ok);
  const warned = input.checks.checks.filter((c) => c.ok && c.issues.length);
  steps.push({
    n: 3,
    title: 'Contrôles',
    status: failed.length ? 'fail' : warned.length ? 'warn' : 'ok',
    summary: failed.length
      ? `${plural(failed.length, 'contrôle')} à corriger.`
      : `${plural(input.checks.checks.length, 'contrôle')} instantané${input.checks.checks.length > 1 ? 's' : ''} réussi${input.checks.checks.length > 1 ? 's' : ''}. Les tests de Forge ne s’exécutent pas sur cet appareil : ils tourneront sur GitHub (niveau 2).`,
    details: input.checks.checks.flatMap((c) => [`${c.ok ? '✅' : '❌'} ${c.name}`, ...c.issues.map((i) => `   ${i.level === 'error' ? 'Erreur' : 'Attention'} : ${i.message}`)]),
  });

  const impact = impactOf(input.base.tree[BLUEPRINT_FILE], files.map((f) => f.path));
  steps.push({
    n: 4,
    title: 'Fonctionnalités existantes',
    status: files.length ? 'warn' : 'ok',
    summary: files.length
      ? `À confirmer par les tests au niveau 2 : ${plural(impact.suites.length, 'suite')} de tests liée${impact.suites.length > 1 ? 's' : ''}${impact.features.length ? `, fonctionnalités concernées : ${impact.features.map((f) => f.name).join(' ; ')}` : ''}.`
      : 'Rien à vérifier.',
    details: [
      ...impact.components.map((c) => `Partie de Forge touchée : ${c.name}`),
      ...impact.suites.map((s) => `Tests à exécuter : ${s.id} (${s.kind}, ${s.why})`),
      ...impact.outside.map((p) => `Non décrit dans le Blueprint : ${p}`),
    ],
  });

  const blocking = steps.filter((s) => s.status === 'fail');
  const ready = blocking.length === 0;
  steps.push({
    n: 5,
    title: 'Résultats',
    status: ready ? 'ok' : 'fail',
    summary: ready ? 'Prête pour ton autorisation.' : `Bloquée à l’étape ${blocking.map((s) => s.n).join(', ')} : corrige, propose à nouveau, puis éprouve.`,
    details: [],
  });
  steps.push({
    n: 6,
    title: 'Ton autorisation',
    status: ready ? 'waiting' : 'fail',
    summary: ready ? 'En attente de ta décision. Sans ton accord, aucun fichier n’est produit.' : 'Impossible tant que l’amélioration est bloquée.',
    details: [],
  });

  return { title: input.title, author: input.author, at: input.now.toISOString(), repo: input.repo, base: input.base.commit, files, steps, impact, ready };
}

/** Résumé d'une ligne pour l'en-tête du patch. */
export function reportSummary(report: LabReport): string {
  const checks = report.steps.find((s) => s.n === 3)!;
  const tests = report.impact.suites.length;
  return `${report.ready ? 'prête' : 'bloquée'} ; contrôles : ${checks.status === 'fail' ? 'à corriger' : 'réussis'} ; ${plural(tests, 'suite')} de tests à exécuter au niveau 2`;
}
