import { z } from 'zod';

/**
 * Types de permissions vérifiés par Forge Control (voir docs/SECURITY.md §3).
 * Chaque type est séparé : autoriser une modification ne permet pas de supprimer ni de déployer.
 */
export const PERMISSION_KINDS = [
  'project.edit',
  'deps.install',
  'fs.delete',
  'data.migrate',
  'system.exec',
  'deploy',
  'ai.cloud.sensitive',
  'net.download',
  'lab.approve',
  'github.push',
  'module.enable',
  'app.publish',
] as const;
export const PermissionKindSchema = z.enum(PERMISSION_KINDS);
export type PermissionKind = z.infer<typeof PermissionKindSchema>;

/** Ce qu'un module demande, et pourquoi : affiché tel quel dans la demande d'approbation. */
export const PermissionRequestSchema = z.strictObject({
  kind: PermissionKindSchema,
  reason: z.string().min(3, 'expliquer pourquoi la permission est nécessaire'),
  /** Portée facultative, ex. un dossier ou un hôte réseau. */
  scope: z.string().min(1).optional(),
});
export type PermissionRequest = z.infer<typeof PermissionRequestSchema>;
