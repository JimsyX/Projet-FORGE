import type { Capability, EngineLocation, ModelInfo } from '@eco/contracts';
import proposed from './models.json';
import phone from './phone-models.json';

/**
 * Registre des modèles : à partir du nom (et de ce que le moteur en dit), estime
 * ce que le modèle sait faire, sa qualité et la mémoire qu'il demande.
 * Les estimations sont prudentes et restent modifiables par l'utilisateur.
 */

export interface ModelHints {
  /** Taille en milliards de paramètres, si le moteur la donne (« 494.03M », « 7.6B »). */
  parameterSize?: string;
  contextTokens?: number;
  /** Capacités annoncées par le moteur (« completion », « tools », « vision », « embedding »…). */
  engineCapabilities?: string[];
}

/** Milliards de paramètres, lus dans « 0.5b », « 7b », « 494.03M », « 70B »… */
export function parameterBillions(name: string, hint?: string): number | null {
  for (const text of [hint, name]) {
    if (!text) continue;
    const m = /(\d+(?:\.\d+)?)\s*([bm])\b/i.exec(text.replace(/[_:-](?=\d)/g, ' '));
    if (m) return m[2]!.toLowerCase() === 'm' ? Number(m[1]) / 1000 : Number(m[1]);
  }
  return null;
}

export function qualityFor(billions: number | null): ModelInfo['quality'] {
  if (billions === null) return 3;
  if (billions < 1) return 1;
  if (billions < 4) return 2;
  if (billions < 14) return 3;
  if (billions < 40) return 4;
  return 5;
}

/** Préversion : un modèle qui peut changer ou disparaître sans prévenir. */
export const isPreview = (name: string) => /(preview|experimental|\bexp\b|-exp|beta|alpha)/i.test(name);

export function describeModel(provider: string, name: string, location: EngineLocation, hints: ModelHints = {}): ModelInfo {
  const n = name.toLowerCase();
  const engine = (hints.engineCapabilities ?? []).map((c) => c.toLowerCase());
  const caps = new Set<Capability>();
  const embedding = /embed/.test(n) || engine.includes('embedding');
  if (embedding) caps.add('embeddings');
  else {
    caps.add('chat');
    caps.add('json');
  }
  if (/(coder|code|starcoder|devstral|codestral)/.test(n)) caps.add('code');
  if (/(vision|llava|-vl|vl:|moondream|minicpm-v)/.test(n) || engine.includes('vision')) caps.add('vision');
  if (engine.includes('tools')) caps.add('tools');
  const billions = parameterBillions(name, hints.parameterSize);
  const info: ModelInfo = {
    id: `${provider}:${name}`,
    provider,
    name,
    location,
    capabilities: [...caps],
    contextTokens: hints.contextTokens ?? 8192,
    quality: location === 'cloud' && billions === null ? 4 : qualityFor(billions),
    stability: isPreview(name) ? 'preview' : 'stable',
  };
  // Mémoire approximative d'un modèle quantifié sur 4 bits, plus une marge.
  if (location === 'local' && billions !== null) info.requirements = { memoryGb: Math.round((billions * 0.6 + 0.5) * 10) / 10 };
  return info;
}

/** Un modèle que Forge propose de télécharger : licence libre, taille annoncée, essayé pour de vrai. */
export interface ProposedModel {
  name: string;
  label: string;
  /** Ce qui est téléchargé, en Go. */
  sizeGb: number;
  /** Mémoire prise pendant une conversation, mesurée, en Go. */
  memoryGb: number;
  licence: string;
  hint: string;
  /** Pour quel appareil : `light` (8 Go de mémoire), `balanced` (16 Go), `strong` (32 Go ou carte graphique). */
  tier?: 'light' | 'balanced' | 'strong';
}

/**
 * La liste est la même pour le backend de l'application (il refuse tout autre téléchargement) :
 * `models.json`. Le premier donne les meilleures réponses, les suivants sont plus légers.
 */
export const PROPOSED_MODELS: readonly ProposedModel[] = proposed as readonly ProposedModel[];

/** Pour Forge sur Android (ADR-171) : `phone-models.json`, lu aussi par le backend, avec l'adresse et l'empreinte. */
export const PHONE_MODELS: readonly ProposedModel[] = phone;

/**
 * Modèles dont la licence interdit l'usage commercial : utilisables pour essayer, pas pour un projet que
 * tu veux vendre. (Licence « Qwen Research » : la taille 3b de Qwen 2.5 seulement.)
 */
export const nonCommercial = (name: string): boolean => /^qwen2\.5(-coder)?:3b(-|$)/i.test(name);
