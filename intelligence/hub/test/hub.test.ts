import { describe, expect, it } from 'vitest';
import { DEFAULT_AI_POLICY, type AIPolicy, type ModelInfo } from '@eco/contracts';
import { GateRefusedError, MemoryStorage, type Gate, type GateRequest } from '@eco/core';
import { Control, LOCAL_USER } from '@eco/control';
import {
  anySignal,
  classify,
  describeModel,
  Hub,
  HubRefusal,
  hubProvider,
  nonCommercial,
  parameterBillions,
  PolicyStore,
  PHONE_MODELS,
  PROPOSED_MODELS,
  type ProposedModel,
  route,
  ThoughtFilter,
  withoutThoughts,
  type HubLogEntry,
  type OnText,
  type ProviderAdapter,
  type ProviderRequest,
  type TaskProfile,
  type TierModels,
} from '../src/index.ts';

// ---------------------------------------------------------------- Outils de test

const local = (name: string, extra: Partial<ModelInfo> = {}) => ({ ...describeModel('ollama', name, 'local'), ...extra });
const cloud = (name: string, extra: Partial<ModelInfo> = {}) => ({ ...describeModel('cloud', name, 'cloud'), quality: 5, ...extra }) as ModelInfo;

const profile = (extra: Partial<TaskProfile> = {}): TaskProfile => ({
  agent: 'assistant',
  complexity: 'moyenne',
  needs: ['chat'],
  contextTokens: 2000,
  sensitivity: 'internal',
  latency: 'interactive',
  ...extra,
});

const ALL = new Set(['ollama', 'cloud']);
/** Politique d'essai avec l'IA distante allumée (au départ, elle est éteinte : voir « Politique »). */
const policy = (extra: Partial<AIPolicy> = {}): AIPolicy => ({ ...DEFAULT_AI_POLICY, mode: 'auto', ...extra });

/** Moteur simulé : enregistre tout ce qu'il reçoit. */
function fakeProvider(id: string, location: 'local' | 'cloud', models: string[], behaviour: (r: ProviderRequest) => string | Error = () => 'réponse'): ProviderAdapter & { received: ProviderRequest[]; up: boolean } {
  const p = {
    id,
    label: id,
    location,
    received: [] as ProviderRequest[],
    up: true,
    available: async () => p.up,
    listModels: async () => models.map((m) => ({ ...describeModel(id, m, location), quality: location === 'cloud' ? 5 : 3 }) as ModelInfo),
    async complete(r: ProviderRequest, signal?: AbortSignal, onText?: OnText) {
      p.received.push(r);
      const out = behaviour(r);
      if (out instanceof Error) throw out;
      for (const word of onText ? out.split(/(?<= )/) : []) {
        await Promise.resolve();
        signal?.throwIfAborted();
        onText!(word);
      }
      return { text: out, inputTokens: 10, outputTokens: 5 };
    },
  };
  return p;
}

/** Porte scriptée : répond oui/non et retient les demandes. */
function scriptedGate(answers: boolean[]): Gate & { asked: GateRequest[] } {
  const asked: GateRequest[] = [];
  return {
    asked,
    async authorize(r) {
      asked.push(r);
      if (!answers.shift()) throw new GateRefusedError('refusé', r, 'rejected');
      return 'jeton-unique';
    },
  };
}

/** Un Hub où l'IA distante est déjà allumée (sauf `patch` contraire). */
async function makeHub(providers: ProviderAdapter[], gate: Gate = scriptedGate([]), patch: Partial<AIPolicy> = {}, proposed?: readonly ProposedModel[], tiers?: TierModels) {
  const store = await PolicyStore.open(new MemoryStorage(), { authorize: async () => {} });
  await store.set({ mode: 'auto', ...patch });
  const logs: HubLogEntry[] = [];
  const hub = new Hub({ brand: 'forge', providers, policy: store, gate, ...(proposed && { proposed }), ...(tiers && { tiers }), log: (e) => logs.push(e) });
  return { hub, logs, store };
}

// ---------------------------------------------------------------- Classification

