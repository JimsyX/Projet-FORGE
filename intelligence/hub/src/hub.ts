import type { ModelInfo, Sensitivity } from '@eco/contracts';
import { canonicalJson, GateRefusedError, LRUCache, sha256, type AIProvider, type Gate } from '@eco/core';
import { classify, type Classification } from './classify.ts';
import type { PolicyStore } from './policy.ts';
import { PROPOSED_MODELS, type ProposedModel } from './catalog.ts';
import { route, type RoutingDecision } from './router.ts';
import { anySignal } from './signals.ts';
import { TierSelector, type Tier, type TierModels } from './tiers.ts';
import { ThoughtFilter, withoutThoughts } from './thoughts.ts';
import type { AgentOrAssistant, ChatMessage, HubRequest, InstallProgress, OnText, ProviderAdapter, TaskProfile } from './types.ts';

/** Ce que le journal de l'IA retient : des métadonnées, jamais le contenu. */
export interface HubLogEntry {
  at: string;
  agent: AgentOrAssistant;
  outcome: 'ok' | 'refused' | 'failed' | 'cached';
  sensitivity: Sensitivity;
  model?: string;
  location?: 'local' | 'cloud';
  durationMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  /** Niveau de la cascade du modèle qui a répondu (si la cascade est active). */
  tier?: Tier;
  /** Modèles essayés avant celui qui a répondu. */
  fallbackFrom?: string[];
  reason: string;
}

export interface HubResult {
  text: string;
  model: ModelInfo;
  decision: RoutingDecision;
  classification: Classification;
  durationMs: number;
  cached: boolean;
  /** Niveau de la cascade du modèle qui a répondu (si la cascade est active). */
  tier?: Tier;
  /** Jetons écrits par le modèle, s'il le dit. */
  outputTokens?: number;
  /** La réponse a atteint la longueur permise : elle est coupée. */
  truncated?: boolean;
}

export type HubRefusalCode = 'secret' | 'no-model' | 'rejected' | 'failed';

/** La demande n'a pas été envoyée (ou n'a abouti nulle part). Le message est lisible par l'utilisateur. */
export class HubRefusal extends Error {
  override name = 'HubRefusal';
  constructor(
    message: string,
    readonly code: HubRefusalCode,
    readonly decision?: RoutingDecision,
  ) {
    super(message);
  }
}

export interface HubStatus {
  providers: { id: string; label: string; location: 'local' | 'cloud'; available: boolean }[];
  models: ModelInfo[];
}

export interface HubOptions {
  brand: string;
  providers: ProviderAdapter[];
  policy: PolicyStore;
  /**
   * Cascade à trois niveaux (MODEL_TIER_1_FAST / 2_CODE / 3_ARCHITECT, voir tiers.ts). Elle ne fait que
   * l'ORDRE d'essai parmi les moteurs déjà permis par la confidentialité et la politique : elle n'en ajoute jamais.
   */
  tiers?: TierModels;
  /** Forge Control : seule voie vers une autorisation « ai.cloud.sensitive ». */
  gate: Gate;
  /** Les modèles que Forge propose de télécharger ici (défaut : ceux d'Ollama). */
  proposed?: readonly ProposedModel[];
  log?: (entry: HubLogEntry) => void;
  /** Mémoire libre pour un modèle local (Go), si la plateforme la connaît. */
  memoryGb?: () => number | undefined;
  /** Délai maximal d'une réponse (défaut : 2 minutes, les modèles locaux peuvent être lents). */
  timeoutMs?: number;
  /**
   * Au fil de l'eau : silence maximal du moteur (défaut : 5 minutes, le temps de charger un modèle depuis un
   * disque lent). Il n'y a pas de durée totale : tu vois la réponse avancer et tu peux l'arrêter.
   */
  silenceMs?: number;
  /** Durée pendant laquelle l'état des moteurs est réutilisé (défaut : 15 s). */
  statusTtlMs?: number;
  now?: () => number;
}

/**
 * Intelligence Hub : l'aiguilleur. Il ne décide jamais seul d'envoyer des données
 * confidentielles à l'extérieur, et n'envoie jamais un secret.
 */
