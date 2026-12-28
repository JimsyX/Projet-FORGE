import { Catalog } from '@eco/core';
import { PROJECT_TYPES, READY_TYPES } from './project-types.ts';
import { PUBLISH_TARGETS } from './publish-targets.ts';
import { TECHNOLOGIES } from './technologies.ts';
import { TOOLS } from './tools.ts';

export { PROJECT_TYPES, PUBLISH_TARGETS, READY_TYPES, TECHNOLOGIES, TOOLS };

/** Catalogues indexés (une instance par Forge, pour que les outils puissent être mis à jour). */
export function createCatalogs() {
  return {
    projectTypes: new Catalog(PROJECT_TYPES),
    technologies: new Catalog(TECHNOLOGIES),
    tools: new Catalog(TOOLS),
    publishTargets: new Catalog(PUBLISH_TARGETS),
  };
}

export type ForgeCatalogs = ReturnType<typeof createCatalogs>;
