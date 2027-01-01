import type { ProposedModel } from '@eco/ai-hub';

/** Ce que Forge sait de l'appareil : rien n'est envoyé nulle part, tout vient du navigateur et des moteurs locaux. */
export interface DeviceReport {
  /** Mémoire annoncée par le navigateur, en Go (il plafonne à 8). */
  memoryGb?: number;
  cores?: number;
  /** Accélération graphique utilisable par le moteur d'IA, si elle est connue. */
  gpu?: boolean;
  phone: boolean;
  /** Un moteur local (Ollama…) répond sur cet appareil. */
  engine: boolean;
  /** Ollama répond et peut télécharger les modèles proposés. */
  downloader: boolean;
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
  const mem = report.memoryGb;
  const light = models.find((m) => m.tier === 'light' && (mem === undefined || m.memoryGb <= mem));
  const balanced = byTier('balanced');
  const strong = byTier('strong');

  if (!report.phone && !report.downloader) {
    out.push({ id: 'engine', title: 'Installer le moteur d’IA locale (Ollama)', why: report.engine ? 'Un autre moteur local répond, mais Ollama permet de télécharger les modèles proposés.' : 'Sans moteur local, Forge répond sans IA : il ne peut ni relire ton code ni analyser ton système.', action: { kind: 'open-engine' } });
  } else if (report.downloader && !report.phone) {
    const anyInstalled = models.some((m) => has(report, m));
    if (!anyInstalled && light) out.push({ id: 'model-light', title: `Télécharger ${light.label}`, why: 'Aucun modèle proposé n’est installé : voici un modèle léger.', action: { kind: 'install-model', model: light.name } });
    else if (anyInstalled && balanced && !has(report, balanced) && !(strong && has(report, strong)) && (mem === undefined || mem >= 8))
      out.push({ id: 'model-balanced', title: `Passer à ${balanced.label}`, why: 'Meilleur en code et en analyse. À choisir si ton ordinateur a 16 Go de mémoire ou plus (le navigateur ne dit pas plus de 8).', action: { kind: 'install-model', model: balanced.name } });
    else if (strong && has(report, balanced ?? strong) && !has(report, strong) && mem !== undefined && mem >= 8 && report.gpu)
      out.push({ id: 'model-strong', title: `Essayer ${strong.label}`, why: 'Avec une carte graphique, c’est le plus capable. Il demande 32 Go de mémoire.', action: { kind: 'install-model', model: strong.name } });
  }

  if (report.gpu === false) out.push({ id: 'need-gpu', title: 'Besoin : une accélération graphique pour l’IA', why: 'Sans accélération graphique pour l’IA, ses réponses peuvent être plus lentes.', need: true });
  if (mem !== undefined && mem <= 4) out.push({ id: 'need-memory', title: 'Besoin : plus de mémoire', why: 'Avec 4 Go ou moins, seuls les plus petits modèles d’IA fonctionnent bien.', need: true });
  if (report.cores !== undefined && report.cores <= 2) out.push({ id: 'need-cores', title: 'Besoin : un processeur plus puissant', why: 'Deux cœurs ou moins : les réponses de l’IA seront lentes.', need: true });
  return out.slice(0, 5);
}

/** Lit l'appareil : valeurs prudentes, jamais inventées. */
export function readDevice(extra: Pick<DeviceReport, 'engine' | 'downloader' | 'installed' | 'updateAvailable' | 'phone'>): DeviceReport {
  const nav = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { deviceMemory?: number });
  return {
    ...(nav?.deviceMemory !== undefined && { memoryGb: nav.deviceMemory }),
    ...(nav?.hardwareConcurrency !== undefined && { cores: nav.hardwareConcurrency }),
    ...extra,
  };
}