export class Hub {
  private readonly cache = new LRUCache<string, { text: string; model: ModelInfo }>(100);
  private statusCache: { at: number; value: HubStatus } | null = null;
  private readonly now: () => number;
  private readonly selector?: TierSelector;

  constructor(private readonly options: HubOptions) {
    this.now = options.now ?? Date.now;
    if (options.tiers && Object.values(options.tiers).some(Boolean)) this.selector = new TierSelector(options.tiers);
  }

  /** Le modèle à essayer maintenant : celui du niveau voulu s'il est permis, sinon le mieux classé. */
  private next(remaining: ModelInfo[], request: HubRequest): { model: ModelInfo; tier?: Tier } {
    const first = remaining[0]!;
    if (!this.selector) return { model: first };
    const names = this.selector.models;
    const tierOf = (m: ModelInfo): Tier | undefined => ([1, 2, 3] as const).find((t) => names[t] === m.name || names[t] === m.id);
    const model = this.selector.order(request).map((t) => names[t]).map((n) => remaining.find((m) => n && (m.name === n || m.id === n))).find(Boolean) ?? first;
    return { model, tier: tierOf(model) };
  }

  get brand(): string {
    return this.options.brand;
  }

  get policy(): PolicyStore {
    return this.options.policy;
  }

  /** État des moteurs et modèles disponibles (mis en cache quelques secondes). */
  async status(fresh = false): Promise<HubStatus> {
    const ttl = this.options.statusTtlMs ?? 15_000;
    if (!fresh && this.statusCache && this.now() - this.statusCache.at < ttl) return this.statusCache.value;
    const providers = await Promise.all(
      this.options.providers.map(async (p) => {
        const available = await p.available().catch(() => false);
        const models = available ? await p.listModels().catch(() => []) : [];
        return { info: { id: p.id, label: p.label, location: p.location, available }, models };
      }),
    );
    const value: HubStatus = { providers: providers.map((p) => p.info), models: providers.flatMap((p) => p.models) };
    this.statusCache = { at: this.now(), value };
    return value;
  }

  /** Profil d'une demande : sensibilité (le maximum de son contenu), taille, besoins. */
  profile(request: HubRequest): { profile: TaskProfile; classification: Classification } {
    const policy = this.options.policy.get(request.projectId);
    // Les messages précédents repartent avec la demande : un e-mail donné plus tôt compte encore.
    const everything = [...(request.history ?? []), ...request.parts];
    const classification = classify(everything, policy.dataSensitivity ?? 'internal');
    const chars = (request.system?.length ?? 0) + everything.reduce((n, p) => n + p.text.length, 0);
    const profile: TaskProfile = {
      agent: request.agent,
      complexity: request.complexity ?? 'moyenne',
      ...(request.bestLocal && { bestLocal: true }),
      needs: [...new Set([...(request.needs ?? ['chat']), ...(request.json ? (['json'] as const) : [])])],
      // ~4 caractères par jeton, plus la place de la réponse.
      contextTokens: Math.ceil(chars / 4) + (request.maxTokens ?? 1024),
      sensitivity: classification.level,
      latency: request.latency ?? 'interactive',
    };
    return { profile, classification };
  }

  /** Ce que ferait le Hub, sans rien envoyer : pour expliquer avant d'agir. */
  async plan(request: HubRequest, cloudApproved = false): Promise<{ profile: TaskProfile; classification: Classification; decision: RoutingDecision }> {
    const { profile, classification } = this.profile(request);
    const status = await this.status();
    const decision = route({
      profile,
      policy: this.options.policy.get(request.projectId),
      models: status.models,
      available: new Set(status.providers.filter((p) => p.available).map((p) => p.id)),
      cloudApproved,
      memoryGb: this.options.memoryGb?.(),
    });
    return { profile, classification, decision };
  }

