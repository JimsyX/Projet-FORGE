import type { AIPolicy, ModelInfo, Sensitivity } from '@eco/contracts';
import { SENSITIVITY_LABELS } from './classify.ts';
import type { TaskProfile } from './types.ts';

export interface RoutingInput {
  profile: TaskProfile;
  policy: AIPolicy;
  models: readonly ModelInfo[];
  /** Fournisseurs joignables en ce moment. */
  available: ReadonlySet<string>;
  /** Une autorisation explicite « ai.cloud.sensitive » a été donnée pour cette tâche. */
  cloudApproved?: boolean;
  /** Mémoire disponible pour un modèle local (Go), si on la connaît. */
  memoryGb?: number;
}

export interface RoutingDecision {
  /** Modèle choisi, ou null si aucun n'est permis. */
  model: ModelInfo | null;
  /** Tous les modèles permis, du meilleur au moins bon : les seuls replis possibles. */
  candidates: ModelInfo[];
  /** Explication lisible, affichée à l'utilisateur. */
  reason: string;
  rejected: { model: string; because: string }[];
  /** Une autorisation peut débloquer la tâche (données d'un projet ou confidentielles vers une IA distante). */
  requiresApproval?: { kind: 'ai.cloud.sensitive'; reason: string };
  /** Pourquoi rien n'est permis. */
  blocked?: 'secret' | 'no-model';
}

const NEEDED_QUALITY = { simple: 1, moyenne: 2, complexe: 4 } as const;
const staysLocal = (s: Sensitivity) => `données ${SENSITIVITY_LABELS[s]} : elles restent sur ta machine sans ton accord`;

/**
 * Routage en deux temps (docs/AI_ARCHITECTURE.md §5) :
 * 1. filtres durs — élimination, jamais compensée par un score ;
 * 2. score des modèles restants — qualité adaptée, local d'abord, coût.
 * Fonction pure : mêmes entrées, même décision. C'est elle que couvrent les tests de sécurité.
 */
export function route(input: RoutingInput): RoutingDecision {
  const { profile, policy } = input;
  const sensitivity = profile.sensitivity;

  if (sensitivity === 'secret') {
    return {
      model: null,
      candidates: [],
      rejected: input.models.map((m) => ({ model: m.id, because: 'un secret ne part vers aucun moteur' })),
      reason: 'La demande contient un secret (clé, mot de passe…) : elle n’est envoyée à aucune IA. Retire-le puis réessaie.',
      blocked: 'secret',
    };
  }

  const rejected: RoutingDecision['rejected'] = [];
  const allowed: ModelInfo[] = [];
  const kept = staysLocal(sensitivity);
  let needsApproval = false;

  for (const m of input.models) {
    const because = hardFilter(m, input);
    if (because === kept) needsApproval = true;
    if (because) rejected.push({ model: m.id, because });
    else allowed.push(m);
  }

  const candidates = allowed
    .map((m) => ({ m, s: score(m, input) }))
    .sort((a, b) => b.s - a.s || b.m.quality - a.m.quality || a.m.id.localeCompare(b.m.id))
    .map((x) => x.m);
  const model = candidates[0] ?? null;

  if (!model) {
    const decision: RoutingDecision = {
      model: null,
      candidates: [],
      rejected,
      blocked: 'no-model',
      reason: input.models.length
        ? `Aucun moteur ne convient : ${summarize(rejected)}.`
        : 'Aucun moteur d’IA n’est disponible. Installe Ollama (ou lance llama.cpp) pour une IA locale.',
    };
    // Un moteur distant existe, mais ces données demandent un accord : seule une approbation explicite débloque.
    if (needsApproval && policy.mode !== 'local-only' && !input.cloudApproved) {
      decision.requiresApproval = {
        kind: 'ai.cloud.sensitive',
        reason: `Aucune IA locale ne peut traiter cette demande. Envoyer des données ${SENSITIVITY_LABELS[sensitivity]} à une IA distante ?`,
      };
    }
    return decision;
  }

  const where = model.location === 'local' ? 'sur ta machine' : 'IA distante';
  const why: string[] = [`données ${SENSITIVITY_LABELS[sensitivity]}`, `mode ${MODE_LABELS[policy.mode]}`];
  if (policy.preferredModels?.[profile.agent] === model.id) why.push('modèle que tu as choisi');
  else if (model.location === 'local' && policy.mode === 'auto') why.push('IA locale privilégiée');
  if (model.location === 'cloud' && !policy.allowCloudFor.includes(sensitivity)) why.push('envoi approuvé par toi');
  return { model, candidates, rejected, reason: `${model.name} (${where}) : ${why.join(', ')}.` };
}

