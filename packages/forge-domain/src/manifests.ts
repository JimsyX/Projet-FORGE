import type { ModuleManifest } from '@eco/core';
import { FORGE_MODULES as M } from './types.ts';

const CORE = { [M.core]: '^1.0.0' };
const forge = (m: Omit<ModuleManifest, 'apps' | 'kind'> & { kind?: ModuleManifest['kind'] }): ModuleManifest => ({
  kind: 'module',
  apps: ['forge'],
  ...m,
});

/**
 * Manifestes des modules de Forge : légers, toujours en mémoire.
 * Le code de chaque module n'est chargé qu'à son activation.
 */
export const MANIFESTS = {
  core: forge({ id: M.core, name: 'Forge Core', version: '1.0.0', icon: '🔥', description: 'Projets, catalogues, questionnaire et plan technique. Le socle de Forge.' }),

  ai: forge({
    id: M.ai,
    name: 'Forge AI',
    version: '1.0.0',
    icon: '🧠',
    description: 'Assistant de conception. Il fonctionne par règles et connaissances ; l’IA générative n’est qu’un dernier recours, désactivé par défaut.',
    dependencies: {
      ...CORE,
      [M.vision]: '^1.0.0',
      [M.analyse]: '^1.0.0',
      [M.architecture]: '^1.0.0',
      [M.aiDocs]: '^1.0.0',
      [M.versions]: '^1.0.0',
      [M.tests]: '^1.0.0',
      [M.prototypes]: '^1.0.0',
      [M.references]: '^1.0.0',
    },
  }),
  vision: forge({ id: M.vision, parent: M.ai, kind: 'submodule', name: 'Vision', version: '1.0.0', icon: '🔭', description: 'Formule la vision : pitch, objectifs, public, piliers et critères de réussite.', dependencies: CORE }),
  analyse: forge({ id: M.analyse, parent: M.ai, kind: 'submodule', name: 'Analyse', version: '1.0.0', icon: '📊', description: 'Évalue complexité, effort, risques et manques du projet.', dependencies: CORE }),
  architecture: forge({ id: M.architecture, parent: M.ai, kind: 'submodule', name: 'Architecture', version: '1.0.0', icon: '🏗️', description: 'Organise le projet en couches et composants, avec un schéma.', dependencies: CORE }),
  aiDocs: forge({ id: M.aiDocs, parent: M.ai, kind: 'submodule', name: 'Documentations', version: '1.0.0', icon: '📝', description: 'Rédige la documentation du projet (README, guide).', dependencies: CORE }),
  versions: forge({ id: M.versions, parent: M.ai, kind: 'submodule', name: 'Versions', version: '1.0.0', icon: '🏷️', description: 'Feuille de route par versions, numéros de version et journal des changements.', dependencies: CORE }),
  tests: forge({ id: M.tests, parent: M.ai, kind: 'submodule', name: 'Tests', version: '1.0.0', icon: '✅', description: 'Plan de tests adapté au type de projet.', dependencies: CORE }),
  prototypes: forge({ id: M.prototypes, parent: M.ai, kind: 'submodule', name: 'Prototypes', version: '1.0.0', icon: '🧪', description: 'Découpe le projet en prototype puis en étapes livrables.', dependencies: CORE }),
  references: forge({ id: M.references, parent: M.ai, kind: 'submodule', name: 'Références', version: '1.0.0', icon: '📚', description: 'Bibliothèque de références fiables pour chaque technologie.', dependencies: CORE }),

  builder: forge({ id: M.builder, name: 'Forge Builder', version: '1.0.0', icon: '🛠️', description: 'Plan de construction et squelette du projet, prêt à être assemblé sans code.', dependencies: { ...CORE, [M.data]: '^1.0.0' } }),
  data: forge({ id: M.data, name: 'Forge Data', version: '1.0.0', icon: '🗃️', description: 'Modèles de données sans code : collections, champs, validation.', dependencies: CORE }),
  update: forge({ id: M.update, name: 'Forge Update', version: '1.0.0', icon: '🔄', description: 'Mises à jour et retours arrière des modules, outils et projets.', dependencies: CORE }),
  network: forge({ id: M.network, name: 'Forge Network', version: '1.0.0', icon: '🌐', description: 'Plan de publication par plateforme et archive portable du projet.', dependencies: CORE }),
  render: forge({ id: M.render, name: 'Forge Render', version: '1.0.0', icon: '🎨', description: 'Accueille les outils d’image, de 3D et de son ; file de tâches à priorités.', dependencies: CORE }),
  security: forge({ id: M.security, name: 'Forge Security', version: '1.0.0', icon: '🛡️', description: 'Audit de projet : secrets, données personnelles, licences, publication.', dependencies: CORE }),
  documentation: forge({ id: M.documentation, name: 'Forge Documentation', version: '1.0.0', icon: '📖', description: 'Documentation de Forge elle-même : chaque module, outil et concept.', dependencies: CORE }),
} satisfies Record<string, ModuleManifest>;