  /**
   * Télécharge un modèle proposé par Forge, après ton accord (Forge Control). Rien n'est jamais téléchargé
   * tout seul.
   */
  async install(name: string, options: { signal?: AbortSignal; onProgress?: (p: InstallProgress) => void } = {}): Promise<void> {
    const model = (this.options.proposed ?? PROPOSED_MODELS).find((m) => m.name === name);
    if (!model) throw new HubRefusal('Forge ne propose pas ce modèle.', 'no-model');
    const { providers } = await this.status(true);
    const provider = this.options.providers.find((p) => p.install && p.location === 'local' && providers.some((x) => x.id === p.id && x.available));
    if (!provider) throw new HubRefusal('Le moteur d’IA n’est pas lancé sur cet appareil.', 'no-model');
    const grant = await this.options.gate.authorize({
      kind: 'net.download',
      target: `modele:${name}`,
      reason: `Télécharger le modèle d’IA « ${model.label} » avec ${provider.label} (${String(model.sizeGb).replace('.', ',')} Go, licence ${model.licence})`,
      consumeLater: true,
    });
    try {
      await provider.install!(name, { ...options, grant: grant ?? undefined });
    } finally {
      this.statusCache = null;
    }
  }

  /** Avec `onText`, la réponse arrive au fil de l'eau ; interrompre `signal` arrête le modèle. */
  async run(request: HubRequest, signal?: AbortSignal, onText?: OnText): Promise<HubResult> {
    const started = this.now();
    let { profile, classification, decision } = await this.plan(request);
    const base = { agent: request.agent, sensitivity: profile.sensitivity };

    if (decision.blocked === 'secret') {
      this.log({ ...base, outcome: 'refused', reason: decision.reason });
      throw new HubRefusal(decision.reason, 'secret', decision);
    }

    // Cache : jamais une conversation ; seulement des données publiques ou internes, et cloisonné par marque.
    const cacheable = !request.history && !onText && (profile.sensitivity === 'public' || profile.sensitivity === 'internal');
    const key = cacheable ? sha256(canonicalJson({ brand: this.brand, agent: request.agent, system: request.system ?? '', parts: request.parts.map((p) => p.text), json: !!request.json })) : '';
    const hit = cacheable ? this.cache.get(key) : undefined;
    if (hit && decision.candidates.some((m) => m.id === hit.model.id)) {
      this.log({ ...base, outcome: 'cached', model: hit.model.id, location: hit.model.location, reason: 'réponse déjà connue' });
      return { text: hit.text, model: hit.model, decision, classification, durationMs: 0, cached: true };
    }

    let grant: string | undefined;
    if (!decision.model && decision.requiresApproval) {
      // Données d'un projet ou confidentielles, pas d'IA locale capable : c'est à toi de décider, dans Forge Control.
      try {
        const authorized = await this.options.gate.authorize({
          kind: 'ai.cloud.sensitive',
          target: request.projectId ?? 'ia',
          consumeLater: true,
          reason: decision.requiresApproval.reason,
          details: { agent: request.agent, sensibilité: profile.sensitivity, raisons: classification.reasons.join(' ; ') },
        });
        grant = typeof authorized === 'string' ? authorized : undefined;
      } catch (e) {
        if (e instanceof GateRefusedError) {
          const reason = 'Envoi refusé : les données restent sur ta machine.';
          this.log({ ...base, outcome: 'refused', reason });
          throw new HubRefusal(reason, 'rejected', decision);
        }
        throw e;
      }
      ({ profile, classification, decision } = await this.plan(request, true));
    }

    if (!decision.model) {
      this.log({ ...base, outcome: 'refused', reason: decision.reason });
      throw new HubRefusal(decision.reason, 'no-model', decision);
    }

    const messages: ChatMessage[] = [
      ...(request.system ? [{ role: 'system' as const, content: request.system }] : []),
      ...(request.history ?? []).map((t) => ({ role: t.role, content: t.text })),
      { role: 'user', content: request.parts.map((p) => p.text).join('\n\n') },
    ];
    const tried: string[] = [];
    let problem = '';
    let shown = false;
    // Repli : uniquement parmi les modèles déjà permis par les filtres.
    const remaining = [...decision.candidates];
    while (remaining.length) {
      const { model, tier } = this.next(remaining, request);
      remaining.splice(remaining.indexOf(model), 1);
      const provider = this.options.providers.find((p) => p.id === model.provider);
      if (!provider) continue;
      const t0 = this.now();
      const limit = onText ? new Silence(this.options.silenceMs ?? 300_000) : null;
      const thoughts = new ThoughtFilter();
      const timeout = limit?.signal ?? AbortSignal.timeout(this.options.timeoutMs ?? 120_000);
      try {
        const res = await provider.complete(
          {
            model: model.name,
            messages,
            json: request.json,
            maxTokens: request.maxTokens,
            sensitivity: profile.sensitivity,
            ...(model.location === 'cloud' && grant ? { grant } : {}),
          },
          anySignal(signal, timeout),
          onText &&
            ((delta) => {
              limit!.heard();
              const visible = thoughts.push(delta);
              if (visible) shown = true;
              onText(visible);
            }),
        );
        const text = withoutThoughts(res.text);
        if (!text.trim()) throw new Error('réponse vide');
        const durationMs = this.now() - t0;
        this.selector?.record(true);
        this.log({
          ...base,
          outcome: 'ok',
          model: model.id,
          ...(tier && { tier }),
          location: model.location,
          durationMs,
          inputTokens: res.inputTokens,
          outputTokens: res.outputTokens,
          fallbackFrom: tried.length ? [...tried] : undefined,
          reason: decision.reason,
        });
        if (cacheable) this.cache.set(key, { text, model });
        const chosen = tried.length ? { ...decision, model, reason: `${decision.reason} (repli après : ${tried.join(', ')})` } : decision;
        return {
          text,
          model,
          decision: chosen,
          classification,
          durationMs: this.now() - started,
          cached: false,
          ...(tier && { tier }),
          ...(res.outputTokens !== undefined && { outputTokens: res.outputTokens }),
          ...(res.finish === 'length' && { truncated: true }),
        };
      } catch (e) {
        if (signal?.aborted) throw e;
        tried.push(model.id);
        this.selector?.record(false);
        problem = e instanceof Error ? e.message : String(e);
        // Une réponse déjà commencée ne reprend pas avec un autre modèle : elle serait mélangée.
        if (shown) break;
        // Un grant est à usage unique : il ne sert qu'au premier moteur distant essayé.
        if (model.location === 'cloud') grant = undefined;
      } finally {
        limit?.done();
      }
    }
    const reason = shown ? `La réponse s’est interrompue (${tried.at(-1)}).` : `Aucun moteur n’a pu répondre (${tried.join(', ')}).`;
    this.log({ ...base, outcome: 'failed', reason, fallbackFrom: tried });
    this.statusCache = null;
    // Dit à l'écran pourquoi ; le journal, lui, ne garde que le nom du modèle.
    throw new HubRefusal(problem ? `${reason} ${problem[0]!.toUpperCase()}${problem.slice(1)}.` : reason, 'failed', decision);
  }

