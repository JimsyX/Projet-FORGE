import type { ModuleDefinition } from '@eco/core';
import { hasTag } from '../../blueprint.ts';
import { answerLabels } from '../../labels.ts';
import { livePlan } from '../../live.ts';
import { MANIFESTS } from '../../manifests.ts';
import type { Blueprint } from '../../types.ts';

export interface TestCategory {
  name: string;
  checks: string[];
}

export interface TestsAPI {
  plan(bp: Blueprint): TestCategory[];
}

export function plan(bp: Blueprint): TestCategory[] {
  const t = (tag: string) => hasTag(bp, tag);
  const cats: TestCategory[] = [];
  const push = (name: string, checks: (string | false)[]) => {
    const c = checks.filter((x): x is string => !!x);
    if (c.length) cats.push({ name, checks: c });
  };

  push('Fonctionnel', [
    t('type:game') && 'Le jeu se termine sans blocage (début → fin)',
    t('type:game') && 'Sauvegarde et reprise de partie',
    t('type:website') && 'Tous les liens fonctionnent',
    t('type:engine') && 'Scènes de démonstration rendues sans erreur',
    'Le projet s’ouvre dans une version plus récente de Forge',
  ]);
  push('Audio', [
    t('type:game') && 'Aucune saturation (pics ≤ −1 dBTP)',
  ]);
  push('Performance', [
    (t('realtime') || t('type:engine')) && 'Images par seconde stables sur l’appareil le moins puissant visé',
    t('web') && 'Premier affichage en moins de 2 secondes',
    t('type:model3d') && 'Nombre de polygones adapté à l’usage',
  ]);
  const platforms = answerLabels(bp, 'platforms');
  push('Compatibilité', [
    ...platforms.map((p) => `Test complet sur ${p}`),
    (t('web') || t('platform:web')) && 'Navigateurs : Chrome, Firefox, Safari',
  ]);
  push('Accessibilité', [
    (t('web') || t('type:game')) && 'Contrastes suffisants et texte agrandissable',
    t('web') && 'Navigation complète au clavier',
    t('type:game') && 'Commandes reconfigurables',
  ]);
  push('Sécurité', [
    'Audit Forge Security sans alerte critique',
  ]);
  push('Publication', livePlan(bp).publishTargets.flatMap((p) => p.item.requirements.map((r) => `${p.item.name} : ${r}`)));
  return cats;
}

const definition: ModuleDefinition<TestsAPI> = {
  manifest: MANIFESTS.tests,
  setup: () => ({ plan }),
};

export default definition;
