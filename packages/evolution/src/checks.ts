import { checkCode, memoryProbe, validateBlueprint } from '@eco/blueprint';
import { compareVersions, containsSecret, coreChanges, diffVersions, parseVersion, testProblemsIn, vaultChanges, type ZoneMap } from '@eco/core';
import type { BlueprintV1 } from '@eco/contracts';
import type { Check, CheckIssue } from './evolution.ts';

export const BLUEPRINT_FILE = 'forge.blueprint.json';

function parse(text: string | undefined): { doc?: unknown; error?: string } {
  if (text === undefined) return {};
  try {
    return { doc: JSON.parse(text) as unknown };
  } catch (e) {
    return { error: `JSON invalide : ${(e as Error).message}` };
  }
}

/** Le Blueprint proposé est valide (structure et cohérence). */
export function blueprintValidCheck(path = BLUEPRINT_FILE): Check {
  return {
    name: 'Blueprint valide',
    run({ proposed }) {
      const { doc, error } = parse(proposed[path]);
      if (error) return [{ level: 'error', message: error }];
      if (doc === undefined) return [{ level: 'error', message: `${path} est absent` }];
      const r = validateBlueprint(doc);
      return [
        ...r.errors.map((i): CheckIssue => ({ level: 'error', message: `${i.path} : ${i.message}` })),
        ...r.warnings.map((i): CheckIssue => ({ level: 'warning', message: `${i.path} : ${i.message}` })),
      ];
    },
  };
}

const ids = (bp: BlueprintV1, key: 'goals' | 'features' | 'modules') => new Set((bp[key] ?? []).map((x) => x.id));

/**
 * Compatibilité (versionnage sémantique) : la version doit augmenter, et un retrait
 * (objectif, fonctionnalité, module) est un changement incompatible qui demande une version majeure
 * (ou mineure tant que le projet est en 0.x). L'identité et la marque ne changent jamais.
 */
export function compatibilityCheck(path = BLUEPRINT_FILE): Check {
  return {
    name: 'Compatibilité des versions',
    run({ base, proposed }) {
      const before = validateBlueprint(parse(base[path]).doc).blueprint;
      const after = validateBlueprint(parse(proposed[path]).doc).blueprint;
      if (!before || !after) return [];
      const issues: CheckIssue[] = [];
      if (after.identity.id !== before.identity.id) issues.push({ level: 'error', message: 'l’identifiant du projet ne peut pas changer' });
      if (after.identity.brand !== before.identity.brand) issues.push({ level: 'error', message: 'la marque d’un projet ne peut pas changer (isolation des données)' });

      if (compareVersions(after.version, before.version) <= 0) {
        issues.push({ level: 'error', message: `la version doit augmenter (actuellement ${before.version}, proposée ${after.version})` });
        return issues;
      }
      const removed = (['goals', 'features', 'modules'] as const).flatMap((k) => [...ids(before, k)].filter((id) => !ids(after, k).has(id)));
      const bump = diffVersions(before.version, after.version);
      const major0 = parseVersion(before.version)?.major === 0;
      const breakingOk = bump === 'major' || (major0 && bump === 'minor');
      if (removed.length && !breakingOk) {
        issues.push({
          level: 'error',
          message: `retrait de ${removed.join(', ')} : changement incompatible, version ${major0 ? 'mineure (0.x)' : 'majeure'} requise`,
        });
      }
      const added = (['features', 'modules'] as const).flatMap((k) => [...ids(after, k)].filter((id) => !ids(before, k).has(id)));
      if (added.length && bump === 'patch') {
        issues.push({ level: 'warning', message: `ajout de ${added.join(', ')} : une version mineure serait plus juste` });
      }
      return issues;
    },
  };
}

