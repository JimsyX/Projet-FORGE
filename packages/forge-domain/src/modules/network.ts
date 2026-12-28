import type { ModuleDefinition } from '@eco/core';
import { livePlan } from '../live.ts';
import { MANIFESTS } from '../manifests.ts';
import { FORGE_MODULES as M, type Blueprint, type PublishTarget } from '../types.ts';
import type { VirtualFile } from './builder.ts';
import type { ForgeCoreAPI } from './core.ts';

export interface PublishStep {
  target: PublishTarget;
  steps: string[];
  /** Un connecteur est branché : la publication peut être automatique. */
  automated: boolean;
}

/** Connecteur de publication vers une plateforme (hébergeur, store…). */
export interface Publisher {
  targetId: string;
  label: string;
  publish(files: VirtualFile[], meta: { name: string; version: string }): Promise<{ url?: string; message: string }>;
}

export interface ForgeNetworkAPI {
  targets(): PublishTarget[];
  publishPlan(bp: Blueprint): PublishStep[];
  registerPublisher(publisher: Publisher): void;
  publish(targetId: string, files: VirtualFile[], meta: { name: string; version: string }): Promise<{ url?: string; message: string }>;
  /** Archive portable du projet (JSON) : toujours disponible, sans service externe. */
  bundle(files: VirtualFile[]): string;
}

const definition: ModuleDefinition<ForgeNetworkAPI> = {
  manifest: MANIFESTS.network,
  setup(ctx) {
    const core = ctx.use<ForgeCoreAPI>(M.core);
    const publishers = new Map<string, Publisher>();

    return {
      targets: () => core.catalogs.publishTargets.all(),
      publishPlan(bp) {
        return livePlan(bp).publishTargets.map(({ item }) => ({
          target: item,
          automated: publishers.has(item.id),
          steps: [
            'Audit Forge Security sans alerte critique',
            ...item.requirements.map((r) => `Préparer : ${r}`),
            publishers.has(item.id) ? `Publication automatique via ${publishers.get(item.id)?.label}` : 'Publication guidée pas à pas',
          ],
        }));
      },
      registerPublisher(p) {
        publishers.set(p.targetId, p);
      },
      async publish(targetId, files, meta) {
        const p = publishers.get(targetId);
        if (!p) throw new Error(`Aucun connecteur de publication pour « ${targetId} » : suis la publication guidée.`);
        return p.publish(files, meta);
      },
      bundle: (files) => JSON.stringify({ $forgeBundle: 1, files }, null, 2),
    };
  },
};

export default definition;
