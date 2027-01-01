import type { ProposedModel } from '@eco/ai-hub';

/** Ce que Forge sait de l'appareil : rien n'est envoyé nulle part, tout vient du navigateur et des moteurs locaux. */
export interface DeviceReport {
  /** Mémoire annoncée par le navigateur, en Go (il plafonne à 8). */
  memoryGb?: number;
  cores?: number;
  gpu: boolean;
  phone: boolean;
  /** Un moteur local (Ollama…) répond sur cet appareil. */
  engine: boolean;
  installed: readonly string[];
  updateAvailable: boolean;
}

export type SuggestionAction =
  | { kind: 'update' }
  | { kind: 'install-model'; model: string }
  | { kind: 'open-engine' };

export interface Suggestion {
  id: string;
  title: string;
  /** Pourquoi, en une phrase simple. */
  why: string;
  action?: SuggestionAction;
  /** Sans action : ce qui manque à Forge pour faire mieux, exprimé comme un besoin. */
  need?: true;
}

const has = (report: DeviceReport, m: ProposedModel) => report.installed.includes(m.name);

/** Les améliorations que Forge se propose à lui-même, de la plus utile à la moins utile. Au plus cinq. */
export function suggest(report: DeviceReport, models: readonly ProposedModel[]): Suggestion[] {
  const out: Suggestion[] = [];
  if (report.updateAvailable) out.push({ id: 'update', title: 'Mettre Forge à jour', why: 'Une version plus récente, vérifiée, est prête.', action: { kind: 'update' } });

  const byTier = (t: NonNullable<ProposedModel['tier']>) => models.find((m) => m.tier === t);
  const light = byTier('light');
  const balanced = byTier('balanced');
  const strong = byTier('strong');
  const mem = report.memoryGb;

  if (!report.phone && !report.engine) {
    out.push({ id: 'engine', title: 'Installer le moteur d’IA locale (Ollama)', why: 'Sans lui, Forge répond sans IA : il ne peut ni relire ton code ni analyser ton système.', action: { kind: 'open-engine' } });
  } else if (report.engine && !report.phone) {
    const anyInstalled = models.some((m) => has(report, m));
    if (!anyInstalled && light) out.push({ id: 'model-light', title: `Télécharger ${light.label}`, why: 'Aucune IA locale n’est installée : ce modèle tient dans 8 Go de mémoire.', action: { kind: 'install-model', model: light.name } });
    else if (balanced && !has(report, balanced) && (mem === undefined || mem >= 8))
      out.push({ id: 'model-balanced', title: `Passer à ${balanced.label}`, why: 'Meilleur en code et en analyse. À choisir si ton ordinateur a 16 Go de mémoire ou plus (le navigateur ne dit pas plus de 8).', action: { kind: 'install-model', model: balanced.name } });
    else if (strong && has(report, balanced ?? strong) && !has(report, strong) && mem !== undefined && mem >= 8 && report.gpu)
      out.push({ id: 'model-strong', title: `Essayer ${strong.label}`, why: 'Avec une carte graphique, c’est le plus capable. Il demande 32 Go de mémoire.', action: { kind: 'install-model', model: strong.name } });
  }

  if (!report.gpu) out.push({ id: 'need-gpu', title: 'Besoin : une carte graphique', why: 'Sans elle, la 3D et l’IA sont plus lentes. Forge utilise déjà le moteur le plus léger (Three.js).', need: true });
  if (mem !== undefined && mem <= 4) out.push({ id: 'need-memory', title: 'Besoin : plus de mémoire', why: 'Avec 4 Go ou moins, seuls les plus petits modèles d’IA fonctionnent bien.', need: true });
  if (report.cores !== undefined && report.cores <= 2) out.push({ id: 'need-cores', title: 'Besoin : un processeur plus puissant', why: 'Deux cœurs ou moins : les réponses de l’IA seront lentes.', need: true });
  return out.slice(0, 5);
}

/** Lit l'appareil : valeurs prudentes, jamais inventées. */
export function readDevice(extra: Pick<DeviceReport, 'engine' | 'installed' | 'updateAvailable' | 'phone'>): DeviceReport {
  const nav = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { deviceMemory?: number });
  return {
    ...(nav?.deviceMemory !== undefined && { memoryGb: nav.deviceMemory }),
    ...(nav?.hardwareConcurrency !== undefined && { cores: nav.hardwareConcurrency }),
    gpu: !!nav && 'gpu' in nav,
    ...extra,
  };
}