describe('Classification de la sensibilité', () => {
  it('un secret l’emporte sur tout', () => {
    const c = classify([{ text: 'Voici ma clé AIza' + 'x'.repeat(35), label: 'question' }]);
    expect(c.level).toBe('secret');
    expect(c.reasons).toEqual(['secret détecté (question)']);
  });

  it('les données personnelles sont confidentielles', () => {
    for (const text of ['écris à marie.dupont@example.fr', 'appelle le 06 12 34 56 78', 'IBAN FR76 3000 6000 0112 3456 7890 189', 'carte 4111 1111 1111 1111']) {
      expect(classify([{ text }]).level, text).toBe('confidential');
    }
  });

  it('niveau déclaré par défaut et maximum des morceaux', () => {
    expect(classify([{ text: 'Bonjour' }]).level).toBe('internal');
    expect(classify([{ text: 'Bonjour' }], 'public').level).toBe('public');
    expect(classify([{ text: 'a', sensitivity: 'public' }, { text: 'b', sensitivity: 'confidential', label: 'Blueprint' }]).level).toBe('confidential');
  });

  it('le niveau du projet est un minimum : une donnée « interne » d’un projet confidentiel est confidentielle', () => {
    const parts = [
      { text: 'Résume ce projet', sensitivity: 'public' as const, label: 'consigne' },
      { text: '{"name":"Dossier"}', sensitivity: 'internal' as const, label: 'Blueprint du projet' },
    ];
    const c = classify(parts, 'confidential');
    expect(c.level).toBe('confidential');
    expect(c.reasons).toEqual(['données confidentielles du projet (Blueprint du projet)']);
    // Seule une consigne générique (publique) reste publique.
    expect(classify([parts[0]!], 'confidential').level).toBe('public');
    // Un projet public ne baisse pas une donnée marquée interne.
    expect(classify([parts[1]!], 'public').level).toBe('internal');
  });

  it('une version ou une date ne sont pas des données personnelles', () => {
    expect(classify([{ text: 'Passer de 1.2.0 à 1.10.3 le 2026-12-15, 17 modules, 34 tests' }]).level).toBe('internal');
  });
});

describe('Registre des modèles', () => {
  it('estime taille, qualité, capacités et préversions', () => {
    expect(parameterBillions('qwen2.5:0.5b')).toBe(0.5);
    expect(parameterBillions('llama3.2:3b')).toBe(3);
    expect(parameterBillions('x', '494.03M')).toBeCloseTo(0.494);
    const coder = describeModel('ollama', 'qwen2.5-coder:7b', 'local');
    expect(coder.capabilities).toContain('code');
    expect(coder.quality).toBe(3);
    expect(coder.requirements?.memoryGb).toBeGreaterThan(4);
    expect(describeModel('cloud', 'gemini-3-flash-preview', 'cloud').stability).toBe('preview');
    expect(describeModel('ollama', 'nomic-embed-text', 'local').capabilities).toEqual(['embeddings']);
  });
});

// ---------------------------------------------------------------- Routage : sécurité

describe('Routage — règles de confidentialité (jamais contournées)', () => {
  const models = [local('qwen2.5:0.5b'), cloud('grand-modele')];

  it('un secret ne part vers aucun moteur, quel que soit le mode', () => {
    for (const mode of ['local-only', 'auto', 'cloud-only'] as const) {
      const d = route({ profile: profile({ sensitivity: 'secret' }), policy: policy({ mode, allowCloudFor: ['public', 'internal', 'confidential'] }), models, available: ALL, cloudApproved: true });
      expect(d.model).toBeNull();
      expect(d.candidates).toEqual([]);
      expect(d.blocked).toBe('secret');
      expect(d.requiresApproval).toBeUndefined();
    }
  });

  it('une tâche confidentielle reste locale, même si le distant est meilleur', () => {
    const d = route({ profile: profile({ sensitivity: 'confidential', complexity: 'complexe' }), policy: policy(), models, available: ALL });
    expect(d.model?.location).toBe('local');
    expect(d.candidates.every((m) => m.location === 'local')).toBe(true);
    expect(d.rejected).toContainEqual({ model: 'cloud:grand-modele', because: expect.stringContaining('confidentielles') });
  });

  it('confidentielle sans IA locale : rien n’est choisi, une approbation est requise', () => {
    const d = route({ profile: profile({ sensitivity: 'confidential' }), policy: policy(), models: [cloud('grand-modele')], available: ALL });
    expect(d.model).toBeNull();
    expect(d.requiresApproval?.kind).toBe('ai.cloud.sensitive');
  });

  it('en mode « distant uniquement », la confidentialité s’applique quand même', () => {
    const d = route({ profile: profile({ sensitivity: 'confidential' }), policy: policy({ mode: 'cloud-only' }), models, available: ALL });
    expect(d.model).toBeNull();
    expect(d.requiresApproval).toBeDefined();
  });

  it('en mode « local uniquement », aucune demande d’envoi n’est même proposée', () => {
    const d = route({ profile: profile({ sensitivity: 'confidential' }), policy: policy({ mode: 'local-only' }), models: [cloud('grand-modele')], available: ALL });
    expect(d.model).toBeNull();
    expect(d.requiresApproval).toBeUndefined();
  });

  it('ce qui vient d’un projet attend aussi ton accord, à chaque envoi', () => {
    const d = route({ profile: profile({ sensitivity: 'internal' }), policy: policy(), models: [cloud('grand-modele')], available: ALL });
    expect(d.model).toBeNull();
    expect(d.requiresApproval?.reason).toContain('internes');
    expect(route({ profile: profile({ sensitivity: 'internal' }), policy: policy(), models: [cloud('grand-modele')], available: ALL, cloudApproved: true }).model?.id).toBe('cloud:grand-modele');
  });

  it('avec une approbation explicite, le distant devient possible pour du confidentiel (jamais pour un secret)', () => {
    const d = route({ profile: profile({ sensitivity: 'confidential' }), policy: policy(), models: [cloud('grand-modele')], available: ALL, cloudApproved: true });
    expect(d.model?.id).toBe('cloud:grand-modele');
    expect(d.reason).toContain('approuvé');
  });

  it('préversions désactivées par défaut', () => {
    const d = route({ profile: profile({ sensitivity: 'public' }), policy: policy({ mode: 'cloud-only' }), models: [cloud('gemini-3-flash-preview')], available: ALL });
    expect(d.model).toBeNull();
    expect(d.reason).toContain('préversion');
    expect(route({ profile: profile({ sensitivity: 'public' }), policy: policy({ mode: 'cloud-only', allowPreview: true }), models: [cloud('gemini-3-flash-preview')], available: ALL }).model).not.toBeNull();
  });
});