/** Les modules Forge demandés existent et sont installés dans une version compatible. */
export function installedModulesCheck(installed: () => Record<string, string>, path = BLUEPRINT_FILE): Check {
  return {
    name: 'Modules installés',
    async run({ proposed }) {
      const bp = validateBlueprint(parse(proposed[path]).doc).blueprint;
      if (!bp) return [];
      const r = await checkCode(bp, memoryProbe(proposed), { installedModules: installed() });
      return r.errors.filter((e) => e.code.startsWith('code.module')).map((e): CheckIssue => ({ level: 'error', message: e.message }));
    },
  };
}

/** Aucun fichier ajouté ou modifié ne contient de secret (clé, mot de passe, jeton). */
export function noSecretsCheck(): Check {
  return {
    name: 'Aucun secret dans les fichiers',
    run({ proposed, diff }) {
      return diff.files
        .filter((f) => f.status !== 'removed' && containsSecret(proposed[f.path] ?? ''))
        .map((f): CheckIssue => ({ level: 'error', message: `${f.path} contient une valeur qui ressemble à un secret : range-la dans le coffre-fort et utilise une référence secret://` }));
    },
  };
}

/** Les fichiers de données modifiés sont lisibles (JSON aujourd'hui). */
export function syntaxCheck(): Check {
  return {
    name: 'Syntaxe des fichiers',
    run({ proposed, diff }) {
      const issues: CheckIssue[] = [];
      for (const f of diff.files) {
        if (f.status === 'removed' || !/\.json$/i.test(f.path)) continue;
        try {
          JSON.parse(proposed[f.path] ?? '');
        } catch (e) {
          issues.push({ level: 'error', message: `${f.path} : JSON invalide (${(e as Error).message})` });
        }
      }
      return issues;
    },
  };
}

/**
 * Le Blueprint correspond-il aux fichiers (composants, suites de tests, dépendances) ?
 * Simples conseils : on peut décrire un composant avant d'écrire son code.
 */
export function codeConsistencyCheck(path = BLUEPRINT_FILE): Check {
  return {
    name: 'Cohérence Blueprint ↔ fichiers',
    async run({ proposed }) {
      const bp = validateBlueprint(parse(proposed[path]).doc).blueprint;
      if (!bp) return [];
      const r = await checkCode(bp, memoryProbe(proposed));
      return [...r.errors, ...r.warnings].map((i): CheckIssue => ({ level: 'warning', message: `${i.path} : ${i.message}` }));
    },
  };
}

/**
 * Zones (dogfooding) : pour le projet « Forge » lui-même, le coffre (permissions, clés, mises à jour, garde,
 * dépendances…) ne change jamais depuis Forge : c'est une erreur bloquante, quel que soit l'auteur. Le Core
 * ouvert peut changer : c'est signalé.
 */
export function zonesCheck(map: ZoneMap): Check {
  return {
    name: 'Zones (coffre fermé)',
    run({ diff }) {
      const files = diff.files.map((f) => ({ path: f.path }));
      return [
        ...vaultChanges(files, map).map((v): CheckIssue => ({ level: 'error', message: `${v.path} : au coffre de Forge, modification impossible depuis Forge (${v.reason})` })),
        ...coreChanges(files, map).map((v): CheckIssue => ({ level: 'warning', message: `${v.path} : Core ouvert, à relire attentivement` })),
      ];
    },
  };
}

/** Les tests du Core restent là : en supprimer ou en désactiver un est une erreur bloquante. */
export function coreTestsCheck(map: ZoneMap): Check {
  return {
    name: 'Tests du Core gardés',
    run({ base, proposed }) {
      return testProblemsIn(base, proposed, map).map((message): CheckIssue => ({ level: 'error', message }));
    },
  };
}

/** Contrôles standard d'un projet décrit par un Blueprint. */
export function blueprintChecks(options: { installedModules?: () => Record<string, string>; path?: string } = {}): Check[] {
  return [
    blueprintValidCheck(options.path),
    compatibilityCheck(options.path),
    noSecretsCheck(),
    syntaxCheck(),
    codeConsistencyCheck(options.path),
    ...(options.installedModules ? [installedModulesCheck(options.installedModules, options.path)] : []),
  ];
}
