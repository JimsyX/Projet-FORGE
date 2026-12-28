import { z } from 'zod';
import { AGENT_ROLES } from './common.ts';

/**
 * Contrats de l'Intelligence Hub (docs/AI_ARCHITECTURE.md §4).
 * La confidentialité est une contrainte absolue : elle filtre les moteurs avant tout score.
 */

/** Du moins au plus sensible. « secret » ne sort jamais, vers aucun moteur. */
export const SENSITIVITIES = ['public', 'internal', 'confidential', 'secret'] as const;
export const SensitivitySchema = z.enum(SENSITIVITIES);
export type Sensitivity = z.infer<typeof SensitivitySchema>;

export const maxSensitivity = (...levels: Sensitivity[]): Sensitivity =>
  levels.reduce<Sensitivity>((a, b) => (SENSITIVITIES.indexOf(b) > SENSITIVITIES.indexOf(a) ? b : a), 'public');

export const ENGINE_LOCATIONS = ['local', 'cloud'] as const;
export const EngineLocationSchema = z.enum(ENGINE_LOCATIONS);
export type EngineLocation = z.infer<typeof EngineLocationSchema>;

export const CAPABILITIES = ['chat', 'code', 'tools', 'vision', 'embeddings', 'json'] as const;
export const CapabilitySchema = z.enum(CAPABILITIES);
export type Capability = z.infer<typeof CapabilitySchema>;

export const ModelInfoSchema = z.strictObject({
  /** Identifiant unique : « ollama:qwen2.5:0.5b », « cloud-x:modele ». */
  id: z.string().min(1),
  /** Fournisseur (adaptateur) qui sert ce modèle. */
  provider: z.string().min(1),
  /** Nom du modèle tel que le fournisseur l'attend. */
  name: z.string().min(1),
  location: EngineLocationSchema,
  capabilities: z.array(CapabilitySchema).min(1),
  contextTokens: z.number().int().positive(),
  /** Niveau estimé (1 à 5), ajustable. */
  quality: z.number().int().min(1).max(5),
  /** Un modèle « preview » peut changer ou disparaître : désactivé sauf choix explicite. */
  stability: z.enum(['stable', 'preview']).default('stable'),
  costPerMTokens: z.strictObject({ input: z.number().nonnegative(), output: z.number().nonnegative() }).optional(),
  requirements: z.strictObject({ memoryGb: z.number().positive() }).optional(),
});
export type ModelInfo = z.infer<typeof ModelInfoSchema>;

export const AI_MODES = ['local-only', 'auto', 'cloud-only'] as const;
export const AIModeSchema = z.enum(AI_MODES);
export type AIMode = z.infer<typeof AIModeSchema>;

/** Politique d'IA d'une marque, surchargeable par projet (un projet ne peut que restreindre le mode). */
export const AIPolicySchema = z.strictObject({
  mode: AIModeSchema,
  /**
   * Une fois l'IA distante allumée : sensibilités qui partent sans nouvelle demande. Les autres attendent
   * ton accord à chaque envoi. Jamais « secret ».
   */
  allowCloudFor: z
    .array(SensitivitySchema)
    .refine((l) => !l.includes('secret'), 'un secret ne peut jamais être envoyé à une IA distante'),
  allowPreview: z.boolean(),
  maxCostPerTaskUsd: z.number().nonnegative().optional(),
  preferredModels: z.partialRecord(z.enum([...AGENT_ROLES, 'assistant']), z.string().min(1)).optional(),
  /** Sensibilité des données du projet (défaut : « internal »). */
  dataSensitivity: SensitivitySchema.optional(),
});
export type AIPolicy = z.infer<typeof AIPolicySchema>;

/**
 * Au départ, l'IA distante est éteinte (ADR-169). L'allumer demande un accord, et ce qui vient d'un projet
 * (« internal » ou plus) en demande un à chaque envoi.
 */
export const DEFAULT_AI_POLICY: AIPolicy = {
  mode: 'local-only',
  allowCloudFor: ['public'],
  allowPreview: false,
};

/** Ce qu'un projet peut changer à la politique de sa marque. */
export const AIPolicyPatchSchema = AIPolicySchema.partial();
export type AIPolicyPatch = z.infer<typeof AIPolicyPatchSchema>;
