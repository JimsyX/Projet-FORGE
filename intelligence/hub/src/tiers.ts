/**
 * Cascade de modèles à trois niveaux (Model Cascading) : on commence par le rapide, et on passe
 * à l'architecte après deux échecs consécutifs ou pour toute auto-modification de Forge Core.
 * Les niveaux se règlent par variables d'environnement ; la confidentialité reste décidée par le Hub.
 */
export type Tier = 1 | 2 | 3;
export type TierModels = Partial<Record<Tier, string>>;

export const TIER_ENV = { 1: 'MODEL_TIER_1_FAST', 2: 'MODEL_TIER_2_CODE', 3: 'MODEL_TIER_3_ARCHITECT' } as const;
export const ESCALATE_AFTER = 2;

export function tierModelsFromEnv(env: Record<string, string | undefined>): TierModels {
  const models: TierModels = {};
  for (const tier of [1, 2, 3] as const) {
    const name = env[TIER_ENV[tier]]?.trim();
    if (name) models[tier] = name;
  }
  return models;
}

export interface TierTask {
  prompt: string;
  /** Vrai si la tâche modifie Forge Core : elle va directement au niveau 3. */
  selfModifiesCore?: boolean;
  /** Tâche de code : niveau 2 si les échecs n'imposent pas encore le niveau 3. */
  code?: boolean;
}

export type TierCall = (model: string, task: TierTask, tier: Tier) => Promise<string>;

export interface TierResult {
  text: string;
  tier: Tier;
  model: string;
  attempts: number;
}

export class TierExhaustedError extends Error {
  constructor(readonly causes: unknown[]) {
    super(`Cascade de modèles épuisée après ${causes.length} échec(s).`);
    this.name = 'TierExhaustedError';
  }
}

/**
 * La décision de niveau, sans appel : compte les échecs consécutifs et dit quel niveau viser.
 * Partagée par ModelCascade et par le Hub (qui, lui, ne l'applique qu'aux moteurs déjà permis).
 */
export class TierSelector {
  private failures = 0;

  constructor(readonly models: TierModels) {
    if (!models[1] && !models[2] && !models[3]) throw new Error('Aucun modèle configuré : renseigne MODEL_TIER_1_FAST (au moins).');
  }

  /** Échecs consécutifs en cours (remis à zéro au premier succès). */
  get consecutiveFailures(): number {
    return this.failures;
  }

  record(ok: boolean): void {
    this.failures = ok ? 0 : this.failures + 1;
  }

  /** Niveau voulu pour la prochaine tentative, avant repli sur un niveau configuré. */
  wanted(task: Pick<TierTask, 'selfModifiesCore' | 'code'>): Tier {
    if (task.selfModifiesCore || this.failures >= ESCALATE_AFTER) return 3;
    return task.code && this.models[2] ? 2 : 1;
  }

  /** Niveaux à essayer, du voulu au plus proche (d'abord vers le haut, sauf pour le niveau 3). */
  order(task: Pick<TierTask, 'selfModifiesCore' | 'code'>): Tier[] {
    const wanted = this.wanted(task);
    return wanted === 3 ? [3, 2, 1] : wanted === 2 ? [2, 3, 1] : [1, 2, 3];
  }

  /** Le niveau voulu, ou à défaut le plus proche configuré. */
  pick(task: Pick<TierTask, 'selfModifiesCore' | 'code'>): { tier: Tier; model: string } {
    for (const tier of this.order(task)) {
      const model = this.models[tier];
      if (model) return { tier, model };
    }
    throw new Error('Aucun modèle configuré.');
  }
}

export class ModelCascade {
  private readonly selector: TierSelector;

  constructor(
    models: TierModels,
    private readonly call: TierCall,
    private readonly maxAttempts = 4,
  ) {
    this.selector = new TierSelector(models);
  }

  get consecutiveFailures(): number {
    return this.selector.consecutiveFailures;
  }

  async run(task: TierTask): Promise<TierResult> {
    const causes: unknown[] = [];
    for (let attempts = 1; attempts <= this.maxAttempts; attempts++) {
      const { tier, model } = this.selector.pick(task);
      try {
        const text = await this.call(model, task, tier);
        this.selector.record(true);
        return { text, tier, model, attempts };
      } catch (error) {
        causes.push(error);
        this.selector.record(false);
      }
    }
    throw new TierExhaustedError(causes);
  }
}