  private log(entry: Omit<HubLogEntry, 'at'>): void {
    this.options.log?.({ at: new Date(this.now()).toISOString(), ...entry });
  }
}

/** Coupe un moteur qui ne dit plus rien ; chaque mot reçu remet le compteur à zéro. */
class Silence {
  private readonly controller = new AbortController();
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private readonly ms: number) {
    this.heard();
  }
  get signal(): AbortSignal {
    return this.controller.signal;
  }
  heard(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.controller.abort(new Error('le moteur ne répond plus')), this.ms);
  }
  done(): void {
    clearTimeout(this.timer);
  }
}

/**
 * Branche le Hub comme dernier niveau de la chaîne « IA en dernier recours » du cœur :
 * règles → connaissances → calcul → Hub.
 */
export function hubProvider(hub: Hub, options: { agent?: AgentOrAssistant; projectId?: () => string | undefined; onResult?: (r: HubResult) => void } = {}): AIProvider {
  return {
    id: 'hub',
    label: 'Intelligence Hub',
    async complete(request) {
      const result = await hub.run({
        agent: options.agent ?? 'assistant',
        system: request.system,
        parts: [{ text: request.prompt, sensitivity: request.sensitivity, label: 'question' }],
        json: request.json,
        maxTokens: request.maxTokens,
        projectId: options.projectId?.(),
      });
      options.onResult?.(result);
      return result.text;
    },
  };
}
