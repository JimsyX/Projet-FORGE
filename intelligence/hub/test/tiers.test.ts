import { describe, expect, it } from 'vitest';
import { ModelCascade, TierExhaustedError, tierModelsFromEnv, type TierCall } from '../src/index.ts';

const models = { 1: 'fast', 2: 'code', 3: 'architect' } as const;

describe('cascade de modèles', () => {
  it('lit les niveaux dans l’environnement', () => {
    expect(tierModelsFromEnv({ MODEL_TIER_1_FAST: ' a ', MODEL_TIER_3_ARCHITECT: 'c' })).toEqual({ 1: 'a', 3: 'c' });
  });

  it('commence au niveau 1', async () => {
    const cascade = new ModelCascade(models, async (m) => m);
    expect(await cascade.run({ prompt: 'x' })).toMatchObject({ tier: 1, model: 'fast', attempts: 1 });
  });

  it('passe au niveau 3 après deux échecs consécutifs, puis revient au 1 après un succès', async () => {
    const seen: string[] = [];
    let fails = 2;
    const call: TierCall = async (m) => {
      seen.push(m);
      if (m === 'fast' && fails-- > 0) throw new Error('boom');
      return m;
    };
    const cascade = new ModelCascade(models, call);
    expect(await cascade.run({ prompt: 'x' })).toMatchObject({ tier: 3, attempts: 3 });
    expect(seen).toEqual(['fast', 'fast', 'architect']);
    expect(cascade.consecutiveFailures).toBe(0);
    expect((await cascade.run({ prompt: 'y' })).tier).toBe(1);
  });

  it('envoie une auto-modification de Forge Core directement au niveau 3', async () => {
    const cascade = new ModelCascade(models, async (m) => m);
    expect((await cascade.run({ prompt: 'x', selfModifiesCore: true })).tier).toBe(3);
  });

  it('se replie sur un niveau configuré et s’arrête quand tout échoue', async () => {
    const only1 = new ModelCascade({ 1: 'fast' }, async (m) => m);
    expect((await only1.run({ prompt: 'x', selfModifiesCore: true })).model).toBe('fast');
    const broken = new ModelCascade(models, async () => { throw new Error('non'); }, 3);
    await expect(broken.run({ prompt: 'x' })).rejects.toBeInstanceOf(TierExhaustedError);
  });
});