const MODE_LABELS: Record<AIPolicy['mode'], string> = { 'local-only': 'local uniquement', auto: 'automatique', 'cloud-only': 'distant uniquement' };

function hardFilter(m: ModelInfo, input: RoutingInput): string | null {
  const { profile, policy } = input;
  if (!input.available.has(m.provider)) return 'moteur indisponible';
  if (policy.mode === 'local-only' && m.location === 'cloud') return 'mode local uniquement';
  if (policy.mode === 'cloud-only' && m.location === 'local') return 'mode distant uniquement';
  if (m.location === 'cloud' && !policy.allowCloudFor.includes(profile.sensitivity)) {
    // Seule une autorisation explicite ouvre le distant à ces données ; un secret est déjà écarté plus haut.
    if (!input.cloudApproved) return staysLocal(profile.sensitivity);
  }
  if (m.stability === 'preview' && !policy.allowPreview) return 'modèle en préversion (désactivé dans tes réglages)';
  const missing = profile.needs.filter((c) => !m.capabilities.includes(c));
  if (missing.length) return `capacité manquante : ${missing.join(', ')}`;
  if (m.contextTokens < profile.contextTokens) return 'contexte trop petit pour cette demande';
  if (m.location === 'local' && input.memoryGb !== undefined && (m.requirements?.memoryGb ?? 0) > input.memoryGb) return 'mémoire insuffisante';
  if (policy.maxCostPerTaskUsd !== undefined && estimateCostUsd(m, profile) > policy.maxCostPerTaskUsd) return 'coût au-delà de ton plafond';
  return null;
}

/** Coût estimé d'une tâche (moteurs distants) : contexte en entrée, ~1 000 jetons en sortie. */
export function estimateCostUsd(m: ModelInfo, profile: Pick<TaskProfile, 'contextTokens'>, outputTokens = 1000): number {
  if (!m.costPerMTokens) return 0;
  return (profile.contextTokens * m.costPerMTokens.input + outputTokens * m.costPerMTokens.output) / 1_000_000;
}

function score(m: ModelInfo, input: RoutingInput): number {
  const { profile, policy } = input;
  const chosen = policy.preferredModels?.[profile.agent] === m.id ? 100 : 0;
  if (profile.bestLocal) return chosen + (m.location === 'local' ? 10 : 0) + m.quality;
  let s = chosen;
  const needed = NEEDED_QUALITY[profile.complexity];
  // Assez bon, sans gaspiller : on préfère le plus petit modèle suffisant pour une tâche simple.
  s += m.quality >= needed ? 6 - (m.quality - needed) * (profile.complexity === 'simple' ? 1 : 0.25) : -3 * (needed - m.quality);
  if (m.location === 'local') s += policy.mode === 'auto' ? 3 : 0;
  if (profile.latency === 'interactive' && m.location === 'local' && (m.requirements?.memoryGb ?? 0) > 8) s -= 1;
  s -= Math.min(3, estimateCostUsd(m, profile) * 10);
  if (profile.needs.includes('code') && m.capabilities.includes('code')) s += 1;
  return s;
}

function summarize(rejected: RoutingDecision['rejected']): string {
  const counts = new Map<string, number>();
  for (const r of rejected) counts.set(r.because, (counts.get(r.because) ?? 0) + 1);
  return [...counts].map(([b, n]) => (n > 1 ? `${b} (${n} modèles)` : b)).join(' ; ');
}