describe('Routage — choix du moteur', () => {
  it('local d’abord en mode automatique', () => {
    const d = route({ profile: profile({ sensitivity: 'public' }), policy: policy(), models: [cloud('grand-modele'), local('llama3.1:8b')], available: ALL });
    expect(d.model?.id).toBe('ollama:llama3.1:8b');
    expect(d.candidates.map((m) => m.id)).toEqual(['ollama:llama3.1:8b', 'cloud:grand-modele']);
    expect(d.reason).toContain('IA locale privilégiée');
  });

  it('élimine moteurs indisponibles, capacités manquantes, contexte trop petit, mémoire et coût', () => {
    const models = [
      local('llama3.1:8b'),
      local('qwen2.5-coder:7b'),
      local('petit:1b', { contextTokens: 512 }),
      local('enorme:70b'),
      cloud('cher', { costPerMTokens: { input: 100, output: 100 } }),
    ];
    const d = route({ profile: profile({ needs: ['chat', 'code'], sensitivity: 'public' }), policy: policy({ maxCostPerTaskUsd: 0.01 }), models, available: new Set(['ollama', 'cloud']), memoryGb: 16 });
    const why = Object.fromEntries(d.rejected.map((r) => [r.model, r.because]));
    expect(d.model?.id).toBe('ollama:qwen2.5-coder:7b');
    expect(why['ollama:llama3.1:8b']).toBe('capacité manquante : code');
    expect(why['ollama:enorme:70b']).toMatch(/capacité|mémoire/);
    expect(why['cloud:cher']).toMatch(/capacité|coût/);
    const down = route({ profile: profile(), policy: policy(), models: [local('llama3.1:8b')], available: new Set() });
    expect(down.model).toBeNull();
    expect(down.reason).toContain('moteur indisponible');
  });

  it('une conversation prend le meilleur modèle de l’appareil, et le distant seulement s’il n’y en a aucun', () => {
    const small = local('qwen3:1.7b');
    const good = local('qwen3.5:4b');
    const far = { ...describeModel('mistral-ia', 'grand-modele', 'cloud'), quality: 5 as const };
    const pick = (models: ModelInfo[], preferredModels?: AIPolicy['preferredModels']) =>
      route({ profile: profile({ agent: 'assistant', sensitivity: 'public', bestLocal: true }), policy: policy({ mode: 'auto', allowCloudFor: ['public'], ...(preferredModels && { preferredModels }) }), models, available: new Set(['ollama', 'mistral-ia']) }).model?.name;
    expect(pick([small, good, far])).toBe('qwen3.5:4b');
    expect(pick([small, far])).toBe('qwen3:1.7b');
    expect(pick([far])).toBe('grand-modele');
    // Ton choix passe devant.
    expect(pick([small, good, far], { assistant: small.id })).toBe('qwen3:1.7b');
  });

  it('modèle préféré pour un rôle', () => {
    const d = route({ profile: profile({ agent: 'architect' }), policy: policy({ preferredModels: { architect: 'ollama:mistral:7b' } }), models: [local('llama3.1:8b'), local('mistral:7b')], available: ALL });
    expect(d.model?.id).toBe('ollama:mistral:7b');
  });
});

// ---------------------------------------------------------------- Hub

