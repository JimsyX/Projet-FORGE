/**
 * @eco/ai-hub — Intelligence Hub (docs/AI_ARCHITECTURE.md).
 * classer (sensibilité) → appliquer la politique → filtrer → choisir (local d'abord)
 * → demander l'autorisation si nécessaire → appeler, avec repli parmi les moteurs permis.
 */
export * from './types.ts';
export * from './classify.ts';
export * from './catalog.ts';
export * from './engines.ts';
export * from './router.ts';
export * from './policy.ts';
export * from './thoughts.ts';
export * from './signals.ts';
export * from './hub.ts';
export * from './tiers.ts';