describe('Hub', () => {
  it('fonctionne hors ligne avec une IA locale ; le journal ne contient jamais le contenu', async () => {
    const ollama = fakeProvider('ollama', 'local', ['qwen2.5:0.5b'], () => 'Bonjour !');
    const { hub, logs } = await makeHub([ollama]);
    const r = await hub.run({ agent: 'assistant', system: 'Sois bref', parts: [{ text: 'Question très privée sur Luciole' }] });
    expect(r.text).toBe('Bonjour !');
    expect(r.model.location).toBe('local');
    expect(ollama.received[0]?.messages).toEqual([
      { role: 'system', content: 'Sois bref' },
      { role: 'user', content: 'Question très privée sur Luciole' },
    ]);
    expect(logs[0]).toMatchObject({ outcome: 'ok', model: 'ollama:qwen2.5:0.5b', location: 'local', sensitivity: 'internal', inputTokens: 10 });
    expect(JSON.stringify(logs)).not.toContain('Luciole');
  });

  it('un secret n’est jamais envoyé, à aucun moteur', async () => {
    const ollama = fakeProvider('ollama', 'local', ['qwen2.5:0.5b']);
    const remote = fakeProvider('cloud', 'cloud', ['grand-modele']);
    const { hub, logs } = await makeHub([ollama, remote]);
    const err = await hub.run({ agent: 'assistant', parts: [{ text: 'mot de passe = hunter2hunter2' }] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HubRefusal);
    expect((err as HubRefusal).code).toBe('secret');
    expect(ollama.received).toEqual([]);
    expect(remote.received).toEqual([]);
    expect(JSON.stringify(logs)).not.toContain('hunter2');
  });

  it('confidentiel sans IA locale : l’envoi attend ton approbation ; refusé, rien ne part', async () => {
    const remote = fakeProvider('cloud', 'cloud', ['grand-modele']);
    const gate = scriptedGate([false, true]);
    const { hub } = await makeHub([remote], gate);
    const request = { agent: 'analyst' as const, parts: [{ text: 'Client : jean@example.com' }], projectId: 'prj_1' };

    await expect(hub.run(request)).rejects.toMatchObject({ code: 'rejected' });
    expect(remote.received).toEqual([]);
    expect(gate.asked[0]).toMatchObject({ kind: 'ai.cloud.sensitive', target: 'prj_1' });
    expect(JSON.stringify(gate.asked[0])).not.toContain('jean@example.com');

    const r = await hub.run(request);
    expect(r.model.location).toBe('cloud');
    // Le jeton à usage unique accompagne l'envoi : le backend le consomme et revérifie.
    expect(remote.received[0]).toMatchObject({ grant: 'jeton-unique', sensitivity: 'confidential' });
  });

  it('avec la vraie Forge Control : « ai.cloud.sensitive » est toujours demandé, et un agent IA ne peut pas l’approuver', async () => {
    const control = await Control.create({ brand: 'forge', storage: new MemoryStorage() });
    const agent = { kind: 'agent' as const, role: 'analyst' as const, sessionId: 's1' };
    const remote = fakeProvider('cloud', 'cloud', ['grand-modele']);
    const { hub } = await makeHub([remote], control.gate(agent));
    const pending = hub.run({ agent: 'analyst', parts: [{ text: 'IBAN FR76 3000 6000 0112 3456 7890 189' }] });
    await new Promise((r) => setTimeout(r, 0));
    const req = control.pending()[0]!;
    expect(req.kind).toBe('ai.cloud.sensitive');
    expect(() => control.decide(req.id, agent, 'approve')).toThrow();
    control.decide(req.id, LOCAL_USER, 'reject');
    await expect(pending).rejects.toBeInstanceOf(HubRefusal);
    expect(remote.received).toEqual([]);
    expect(control.audit.verify().ok).toBe(true);
  });

  it('repli uniquement vers des moteurs permis', async () => {
    const broken = fakeProvider('ollama', 'local', ['qwen2.5:0.5b'], () => new Error('panne'));
    const remote = fakeProvider('cloud', 'cloud', ['grand-modele']);
    const { hub, logs } = await makeHub([broken, remote]);
    // Public : le distant est permis → repli possible.
    const r = await hub.run({ agent: 'assistant', parts: [{ text: 'idée de jeu', sensitivity: 'public' }] });
    expect(r.model.id).toBe('cloud:grand-modele');
    expect(r.decision.reason).toContain('repli');
    expect(logs.at(-1)?.fallbackFrom).toEqual(['ollama:qwen2.5:0.5b']);
    // Quand plus rien ne peut répondre, la raison du moteur est dite ; le journal ne garde que le nom du modèle.
    const { hub: alone, logs: kept } = await makeHub([broken]);
    await expect(alone.run({ agent: 'assistant', parts: [{ text: 'idée de jeu' }] })).rejects.toThrow('(ollama:qwen2.5:0.5b). Panne.');
    expect(JSON.stringify(kept)).not.toContain('anne.');
    // Données d'un projet, ou confidentielles : le distant n'est pas permis → pas de repli vers lui.
    remote.received.length = 0;
    await expect(hub.run({ agent: 'developer', parts: [{ text: 'export const vies = 3;' }] })).rejects.toMatchObject({ code: 'failed' });
    await expect(hub.run({ agent: 'assistant', parts: [{ text: 'tel 06 12 34 56 78' }] })).rejects.toMatchObject({ code: 'failed' });
    expect(remote.received).toEqual([]);
  });

  describe('cascade de modèles (niveaux)', () => {
    const tiers: TierModels = { 1: 'a', 2: 'b', 3: 'c' };
    const names = (p: { received: ProviderRequest[] }) => p.received.map((r) => r.model);
    const ask = { agent: 'assistant' as const, parts: [{ text: 'idée de jeu', sensitivity: 'public' as const }] };

    it('niveau 1 d’abord ; le niveau 3 après deux échecs consécutifs', async () => {
      const ollama = fakeProvider('ollama', 'local', ['a', 'b', 'c'], (r) => (r.model === 'c' ? 'ok' : new Error('panne')));
      const { hub, logs } = await makeHub([ollama], scriptedGate([]), {}, undefined, tiers);
      const r = await hub.run(ask);
      expect(names(ollama)).toEqual(['a', 'b', 'c']);
      expect(r.tier).toBe(3);
      expect(logs.at(-1)?.tier).toBe(3);
    });

    it('une auto-modification de Forge Core va directement à l’architecte', async () => {
      const ollama = fakeProvider('ollama', 'local', ['a', 'b', 'c']);
      const { hub } = await makeHub([ollama], scriptedGate([]), {}, undefined, tiers);
      expect((await hub.run({ ...ask, selfModifiesCore: true })).model.name).toBe('c');
      expect((await hub.run({ ...ask, parts: [{ text: 'autre idée' }] })).model.name).toBe('a');
    });

    it('ne contourne jamais la confidentialité : un niveau distant non permis n’est pas contacté', async () => {
      const ollama = fakeProvider('ollama', 'local', ['a'], () => new Error('panne'));
      const remote = fakeProvider('cloud', 'cloud', ['c']);
      const { hub } = await makeHub([ollama, remote], scriptedGate([]), {}, undefined, { 1: 'a', 3: 'c' });
      await expect(hub.run({ ...ask, selfModifiesCore: true, parts: [{ text: 'tel 06 12 34 56 78' }] })).rejects.toMatchObject({ code: 'failed' });
      expect(remote.received).toEqual([]);
    });
  });

  it('cache pour les données internes seulement, cloisonné par marque', async () => {
    let n = 0;
    const ollama = fakeProvider('ollama', 'local', ['qwen2.5:0.5b'], () => `réponse ${++n}`);
    const { hub } = await makeHub([ollama]);
    const q = { agent: 'assistant' as const, parts: [{ text: 'Quel moteur pour un jeu 2D ?' }] };
    expect((await hub.run(q)).text).toBe('réponse 1');
    expect((await hub.run(q)).cached).toBe(true);
    const c = { agent: 'assistant' as const, parts: [{ text: 'écrire à a@b.fr' }] };
    await hub.run(c);
    expect((await hub.run(c)).cached).toBe(false);
  });

  it('se branche comme dernier niveau de la chaîne du cœur (sensibilité transmise)', async () => {
    const ollama = fakeProvider('ollama', 'local', ['qwen2.5:0.5b'], () => 'ok');
    const remote = fakeProvider('cloud', 'cloud', ['grand-modele']);
    ollama.up = false;
    const { hub } = await makeHub([ollama, remote]);
    const provider = hubProvider(hub, { agent: 'assistant' });
    expect(await provider.complete({ prompt: 'idée', sensitivity: 'public' })).toBe('réponse');
    await expect(provider.complete({ prompt: 'idée', sensitivity: 'confidential' })).rejects.toBeInstanceOf(HubRefusal);
  });
});

describe('Conversation', () => {
  it('les messages précédents repartent dans l’ordre, sans passer par le cache', async () => {
    let n = 0;
    const ollama = fakeProvider('ollama', 'local', ['qwen3:1.7b'], () => `réponse ${++n}`);
    const { hub } = await makeHub([ollama]);
    const request = {
      agent: 'assistant' as const,
      system: 'Sois bref',
      history: [{ role: 'user' as const, text: 'Je m’appelle Sam.' }, { role: 'assistant' as const, text: 'Enchanté !' }],
      parts: [{ text: 'Comment je m’appelle ?' }],
    };
    expect((await hub.run(request)).text).toBe('réponse 1');
    expect((await hub.run(request)).text).toBe('réponse 2');
    expect(ollama.received[0]?.messages.map((m) => `${m.role}: ${m.content}`)).toEqual(['system: Sois bref', 'user: Je m’appelle Sam.', 'assistant: Enchanté !', 'user: Comment je m’appelle ?']);
  });

  it('un e-mail donné plus tôt compte encore : la suite reste locale ou attend ton accord', async () => {
    const remote = fakeProvider('cloud', 'cloud', ['grand-modele']);
    const gate = scriptedGate([false]);
    const { hub } = await makeHub([remote], gate);
    const history = [{ role: 'user' as const, text: 'Écris à jean@example.com', sensitivity: 'public' as const }];
    await expect(hub.run({ agent: 'assistant', history, parts: [{ text: 'et ajoute merci', sensitivity: 'public' }] })).rejects.toMatchObject({ code: 'rejected' });
    expect(gate.asked).toHaveLength(1);
    expect(remote.received).toEqual([]);
    // Un secret plus haut dans la conversation : rien ne part, nulle part.
    const secret = [{ role: 'user' as const, text: 'mot de passe = hunter2hunter2' }];
    await expect(hub.run({ agent: 'assistant', history: secret, parts: [{ text: 'et ?' }] })).rejects.toMatchObject({ code: 'secret' });
  });

  it('la réponse arrive au fil de l’eau, et s’arrête quand tu le demandes', async () => {
    const ollama = fakeProvider('ollama', 'local', ['qwen3:1.7b'], () => 'une deux trois quatre');
    const { hub, logs } = await makeHub([ollama]);
    const seen: string[] = [];
    const r = await hub.run({ agent: 'assistant', parts: [{ text: 'compte' }] }, undefined, (d) => seen.push(d));
    expect(seen).toEqual(['une ', 'deux ', 'trois ', 'quatre']);
    expect(r).toMatchObject({ text: 'une deux trois quatre', cached: false });

    const stop = new AbortController();
    const partial: string[] = [];
    const stopped = hub.run({ agent: 'assistant', parts: [{ text: 'compte' }] }, stop.signal, (d) => {
      partial.push(d);
      if (partial.length === 2) stop.abort();
    });
    await expect(stopped).rejects.toMatchObject({ name: 'AbortError' });
    expect(partial).toEqual(['une ', 'deux ']);
    expect(logs.map((l) => l.outcome)).toEqual(['ok']);
  });

  it('plusieurs raisons de s’arrêter : la première compte, même déjà arrivée', () => {
    const [mine, late] = [new AbortController(), new AbortController()];
    const both = anySignal(undefined, mine.signal, late.signal);
    expect(both.aborted).toBe(false);
    late.abort('trop long');
    mine.abort('à ta demande');
    expect(both.reason).toBe('trop long');
    expect(anySignal(new AbortController().signal, mine.signal, late.signal).reason).toBe('à ta demande');
  });

  it('une réponse commencée ne continue jamais avec un autre modèle', async () => {
    const broken = { ...fakeProvider('llamacpp', 'local', ['a:7b']), complete: async (_r: ProviderRequest, _s?: AbortSignal, onText?: OnText) => (onText?.('Il était '), Promise.reject(new Error('panne'))) };
    const other = fakeProvider('ollama', 'local', ['b:7b'], () => 'une autre histoire');
    const { hub } = await makeHub([broken, other]);
    const seen: string[] = [];
    await expect(hub.run({ agent: 'assistant', parts: [{ text: 'histoire' }] }, undefined, (d) => seen.push(d))).rejects.toThrow('La réponse s’est interrompue');
    expect(other.received).toEqual([]);
    expect(seen).toEqual(['Il était ']);
  });

  it('un moteur muet est coupé ; un moteur lent mais vivant, non', async () => {
    const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((ok, no) => (setTimeout(ok, ms), signal?.addEventListener('abort', () => no(signal.reason as Error))));
    const make = async (words: number, every: number) => {
      const p = {
        ...fakeProvider('ollama', 'local', ['a:7b']),
        async complete(_r: ProviderRequest, signal?: AbortSignal, onText?: OnText) {
          for (let i = 0; i < words; i++) (await wait(every, signal), onText?.('mot '));
          return { text: 'mot '.repeat(words) };
        },
      };
      const store = await PolicyStore.open(new MemoryStorage(), { authorize: async () => {} });
      return new Hub({ brand: 'forge', providers: [p], policy: store, gate: scriptedGate([]), silenceMs: 60 });
    };
    // Six mots, un toutes les 20 ms : plus long que la limite de silence, mais jamais muet.
    expect((await (await make(6, 20)).run({ agent: 'assistant', parts: [{ text: 'x' }] }, undefined, () => {})).text).toBe('mot '.repeat(6));
    await expect((await make(1, 5000)).run({ agent: 'assistant', parts: [{ text: 'x' }] }, undefined, () => {})).rejects.toMatchObject({ code: 'failed' });
  });

  it('la réflexion du modèle n’est ni montrée, ni gardée', async () => {
    const through = (chunks: string[]) => {
      const f = new ThoughtFilter();
      return chunks.map((c) => f.push(c)).join('');
    };
    expect(through(['<th', 'ink>Voyons', '…</thi', 'nk>\n', '\nBonjour', ' !'])).toBe('Bonjour !');
    expect(through(['Bon', 'jour'])).toBe('Bonjour');
    expect(through(['<', 'b> en gras'])).toBe('<b> en gras');
    expect(withoutThoughts('<think>\n\n</think>\n\nOui.')).toBe('Oui.');
    expect(withoutThoughts('Le mot <think> au milieu')).toBe('Le mot <think> au milieu');
    const ollama = fakeProvider('ollama', 'local', ['a:7b'], () => '<think>secret du modèle</think> Oui.');
    const { hub } = await makeHub([ollama]);
    const seen: string[] = [];
    expect((await hub.run({ agent: 'assistant', parts: [{ text: 'x' }] }, undefined, (d) => seen.push(d))).text).toBe('Oui.');
    expect(seen.join('')).toBe('Oui.');
  });
});

describe('Politique', () => {
  it('au départ, l’IA distante est éteinte : rien ne part, et rien n’est même demandé', async () => {
    const gate = scriptedGate([]);
    const store = await PolicyStore.open(new MemoryStorage(), gate);
    expect(store.get()).toEqual({ mode: 'local-only', allowCloudFor: ['public'], allowPreview: false });
    const remote = fakeProvider('cloud', 'cloud', ['grand-modele']);
    const hub = new Hub({ brand: 'forge', providers: [remote], policy: store, gate });
    for (const sensitivity of ['public', 'internal', 'confidential'] as const) {
      await expect(hub.run({ agent: 'assistant', parts: [{ text: 'bonjour', sensitivity }] })).rejects.toMatchObject({ code: 'no-model' });
    }
    expect(remote.received).toEqual([]);
    expect(gate.asked).toEqual([]);
  });

  it('les réglages d’avant repartent éteints, sans perdre la confidentialité des projets', async () => {
    const storage = new MemoryStorage();
    const before = {
      brand: { mode: 'auto', allowCloudFor: ['public', 'internal'], allowPreview: true, preferredModels: { architect: 'ollama:mistral:7b' } },
      projects: { prj_1: { mode: 'cloud-only', dataSensitivity: 'confidential' }, prj_2: { mode: 'n’importe quoi' } },
    };
    await storage.set('ai.policy', JSON.stringify({ v: 1, d: before }));
    const store = await PolicyStore.open(storage, scriptedGate([]));
    expect(store.get()).toEqual({ mode: 'local-only', allowCloudFor: ['public'], allowPreview: true, preferredModels: { architect: 'ollama:mistral:7b' } });
    expect(store.projectPatch('prj_1')).toEqual({ dataSensitivity: 'confidential' });
    expect(store.get('prj_1').mode).toBe('local-only');
  });

  it('éteinte pour la marque, elle l’est pour tous les projets', async () => {
    const store = await PolicyStore.open(new MemoryStorage(), { authorize: async () => {} });
    await store.set({ mode: 'auto' }, 'prj_1');
    expect(store.get('prj_1').mode).toBe('local-only');
    await store.set({ mode: 'auto' });
    expect(store.get('prj_1').mode).toBe('auto');
    await store.set({ mode: 'local-only' }, 'prj_1');
    expect([store.get().mode, store.get('prj_1').mode]).toEqual(['auto', 'local-only']);
  });

  it('dans l’application, c’est le backend qui tient l’interrupteur, et un seul accord suffit', async () => {
    let on = false;
    const answers = [false, true];
    const asked: boolean[] = [];
    const remote = {
      enabled: async () => on,
      set: async (wanted: boolean) => {
        asked.push(wanted);
        if (wanted && !answers.shift()) throw new GateRefusedError('refusé', { kind: 'ai.cloud.sensitive', target: 'ia', reason: '' }, 'rejected');
        on = wanted;
      },
    };
    const storage = new MemoryStorage();
    const gate = scriptedGate([]);
    const store = await PolicyStore.open(storage, gate, remote);
    await expect(store.set({ mode: 'auto' })).rejects.toBeInstanceOf(GateRefusedError);
    expect(store.get().mode).toBe('local-only');
    await store.set({ mode: 'auto' });
    expect(store.get().mode).toBe('auto');
    expect(gate.asked).toEqual([]);
    // La page dit « allumée », le backend dit « éteinte » : c'est le backend qui gagne.
    on = false;
    expect((await PolicyStore.open(storage, gate, remote)).get().mode).toBe('local-only');
    // Éteindre ne demande rien et prévient le backend.
    on = true;
    await store.set({ mode: 'local-only' });
    expect(on).toBe(false);
    expect(asked).toEqual([true, true, false]);
  });

  it('élargir l’accès au distant passe par Forge Control ; restreindre, non', async () => {
    const gate = scriptedGate([false, true, false]);
    const store = await PolicyStore.open(new MemoryStorage(), gate);
    await store.set({ mode: 'local-only' });
    expect(gate.asked).toEqual([]);
    await expect(store.set({ mode: 'auto' })).rejects.toBeInstanceOf(GateRefusedError);
    expect(store.get().mode).toBe('local-only');
    await store.set({ mode: 'auto' });
    expect(store.get().mode).toBe('auto');
    expect(gate.asked[0]?.kind).toBe('ai.cloud.sensitive');
    await expect(store.set({ allowCloudFor: ['public', 'internal'] })).rejects.toBeInstanceOf(GateRefusedError);
    expect(store.get().allowCloudFor).toEqual(['public']);
  });

  it('par projet ; « secret » jamais permis ; déclasser un projet confidentiel est demandé', async () => {
    const gate = scriptedGate([true]);
    const store = await PolicyStore.open(new MemoryStorage(), gate);
    await store.set({ dataSensitivity: 'confidential' }, 'prj_1');
    expect(store.get('prj_1').dataSensitivity).toBe('confidential');
    expect(store.get().dataSensitivity).toBeUndefined();
    await expect(store.set({ allowCloudFor: ['public', 'secret'] })).rejects.toThrow();
    await store.set({ dataSensitivity: 'internal' }, 'prj_1');
    expect(gate.asked.map((r) => r.reason)).toEqual([expect.stringContaining('données du projet')]);
  });

  it('une politique trafiquée est remplacée par la politique par défaut', async () => {
    for (const v of [1, 2]) {
      const storage = new MemoryStorage();
      await storage.set('ai.policy', JSON.stringify({ v, d: { brand: { mode: 'cloud-only', allowCloudFor: ['secret'], allowPreview: true }, projects: {} } }));
      const store = await PolicyStore.open(storage, scriptedGate([]));
      expect(store.get()).toEqual(DEFAULT_AI_POLICY);
    }
  });
});

// ---------------------------------------------------------------- Modèles proposés

describe('Télécharger un modèle', () => {
  const withInstall = (up = true) => {
    const calls: { model: string; grant?: string }[] = [];
    const p = fakeProvider('ollama', 'local', []);
    p.up = up;
    const provider: ProviderAdapter = {
      ...p,
      async install(model, { grant, onProgress }) {
        calls.push({ model, grant });
        onProgress?.({ done: 1, total: 2 });
      },
    };
    return { provider, calls };
  };

  it('demande ton accord, avec la taille et la licence, puis télécharge', async () => {
    const { provider, calls } = withInstall();
    const gate = scriptedGate([true]);
    const { hub } = await makeHub([provider], gate);
    const seen: number[] = [];
    await hub.install('qwen3:1.7b', { onProgress: (p) => seen.push(p.done / p.total) });
    expect(gate.asked[0]).toMatchObject({ kind: 'net.download', target: 'modele:qwen3:1.7b', consumeLater: true });
    expect(gate.asked[0]!.reason).toContain('1,4 Go, licence Apache 2.0');
    expect(calls).toEqual([{ model: 'qwen3:1.7b', grant: 'jeton-unique' }]);
    expect(seen).toEqual([0.5]);
  });

  it('refusé, inconnu ou moteur absent : rien n’est téléchargé', async () => {
    const { provider, calls } = withInstall();
    const gate = scriptedGate([false]);
    const { hub } = await makeHub([provider], gate);
    await expect(hub.install('qwen3:1.7b')).rejects.toThrow(GateRefusedError);
    await expect(hub.install('un-modele-inconnu:70b')).rejects.toThrow(HubRefusal);
    expect(gate.asked).toHaveLength(1);
    const off = withInstall(false);
    await expect((await makeHub([off.provider], scriptedGate([true]))).hub.install('qwen3:1.7b')).rejects.toThrow('pas lancé');
    expect([...calls, ...off.calls]).toEqual([]);
  });

  it('sur Android, seuls les modèles pour téléphone se téléchargent', async () => {
    const { provider, calls } = withInstall();
    const gate = scriptedGate([true]);
    const { hub } = await makeHub([provider], gate, {}, PHONE_MODELS);
    await expect(hub.install('qwen3:1.7b')).rejects.toThrow('ne propose pas');
    await hub.install(PHONE_MODELS[0]!.name);
    expect(gate.asked[0]!.reason).toContain('2,5 Go, licence Apache 2.0');
    expect(calls).toEqual([{ model: PHONE_MODELS[0]!.name, grant: 'jeton-unique' }]);
  });

  it('les modèles proposés permettent un usage commercial ; ceux qui l’interdisent sont reconnus', () => {
    for (const m of PROPOSED_MODELS) {
      expect(nonCommercial(m.name), m.name).toBe(false);
      expect(m.licence).toBe('Apache 2.0');
      expect(m.sizeGb).toBeGreaterThan(1);
      expect(m.memoryGb).toBeGreaterThan(m.sizeGb);
    }
    expect(nonCommercial('qwen2.5:3b')).toBe(true);
    expect(nonCommercial('qwen2.5-coder:3b')).toBe(true);
    expect(nonCommercial('qwen2.5:7b')).toBe(false);
    expect(nonCommercial('qwen2.5:32b')).toBe(false);
  });
});
